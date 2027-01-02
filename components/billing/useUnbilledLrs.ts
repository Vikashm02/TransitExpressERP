import { useMemo, useState } from "react";

import type { BillLineInput } from "@/components/services/billing.service";
import type { LRRecord } from "@/components/services/lr.service";
import type { PodRecord } from "@/components/services/pod.service";
import { lrSearchNumbers, matchesLrSearch, matchesPodFilter, type PodFilter } from "@/lib/billLrFilter";
import { computeBillingLine, type WeightBasis } from "@/lib/calculations/billingCalculations";
import { financialsMismatch, readRateDraft, type BillRate, type BillRateDraft } from "./billRates";
import type { RateWarning } from "./RateCheckDialog";

export interface SelectableRow {
  lr: LRRecord;
  /** What is typed for this LR (its own rate, else the bill's common one). */
  draft: BillRateDraft;
  /** The typed rate; null while it is blank or wrong. */
  typed: BillRate | null;
  rateError: string | null;
  weight: number;
  rate: number;
  freight: number;
  ready: boolean;
  hasPod: boolean;
}

interface UnbilledLrsInput {
  lrs: LRRecord[];
  pods: PodRecord[];
  /** null = every party's LRs (Create Bill, before one is chosen). */
  party: { id: number; name: string } | null;
  /** No LR can be ticked until the weight is chosen. */
  weightBasis: WeightBasis | null;
  commonRate: BillRateDraft;
  /** LRs that are on a bill although their status does not say so. */
  billedLrIds?: Set<string>;
}

/** The unbilled LRs that can go on a bill: Create Bill and Edit Bill share these rules. */
export function useUnbilledLrs({ lrs, pods, party, weightBasis, commonRate, billedLrIds }: UnbilledLrsInput) {
  // `lrs.id` is `uuid` live (not `bigint`), so selected LR ids are strings.
  const [selectedLrIds, setSelectedLrIds] = useState<Set<string>>(new Set());
  /** Rates typed for single LRs, by LR id. */
  const [ownRates, setOwnRates] = useState<Record<string, BillRateDraft>>({});
  /** Only what the LR list shows; ticked LRs stay on the bill when hidden. */
  const [lrSearch, setLrSearch] = useState("");
  const [podFilter, setPodFilter] = useState<PodFilter>("all");

  /** Every currently-unbilled LR of the selected Billing Party (all of them
   * until one is selected), with its billable Weight/Rate/Freight
   * (or `ready: false` when billing on unloading weight and there is no POD yet).
   * Older LRs have no `billingPartyId`, so they match on the exact name. */
  const selectableRows: SelectableRow[] = useMemo(() => {
    const partyName = party?.name.trim().toUpperCase() ?? "";
    return lrs
      .filter((lr) => lr.status !== "Billed" && !billedLrIds?.has(String(lr.id)))
      .filter((lr) =>
        !party ||
        (lr.billingPartyId != null
          ? lr.billingPartyId === party.id
          : (lr.customer ?? "").trim().toUpperCase() === partyName)
      )
      .map((lr) => {
        const pod = pods.find((record) => record.lrNumber === lr.lrNumber);
        const draft = ownRates[String(lr.id)] ?? commonRate;
        const { rate: typed, error: rateError } = readRateDraft(draft);
        // No rate yet: only the weight is known, and the freight stays 0.
        const billed = typed ?? { billRateType: "Per Ton (Loading)" as const, billRate: 0, guaranteedWeight: 0 };
        const line = computeBillingLine({ ...lr, ...billed }, pod, weightBasis ?? undefined);
        return { lr, draft, typed, rateError, hasPod: Boolean(pod), ...line, ready: line.ready && weightBasis !== null };
      });
  }, [lrs, pods, party, weightBasis, commonRate, ownRates, billedLrIds]);

  const selectedRows = useMemo(
    () => selectableRows.filter((row) => row.ready && selectedLrIds.has(String(row.lr.id))),
    [selectableRows, selectedLrIds]
  );

  const shownRows = useMemo(() => {
    const numbers = lrSearchNumbers(lrSearch);
    return selectableRows.filter(
      (row) => matchesPodFilter(podFilter, row.hasPod) && matchesLrSearch(numbers, row.lr.lrNumber)
    );
  }, [selectableRows, lrSearch, podFilter]);

  const filtering = podFilter !== "all" || lrSearchNumbers(lrSearch).length > 0;
  const hiddenTicked = filtering ? selectedRows.filter((row) => !shownRows.includes(row)).length : 0;

  function showAll() {
    setLrSearch("");
    setPodFilter("all");
  }

  function clearTicks() {
    setSelectedLrIds(new Set());
  }

  function reset() {
    clearTicks();
    setOwnRates({});
    showAll();
  }

  function toggleRow(row: SelectableRow) {
    if (!row.ready) return;

    // `row.lr.id` is declared `number` in `LRRecord` (a pre-existing,
    // unrelated mismatch in lr.service.ts) but is actually the `uuid`
    // string `lrs.id` at runtime — `String(...)` is a no-op on that real
    // value, just a type-safe way to key this Billing-local `Set<string>`.
    const id = String(row.lr.id);

    setSelectedLrIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function changeRate(row: SelectableRow, draft: BillRateDraft) {
    setOwnRates((current) => ({ ...current, [String(row.lr.id)]: draft }));
  }

  return {
    selectableRows, selectedRows, shownRows, selectedLrIds, filtering, hiddenTicked,
    lrSearch, setLrSearch, podFilter, setPodFilter, showAll, clearTicks, reset, toggleRow, changeRate,
  };
}

export type UnbilledLrs = ReturnType<typeof useUnbilledLrs>;

/** What is still missing in the rate of a ticked LR; null when every one is complete. */
export function missingRate(rows: SelectableRow[]): string | null {
  const unrated = rows.find((row) => !row.typed);
  return unrated ? `${unrated.lr.lrNumber}: ${unrated.rateError}` : null;
}

export function billLinesOf(rows: SelectableRow[]): BillLineInput[] {
  return rows.map((row) => ({
    lrId: String(row.lr.id),
    weight: row.weight,
    rate: row.rate,
    freight: row.freight,
  }));
}

export function rateWarningsOf(rows: SelectableRow[]): RateWarning[] {
  return rows.flatMap((row) => {
    const text = row.typed && financialsMismatch(row.lr, row.typed);
    return text ? [{ lrNumber: row.lr.lrNumber, text }] : [];
  });
}
