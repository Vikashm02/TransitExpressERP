"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getBills, type BillRecord } from "@/components/services/billing.service";
import { getCreditNotes, type CreditNoteRecord } from "@/components/services/creditNote.service";
import { useAuth } from "@/lib/auth/AuthProvider";
import { billsTotal, notesByBill, sortForPicking } from "@/lib/creditNoteBills";
import { dateText } from "@/lib/dateText";
import { matchesListSearch } from "@/lib/listSearch";
import { fullMoney } from "@/lib/shortMoney";
import { cn } from "@/lib/utils";

interface CreditNoteBillPickerProps {
  id: string;
  billingPartyId: number;
  value: string[];
  onChange: (billNumbers: string[]) => void;
  readOnly: boolean;
  /** The note being edited, so its own bills are not shown as already paid. */
  noteId?: number;
  amount: number;
  onUseTotal: (total: number) => void;
}

/** Choose the bills a payment is for, from the selected party's own bills. */
export default function CreditNoteBillPicker({
  id,
  billingPartyId,
  value,
  onChange,
  readOnly,
  noteId,
  amount,
  onUseTotal,
}: CreditNoteBillPickerProps) {
  const { hasPermission } = useAuth();
  const canSeeBills = hasPermission("billing", "view");

  const [data, setData] = useState<{ bills: BillRecord[]; notes: CreditNoteRecord[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (readOnly || !canSeeBills) return;
    let current = true;
    Promise.all([getBills(), getCreditNotes()])
      .then(([bills, notes]) => {
        if (current) setData({ bills, notes });
      })
      .catch((error) => {
        console.error(error);
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [readOnly, canSeeBills]);

  const used = useMemo(() => notesByBill(data?.notes ?? [], noteId), [data, noteId]);
  const partyBills = useMemo(
    () => sortForPicking((data?.bills ?? []).filter((bill) => bill.billingPartyId === billingPartyId), used),
    [data, billingPartyId, used]
  );
  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return partyBills;
    return partyBills.filter((bill) => matchesListSearch(query, [bill.billNumber, bill.billDate, bill.grandTotal]));
  }, [partyBills, search]);

  const chosen = partyBills.filter((bill) => value.includes(bill.billNumber));
  const total = billsTotal(chosen);
  const difference = Math.round((amount - total) * 100) / 100;

  function toggle(billNumber: string) {
    onChange(value.includes(billNumber) ? value.filter((number) => number !== billNumber) : [...value, billNumber]);
  }

  const chips = value.length > 0 && (
    <ul aria-label="Chosen bills" className="flex flex-wrap gap-1.5">
      {value.map((number) => (
        <li
          key={number}
          className="inline-flex min-h-7 items-center gap-1 rounded-full bg-primary/10 pl-2.5 text-sm font-medium text-primary tabular-nums"
        >
          <span className={cn(readOnly && "pr-2.5")}>{number}</span>
          {!readOnly && (
            <button
              type="button"
              aria-label={`Remove bill ${number}`}
              onClick={() => toggle(number)}
              className="flex size-7 items-center justify-center rounded-full outline-none hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );

  if (readOnly) return chips || <p className="text-sm text-muted-foreground">No bill number added.</p>;

  let message = "";
  if (!canSeeBills) message = "This login cannot see bills. Ask the admin for Billing “view” access to choose bill numbers.";
  else if (!billingPartyId) message = "Choose the Billing Party first. Its bills will be listed here.";
  else if (failed) message = "Unable to load the bills. Close this form and open it again.";
  else if (!data) message = "Loading bills...";
  else if (partyBills.length === 0) message = "This party has no bills yet.";

  return (
    <div className="space-y-2.5">
      {chips}

      {message ? (
        <p className="rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground">{message}</p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="relative border-b">
            <Search aria-hidden className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id={id}
              className="h-10 rounded-none border-0 pl-9 shadow-none focus-visible:ring-inset"
              placeholder="Type bill number, date or amount"
              autoComplete="off"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>

          <ul className="max-h-52 divide-y overflow-y-auto">
            {shown.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">No bill matches this search.</li>}
            {shown.map((bill) => {
              const active = value.includes(bill.billNumber);
              const notes = used.get(bill.billNumber);
              return (
                <li key={bill.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={active}
                    onClick={() => toggle(bill.billNumber)}
                    className={cn(
                      "flex w-full items-center gap-3 px-3 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      active ? "bg-primary/[0.07]" : "hover:bg-muted/60"
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex size-5 shrink-0 items-center justify-center rounded-md border",
                        active ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card"
                      )}
                    >
                      {active && <Check className="size-3.5" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="font-semibold tabular-nums">{bill.billNumber}</span>
                      <span className="text-muted-foreground"> · {dateText(bill.billDate)}</span>
                      {notes && (
                        <span className="block text-xs break-words text-amber-700 dark:text-amber-300">
                          Already in {notes.join(", ")}
                        </span>
                      )}
                    </span>
                    <span className="font-medium whitespace-nowrap tabular-nums">{fullMoney(bill.grandTotal)}</span>
                  </button>
                </li>
              );
            })}
          </ul>

          {chosen.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t bg-muted/40 px-3 py-2 text-sm">
              <p className="tabular-nums">
                {chosen.length} {chosen.length === 1 ? "bill" : "bills"} · <span className="font-semibold">{fullMoney(total)}</span>
              </p>
              {amount <= 0 ? (
                <Button type="button" size="sm" variant="outline" onClick={() => onUseTotal(total)}>
                  Use as amount received
                </Button>
              ) : (
                <p className={cn("tabular-nums", difference === 0 ? "text-success" : "text-muted-foreground")}>
                  {difference === 0
                    ? "Same as the amount received"
                    : `Received ${fullMoney(Math.abs(difference))} ${difference < 0 ? "less" : "more"} than the bills`}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
