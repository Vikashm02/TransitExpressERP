"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getLedgerPartyBalances } from "@/components/services/ledger.service";
import type { BillingPartyRecord } from "@/components/services/billingParty.service";
import type { PartyBalance } from "@/lib/ledgerBalances";

type Row = PartyBalance<BillingPartyRecord>;

function money(value: number): string {
  return value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** A negative balance is money the party has paid extra. */
function Balance({ value }: { value: number }) {
  if (value < 0) {
    return (
      <span className="text-emerald-700 dark:text-emerald-400">
        ₹ {money(-value)} <span className="text-xs font-normal">extra paid</span>
      </span>
    );
  }

  return <span className={value === 0 ? "text-muted-foreground" : ""}>₹ {money(value)}</span>;
}

/** Ledger "By List": every Billing Party, highest balance first. */
export default function LedgerPartyList({ onSelect }: { onSelect: (row: Row) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;

    getLedgerPartyBalances()
      .then((data) => {
        if (!cancelled) setRows(data);
      })
      .catch((error) => {
        console.error(error);
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (failed) {
    return (
      <div className="space-y-3 rounded-xl border bg-card p-6 text-sm shadow-sm print:hidden">
        <p>Unable to load the Billing Party list. Check your internet connection and try again.</p>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  if (!rows) {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground shadow-sm print:hidden">
        Loading Billing Parties...
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground shadow-sm print:hidden">
        No Billing Parties found.
      </div>
    );
  }

  const owing = rows.filter((row) => row.balance > 0);
  const totalToReceive = owing.reduce((sum, row) => sum + Math.round(row.balance * 100), 0) / 100;

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm print:hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b px-4 py-3">
        <p className="text-sm text-muted-foreground">
          {owing.length} of {rows.length} parties have a balance to pay
        </p>
        <p className="text-sm">
          Total to receive: <span className="font-semibold tabular-nums">₹ {money(totalToReceive)}</span>
        </p>
      </div>

      <ul className="divide-y sm:hidden">
        {rows.map((row) => (
          <li key={row.party.id}>
            <button
              type="button"
              onClick={() => onSelect(row)}
              className="w-full px-4 py-3 text-left outline-none active:bg-muted focus-visible:bg-muted"
            >
              <span className="block text-sm font-medium break-words">{row.party.name}</span>
              <span className="mt-0.5 block font-semibold tabular-nums">
                <Balance value={row.balance} />
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
                Billed ₹ {money(row.billed)} · Received ₹ {money(row.received)}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className="hidden sm:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">#</TableHead>
              <TableHead>Billing Party</TableHead>
              <TableHead className="text-right">Billed</TableHead>
              <TableHead className="text-right">Received</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, index) => (
              <TableRow key={row.party.id} className="cursor-pointer" onClick={() => onSelect(row)}>
                <TableCell className="text-muted-foreground">{index + 1}</TableCell>
                <TableCell className="whitespace-normal">
                  <button
                    type="button"
                    className="text-left font-medium underline-offset-4 hover:underline focus-visible:underline"
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelect(row);
                    }}
                  >
                    {row.party.name}
                  </button>
                </TableCell>
                <TableCell className="text-right tabular-nums">₹ {money(row.billed)}</TableCell>
                <TableCell className="text-right tabular-nums">₹ {money(row.received)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">
                  <Balance value={row.balance} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
