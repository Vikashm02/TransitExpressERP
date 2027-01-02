"use client";

import { Truck } from "lucide-react";

import { useLanguage } from "@/lib/i18n";

import OverviewPeriodFilter, {
  type OverviewPeriodValue,
} from "./OverviewPeriodFilter";

interface OverviewHeaderProps {
  displayName: string;
  period: OverviewPeriodValue;
  onPeriodChange: (next: OverviewPeriodValue) => void;
  /** Optional label above greeting (defaults to My Work). */
  titleOverride?: string;
}

function greetingKeyForHour(hour: number): string {
  if (hour < 12) return "overview.greeting.morning";
  if (hour < 17) return "overview.greeting.afternoon";
  return "overview.greeting.evening";
}

export default function OverviewHeader({
  displayName,
  period,
  onPeriodChange,
  titleOverride,
}: OverviewHeaderProps) {
  const { t } = useLanguage();
  const trimmed = displayName.trim();
  const name = trimmed || t("overview.greeting.fallbackName");
  const greeting = t(greetingKeyForHour(new Date().getHours()));

  return (
    <div className="overflow-hidden erp-panel">
      <div className="erp-hero relative overflow-hidden px-4 py-5 text-white sm:px-6">
        <Truck aria-hidden className="absolute right-4 -bottom-9 hidden size-40 text-white/[0.07] sm:block" />
        <p className="text-xs font-semibold tracking-[0.1em] text-white/80 uppercase">
          {titleOverride ?? t("overview.myWork")}
        </p>
        <h2 className="mt-0.5 font-heading text-xl font-semibold tracking-tight break-words sm:text-2xl">
          {greeting}, {name}
        </h2>
        <p className="mt-1 text-sm text-white/80">
          {t("overview.subtitle")}
        </p>
      </div>

      <div className="p-4 sm:p-5">
        <OverviewPeriodFilter value={period} onChange={onPeriodChange} />
      </div>
    </div>
  );
}
