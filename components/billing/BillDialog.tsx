"use client";

import { useEffect, useMemo, useState } from "react";

import FormDialog from "@/components/ui/FormDialog";
import FormField from "@/components/ui/FormField";
import FormDatePicker from "@/components/ui/FormDatePicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import DataTable, { type DataTableColumn } from "@/components/common/DataTable";
import { BillingPartySearchBox } from "@/components/lookup/searchBoxes";
import type { BillingPartyRecord } from "@/components/services/billingParty.service";
import { getCompany } from "@/components/services/company.service";
import { getLRs, type LRRecord } from "@/components/services/lr.service";
import { getPods, type PodRecord } from "@/components/services/pod.service";
import { computeBillingLine, type WeightBasis } from "@/lib/calculations/billingCalculations";
import { lrSearchNumbers, matchesLrSearch, matchesPodFilter, type PodFilter } from "@/lib/billLrFilter";
import { amountInWords } from "@/lib/numberToWords";
import { formatNextDocumentNumber } from "@/lib/permissions";
import { validateBill, type Bill } from "./billing.schema";
import type { BillLineInput } from "@/components/services/billing.service";
import BillChargesEditor from "./BillChargesEditor";
import BillLrFilterBar from "./BillLrFilterBar";
import { chargesTotal, newChargeDraft, readChargeDrafts, type BillCharge, type BillChargeDraft } from "./billCharges";
import BillOptionsStep, { WEIGHT_BASIS_LABEL } from "./BillOptionsStep";
import BillRateFields from "./BillRateFields";
import RateCheckDialog, { type RateWarning } from "./RateCheckDialog";
import { EMPTY_RATE_DRAFT, financialsMismatch, financialsRate, rateText, readRateDraft, type BillRate, type BillRateDraft } from "./billRates";

interface BillDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  loading?: boolean;
  /** `values.billNumber` is left empty — the caller generates it from
   * Company Master's Invoice numbering settings, exactly like LR Number
   * is generated in LRListPage.tsx, only after this dialog's data is valid. */
  onSubmit: (values: Bill, lines: BillLineInput[], charges: BillCharge[]) => void | Promise<void>;
}

interface SelectableRow {
  lr: LRRecord;
  /** What is typed for this LR (its own rate, else the bill's common one). */
  draft: BillRateDraft;
  /** The typed rate; null while it is blank or wrong. */
  typed: BillRate | null;
  rateError: string | null;
  weight: number;
  rate: number;
  freight: number;
  ready: boolean;
  hasPod: boolean;
}

function formatMoney(value: number): string {
  return value.toFixed(2);
}

/**
 * Create-Bill, two screens: first the bill options (BillOptionsStep: which
 * weight to bill on, and the bill rate), then pick a Billing Party (auto-fills PO Number), a Bill
 * Date, then select from the currently unbilled LRs. Weight/Rate/Freight
 * per LR are computed by `billingCalculations.ts` from the rate typed here
 * (+ POD Unloading Weight where applicable). The Financials rate is shown for
 * reference and compared on save, never used or changed (billRates.ts). This
 * dialog never reads or displays any Lorry Hire field.
 */
export default function BillDialog({ open, onOpenChange, loading = false, onSubmit }: BillDialogProps) {
  const [step, setStep] = useState<"options" | "bill">("options");
  const [weightBasis, setWeightBasis] = useState<WeightBasis | null>(null);
  const [commonRate, setCommonRate] = useState<BillRateDraft>(EMPTY_RATE_DRAFT);
  /** Rates typed for single LRs, by LR id. */
  const [ownRates, setOwnRates] = useState<Record<string, BillRateDraft>>({});
  /** Set while asking about rates that differ from Financials. */
  const [pendingSave, setPendingSave] = useState<{ open: boolean; warnings: RateWarning[]; save: () => void } | null>(null);
  const [addCharges, setAddCharges] = useState(false);
  const [chargeDrafts, setChargeDrafts] = useState<BillChargeDraft[]>([]);

  const [billingParty, setBillingParty] = useState<BillingPartyRecord | null>(null);
  const [poNumber, setPoNumber] = useState("");
  const [billDate, setBillDate] = useState("");

  const [lrs, setLrs] = useState<LRRecord[]>([]);
  const [pods, setPods] = useState<PodRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  // `lrs.id` is `uuid` live (not `bigint`), so selected LR ids are strings.
  const [selectedLrIds, setSelectedLrIds] = useState<Set<string>>(new Set());

  /** Only what the LR list shows; ticked LRs stay on the bill when hidden. */
  const [lrSearch, setLrSearch] = useState("");
  const [podFilter, setPodFilter] = useState<PodFilter>("all");

  const [formError, setFormError] = useState<string | null>(null);
  const [nextBillNumberPreview, setNextBillNumberPreview] = useState("");

  useEffect(() => {
    if (!open) return;

    setStep("options");
    setWeightBasis(null);
    setCommonRate(EMPTY_RATE_DRAFT);
    setOwnRates({});
    setPendingSave(null);
    setAddCharges(false);
    setChargeDrafts([]);
    setBillingParty(null);
    setPoNumber("");
    setBillDate("");
    setSelectedLrIds(new Set());
    setLrSearch("");
    setPodFilter("all");
    setFormError(null);
    setNextBillNumberPreview("");

    let cancelled = false;
    setDataLoading(true);

    Promise.all([getLRs(), getPods(), getCompany()])
      .then(([lrData, podData, company]) => {
        if (cancelled) return;
        setLrs(lrData);
        setPods(podData);
        if (company) {
          // Preview only — does not allocate / increment the running number.
          setNextBillNumberPreview(
            formatNextDocumentNumber(
              company.invoicePrefix,
              company.invoicePrefixLength,
              company.invoiceRunningNumber
            )
          );
        }
      })
      .catch((error) => {
        console.error(error);
      })
      .finally(() => {
        if (!cancelled) setDataLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  /** Every currently-unbilled LR of the selected Billing Party (all of them
   * until one is selected), with its billable Weight/Rate/Freight
   * (or `ready: false` when billing on unloading weight and there is no POD yet).
   * Older LRs have no `billingPartyId`, so they match on the exact name. */
  const selectableRows: SelectableRow[] = useMemo(() => {
    const partyName = billingParty?.name.trim().toUpperCase() ?? "";
    return lrs
      .filter((lr) => lr.status !== "Billed")
      .filter((lr) =>
        !billingParty ||
        (lr.billingPartyId != null
          ? lr.billingPartyId === billingParty.id
          : (lr.customer ?? "").trim().toUpperCase() === partyName)
      )
      .map((lr) => {
        const pod = pods.find((record) => record.lrNumber === lr.lrNumber);
        const draft = ownRates[String(lr.id)] ?? commonRate;
        const { rate: typed, error: rateError } = readRateDraft(draft);
        // No rate yet: only the weight is known, and the freight stays 0.
        const billed = typed ?? { billRateType: "Per Ton (Loading)" as const, billRate: 0, guaranteedWeight: 0 };
        const line = computeBillingLine({ ...lr, ...billed }, pod, weightBasis ?? undefined);
        return { lr, draft, typed, rateError, hasPod: Boolean(pod), ...line };
      });
  }, [lrs, pods, billingParty, weightBasis, commonRate, ownRates]);

  const selectedRows = useMemo(
    () => selectableRows.filter((row) => row.ready && selectedLrIds.has(String(row.lr.id))),
    [selectableRows, selectedLrIds]
  );

  const shownRows = useMemo(() => {
    const numbers = lrSearchNumbers(lrSearch);
    return selectableRows.filter(
      (row) => matchesPodFilter(podFilter, row.hasPod) && matchesLrSearch(numbers, row.lr.lrNumber)
    );
  }, [selectableRows, lrSearch, podFilter]);

  const filtering = podFilter !== "all" || lrSearchNumbers(lrSearch).length > 0;
  const hiddenTicked = filtering ? selectedRows.filter((row) => !shownRows.includes(row)).length : 0;

  function showAllLrs() {
    setLrSearch("");
    setPodFilter("all");
  }

  const totals = useMemo(() => {
    const totalWeight = selectedRows.reduce((sum, row) => sum + row.weight, 0);
    const totalFreight = selectedRows.reduce((sum, row) => sum + row.freight, 0);
    const totalCharges = addCharges ? chargesTotal(chargeDrafts) : 0;
    return { totalWeight, totalFreight, totalCharges, grandTotal: totalFreight + totalCharges };
  }, [selectedRows, addCharges, chargeDrafts]);

  function handleBillingPartySelect(record: BillingPartyRecord) {
    setBillingParty(record);
    setPoNumber(record.poNumber);
    // LRs ticked for another party are no longer listed; never bill them.
    if (record.id !== billingParty?.id) setSelectedLrIds(new Set());
  }

  function toggleRow(row: SelectableRow) {
    if (!row.ready) return;

    // `row.lr.id` is declared `number` in `LRRecord` (a pre-existing,
    // unrelated mismatch in lr.service.ts) but is actually the `uuid`
    // string `lrs.id` at runtime — `String(...)` is a no-op on that real
    // value, just a type-safe way to key this Billing-local `Set<string>`.
    const id = String(row.lr.id);

    setSelectedLrIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function handleRateChange(row: SelectableRow, draft: BillRateDraft) {
    setOwnRates((current) => ({ ...current, [String(row.lr.id)]: draft }));
  }

  function handleSave() {
    const lrIds = selectedRows.map((row) => String(row.lr.id));

    const values: Bill = {
      billNumber: "",
      billDate,
      billingPartyId: billingParty?.id ?? 0,
      poNumber,
      // A guaranteed weight is neither, so such a bill keeps the plain heading.
      weightBasis: selectedRows.some((row) => row.typed?.billRateType === "Guaranteed Weight") ? null : weightBasis,
      lrIds,
    };

    const fieldErrors = validateBill(values);

    if (Object.keys(fieldErrors).length > 0) {
      setFormError(Object.values(fieldErrors)[0] ?? "Please fix the highlighted fields.");
      return;
    }

    const unrated = selectedRows.find((row) => !row.typed);
    if (unrated) {
      setFormError(`${unrated.lr.lrNumber}: ${unrated.rateError}`);
      return;
    }

    const { charges, error: chargesError } = readChargeDrafts(addCharges ? chargeDrafts : [], lrIds);
    if (chargesError) {
      setFormError(chargesError);
      return;
    }

    setFormError(null);

    const lines: BillLineInput[] = selectedRows.map((row) => ({
      lrId: String(row.lr.id),
      weight: row.weight,
      rate: row.rate,
      freight: row.freight,
    }));

    const warnings = selectedRows.flatMap((row) => {
      const text = row.typed && financialsMismatch(row.lr, row.typed);
      return text ? [{ lrNumber: row.lr.lrNumber, text }] : [];
    });
    if (warnings.length > 0) {
      setPendingSave({ open: true, warnings, save: () => onSubmit(values, lines, charges) });
      return;
    }

    onSubmit(values, lines, charges);
  }

  function handleCancel() {
    onOpenChange(false);
  }

  const columns: DataTableColumn<SelectableRow>[] = [
    {
      key: "select",
      header: "",
      width: "36px",
      render: (row) => (
        <input
          type="checkbox"
          className="h-4 w-4 accent-primary disabled:cursor-not-allowed disabled:opacity-40"
          checked={selectedLrIds.has(String(row.lr.id))}
          disabled={!row.ready}
          onChange={() => toggleRow(row)}
        />
      ),
    },
    { key: "lrNumber", header: "LR No.", render: (row) => row.lr.lrNumber },
    { key: "lrDate", header: "LR Date", render: (row) => row.lr.lrDate },
    // Every row is the chosen party's, so its name only takes space once it is chosen.
    ...(billingParty
      ? []
      : [{ key: "billingParty", header: "Billing Party", render: (row: SelectableRow) => row.lr.customer || "—" }]),
    { key: "consignee", header: "Consignee", render: (row) => row.lr.consignee },
    {
      key: "route",
      header: "Route",
      render: (row) => `${row.lr.from || "—"} → ${row.lr.to || "—"}`,
    },
    { key: "vehicleNumber", header: "Vehicle", render: (row) => row.lr.vehicleNumber },
    {
      key: "financialsRate",
      mobile: "summary",
      header: "Financials Rate",
      render: (row) => {
        const saved = financialsRate(row.lr);
        return saved ? rateText(saved) : <span className="text-muted-foreground">Not added yet</span>;
      },
    },
    {
      key: "weight",
      mobile: "summary",
      header: weightBasis ? WEIGHT_BASIS_LABEL[weightBasis] : "Weight",
      align: "right",
      render: (row) => (row.ready ? row.weight.toFixed(2) : "—"),
    },
    {
      key: "rate",
      mobile: "summary",
      header: "Bill Rate",
      align: "right",
      // Typed only for the ticked LRs; the others show what they would get.
      render: (row) =>
        row.ready && selectedLrIds.has(String(row.lr.id)) ? (
          <BillRateFields
            compact
            name={row.lr.lrNumber}
            value={row.draft}
            onChange={(draft) => handleRateChange(row, draft)}
            disabled={loading}
          />
        ) : row.typed ? rateText(row.typed) : "—",
    },
    {
      key: "freight",
      mobile: "summary",
      header: "Freight",
      align: "right",
      render: (row) =>
        row.ready ? (
          row.typed ? formatMoney(row.freight) : "—"
        ) : (
          <span className="text-xs font-medium text-warning">Pending POD</span>
        ),
    },
  ];

  if (step === "options") {
    return (
      <BillOptionsStep
        open={open}
        onOpenChange={onOpenChange}
        weightBasis={weightBasis}
        onWeightBasisChange={setWeightBasis}
        rate={commonRate}
        onRateChange={setCommonRate}
        addCharges={addCharges}
        onAddChargesChange={(value) => {
          setAddCharges(value);
          if (value && chargeDrafts.length === 0) setChargeDrafts([newChargeDraft()]);
        }}
        onNext={() => setStep("bill")}
      />
    );
  }

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title="Create Bill"
        description="Select a Billing Party, a Bill Date, and the unbilled LRs to include."
        size="fullscreen"
        loading={loading}
        loadingText="Saving Bill..."
        footer={
          <>
            <Button
              variant="outline"
              onClick={handleCancel}
              disabled={loading}
            >
              Cancel
            </Button>

            <Button
              variant="outline"
              onClick={() => setStep("options")}
              disabled={loading}
            >
              Back
            </Button>

            <Button
              onClick={handleSave}
              disabled={loading}
            >
              {loading ? "Saving..." : "Save Bill"}
            </Button>
          </>
        }
      >
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-5 rounded-xl border bg-card p-6 shadow-sm md:grid-cols-2 xl:grid-cols-4">
            <FormField
              label="Billing Party"
              htmlFor="bill-billing-party"
              required
            >
              <BillingPartySearchBox
                id="bill-billing-party"
                value={billingParty?.name ?? ""}
                onSelect={handleBillingPartySelect}
              />
            </FormField>

            <FormField
              label="PO Number"
              htmlFor="bill-po-number"
              hint="Auto-filled from the Billing Party Master; you can override it for this bill."
            >
              <Input
                id="bill-po-number"
                placeholder="PO Number"
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
              />
            </FormField>

            <FormField
              label="Next Bill Number"
              htmlFor="bill-number"
              hint="Preview from Company Master Document Settings — allocated on save."
            >
              <Input
                id="bill-number"
                readOnly
                placeholder="Auto-generated on save"
                value={nextBillNumberPreview}
              />
            </FormField>

            <FormDatePicker
              label="Bill Date"
              id="bill-date"
              required
              value={billDate}
              onChange={setBillDate}
            />
          </div>

          <div className="space-y-3">
            <h3 className="text-base font-medium">
              {billingParty ? `Unbilled LRs of ${billingParty.name}` : "Unbilled LRs"}
            </h3>

            {weightBasis === "unloading" && (
              <p className="text-sm text-muted-foreground">
                LRs marked &ldquo;Pending POD&rdquo; have no unloading weight yet. Enter the POD first to bill them.
              </p>
            )}

            <BillLrFilterBar
              search={lrSearch}
              onSearchChange={setLrSearch}
              podFilter={podFilter}
              onPodFilterChange={setPodFilter}
              total={selectableRows.length}
              withPod={selectableRows.filter((row) => row.hasPod).length}
            />

            {filtering && !dataLoading && (
              <p role="status" className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                Showing {shownRows.length} of {selectableRows.length} LRs.
                {hiddenTicked > 0 && (
                  <span className="font-medium text-foreground">
                    {hiddenTicked} ticked {hiddenTicked === 1 ? "LR is" : "LRs are"} hidden but still on this bill.
                  </span>
                )}
                <Button type="button" variant="link" className="h-auto p-0" onClick={showAllLrs}>
                  Show all
                </Button>
              </p>
            )}

            <DataTable
              columns={columns}
              data={shownRows}
              rowKey={(row) => row.lr.id}
              loading={dataLoading}
              emptyTitle={filtering && selectableRows.length > 0 ? "No LR found" : "No unbilled LRs"}
              emptyDescription={filtering && selectableRows.length > 0
                ? "No unbilled LR in this list matches the search or POD filter."
                : billingParty
                  ? "Every LR of this billing party has already been billed."
                  : "Every LR has already been billed."}
              maxHeight="360px"
            />
          </div>

          {addCharges && (
            <BillChargesEditor
              drafts={chargeDrafts}
              onChange={setChargeDrafts}
              lrs={selectedRows.map((row) => ({ id: String(row.lr.id), lrNumber: row.lr.lrNumber }))}
              disabled={loading}
            />
          )}

          <div className={`grid grid-cols-1 gap-4 rounded-xl border bg-card p-6 shadow-sm sm:grid-cols-2 ${addCharges ? "xl:grid-cols-5" : "xl:grid-cols-4"}`}>
            <div>
              <p className="text-xs text-muted-foreground">Number of LRs</p>
              <p className="text-lg font-semibold">{selectedRows.length}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total {weightBasis ? WEIGHT_BASIS_LABEL[weightBasis] : "Weight"}</p>
              <p className="text-lg font-semibold">{totals.totalWeight.toFixed(2)} MT</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Freight</p>
              <p className="text-lg font-semibold">₹ {formatMoney(totals.totalFreight)}</p>
            </div>
            {addCharges && (
              <div>
                <p className="text-xs text-muted-foreground">Extra Charges</p>
                <p className="text-lg font-semibold">₹ {formatMoney(totals.totalCharges)}</p>
              </div>
            )}
            <div>
              <p className="text-xs text-muted-foreground">Grand Total</p>
              <p className="text-lg font-semibold">₹ {formatMoney(totals.grandTotal)}</p>
            </div>
            {selectedRows.length > 0 && (
              <p className="text-xs text-muted-foreground sm:col-span-2 xl:col-span-full">
                {amountInWords(totals.grandTotal)}
              </p>
            )}
          </div>

          {formError && (
            <p className="text-sm font-medium text-destructive">{formError}</p>
          )}
        </div>
      </FormDialog>

      <RateCheckDialog
        open={pendingSave?.open ?? false}
        warnings={pendingSave?.warnings ?? []}
        onCancel={() => setPendingSave((current) => current && { ...current, open: false })}
        onProceed={() => {
          setPendingSave((current) => current && { ...current, open: false });
          pendingSave?.save();
        }}
      />
    </>
  );
}
