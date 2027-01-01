"use client";

import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { ChevronRight, IndianRupee } from "lucide-react";

import { Button } from "@/components/ui/button";
import { fullMoney, shortMoney } from "@/lib/shortMoney";
import { cn } from "@/lib/utils";
import { getLedgerPartyBalances } from "@/components/services/ledger.service";
import type { BillingPartyRecord } from "@/components/services/billingParty.service";
import {
  balanceStatus,
  receivedPercent,
  summarizeBalances,
  type BalanceStatus,
  type PartyBalance,
} from "@/lib/ledgerBalances";

type Row = PartyBalance<BillingPartyRecord>;
type Filter = "all" | BalanceStatus;

const STATUS: Record<BalanceStatus, { label: string; amount: string; badge: string; bar: string }> = {
  due: {
    label: "To receive",
    amount: "text-rose-700 dark:text-rose-300",
    badge: "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300",
    bar: "bg-emerald-500",
  },
  settled: {
    label: "No balance",
    amount: "text-muted-foreground",
    badge: "bg-muted text-muted-foreground",
    bar: "bg-emerald-500",
  },
  extra: {
    label: "Extra paid",
    amount: "text-emerald-700 dark:text-emerald-300",
    badge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
    bar: "bg-emerald-500",
  },
};

const AVATAR_COLORS = [
  "bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-200",
  "bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-200",
  "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200",
  "bg-teal-100 text-teal-800 dark:bg-teal-500/20 dark:text-teal-200",
  "bg-pink-100 text-pink-800 dark:bg-pink-500/20 dark:text-pink-200",
  "bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200",
];

/** Short amount (Cr / Lakhs); pointing at it shows the exact figure, as does the opened ledger. */
function Money({ value }: { value: number }) {
  return <span title={fullMoney(value)}>{shortMoney(value)}</span>;
}

/** "M/S ABC LIMITED" → "AL": the M/S most names start with is skipped. */
function initials(name: string): string {
  const words = name.replace(/^\s*m\s*\/\s*s\b[\s.:]*/i, "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/);
  return ((words[0]?.[0] ?? "?") + (words[1]?.[0] ?? "")).toUpperCase();
}

function lastEntryText(date: string): string {
  if (!date) return "No bills yet";
  try {
    return `Last entry ${format(parseISO(date), "dd MMM yyyy")}`;
  } catch {
    return `Last entry ${date}`;
  }
}

function PartyRow({ row, rank, onSelect }: { row: Row; rank: number; onSelect: (row: Row) => void }) {
  const status = balanceStatus(row.balance);
  const style = STATUS[status];
  const percent = receivedPercent(row);

  return (
    <button
      type="button"
      onClick={() => onSelect(row)}
      className="group flex w-full items-center gap-3 rounded-xl border bg-card p-3 text-left shadow-sm outline-none transition hover:-translate-y-px hover:border-primary/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring active:translate-y-0 active:bg-muted sm:gap-4 sm:px-4"
    >
      <span className="relative shrink-0 self-start sm:self-center">
        <span
          aria-hidden
          className={cn(
            "flex size-11 items-center justify-center rounded-xl text-sm font-bold",
            AVATAR_COLORS[row.party.id % AVATAR_COLORS.length]
          )}
        >
          {initials(row.party.name)}
        </span>
        <span className="absolute -bottom-1.5 -left-1.5 min-w-5 rounded-full border bg-card px-1 text-center text-[0.65rem] leading-4 font-semibold text-muted-foreground tabular-nums">
          {rank}
        </span>
      </span>

      <span className="grid min-w-0 flex-1 gap-x-6 gap-y-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <span className="min-w-0">
          <span className="block text-sm font-semibold break-words group-hover:text-primary sm:text-base">
            {row.party.name}
          </span>
          <span className="block text-xs text-muted-foreground">{lastEntryText(row.lastDate)}</span>
        </span>

        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-col sm:items-end">
          <span className={cn("text-lg leading-tight font-bold tabular-nums", style.amount)}>
            <Money value={Math.abs(row.balance)} />
          </span>
          <span className={cn("rounded-full px-2 py-0.5 text-[0.7rem] font-semibold", style.badge)}>{style.label}</span>
        </span>

        {row.billed > 0 && (
          <span className="block min-w-0 sm:col-span-2">
            <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-muted">
              <span className={cn("block h-full rounded-full", style.bar)} style={{ width: `${percent}%` }} />
            </span>
            <span className="mt-1 flex flex-wrap justify-between gap-x-4 text-xs text-muted-foreground tabular-nums">
              <span>Billed <Money value={row.billed} /></span>
              <span>
                Received <Money value={row.received} /> ({percent}%)
              </span>
            </span>
          </span>
        )}
      </span>

      <ChevronRight
        aria-hidden
        className="size-5 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary"
      />
    </button>
  );
}

/** Ledger "By List": every Billing Party, highest balance first. */
export default function LedgerPartyList({ onSelect }: { onSelect: (row: Row) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<Filter>("all");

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
      <div role="status" className="space-y-3 print:hidden">
        <span className="sr-only">Loading Billing Parties...</span>
        <div className="h-36 animate-pulse rounded-2xl bg-muted" />
        {[0, 1, 2, 3].map((n) => (
          <div key={n} className="h-24 animate-pulse rounded-xl bg-muted" />
        ))}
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

  const summary = summarizeBalances(rows);
  const filters: { key: Filter; label: string; count: number }[] = [
    { key: "all", label: "All", count: rows.length },
    { key: "due", label: STATUS.due.label, count: summary.counts.due },
    { key: "settled", label: STATUS.settled.label, count: summary.counts.settled },
    { key: "extra", label: STATUS.extra.label, count: summary.counts.extra },
  ];
  const visible = rows
    .map((row, index) => ({ row, rank: index + 1 }))
    .filter(({ row }) => filter === "all" || balanceStatus(row.balance) === filter);

  return (
    <div className="space-y-4 print:hidden">
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#14406b] via-[#1b578f] to-[#2583c4] p-5 text-white shadow-md">
        <IndianRupee aria-hidden className="absolute -right-4 -bottom-6 size-36 text-white/10" />
        <div className="relative">
          <p className="text-xs font-semibold tracking-[0.1em] text-sky-100 uppercase">Total to receive</p>
          <p className="mt-1 text-2xl font-bold tabular-nums sm:text-3xl"><Money value={summary.toReceive} /></p>
          <p className="mt-0.5 text-sm text-sky-100">
            from {summary.counts.due} of {rows.length} parties
          </p>
          <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2 border-t border-white/20 pt-3 text-sm">
            <div>
              <dt className="text-xs text-sky-100">Total billed</dt>
              <dd className="font-semibold tabular-nums"><Money value={summary.billed} /></dd>
            </div>
            <div>
              <dt className="text-xs text-sky-100">Total received</dt>
              <dd className="font-semibold tabular-nums"><Money value={summary.received} /></dd>
            </div>
          </dl>
        </div>
      </section>

      <div role="group" aria-label="Show parties" className="flex flex-wrap gap-2">
        {filters.map(({ key, label, count }) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={cn(
              "inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              filter === key
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card text-foreground hover:border-primary/40 hover:bg-primary/5"
            )}
          >
            {label}
            <span className="text-xs tabular-nums opacity-75">{count}</span>
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground shadow-sm">No parties here.</p>
      ) : (
        <ul className="space-y-2.5">
          {visible.map(({ row, rank }) => (
            <li key={row.party.id}>
              <PartyRow row={row} rank={rank} onSelect={onSelect} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
