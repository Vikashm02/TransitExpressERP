/**
 * Next credit/debit note number for a Billing Party: "{prefix}001", "{prefix}002"...
 *
 * One more than the party's number of notes, as always, unless a higher number
 * is already in use: after an older note is deleted the count alone would give
 * a number that exists. import_upload() (migration 140) follows the same rule.
 */
export function nextNoteNumber(prefix: string, partyNoteCount: number, existingNumbers: string[]): string {
  const highest = existingNumbers.reduce((max, number) => {
    const digits = number.startsWith(prefix) ? number.slice(prefix.length) : "";
    return /^\d{1,9}$/.test(digits) ? Math.max(max, Number(digits)) : max;
  }, 0);
  return `${prefix}${String(Math.max(partyNoteCount, highest) + 1).padStart(3, "0")}`;
}
