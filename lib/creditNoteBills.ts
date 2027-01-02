/** Bill numbers on a credit note: which bills a payment is for. Display and
 * selection only; no balance is ever calculated from these. */

/** "Against Bill 101" / "Against Bills 101, 102" */
export function againstBillText(billNumbers: string[]): string {
  return `Against Bill${billNumbers.length === 1 ? "" : "s"} ${billNumbers.join(", ")}`;
}

/** "101, 102 / 103" → ["101", "102", "103"]; repeats are dropped. */
export function splitBillNumbers(text: string): string[] {
  return [...new Set(text.split(/[,;/&\n]+/).map((part) => part.trim()).filter(Boolean))];
}

interface NoteBills {
  id: number;
  creditNoteNumber: string;
  billNumbers: string[];
}

/** Bill number → the other credit notes that already have it. */
export function notesByBill(notes: NoteBills[], exceptNoteId?: number): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const note of notes) {
    if (note.id === exceptNoteId) continue;
    for (const number of note.billNumbers) found.set(number, [...(found.get(number) ?? []), note.creditNoteNumber]);
  }
  return found;
}

export interface PickerBill {
  billNumber: string;
  billDate: string;
  grandTotal: number;
}

/** Bills without a payment first, then newest first. */
export function sortForPicking<T extends PickerBill>(bills: T[], used: Map<string, string[]>): T[] {
  return [...bills].sort(
    (a, b) =>
      Number(used.has(a.billNumber)) - Number(used.has(b.billNumber)) ||
      b.billDate.localeCompare(a.billDate) ||
      b.billNumber.localeCompare(a.billNumber, "en", { numeric: true })
  );
}

/** Total of the chosen bills, added in paise. */
export function billsTotal(bills: { grandTotal: number }[]): number {
  return bills.reduce((sum, bill) => sum + Math.round(Number(bill.grandTotal) * 100), 0) / 100;
}
