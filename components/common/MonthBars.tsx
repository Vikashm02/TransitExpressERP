"use client";

import { chartMoney, type BillingMonth } from "@/lib/billingOverview";
import { fullMoney } from "@/lib/shortMoney";
import { cn } from "@/lib/utils";

interface MonthBarsProps {
  /** What is counted, e.g. "bills". */
  noun: string;
  /** Oldest first; the last one is this month. */
  months: BillingMonth[];
  /** Month the list is showing, or "" for all. */
  month: string;
  onMonthChange: (month: string) => void;
  loading: boolean;
}

/** The last months as bars on the page banner; choosing one filters the list. */
export default function MonthBars({ noun, months, month, onMonthChange, loading }: MonthBarsProps) {
  const thisMonth = months[months.length - 1];
  const highest = Math.max(...months.map((item) => item.total), 1);

  return (
    <div role="group" aria-label={`Last ${months.length} months`} className="rounded-xl bg-white/10 p-3 ring-1 ring-white/15">
      <p className="mb-2 text-xs text-white/80">Last {months.length} months · choose a month to see its {noun}</p>
      <div className="grid grid-cols-6 gap-1.5 sm:gap-2.5">
        {months.map((item) => {
          const active = month === item.key;
          const label = `${item.fullLabel}: ${fullMoney(item.total)}, ${item.count} ${noun}`;
          return (
            <button
              key={item.key}
              type="button"
              aria-pressed={active}
              aria-label={label}
              title={label}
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
              <span className="mt-1.5 text-xs text-white/90">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
