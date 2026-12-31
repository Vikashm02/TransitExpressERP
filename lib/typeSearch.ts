/** Matching for the "type in the box" lookups (components/lookup/TypeSearchInput.tsx). */

/** Lower case, punctuation as spaces: "M/S ABC LTD - NORTH" → "m s abc ltd north". */
function normalize(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

function matches(text: string, words: string[]): boolean {
  const spaced = normalize(text);
  // Also without spaces, so "sampletech" finds "SAMPLE TECH" and
  // "ka01d0001" finds "KA01D 0001".
  const joined = spaced.replaceAll(" ", "");
  return words.every((word) => spaced.includes(word) || joined.includes(word));
}

/**
 * Rows whose `primary` text has every typed word, in any order. `secondary`
 * (codes, GST, city...) is looked at only when no primary text matches, so
 * part of a code or GST number never clutters a search by name. The given
 * order is kept. Nothing typed = every row.
 */
export function searchRows<T>(
  rows: T[],
  query: string,
  primary: (row: T) => string,
  secondary?: (row: T) => string
): T[] {
  const words = normalize(query).split(" ").filter(Boolean);
  if (words.length === 0) return query.trim() ? [] : rows;

  const found = rows.filter((row) => matches(primary(row), words));
  if (found.length > 0 || !secondary) return found;

  return rows.filter((row) => matches(`${primary(row)} ${secondary(row)}`, words));
}
