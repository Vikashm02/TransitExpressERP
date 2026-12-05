import type { LR } from "@/components/lr/lr.schema";
import { calculateLR } from "./lrCalculations";

/**
 * Financials calculations use the POD's unloading weight: the LR's own
 * unloading weight is not filled when a POD is saved (the POD holds it), so
 * "Per Ton (Unloading)" hire/bill amounts would otherwise be 0. Display and
 * calculation only — the LR is never saved with this.
 */
export function withPodUnloadingWeight<T extends LR>(lr: T, podUnloadingWeight: number | null | undefined): T {
  const pod = Number(podUnloadingWeight ?? 0);
  return pod > 0 ? { ...lr, unloadingWeight: pod } : lr;
}

/**
 * Estimated advance: Hire Rate × weight under the "Hire type for advance"
 * (usually Per Ton (Loading) on the LR's loading weight) — a guide for how
 * much advance to pay before the POD is known.
 */
export function estimateAdvance(lr: LR, advanceHireType: LR["lorryHireType"], podUnloadingWeight?: number | null): number {
  return calculateLR({ ...withPodUnloadingWeight(lr, podUnloadingWeight), lorryHireType: advanceHireType }).lorryHireAmount;
}
