import type { LRRecord } from "@/components/services/lr.service";
import type { PodRecord } from "@/components/services/pod.service";

/** Which weight a bill is made on (chosen once per bill, in Create Bill). */
export type WeightBasis = "loading" | "unloading";

export interface BillingLine {
  /** false only when the unloading weight is needed and the POD has none yet. */
  ready: boolean;
  weight: number;
  rate: number;
  freight: number;
}

/**
 * Determines the billable Weight / Rate / Freight for an LR, per the four
 * Bill Rate Type rules:
 *
 *   - Fixed:              weight = Loading Weight (reference only, not used
 *                          in the calculation); freight = Bill Rate directly.
 *   - Per Ton (Loading):  freight = Loading Weight x Bill Rate.
 *   - Per Ton (Unloading): freight = POD Unloading Weight x Bill Rate.
 *                          Not "ready" until a POD with unloading weight
 *                          exists — never falls back to Loading Weight.
 *   - Guaranteed Weight:  freight = Bill Rate's own Guaranteed Weight x
 *                          Bill Rate (the LR's `guaranteedWeight` field,
 *                          never Lorry Hire's).
 *
 * `basis` is the bill's own loading/unloading choice. It decides the weight
 * for Fixed (shown only, the amount stays the fixed rate) and both Per Ton
 * types (amount = that weight x rate). Guaranteed Weight ignores it. Without
 * a `basis` (bulk upload) the LR's rate type decides, as above.
 *
 * Reads ONLY Bill Rate data (billRateType / billRate / loadingWeight /
 * guaranteedWeight) plus the linked POD's unloadingWeight. Intentionally
 * never reads lorryHireRate / lorryHireType / lorryHireGuaranteedWeight /
 * lorryHireAmount — the Billing module has zero dependency on Lorry Hire.
 */
export function computeBillingLine(lr: LRRecord, pod: PodRecord | undefined, basis?: WeightBasis): BillingLine {
  const rate = lr.billRate;

  if (basis && (lr.billRateType === "Fixed" || lr.billRateType === "Per Ton (Loading)" || lr.billRateType === "Per Ton (Unloading)")) {
    const weight = basis === "loading" ? lr.loadingWeight : pod?.unloadingWeight ?? 0;
    if (basis === "unloading" && weight <= 0) return { ready: false, weight: 0, rate, freight: 0 };
    return { ready: true, weight, rate, freight: lr.billRateType === "Fixed" ? rate : weight * rate };
  }

  switch (lr.billRateType) {
    case "Fixed":
      return { ready: true, weight: lr.loadingWeight, rate, freight: rate };

    case "Per Ton (Loading)":
      return { ready: true, weight: lr.loadingWeight, rate, freight: lr.loadingWeight * rate };

    case "Per Ton (Unloading)": {
      const unloadingWeight = pod?.unloadingWeight ?? 0;

      if (unloadingWeight <= 0) {
        return { ready: false, weight: 0, rate, freight: 0 };
      }

      return { ready: true, weight: unloadingWeight, rate, freight: unloadingWeight * rate };
    }

    case "Guaranteed Weight":
      return {
        ready: true,
        weight: lr.guaranteedWeight,
        rate,
        freight: lr.guaranteedWeight * rate,
      };

    default:
      return { ready: false, weight: 0, rate, freight: 0 };
  }
}

/**
 * Which weight an existing bill was made on, told from its own lines. null when
 * it is not certain: a line matches neither weight, or every line matches both.
 */
export function weightBasisOfLines(lines: { weight: number; loadingWeight?: number; unloadingWeight?: number }[]): WeightBasis | null {
  const all = (key: "loadingWeight" | "unloadingWeight") =>
    lines.length > 0 && lines.every((line) => Math.abs(line.weight - Number(line[key] ?? NaN)) < 0.0005);
  const loading = all("loadingWeight");
  return loading === all("unloadingWeight") ? null : loading ? "loading" : "unloading";
}
