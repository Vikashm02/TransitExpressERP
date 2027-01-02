"use client";

import { useEffect, useMemo, useState } from "react";

import FormDialog from "@/components/ui/FormDialog";
import FormField from "@/components/ui/FormField";
import FormDatePicker from "@/components/ui/FormDatePicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BillingPartySearchBox } from "@/components/lookup/searchBoxes";
import type { BillingPartyRecord } from "@/components/services/billingParty.service";
import { getCompany } from "@/components/services/company.service";
import { getLRs, type LRRecord } from "@/components/services/lr.service";
import { getPods, type PodRecord } from "@/components/services/pod.service";
import type { WeightBasis } from "@/lib/calculations/billingCalculations";
import { amountInWords } from "@/lib/numberToWords";
import { formatNextDocumentNumber } from "@/lib/permissions";
import { validateBill, type Bill } from "./billing.schema";
import type { BillLineInput } from "@/components/services/billing.service";
import BillChargesEditor from "./BillChargesEditor";
import { chargesTotal, newChargeDraft, readChargeDrafts, type BillCharge, type BillChargeDraft } from "./billCharges";
import BillOptionsStep, { WEIGHT_BASIS_LABEL } from "./BillOptionsStep";
import RateCheckDialog, { type RateWarning } from "./RateCheckDialog";
import { EMPTY_RATE_DRAFT, type BillRateDraft } from "./billRates";
import UnbilledLrList from "./UnbilledLrList";
import { billLinesOf, missingRate, rateWarningsOf, useUnbilledLrs } from "./useUnbilledLrs";

interface BillDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  loading?: boolean;
  /** `values.billNumber` is left empty — the caller generates it from
   * Company Master's Invoice numbering settings, exactly like LR Number
   * is generated in LRListPage.tsx, only after this dialog's data is valid. */
  onSubmit: (values: Bill, lines: BillLineInput[], charges: BillCharge[]) => void | Promise<void>;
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
  const list = useUnbilledLrs({ lrs, pods, party: billingParty, weightBasis, commonRate });
  const { selectedRows } = list;

  const [formError, setFormError] = useState<string | null>(null);
  const [nextBillNumberPreview, setNextBillNumberPreview] = useState("");

  useEffect(() => {
    if (!open) return;

    setStep("options");
    setWeightBasis(null);
    setCommonRate(EMPTY_RATE_DRAFT);
    list.reset();
    setPendingSave(null);
    setAddCharges(false);
    setChargeDrafts([]);
    setBillingParty(null);
    setPoNumber("");
    setBillDate("");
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- starts afresh only on opening
  }, [open]);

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
    if (record.id !== billingParty?.id) list.clearTicks();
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

    const rateProblem = missingRate(selectedRows);
    if (rateProblem) {
      setFormError(rateProblem);
      return;
    }

    const { charges, error: chargesError } = readChargeDrafts(addCharges ? chargeDrafts : [], lrIds);
    if (chargesError) {
      setFormError(chargesError);
      return;
    }

    setFormError(null);

    const lines = billLinesOf(selectedRows);
    const warnings = rateWarningsOf(selectedRows);
    if (warnings.length > 0) {
      setPendingSave({ open: true, warnings, save: () => onSubmit(values, lines, charges) });
      return;
    }

    onSubmit(values, lines, charges);
  }

  function handleCancel() {
    onOpenChange(false);
  }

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

            <UnbilledLrList
              list={list}
              weightBasis={weightBasis}
              hasParty={billingParty !== null}
              loading={dataLoading}
              disabled={loading}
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
