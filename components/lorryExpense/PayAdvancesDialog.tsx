"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";

import FormDialog from "@/components/ui/FormDialog";
import FormField from "@/components/ui/FormField";
import FormSelect from "@/components/ui/FormSelect";
import FormDatePicker from "@/components/ui/FormDatePicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { payPendingAdvances } from "@/components/services/lorryExpense.service";
import { pendingAdvances } from "@/lib/calculations/lorrySettlement";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";
import type { LorryExpenseListRow } from "./LorryExpenseTable";

interface PayAdvancesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rows: LorryExpenseListRow[];
  /** Beneficiary to start with (e.g. the list's beneficiary filter). */
  initialBeneficiary?: string;
  onPaid: () => void | Promise<void>;
}

const NO_BENEFICIARY = "__none__";
const ALL_BENEFICIARIES = "__all__";
const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const key = (name: string) => name.trim().toUpperCase();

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
  slot: 1 | 2;
  amount: number;
  lrNumber: string;
  lrDate: string;
  vehicleNumber: string;
  enteredOn: string;
}

/**
 * Pay all pending (undated) advances of one beneficiary at once. The user
 * picks the payment date and types the amount paid; it must equal the total
 * of the ticked advances. Only the paid dates are filled (migration 130).
 */
export default function PayAdvancesDialog({ open, onOpenChange, rows, initialBeneficiary, onPaid }: PayAdvancesDialogProps) {
  const groups = useMemo(() => {
    const map = new Map<string, { label: string; lines: PendingLine[] }>();
    for (const row of rows) {
      if (row.entryStatus === "draft") continue;
      for (const p of pendingAdvances(row)) {
        const name = row.beneficiaryName?.trim() ?? "";
        const groupKey = name ? key(name) : NO_BENEFICIARY;
        const group = map.get(groupKey) ?? { label: name || "No beneficiary name", lines: [] };
        group.lines.push({
          id: `${row.id}-${p.slot}`,
          expenseId: row.id,
          slot: p.slot,
          amount: p.amount,
          lrNumber: row.lrNumber,
          lrDate: row.lrDate,
          vehicleNumber: row.vehicleNumber,
          enteredOn: localDay(row.created_at),
        });
        map.set(groupKey, group);
      }
    }
    return map;
  }, [rows]);

  const startKey = initialBeneficiary?.trim() && groups.has(key(initialBeneficiary)) ? key(initialBeneficiary) : "";
  const [beneficiary, setBeneficiary] = useState(startKey);
  const lines = groups.get(beneficiary)?.lines ?? [];
  const [ticked, setTicked] = useState<Set<string>>(() => new Set((groups.get(startKey)?.lines ?? []).map((l) => l.id)));
  const [paymentDate, setPaymentDate] = useState("");
  const [amountText, setAmountText] = useState("");
  const [saving, setSaving] = useState(false);

  const selected = lines.filter((l) => ticked.has(l.id));
  const total = selected.reduce((sum, l) => sum + l.amount, 0);
  const amount = amountText.trim() === "" ? null : Number(amountText.replace(/,/g, ""));
  const mismatch = amount !== null && Math.round(amount * 100) !== Math.round(total * 100);

  function chooseBeneficiary(choice: string) {
    const next = choice === ALL_BENEFICIARIES ? "" : choice;
    setBeneficiary(next);
    setTicked(new Set((groups.get(next)?.lines ?? []).map((l) => l.id)));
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
      toast.error(`Amount paid ${money(amount)} does not match the total of the ticked advances ${money(total)}. Correct the advance amounts first.`);
      return;
    }
    try {
      setSaving(true);
      const result = await payPendingAdvances(
        selected.map((l) => ({ expenseId: l.expenseId, slot: l.slot, amount: l.amount })),
        paymentDate,
        amount
      );
      toast.success(`${result.advancesPaid} advance${result.advancesPaid === 1 ? "" : "s"} marked paid on ${paymentDate} (${money(result.total)}).`);
      onOpenChange(false);
      await onPaid();
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Could not record the payment. Nothing was saved."));
    } finally {
      setSaving(false);
    }
  }

  const options = Array.from(groups.entries())
    .map(([value, g]) => ({ value, label: `${g.label} — ${g.lines.length} pending, ${money(g.lines.reduce((s, l) => s + l.amount, 0))}` }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !saving && onOpenChange(next)}
      title="Pay advances"
      description="Pending advances are advance amounts entered without a date. Pick the beneficiary, tick what you are paying, choose the payment date and type the amount paid. Only the advance dates are filled; nothing else changes."
      size="xl"
      loading={saving}
      loadingText="Saving payment..."
      footer={
        <>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>Cancel</Button>
          {beneficiary ? (
            <Button disabled={saving || !selected.length || !paymentDate || amount === null || mismatch} onClick={() => void submit()}>
              Mark {selected.length} advance{selected.length === 1 ? "" : "s"} paid
            </Button>
          ) : null}
        </>
      }
    >
      {groups.size === 0 ? (
        <p className="text-sm text-muted-foreground">There are no pending advances. An advance is pending when it has an amount but no date.</p>
      ) : (
        <div className="space-y-4 text-sm">
          <FormSelect
            label="Beneficiary"
            id="pay-adv-beneficiary"
            value={beneficiary || ALL_BENEFICIARIES}
            placeholder="Choose beneficiary"
            onValueChange={chooseBeneficiary}
            options={[{ value: ALL_BENEFICIARIES, label: "All beneficiaries (all pending advances)" }, ...options]}
          />

          {lines.length > 0 ? (
            <>
              <div className="max-h-[40vh] overflow-auto rounded-lg border">
                <table className="w-full min-w-[620px]">
                  <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">
                        <input type="checkbox" aria-label="Tick all" className="h-4 w-4 accent-primary"
                          checked={selected.length === lines.length}
                          onChange={(e) => setTicked(new Set(e.target.checked ? lines.map((l) => l.id) : []))} />
                      </th>
                      <th className="px-3 py-2">LR No.</th>
                      <th className="px-3 py-2">LR Date</th>
                      <th className="px-3 py-2">Vehicle</th>
                      <th className="px-3 py-2">Advance</th>
                      <th className="px-3 py-2">Entered on</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.id} className="border-t">
                        <td className="px-3 py-2">
                          <input type="checkbox" className="h-4 w-4 accent-primary" checked={ticked.has(l.id)} onChange={() => toggle(l.id)} aria-label={`Tick ${l.lrNumber}`} />
                        </td>
                        <td className="px-3 py-2 font-medium">{l.lrNumber}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{l.lrDate}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{l.vehicleNumber || "—"}</td>
                        <td className="px-3 py-2">Driver Advance {l.slot}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{l.enteredOn}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(l.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-lg bg-muted/40 px-3 py-2">
                  <p className="text-xs text-muted-foreground">Total of ticked advances ({selected.length})</p>
                  <p className="text-xl font-semibold">{money(total)}</p>
                </div>
                <FormDatePicker label="Payment date" id="pay-adv-date" required value={paymentDate} onChange={setPaymentDate} />
                <FormField label="Amount paid" htmlFor="pay-adv-amount" required
                  error={mismatch ? `Does not match the total ${money(total)}. Correct the advance amounts first.` : undefined}>
                  <Input id="pay-adv-amount" inputMode="decimal" placeholder={String(total)} value={amountText}
                    onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ""))} />
                </FormField>
              </div>
            </>
          ) : (
            <AllPendingOverview groups={groups} onChoose={chooseBeneficiary} />
          )}
        </div>
      )}
    </FormDialog>
  );
}

/**
 * Before a beneficiary is chosen: every pending advance, grouped by
 * beneficiary, with the overall total. Paying is per beneficiary — "Pay"
 * opens that beneficiary's payment (one payment = one beneficiary).
 */
function AllPendingOverview({
  groups,
  onChoose,
}: {
  groups: Map<string, { label: string; lines: PendingLine[] }>;
  onChoose: (key: string) => void;
}) {
  const ordered = Array.from(groups.entries()).sort((a, b) => a[1].label.localeCompare(b[1].label));
  const grandTotal = ordered.reduce((sum, [, g]) => sum + g.lines.reduce((s, l) => s + l.amount, 0), 0);
  const count = ordered.reduce((n, [, g]) => n + g.lines.length, 0);
  return (
    <div className="space-y-3">
      <div className="rounded-lg bg-muted/40 px-3 py-2">
        <p className="text-xs text-muted-foreground">All pending advances ({count})</p>
        <p className="text-xl font-semibold">{money(grandTotal)}</p>
      </div>
      <div className="max-h-[45vh] overflow-auto rounded-lg border">
        <table className="w-full min-w-[680px]">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Beneficiary</th>
              <th className="px-3 py-2">LR No.</th>
              <th className="px-3 py-2">LR Date</th>
              <th className="px-3 py-2">Vehicle</th>
              <th className="px-3 py-2">Advance</th>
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
                  <td className="px-3 py-2">Driver Advance {l.slot}</td>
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
