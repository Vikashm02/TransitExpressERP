"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";

import FormDialog from "@/components/ui/FormDialog";
import FormField from "@/components/ui/FormField";
import FormSelect from "@/components/ui/FormSelect";
import FormDatePicker from "@/components/ui/FormDatePicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  BANK_SLIP_ACCEPT,
  bankSlipFileProblem,
  payLrBalances,
  payPendingAdvances,
  uploadPaymentBankSlip,
  type PaymentReceipt,
} from "@/components/services/lorryExpense.service";
import { pendingAdvances } from "@/lib/calculations/lorrySettlement";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";
import type { LorryExpenseListRow } from "./LorryExpenseTable";
import PaymentHistoryList from "./PaymentHistoryList";

export type PayMode = "advance" | "balance";

interface PayAdvancesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "advance" = pending (undated) advances; "balance" = POD-done LRs with balance payable. */
  mode?: PayMode;
  rows: LorryExpenseListRow[];
  /** Credit already used per beneficiary (upper-cased name), from earlier receipts. */
  creditUsedByBeneficiary?: Map<string, number>;
  /** Beneficiary to start with (e.g. the list's beneficiary filter). */
  initialBeneficiary?: string;
  onPaid: (receipt: PaymentReceipt) => void | Promise<void>;
  /** Opens an earlier receipt's JPG again (Payment history → Share). */
  onShareReceipt?: (receipt: PaymentReceipt, autoEmail?: boolean) => void;
  /** Changes when a receipt window closes, so the history shows fresh mail status. */
  historyRefreshKey?: number;
}

const NO_BENEFICIARY = "__none__";
const ALL_BENEFICIARIES = "__all__";
const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const key = (name: string) => name.trim().toUpperCase();
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Local calendar day (YYYY-MM-DD) — same as the list's "Advance entered on" filter. */
function localDay(value: string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

interface PendingLine {
  id: string;
  expenseId: number;
  /** Advance slot (advance mode only). */
  slot: 1 | 2;
  amount: number;
  lrNumber: string;
  lrDate: string;
  vehicleNumber: string;
  enteredOn: string;
  label: string;
}

interface Group {
  label: string;
  lines: PendingLine[];
  /** Earlier overpayment not yet used (POD-done LRs where more was paid than the final amount). */
  credit: number;
}

/**
 * Pay pending advances (mode "advance") or balances (mode "balance") of one
 * beneficiary at once. The user picks the payment date and types the amount
 * paid; it must equal the ticked total minus any credit used. Before a
 * beneficiary is chosen, every pending line is shown. Migrations 130/131.
 */
export default function PayAdvancesDialog({
  open, onOpenChange, mode = "advance", rows, creditUsedByBeneficiary, initialBeneficiary, onPaid, onShareReceipt, historyRefreshKey = 0,
}: PayAdvancesDialogProps) {
  const isBalance = mode === "balance";
  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    const groupFor = (row: LorryExpenseListRow) => {
      const name = row.beneficiaryName?.trim() ?? "";
      const groupKey = name ? key(name) : NO_BENEFICIARY;
      const group = map.get(groupKey) ?? { label: name || "No beneficiary name", lines: [], credit: 0 };
      map.set(groupKey, group);
      return group;
    };
    for (const row of rows) {
      if (row.entryStatus === "draft") continue;
      const base = { expenseId: row.id, lrNumber: row.lrNumber, lrDate: row.lrDate, vehicleNumber: row.vehicleNumber, enteredOn: localDay(row.created_at) };
      // Overpayment credit: POD done, everything paid is more than the final amount.
      if (row.hasPod && row.balancePayable < 0) groupFor(row).credit += -row.balancePayable;
      if (isBalance) {
        if (row.hasPod && row.balancePayable > 0 && !row.balancePaidOn) {
          groupFor(row).lines.push({ ...base, id: `${row.id}-bal`, slot: 1, amount: round2(row.balancePayable), label: "Balance" });
        }
      } else {
        for (const p of pendingAdvances(row)) {
          groupFor(row).lines.push({ ...base, id: `${row.id}-${p.slot}`, slot: p.slot, amount: p.amount, label: `Driver Advance ${p.slot}` });
        }
      }
    }
    for (const [groupKey, group] of map) {
      group.credit = Math.max(0, round2(group.credit - (creditUsedByBeneficiary?.get(groupKey === NO_BENEFICIARY ? "" : groupKey) ?? 0)));
      if (group.lines.length === 0) map.delete(groupKey);
    }
    return map;
  }, [rows, isBalance, creditUsedByBeneficiary]);

  const startKey = initialBeneficiary?.trim() && groups.has(key(initialBeneficiary)) ? key(initialBeneficiary) : "";
  const [beneficiary, setBeneficiary] = useState(startKey);
  const group = groups.get(beneficiary);
  const lines = group?.lines ?? [];
  const [ticked, setTicked] = useState<Set<string>>(() => new Set((groups.get(startKey)?.lines ?? []).map((l) => l.id)));
  const [useCredit, setUseCredit] = useState(true);
  const [paymentDate, setPaymentDate] = useState("");
  const [amountText, setAmountText] = useState("");
  const [saving, setSaving] = useState(false);
  // Payment history view: earlier receipts of this kind, each can be shared again.
  const [showHistory, setShowHistory] = useState(false);
  // Optional bank paid slip, uploaded right after the payment is saved.
  const [bankSlip, setBankSlip] = useState<File | null>(null);
  const [bankSlipError, setBankSlipError] = useState("");

  const selected = lines.filter((l) => ticked.has(l.id));
  const total = round2(selected.reduce((sum, l) => sum + l.amount, 0));
  const creditUsed = useCredit ? Math.min(group?.credit ?? 0, total) : 0;
  const toPay = round2(total - creditUsed);
  const amount = amountText.trim() === "" ? null : Number(amountText.replace(/,/g, ""));
  const mismatch = amount !== null && Math.round(amount * 100) !== Math.round(toPay * 100);
  const noun = isBalance ? "balance" : "advance";

  function chooseBeneficiary(choice: string) {
    const next = choice === ALL_BENEFICIARIES ? "" : choice;
    setBeneficiary(next);
    setTicked(new Set((groups.get(next)?.lines ?? []).map((l) => l.id)));
    setUseCredit(true);
    setAmountText("");
  }

  function toggle(id: string) {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function submit() {
    if (!selected.length || !paymentDate || amount === null) return;
    if (mismatch) {
      toast.error(`Amount paid ${money(amount)} does not match ${money(toPay)} (ticked total ${money(total)}${creditUsed ? ` minus credit ${money(creditUsed)}` : ""}).`);
      return;
    }
    const name = group?.label === "No beneficiary name" ? "" : group?.label ?? "";
    try {
      setSaving(true);
      const receipt = isBalance
        ? await payLrBalances(selected.map((l) => ({ expenseId: l.expenseId, amount: l.amount })), paymentDate, amount, creditUsed, name)
        : await payPendingAdvances(selected.map((l) => ({ expenseId: l.expenseId, slot: l.slot, amount: l.amount })), paymentDate, amount, creditUsed, name);
      toast.success(`${receipt.receiptNo}: ${selected.length} ${noun}${selected.length === 1 ? "" : "s"} paid on ${paymentDate} (${money(receipt.amountPaid)}).`);
      let saved = receipt;
      if (bankSlip) {
        try {
          saved = { ...receipt, bankSlipPath: await uploadPaymentBankSlip(receipt.receiptNo, bankSlip) };
        } catch (slipError) {
          console.error(slipError);
          toast.error(`${receipt.receiptNo} is saved, but the bank slip was not uploaded: ${getUserFacingError(slipError, "upload failed")}. Upload it from Payment history.`, { duration: 10000 });
        }
      }
      onOpenChange(false);
      await onPaid(saved);
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Could not record the payment. Nothing was saved."));
    } finally {
      setSaving(false);
    }
  }

  const options = Array.from(groups.entries())
    .map(([value, g]) => ({ value, label: `${g.label} — ${g.lines.length} pending, ${money(g.lines.reduce((s, l) => s + l.amount, 0))}${g.credit ? ` · credit ${money(g.credit)}` : ""}` }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !saving && onOpenChange(next)}
      title={showHistory
        ? (isBalance ? "Balance payments history" : "Advance payments history")
        : isBalance ? "Pay balance" : "Pay advances"}
      description={showHistory
        ? "Earlier payments with their receipt. Click Share to send a receipt again."
        : isBalance
        ? "Balances of LRs whose POD is created (final hire on the POD weight, minus advances and deductions). Pick the beneficiary, tick what you are paying, choose the payment date and type the amount paid."
        : "Pending advances are advance amounts entered without a date. Pick the beneficiary, tick what you are paying, choose the payment date and type the amount paid. Only the advance dates are filled; nothing else changes."}
      size="xl"
      loading={saving}
      loadingText="Saving payment..."
      footer={
        <>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>{showHistory ? "Close" : "Cancel"}</Button>
          <Button variant="outline" disabled={saving} onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? (isBalance ? "Back to Pay balance" : "Back to Pay advances") : "Payment history"}
          </Button>
          {beneficiary && !showHistory ? (
            <Button disabled={saving || !selected.length || !paymentDate || amount === null || mismatch} onClick={() => void submit()}>
              Mark {selected.length} {noun}{selected.length === 1 ? "" : "s"} paid
            </Button>
          ) : null}
        </>
      }
    >
      {showHistory ? (
        <PaymentHistoryList
          key={historyRefreshKey}
          kind={mode}
          initialSearch={group && group.label !== "No beneficiary name" ? group.label : ""}
          onShare={(r, autoEmail) => onShareReceipt?.(r, autoEmail)}
        />
      ) : groups.size === 0 ? (
        <p className="text-sm text-muted-foreground">
          {isBalance
            ? "There are no balances to pay. A balance shows here once the LR's POD is created and something is still payable."
            : "There are no pending advances. An advance is pending when it has an amount but no date."}
        </p>
      ) : (
        <div className="space-y-4 text-sm">
          <FormSelect
            label="Beneficiary"
            id="pay-adv-beneficiary"
            value={beneficiary || ALL_BENEFICIARIES}
            placeholder="Choose beneficiary"
            onValueChange={chooseBeneficiary}
            options={[{ value: ALL_BENEFICIARIES, label: `All beneficiaries (all pending ${noun}s)` }, ...options]}
          />

          {lines.length > 0 ? (
            <>
              <LineTable lines={lines} ticked={ticked} onToggle={toggle} onTickAll={(on) => setTicked(new Set(on ? lines.map((l) => l.id) : []))} />

              {group && group.credit > 0 ? (
                <label className="flex items-start gap-2 rounded-lg border border-emerald-300/60 bg-emerald-50/50 px-3 py-2 dark:bg-emerald-500/10">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={useCredit} onChange={(e) => setUseCredit(e.target.checked)} />
                  <span>
                    <span className="font-medium">Use credit from earlier overpayment: {money(group.credit)}</span>
                    <span className="block text-xs text-muted-foreground">Paid more than the final amount on earlier LRs of {group.label}; adjusted in this payment.</span>
                  </span>
                </label>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-lg bg-muted/40 px-3 py-2">
                  <p className="text-xs text-muted-foreground">Ticked total ({selected.length}){creditUsed ? ` − credit ${money(creditUsed)}` : ""}</p>
                  <p className="text-xl font-semibold">{money(toPay)}</p>
                </div>
                <FormDatePicker label="Payment date" id="pay-adv-date" required value={paymentDate} onChange={setPaymentDate} />
                <FormField label="Amount paid" htmlFor="pay-adv-amount" required
                  error={mismatch ? `Does not match ${money(toPay)}.${isBalance ? "" : " Correct the advance amounts first."}` : undefined}>
                  <Input id="pay-adv-amount" inputMode="decimal" placeholder={String(toPay)} value={amountText}
                    onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ""))} />
                </FormField>
              </div>
              <FormField label="Bank paid slip (optional)" htmlFor="pay-bank-slip" error={bankSlipError || undefined}
                hint="Photo, screenshot or PDF (first page is used), up to 10 MB. It is added below the receipt picture. You can also upload it later from Payment history.">
                <Input id="pay-bank-slip" type="file" accept={BANK_SLIP_ACCEPT}
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    const problem = file ? bankSlipFileProblem(file) : "";
                    setBankSlipError(problem);
                    setBankSlip(problem ? null : file);
                  }} />
              </FormField>
            </>
          ) : (
            <AllPendingOverview groups={groups} onChoose={chooseBeneficiary} noun={noun} />
          )}
        </div>
      )}
    </FormDialog>
  );
}

function LineTable({ lines, ticked, onToggle, onTickAll }: {
  lines: PendingLine[]; ticked: Set<string>; onToggle: (id: string) => void; onTickAll: (on: boolean) => void;
}) {
  return (
    <>
    {/* Phones: one card per line, no sideways scrolling. */}
    <div className="max-h-[45vh] space-y-2 overflow-y-auto sm:hidden">
      <label className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
        <input type="checkbox" className="h-4 w-4 accent-primary"
          checked={lines.every((l) => ticked.has(l.id))} onChange={(e) => onTickAll(e.target.checked)} />
        Tick all
      </label>
      {lines.map((l) => (
        <label key={l.id} className="flex items-start gap-3 rounded-lg border px-3 py-2">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={ticked.has(l.id)} onChange={() => onToggle(l.id)} aria-label={`Tick ${l.lrNumber}`} />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="font-medium">{l.lrNumber}</span>
              <span className="tabular-nums font-medium">{money(l.amount)}</span>
            </span>
            <span className="block text-xs text-muted-foreground">
              {[l.lrDate, l.vehicleNumber, l.label].filter(Boolean).join(" · ")}
              {l.enteredOn ? <> · <span className="whitespace-nowrap">entered {l.enteredOn}</span></> : null}
            </span>
          </span>
        </label>
      ))}
    </div>
    <div className="hidden max-h-[40vh] overflow-auto rounded-lg border sm:block">
      <table className="w-full min-w-[620px]">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-3 py-2">
              <input type="checkbox" aria-label="Tick all" className="h-4 w-4 accent-primary"
                checked={lines.every((l) => ticked.has(l.id))} onChange={(e) => onTickAll(e.target.checked)} />
            </th>
            <th className="px-3 py-2">LR No.</th>
            <th className="px-3 py-2">LR Date</th>
            <th className="px-3 py-2">Vehicle</th>
            <th className="px-3 py-2">For</th>
            <th className="px-3 py-2">Entered on</th>
            <th className="px-3 py-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className="border-t">
              <td className="px-3 py-2">
                <input type="checkbox" className="h-4 w-4 accent-primary" checked={ticked.has(l.id)} onChange={() => onToggle(l.id)} aria-label={`Tick ${l.lrNumber}`} />
              </td>
              <td className="px-3 py-2 font-medium">{l.lrNumber}</td>
              <td className="px-3 py-2 whitespace-nowrap">{l.lrDate}</td>
              <td className="px-3 py-2 whitespace-nowrap">{l.vehicleNumber || "—"}</td>
              <td className="px-3 py-2">{l.label}</td>
              <td className="px-3 py-2 whitespace-nowrap">{l.enteredOn}</td>
              <td className="px-3 py-2 text-right tabular-nums">{money(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}

/**
 * Before a beneficiary is chosen: every pending line, grouped by beneficiary,
 * with the overall total. Paying is per beneficiary — "Pay" opens that
 * beneficiary's payment (one payment = one beneficiary).
 */
function AllPendingOverview({ groups, onChoose, noun }: {
  groups: Map<string, Group>; onChoose: (key: string) => void; noun: string;
}) {
  const ordered = Array.from(groups.entries()).sort((a, b) => a[1].label.localeCompare(b[1].label));
  const grandTotal = ordered.reduce((sum, [, g]) => sum + g.lines.reduce((s, l) => s + l.amount, 0), 0);
  const count = ordered.reduce((n, [, g]) => n + g.lines.length, 0);
  return (
    <div className="space-y-3">
      <div className="rounded-lg bg-muted/40 px-3 py-2">
        <p className="text-xs text-muted-foreground">All pending {noun}s ({count})</p>
        <p className="text-xl font-semibold">{money(grandTotal)}</p>
      </div>
      {/* Phones: one card per beneficiary, no sideways scrolling. */}
      <div className="max-h-[50vh] space-y-2 overflow-y-auto sm:hidden">
        {ordered.map(([groupKey, g]) => (
          <div key={groupKey} className="rounded-lg border">
            <div className="flex items-start justify-between gap-2 border-b bg-muted/30 px-3 py-2">
              <div className="min-w-0">
                <p className="font-medium break-words">{g.label}</p>
                <p className="text-xs text-muted-foreground">
                  {g.lines.length} pending · {money(g.lines.reduce((s, x) => s + x.amount, 0))}
                  {g.credit ? ` · credit ${money(g.credit)}` : ""}
                </p>
              </div>
              <Button size="sm" variant="outline" className="shrink-0" onClick={() => onChoose(groupKey)} aria-label={`Pay ${g.label}`}>
                Pay
              </Button>
            </div>
            <ul className="divide-y">
              {g.lines.map((l) => (
                <li key={l.id} className="px-3 py-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-medium">{l.lrNumber}</span>
                    <span className="tabular-nums">{money(l.amount)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {[l.lrDate, l.vehicleNumber, l.label].filter(Boolean).join(" · ")}
                    {l.enteredOn ? <> · <span className="whitespace-nowrap">entered {l.enteredOn}</span></> : null}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="hidden max-h-[45vh] overflow-auto rounded-lg border sm:block">
        <table className="w-full min-w-[680px]">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Beneficiary</th>
              <th className="px-3 py-2">LR No.</th>
              <th className="px-3 py-2">LR Date</th>
              <th className="px-3 py-2">Vehicle</th>
              <th className="px-3 py-2">For</th>
              <th className="px-3 py-2">Entered on</th>
              <th className="px-3 py-2 text-right">Amount</th>
            </tr>
          </thead>
          {ordered.map(([groupKey, g]) => (
            <tbody key={groupKey} className="border-t-2">
              {g.lines.map((l, i) => (
                <tr key={l.id} className="border-t">
                  <td className="px-3 py-2 align-top">
                    {i === 0 ? (
                      <div className="flex flex-col items-start gap-1">
                        <span className="font-medium">{g.label}</span>
                        <span className="text-xs text-muted-foreground">
                          {g.lines.length} pending · {money(g.lines.reduce((s, x) => s + x.amount, 0))}
                          {g.credit ? ` · credit ${money(g.credit)}` : ""}
                        </span>
                        <Button size="sm" variant="outline" onClick={() => onChoose(groupKey)} aria-label={`Pay ${g.label}`}>
                          Pay
                        </Button>
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 font-medium">{l.lrNumber}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{l.lrDate}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{l.vehicleNumber || "—"}</td>
                  <td className="px-3 py-2">{l.label}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{l.enteredOn}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Choose a beneficiary above (or click Pay next to one) to record a payment.</p>
    </div>
  );
}
