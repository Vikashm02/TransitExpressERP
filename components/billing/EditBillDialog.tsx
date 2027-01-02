"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";

import FormDialog from "@/components/ui/FormDialog";
import FormField from "@/components/ui/FormField";
import FormDatePicker from "@/components/ui/FormDatePicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import DataTable, { type DataTableColumn } from "@/components/common/DataTable";
import { amountInWords } from "@/lib/numberToWords";
import { useAuth } from "@/lib/auth/AuthProvider";
import { STAFF_EDIT_WINDOW_EXPIRED_MESSAGE, isWithinEditWindow } from "@/lib/editWindow";
import BillChargesEditor from "./BillChargesEditor";
import { chargesTotal, newChargeDraft, readChargeDrafts, type BillCharge, type BillChargeDraft } from "./billCharges";
import { WEIGHT_BASIS_LABEL, WeightBasisChoice } from "./BillOptionsStep";
import BillRateFields from "./BillRateFields";
import { EMPTY_RATE_DRAFT, isBlankRateDraft, readRateDraft, type BillRateDraft } from "./billRates";
import RateCheckDialog, { type RateWarning } from "./RateCheckDialog";
import UnbilledLrList from "./UnbilledLrList";
import { billLinesOf, missingRate, rateWarningsOf, useUnbilledLrs } from "./useUnbilledLrs";
import { getLRs, type LRRecord } from "@/components/services/lr.service";
import { getPods, type PodRecord } from "@/components/services/pod.service";
import { weightBasisOfLines, type WeightBasis } from "@/lib/calculations/billingCalculations";
import {
  addLrsToBill,
  getBill,
  getBilledLrIds,
  saveBillCharges,
  updateBill,
  type BillDetail,
  type BillLineRecord,
  type BillRecord,
} from "@/components/services/billing.service";

interface EditBillDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bill: BillRecord | null;
  onSaved: () => void | Promise<void>;
}

function money(value: number): string {
  return value.toFixed(2);
}

/** What the "add more LRs" list needs; loaded together with the bill. */
interface AddLrData {
  lrs: LRRecord[];
  pods: PodRecord[];
  billedLrIds: Set<string>;
}

const NO_LRS: AddLrData = { lrs: [], pods: [], billedLrIds: new Set() };

/**
 * Edit Bill: the Bill Date, PO Number and extra charges can be changed, and
 * more unbilled LRs of the same Billing Party can be added (migration 143).
 * Bill Number, Billing Party, and every LR already on the bill
 * (weight/rate/freight) are shown read-only and never recalculated or removed.
 */
export default function EditBillDialog({ open, onOpenChange, bill, onSaved }: EditBillDialogProps) {
  const { isAdmin } = useAuth();
  const [detail, setDetail] = useState<BillDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [billDate, setBillDate] = useState("");
  const [poNumber, setPoNumber] = useState("");
  const [chargeDrafts, setChargeDrafts] = useState<BillChargeDraft[]>([]);
  const [saving, setSaving] = useState(false);

  const [addData, setAddData] = useState<AddLrData | null>(null);
  const [addDataFailed, setAddDataFailed] = useState(false);
  const [pickedBasis, setPickedBasis] = useState<WeightBasis | null>(null);
  const [addRate, setAddRate] = useState<BillRateDraft>(EMPTY_RATE_DRAFT);
  /** Set while asking about rates that differ from Financials. */
  const [pendingSave, setPendingSave] = useState<{ open: boolean; warnings: RateWarning[]; charges: BillCharge[] } | null>(null);

  const { lrs, pods, billedLrIds } = addData ?? NO_LRS;
  // New LRs follow the weight the bill already uses. Older bills did not record
  // it, so it is told from their lines, and asked when that is not certain.
  const recordedBasis = detail?.bill.weightBasis ?? null;
  const likelyBasis = useMemo(() => {
    const unloading = new Map(pods.map((pod) => [pod.lrNumber, pod.unloadingWeight]));
    return weightBasisOfLines((detail?.lines ?? []).map((line) => ({
      weight: line.weight,
      loadingWeight: line.lr?.loadingWeight,
      unloadingWeight: line.lr ? unloading.get(line.lr.lrNumber) : undefined,
    })));
  }, [detail, pods]);
  const weightBasis = recordedBasis ?? pickedBasis ?? likelyBasis;

  const partyId = bill?.billingPartyId ?? 0;
  const partyName = bill?.billingPartyName ?? "";
  const party = useMemo(() => ({ id: partyId, name: partyName }), [partyId, partyName]);
  const list = useUnbilledLrs({ lrs, pods, party, weightBasis, commonRate: addRate, billedLrIds });
  const added = list.selectedRows;

  useEffect(() => {
    if (!open || !bill) return;

    setBillDate(bill.billDate);
    setPoNumber(bill.poNumber);
    setDetail(null);
    setChargeDrafts([]);
    setAddData(null);
    setAddDataFailed(false);
    setPickedBasis(null);
    setAddRate(EMPTY_RATE_DRAFT);
    setPendingSave(null);
    list.reset();

    let cancelled = false;
    setLoadingDetail(true);

    getBill(bill.id)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        setChargeDrafts(data.charges.map((charge) => newChargeDraft(charge)));
      })
      .catch((error) => {
        console.error(error);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    Promise.all([getLRs(), getPods(), getBilledLrIds()])
      .then(([lrData, podData, billed]) => {
        if (!cancelled) setAddData({ lrs: lrData, pods: podData, billedLrIds: billed });
      })
      .catch((error) => {
        console.error(error);
        if (!cancelled) setAddDataFailed(true);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- starts afresh only for another bill
  }, [open, bill]);

  function handleSave() {
    if (!bill || !billDate.trim()) {
      toast.error("Bill date is required.");
      return;
    }
    // Stale-dialog guard: staff cannot keep an old Edit dialog open
    // past the 48-hour window. Database RLS remains authoritative.
    if (!isAdmin && !isWithinEditWindow(bill)) {
      toast.error(STAFF_EDIT_WINDOW_EXPIRED_MESSAGE);
      return;
    }

    const rateProblem = missingRate(added);
    if (rateProblem) {
      toast.error(rateProblem);
      return;
    }

    const { charges, error: chargesError } = readChargeDrafts(chargeDrafts, billLrs.map((lr) => lr.id));
    if (chargesError) {
      toast.error(chargesError);
      return;
    }

    const warnings = rateWarningsOf(added);
    if (warnings.length > 0) {
      setPendingSave({ open: true, warnings, charges });
      return;
    }
    void save(charges);
  }

  async function save(charges: BillCharge[]) {
    if (!bill) return;
    // Only when the bill was fully loaded, so charges can never be wiped by accident.
    const chargesChanged = detail !== null && JSON.stringify(charges) !== JSON.stringify(detail.charges);

    try {
      setSaving(true);
      if (added.length > 0) {
        const lines = billLinesOf(added).map((line, index) => ({
          ...line,
          guaranteed: added[index].typed?.billRateType === "Guaranteed Weight",
        }));
        await addLrsToBill(bill.id, { billDate, poNumber }, lines, chargesChanged ? charges : null);
      } else {
        if (chargesChanged) await saveBillCharges(bill.id, charges);
        await updateBill(bill.id, { billDate, poNumber });
      }
      toast.success(
        added.length > 0
          ? `Bill ${bill.billNumber}: ${added.length} ${added.length === 1 ? "LR" : "LRs"} added.`
          : `Bill ${bill.billNumber} updated successfully.`
      );
      onOpenChange(false);
      await onSaved();
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Unable to update bill."));
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    onOpenChange(false);
  }

  const billLrs = [
    ...(detail?.lines ?? []).map((line) => ({ id: line.lrId, lrNumber: line.lr?.lrNumber ?? "LR" })),
    ...added.map((row) => ({ id: String(row.lr.id), lrNumber: row.lr.lrNumber })),
  ];

  const saved = detail?.bill ?? bill;
  const savedFreight = saved?.totalFreight ?? 0;
  const savedTotal = saved?.grandTotal ?? 0;
  const totalWeight = (saved?.totalWeight ?? 0) + added.reduce((sum, row) => sum + row.weight, 0);
  const totalFreight = savedFreight + added.reduce((sum, row) => sum + row.freight, 0);
  // Until the bill has loaded, show what is saved.
  const extraCharges = detail ? chargesTotal(chargeDrafts) : savedTotal - savedFreight;
  const grandTotal = totalFreight + extraCharges;
  const addRateError = isBlankRateDraft(addRate) ? null : readRateDraft(addRate).error;
  /** What is saved now, under a number that the added LRs change. */
  const before = (text: string) => added.length > 0 && <p className="text-xs text-muted-foreground">Before: {text}</p>;

  const columns: DataTableColumn<BillLineRecord>[] = [
    { key: "lrNumber", header: "LR No.", render: (row) => row.lr?.lrNumber ?? "" },
    { key: "consignee", header: "Consignee", render: (row) => row.lr?.consignee ?? "" },
    { key: "weight", header: "Weight", align: "right", render: (row) => row.weight.toFixed(2) },
    { key: "rate", header: "Rate", align: "right", render: (row) => money(row.rate) },
    { key: "freight", header: "Freight", align: "right", render: (row) => money(row.freight) },
  ];

  return (
    <>
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Edit Bill"
      description="Change the Bill Date, PO Number or extra charges, or add more unbilled LRs of this billing party. LRs already on the bill do not change."
      size="fullscreen"
      loading={saving}
      loadingText="Saving Bill..."
      footer={
        <>
          <Button
            variant="outline"
            onClick={handleCancel}
            disabled={saving}
          >
            Cancel
          </Button>

          <Button
            onClick={handleSave}
            disabled={saving || !bill}
          >
            {saving ? "Saving..." : "Save Changes"}
          </Button>
        </>
      }
    >
      {bill && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-5 rounded-xl border bg-card p-6 shadow-sm md:grid-cols-2 xl:grid-cols-4">
            <FormField
              label="Bill Number"
              htmlFor="edit-bill-number"
              hint="Frozen — never changes after generation."
            >
              <Input
                id="edit-bill-number"
                readOnly
                value={bill.billNumber}
              />
            </FormField>

            <FormField
              label="Billing Party"
              htmlFor="edit-bill-party"
              hint="Frozen — cannot be reassigned after generation."
            >
              <Input
                id="edit-bill-party"
                readOnly
                value={bill.billingPartyName}
              />
            </FormField>

            <FormField
              label="PO Number"
              htmlFor="edit-bill-po-number"
            >
              <Input
                id="edit-bill-po-number"
                placeholder="PO Number"
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
              />
            </FormField>

            <FormDatePicker
              label="Bill Date"
              id="edit-bill-date"
              required
              value={billDate}
              onChange={setBillDate}
            />
          </div>

          <div className="space-y-3">
            <h3 className="text-base font-medium">LRs already on this bill</h3>

            <DataTable
              columns={columns}
              data={detail?.lines ?? []}
              rowKey={(row) => row.id}
              loading={loadingDetail}
              emptyTitle="No LR lines"
              maxHeight="280px"
            />
          </div>

          <div className="space-y-4">
            <h3 className="text-base font-medium">Add more LRs of {bill.billingPartyName}</h3>

            {addDataFailed ? (
              <p className="text-sm font-medium text-destructive">
                The unbilled LRs could not be loaded. Close this bill and open Edit again to add LRs.
              </p>
            ) : (
              <>
                {detail && addData && (
                  <div className="grid grid-cols-1 gap-5 rounded-xl border bg-card p-4 shadow-sm sm:p-6 xl:grid-cols-2">
                    <div>
                      <p className="mb-2 text-sm font-medium">Weight for the new LRs</p>
                      {recordedBasis ? (
                        <p className="text-sm text-muted-foreground">
                          {WEIGHT_BASIS_LABEL[recordedBasis]}, same as the rest of this bill.
                        </p>
                      ) : (
                        <>
                          <WeightBasisChoice name="edit-bill-weight-basis" value={weightBasis} onChange={setPickedBasis} />
                          {(likelyBasis || !weightBasis) && (
                            <p className="mt-2 text-sm text-muted-foreground">
                              {likelyBasis
                                ? `The LRs already on this bill are on ${WEIGHT_BASIS_LABEL[likelyBasis]}.`
                                : "Choose the weight first, then tick the LRs below."}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                    <div>
                      <p className="mb-2 text-sm font-medium">Bill rate for the new LRs</p>
                      <BillRateFields name="New LRs" value={addRate} onChange={setAddRate} disabled={saving} />
                      <p className={`mt-2 text-sm ${addRateError ? "font-medium text-destructive" : "text-muted-foreground"}`}>
                        {addRateError ?? "Used for every LR you tick. You can change it for any LR in the list."}
                      </p>
                    </div>
                  </div>
                )}

                <UnbilledLrList
                  list={list}
                  weightBasis={weightBasis}
                  hasParty
                  loading={loadingDetail || !addData}
                  disabled={saving}
                />
              </>
            )}
          </div>

          {detail && (
            <BillChargesEditor
              drafts={chargeDrafts}
              onChange={setChargeDrafts}
              lrs={billLrs}
              disabled={saving}
            />
          )}

          <div className="grid grid-cols-1 gap-4 rounded-xl border bg-card p-6 shadow-sm sm:grid-cols-2 xl:grid-cols-5">
            <div>
              <p className="text-xs text-muted-foreground">Number of LRs</p>
              <p className="text-lg font-semibold">{(saved?.lrCount ?? 0) + added.length}</p>
              {before(String(saved?.lrCount ?? 0))}
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Weight</p>
              <p className="text-lg font-semibold">{totalWeight.toFixed(2)} MT</p>
              {before(`${(saved?.totalWeight ?? 0).toFixed(2)} MT`)}
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Freight</p>
              <p className="text-lg font-semibold">₹ {money(totalFreight)}</p>
              {before(`₹ ${money(savedFreight)}`)}
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Extra Charges</p>
              <p className="text-lg font-semibold">₹ {money(extraCharges)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Grand Total</p>
              <p className="text-lg font-semibold">₹ {money(grandTotal)}</p>
              {before(`₹ ${money(savedTotal)}`)}
            </div>

            <p className="text-xs text-muted-foreground sm:col-span-2 xl:col-span-full">
              {amountInWords(grandTotal)}
            </p>
          </div>
        </div>
      )}
    </FormDialog>

    <RateCheckDialog
      open={pendingSave?.open ?? false}
      warnings={pendingSave?.warnings ?? []}
      onCancel={() => setPendingSave((current) => current && { ...current, open: false })}
      onProceed={() => {
        setPendingSave((current) => current && { ...current, open: false });
        if (pendingSave) void save(pendingSave.charges);
      }}
    />
    </>
  );
}
