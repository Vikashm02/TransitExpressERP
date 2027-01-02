"use client";

import type { BillingMonth } from "@/lib/billingOverview";
import { cn } from "@/lib/utils";

interface MonthChipsProps {
  label: string;
  total: number;
  months: BillingMonth[];
  month: string;
  onMonthChange: (month: string) => void;
}

/** All / This month / Last month, plus the month chosen on the bars. */
export default function MonthChips({ label, total, months, month, onMonthChange }: MonthChipsProps) {
  const thisMonth = months[months.length - 1];
  const lastMonth = months[months.length - 2];
  const otherMonth = months.find((item) => item.key === month && item !== thisMonth && item !== lastMonth);
  const chips = [
    { key: "", label: "All", count: total },
    { key: thisMonth.key, label: "This month", count: thisMonth.count },
    { key: lastMonth.key, label: "Last month", count: lastMonth.count },
    ...(otherMonth ? [{ key: otherMonth.key, label: otherMonth.fullLabel, count: otherMonth.count }] : []),
  ];

  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {chips.map((chip) => (
        <button
          key={chip.key || "all"}
          type="button"
          aria-pressed={month === chip.key}
          onClick={() => onMonthChange(chip.key)}
          className={cn(
            "inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            month === chip.key
              ? "border-primary bg-primary text-primary-foreground"
              : "bg-card text-foreground hover:border-primary/40 hover:bg-primary/5"
          )}
        >
          {chip.label}
          <span className="text-xs tabular-nums opacity-75">{chip.count.toLocaleString("en-IN")}</span>
        </button>
      ))}
    </div>
  );
}
