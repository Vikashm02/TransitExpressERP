"use client";

import { Search } from "lucide-react";

import { Input } from "@/components/ui/input";
import type { PodFilter } from "@/lib/billLrFilter";
import { cn } from "@/lib/utils";

interface BillLrFilterBarProps {
  search: string;
  onSearchChange: (search: string) => void;
  podFilter: PodFilter;
  onPodFilterChange: (filter: PodFilter) => void;
  total: number;
  withPod: number;
}

/** LR number search and POD filter above the unbilled LRs of a new bill. */
export default function BillLrFilterBar({
  search,
  onSearchChange,
  podFilter,
  onPodFilterChange,
  total,
  withPod,
}: BillLrFilterBarProps) {
  const chips: { key: PodFilter; label: string; count: number }[] = [
    { key: "all", label: "All", count: total },
    { key: "made", label: "POD made", count: withPod },
    { key: "pending", label: "POD pending", count: total - withPod },
  ];

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="relative min-w-0 flex-1 basis-72">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label="Search LR number"
          className="h-11 pl-9"
          placeholder="Search LR no., or many: 101, 102, 103"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          onPaste={(event) => {
            // A column copied from Excel: the box would join its lines into one number.
            const text = event.clipboardData.getData("text");
            if (!/[\r\n\t]/.test(text.trim())) return;
            event.preventDefault();
            onSearchChange([search.trim(), ...text.split(/\s+/)].filter(Boolean).join(" "));
          }}
        />
      </div>

      <div role="group" aria-label="Show LRs by POD" className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            aria-pressed={podFilter === chip.key}
            onClick={() => onPodFilterChange(chip.key)}
            className={cn(
              "inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              podFilter === chip.key
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card text-foreground hover:border-primary/40 hover:bg-primary/5"
            )}
          >
            {chip.label}
            <span className="text-xs tabular-nums opacity-75">{chip.count.toLocaleString("en-IN")}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
