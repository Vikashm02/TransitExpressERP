import type { LRRecord } from "@/components/services/lr.service";

/**
 * The bill rate typed on a bill. It belongs to that bill only: it is saved on
 * the bill's own lines and never written to the LR or to Financials. The rate
 * in Financials (kept on the LR) is only used to warn when it is different.
 */
export const BILL_RATE_KINDS = ["Per Ton", "Fixed", "Guaranteed Weight"] as const;
export type BillRateKind = (typeof BILL_RATE_KINDS)[number];

/** A rate while it is being typed. */
export interface BillRateDraft {
  kind: BillRateKind | "";
  rate: string;
  guaranteedWeight: string;
}

export const EMPTY_RATE_DRAFT: BillRateDraft = { kind: "", rate: "", guaranteedWeight: "" };

/** A rate in the same shape as on the LR, so billingCalculations.ts works unchanged. */
export type BillRate = Pick<LRRecord, "billRateType" | "billRate" | "guaranteedWeight">;

const typedNumber = (text: string) => {
  const plain = text.replace(/,/g, "").trim();
  return /^(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : NaN;
};

export const isBlankRateDraft = (draft: BillRateDraft) => !draft.rate.trim() && !draft.guaranteedWeight.trim();

/** The rate, or what is still missing or wrong in it. */
export function readRateDraft(draft: BillRateDraft): { rate: BillRate | null; error: string | null } {
  const fail = (error: string) => ({ rate: null, error });
  if (!draft.kind) return fail("Choose the rate type.");
  if (!draft.rate.trim()) return fail("Enter the bill rate.");
  const billRate = typedNumber(draft.rate);
  if (!(billRate > 0)) return fail("The bill rate must be a number above 0.");
  let guaranteedWeight = 0;
  if (draft.kind === "Guaranteed Weight") {
    guaranteedWeight = typedNumber(draft.guaranteedWeight);
    if (!(guaranteedWeight > 0)) return fail("Enter the guaranteed weight in MT.");
  }
  // The bill's own loading/unloading choice decides the weight of a per-ton rate.
  return { rate: { billRateType: draft.kind === "Per Ton" ? "Per Ton (Loading)" : draft.kind, billRate, guaranteedWeight }, error: null };
}

/** The LR's rate in Financials; null when none has been added yet. */
export function financialsRate(lr: BillRate): BillRate | null {
  return Number(lr.billRate) > 0
    ? { billRateType: lr.billRateType, billRate: Number(lr.billRate), guaranteedWeight: Number(lr.guaranteedWeight) || 0 }
    : null;
}

const isPerTon = (rate: BillRate) => rate.billRateType.startsWith("Per Ton");

/** "₹1,900 per MT", "₹22,000 fixed", "₹1,460 × 25 MT guaranteed". */
export function rateText(rate: BillRate, showWeight = false): string {
  const amount = `₹${rate.billRate.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  if (rate.billRateType === "Fixed") return `${amount} fixed`;
  if (rate.billRateType === "Guaranteed Weight") return `${amount} × ${rate.guaranteedWeight} MT guaranteed`;
  return `${amount} per MT${showWeight ? (rate.billRateType === "Per Ton (Loading)" ? " on loading weight" : " on unloading weight") : ""}`;
}

/**
 * What to tell the user when the bill's rate is not the one in Financials;
 * null when they agree. `compareWeight`: also tell loading and unloading
 * per-ton rates apart (upload, where the sheet names the weight).
 */
export function financialsMismatch(lr: BillRate, bill: BillRate, compareWeight = false): string | null {
  const saved = financialsRate(lr);
  if (!saved) return `no bill rate in Financials yet, this bill: ${rateText(bill, compareWeight)}`;
  const sameType = saved.billRateType === bill.billRateType || (!compareWeight && isPerTon(saved) && isPerTon(bill));
  const same = sameType && Math.abs(saved.billRate - bill.billRate) < 0.005
    && (bill.billRateType !== "Guaranteed Weight" || Math.abs(saved.guaranteedWeight - bill.guaranteedWeight) < 0.0005);
  return same ? null : `Financials: ${rateText(saved, compareWeight)}, this bill: ${rateText(bill, compareWeight)}`;
}
