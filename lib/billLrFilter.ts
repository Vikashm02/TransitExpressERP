/** Finding LRs on the Create Bill screen. Changes only which rows are shown:
 * what is ticked, and every weight, rate and total, stays as it is. */

export type PodFilter = "all" | "made" | "pending";

/** "20238, lr 20239" → ["20238", "20239"]; repeats are dropped. */
export function lrSearchNumbers(text: string): string[] {
  const words = text.toUpperCase().split(/[\s,;]+/).map(compact).filter((word) => word && word !== "LR");
  return [...new Set(words)];
}

function compact(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, "");
}

/** True when nothing is typed, or any typed number is part of this LR number. */
export function matchesLrSearch(numbers: string[], lrNumber: string): boolean {
  if (numbers.length === 0) return true;
  const own = compact(lrNumber.toUpperCase());
  return numbers.some((number) => own.includes(number));
}

export function matchesPodFilter(filter: PodFilter, hasPod: boolean): boolean {
  return filter === "all" || (filter === "made") === hasPod;
}
