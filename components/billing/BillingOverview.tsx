"use client";

import { Plus, ReceiptIndianRupee } from "lucide-react";

import { Button } from "@/components/ui/button";
import { chartMoney, type BillingMonth } from "@/lib/billingOverview";
import { fullMoney, shortMoney } from "@/lib/shortMoney";
import { cn } from "@/lib/utils";

interface BillingOverviewProps {
  loading: boolean;
  totalBilled: number;
  billCount: number;
  lrCount: number;
  /** Oldest first; the last one is this month. */
  months: BillingMonth[];
  /** Month the list is showing, or "" for all. */
  month: string;
  onMonthChange: (month: string) => void;
  showCreate: boolean;
  onCreate: () => void;
}

/** Top of the Billing page: totals, the last months as bars, and Create Bill. */
export default function BillingOverview({
  loading,
  totalBilled,
  billCount,
  lrCount,
  months,
  month,
  onMonthChange,
  showCreate,
  onCreate,
}: BillingOverviewProps) {
  const thisMonth = months[months.length - 1];
  const highest = Math.max(...months.map((item) => item.total), 1);
  const show = (text: string) =>
    loading ? <span className="inline-block h-[1em] w-20 animate-pulse rounded bg-white/20 align-middle" /> : text;
  const stats = [
    { label: "Bills", value: billCount.toLocaleString("en-IN") },
    { label: "LRs billed", value: lrCount.toLocaleString("en-IN") },
    { label: "This month", value: shortMoney(thisMonth.total), title: fullMoney(thisMonth.total) },
  ];

  return (
    <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#14406b] via-[#1b578f] to-[#2583c4] p-4 text-white shadow-md sm:p-6">
      <ReceiptIndianRupee aria-hidden className="absolute -bottom-8 left-[38%] hidden size-44 text-white/[0.07] lg:block" />

      <div className="relative flex items-center justify-between gap-3">
        <h1 className="font-heading text-xl font-semibold tracking-tight sm:text-2xl">Billing</h1>
        {showCreate && (
          <Button
            onClick={onCreate}
            size="lg"
            className="bg-white text-[#14406b] shadow-md shadow-black/20 hover:bg-sky-50 hover:shadow-lg"
          >
            <Plus />
            Create Bill
          </Button>
        )}
      </div>

      <div className="relative mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-end">
        <div>
          <p className="text-xs font-semibold tracking-[0.1em] text-sky-100 uppercase">Total billed</p>
          <p className="mt-1 text-3xl font-bold tabular-nums sm:text-4xl" title={loading ? undefined : fullMoney(totalBilled)}>
            {show(shortMoney(totalBilled))}
          </p>
          <dl className="mt-4 grid grid-cols-[auto_auto_1fr] gap-x-6 border-t border-white/20 pt-3 sm:gap-x-10">
            {stats.map((stat) => (
              <div key={stat.label} className="min-w-0">
                <dt className="text-xs text-sky-100">{stat.label}</dt>
                <dd className="mt-0.5 text-base font-semibold tabular-nums sm:text-lg" title={loading ? undefined : stat.title}>
                  {show(stat.value)}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div role="group" aria-label="Billed in the last 6 months" className="rounded-xl bg-white/10 p-3 ring-1 ring-white/15">
          <p className="mb-2 text-xs text-sky-100">Last 6 months · choose a month to see its bills</p>
          <div className="grid grid-cols-6 gap-1.5 sm:gap-2.5">
            {months.map((item) => {
              const active = month === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={active}
                  aria-label={`${item.fullLabel}: ${fullMoney(item.total)}, ${item.count} bills`}
                  title={`${item.fullLabel}: ${fullMoney(item.total)}, ${item.count} bills`}
                  onClick={() => onMonthChange(active ? "" : item.key)}
                  className={cn(
                    "group flex min-w-0 flex-col items-center rounded-lg px-0.5 py-1.5 outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white",
                    active && "bg-white/20 hover:bg-white/20"
                  )}
                >
                  <span className="text-[0.65rem] leading-4 font-medium whitespace-nowrap tabular-nums">
                    {loading ? "…" : chartMoney(item.total)}
                  </span>
                  <span aria-hidden className="mt-1 flex h-16 w-full max-w-9 items-end">
                    <span
                      className={cn(
                        "w-full rounded-t-md transition-[height] duration-500",
                        active || item === thisMonth ? "bg-amber-300" : "bg-sky-200/70 group-hover:bg-sky-100"
                      )}
                      style={{ height: item.total > 0 ? `${Math.max((item.total / highest) * 100, 5)}%` : "2px" }}
                    />
                  </span>
                  <span className="mt-1.5 text-xs text-sky-50">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
