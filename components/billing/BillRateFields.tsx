"use client";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { BILL_RATE_KINDS, type BillRateDraft, type BillRateKind } from "./billRates";

interface BillRateFieldsProps {
  value: BillRateDraft;
  onChange: (value: BillRateDraft) => void;
  /** Names the fields for screen readers, e.g. "LR19305" or "All LRs". */
  name: string;
  disabled?: boolean;
  /** Narrow version for the LR table. */
  compact?: boolean;
}

/** Rate type + rate (+ guaranteed weight), typed by hand. Never prefilled. */
export default function BillRateFields({ value, onChange, name, disabled = false, compact = false }: BillRateFieldsProps) {
  const field = compact ? "h-8 text-sm" : "h-10";
  return (
    <div className={cn("flex", compact ? "ml-auto w-32 flex-col gap-1.5" : "flex-wrap gap-3")}>
      <select
        aria-label={`${name}: rate type`}
        className={cn("rounded-md border border-input bg-background px-2 text-sm", field, compact ? "w-full" : "w-full sm:w-48")}
        value={value.kind}
        disabled={disabled}
        onChange={(event) => onChange({ ...value, kind: event.target.value as BillRateKind | "" })}
      >
        <option value="">Rate type</option>
        {BILL_RATE_KINDS.map((kind) => <option key={kind} value={kind}>{kind}</option>)}
      </select>
      <Input
        aria-label={`${name}: bill rate`}
        className={cn(field, compact ? "w-full text-right" : "w-full sm:w-40")}
        inputMode="decimal"
        autoComplete="off"
        placeholder={value.kind === "Fixed" ? "Amount ₹" : "Rate ₹"}
        value={value.rate}
        disabled={disabled}
        onChange={(event) => onChange({ ...value, rate: event.target.value })}
      />
      {value.kind === "Guaranteed Weight" && (
        <Input
          aria-label={`${name}: guaranteed weight`}
          className={cn(field, compact ? "w-full text-right" : "w-full sm:w-44")}
          inputMode="decimal"
          autoComplete="off"
          placeholder={compact ? "Weight MT" : "Guaranteed weight MT"}
          value={value.guaranteedWeight}
          disabled={disabled}
          onChange={(event) => onChange({ ...value, guaranteedWeight: event.target.value })}
        />
      )}
    </div>
  );
}
