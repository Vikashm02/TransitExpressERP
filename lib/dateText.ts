import { format, isValid, parseISO } from "date-fns";

/** "2026-12-25" → "25 Dec 2026"; anything unreadable is shown as it is. */
export function dateText(date: string): string {
  const parsed = parseISO(date);
  return isValid(parsed) ? format(parsed, "dd MMM yyyy") : date || "No date";
}
