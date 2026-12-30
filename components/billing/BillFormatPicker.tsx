"use client";

import { useCallback, useMemo, useState } from "react";

import type { BillDetail } from "@/components/services/billing.service";
import { BILL_FORMATS, defaultBillFormat, defaultShowBank, type BillFormat } from "./billPrintLayout";

export interface BillFormatChoice {
  format: BillFormat;
  showBank: boolean;
}

/**
 * The format this bill prints in: the billing party's usual one until the
 * user picks another. A pick is for this screen only and is never saved.
 */
export function useBillFormat(detail: BillDetail | null, initial?: BillFormatChoice) {
  const [picked, setPicked] = useState<Partial<BillFormatChoice>>({});
  const usual = useMemo<BillFormatChoice>(() => {
    if (initial) return initial;
    const party = detail?.billingParty?.name || detail?.bill.billingPartyName || "";
    return {
      format: defaultBillFormat(party, (detail?.lines ?? []).map((line) => ({ consignee: line.lr?.consignee ?? "" }))),
      showBank: defaultShowBank(party),
    };
  }, [detail, initial]);
  const pick = useCallback((next: Partial<BillFormatChoice>) => setPicked((now) => ({ ...now, ...next })), []);
  const reset = useCallback(() => setPicked({}), []);
  return { choice: { ...usual, ...picked }, pick, reset };
}

export default function BillFormatPicker({ choice, onPick }: {
  choice: BillFormatChoice;
  onPick: (next: Partial<BillFormatChoice>) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <label className="flex min-w-0 items-center gap-2">
        <span className="font-medium">Bill format</span>
        <select
          className="h-9 min-w-0 rounded-md border bg-background px-2 text-sm"
          value={choice.format}
          onChange={(e) => onPick({ format: e.target.value as BillFormat })}
        >
          {BILL_FORMATS.map((f) => (
            <option key={f.value} value={f.value} title={f.hint}>{f.label}</option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" className="h-4 w-4 accent-primary" checked={choice.showBank} onChange={(e) => onPick({ showBank: e.target.checked })} />
        Bank details
      </label>
    </div>
  );
}
