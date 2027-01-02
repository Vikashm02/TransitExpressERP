import { shortMoney } from "./shortMoney";

/**
 * Figures and ordering for the Billing page. Display only: built from the
 * bills already loaded, never saved.
 */
export interface OverviewBill {
  billNumber: string;
  billDate: string;
  grandTotal: number;
  lrCount: number;
  created_at?: string;
}

export interface BillingMonth {
  /** "2026-12": the start of every bill date in that month. */
  key: string;
  /** "Dec" */
  label: string;
  /** "Dec 2026" */
  fullLabel: string;
  total: number;
  count: number;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Billed amount by bill date for the last `count` months, oldest first, this month last. */
export function billingMonths(bills: OverviewBill[], today: Date, count = 6): BillingMonth[] {
  return Array.from({ length: count }, (_, index) => {
    const start = new Date(today.getFullYear(), today.getMonth() - (count - 1 - index), 1);
    const label = MONTHS[start.getMonth()];
    const key = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}`;
    const own = bills.filter((bill) => bill.billDate.startsWith(key));
    return {
      key,
      label,
      fullLabel: `${label} ${start.getFullYear()}`,
      total: own.reduce((sum, bill) => sum + bill.grandTotal, 0),
      count: own.length,
    };
  });
}

/** The same months for credit and debit notes, by note date. */
export function noteMonths(notes: { date: string; amount: number }[], today: Date): BillingMonth[] {
  return billingMonths(notes.map((note) => ({ billNumber: "", billDate: note.date, grandTotal: note.amount, lrCount: 0 })), today);
}

/** Very short amount for the small chart: "1.25 Cr", "95 L", "0.5 L", "–" for nothing. */
export function chartMoney(value: number): string {
  if (!value) return "–";
  if (Math.abs(value) < 1_00_000) return `${(value / 1_00_000).toFixed(1)} L`;
  return shortMoney(value).replace("₹ ", "").replace(/ Lakhs?$/, " L");
}

export const BILL_SORTS = [
  { key: "date-desc", label: "Newest bill date" },
  { key: "date-asc", label: "Oldest bill date" },
  { key: "created-desc", label: "Recently created" },
  { key: "created-asc", label: "First created" },
  { key: "amount-desc", label: "Highest amount" },
  { key: "amount-asc", label: "Lowest amount" },
  { key: "number-desc", label: "Bill no. high to low" },
  { key: "number-asc", label: "Bill no. low to high" },
  { key: "lrs-desc", label: "Most LRs" },
  { key: "lrs-asc", label: "Fewest LRs" },
] as const;
export type BillSort = (typeof BILL_SORTS)[number]["key"];

/** A sorted copy; equal bills keep the order they came in. */
export function sortBills<T extends OverviewBill>(bills: T[], sort: BillSort): T[] {
  const [field, direction] = sort.split("-");
  const compare = (a: T, b: T) => {
    if (field === "amount") return a.grandTotal - b.grandTotal;
    if (field === "lrs") return a.lrCount - b.lrCount;
    if (field === "number") return a.billNumber.localeCompare(b.billNumber, "en", { numeric: true });
    if (field === "created") return (a.created_at ?? "").localeCompare(b.created_at ?? "");
    return a.billDate.localeCompare(b.billDate);
  };
  return [...bills].sort((a, b) => (direction === "asc" ? compare(a, b) : compare(b, a)));
}
