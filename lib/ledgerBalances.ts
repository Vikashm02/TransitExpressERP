/**
 * Balance per Billing Party for the Ledger's "By List" view.
 *
 * Same accounting rule as `getLedgerStatement` (ledger.service.ts): a Bill
 * is the Debit, a Credit Note's `amount` is the whole Credit, `deduction`
 * is ignored and Debit Notes are excluded. So each balance here equals the
 * closing balance of that party's ledger over its full period.
 */
export interface PartyBalance<P> {
  party: P;
  billed: number;
  received: number;
  /** Positive = the party owes us; negative = the party has paid extra. */
  balance: number;
  /** First and last Bill / Credit Note date, "" when there are none. */
  firstDate: string;
  lastDate: string;
  /** Date of the latest money received, "" when none was ever received. */
  lastPaymentDate: string;
  /** All money received on that date. */
  lastPaymentAmount: number;
}

interface BillInput {
  billingPartyId: number;
  billDate: string;
  grandTotal: number;
}

interface CreditNoteInput {
  billingPartyId: number;
  noteDate: string;
  amount: number;
}

const toPaise = (value: number) => Math.round(Number(value) * 100);

/** Every party, highest balance first; equal balances go by name. */
export function buildPartyBalances<P extends { id: number; name: string }>(
  parties: P[],
  bills: BillInput[],
  creditNotes: CreditNoteInput[]
): PartyBalance<P>[] {
  const totals = new Map<
    number,
    { billed: number; received: number; first: string; last: string; paidOn: string; paid: number }
  >();

  function add(partyId: number, date: string, billed: number, received: number) {
    const entry = totals.get(partyId) ?? { billed: 0, received: 0, first: date, last: date, paidOn: "", paid: 0 };
    entry.billed += billed;
    entry.received += received;
    if (date < entry.first) entry.first = date;
    if (date > entry.last) entry.last = date;
    if (received > 0 && date >= entry.paidOn) {
      entry.paid = date === entry.paidOn ? entry.paid + received : received;
      entry.paidOn = date;
    }
    totals.set(partyId, entry);
  }

  for (const bill of bills) add(bill.billingPartyId, bill.billDate, toPaise(bill.grandTotal), 0);
  for (const note of creditNotes) add(note.billingPartyId, note.noteDate, 0, toPaise(note.amount));

  return parties
    .map((party) => {
      const entry = totals.get(party.id);
      const billed = entry?.billed ?? 0;
      const received = entry?.received ?? 0;

      return {
        party,
        billed: billed / 100,
        received: received / 100,
        balance: (billed - received) / 100,
        firstDate: entry?.first ?? "",
        lastDate: entry?.last ?? "",
        lastPaymentDate: entry?.paidOn ?? "",
        lastPaymentAmount: (entry?.paid ?? 0) / 100,
      };
    })
    .sort((a, b) => b.balance - a.balance || a.party.name.localeCompare(b.party.name));
}

/** Dates that cover every entry of the party, up to today or its last entry. */
export function fullLedgerPeriod(
  row: { firstDate: string; lastDate: string },
  today: string
): { fromDate: string; toDate: string } {
  return {
    fromDate: row.firstDate && row.firstDate < today ? row.firstDate : today,
    toDate: row.lastDate > today ? row.lastDate : today,
  };
}

export type BalanceStatus = "due" | "settled" | "extra";

export function balanceStatus(balance: number): BalanceStatus {
  return balance > 0 ? "due" : balance < 0 ? "extra" : "settled";
}

/** Whole days from one "yyyy-MM-dd" date to another. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** "late" = over 60 days, "slow" = 31-60 days, "recent" = up to 30 days since
 * the last payment, or since the first bill when it never paid. "none" =
 * nothing to follow up: no money is due, or the first bill is still new. */
export type PaymentLevel = "late" | "slow" | "recent" | "none";

/** How long ago the party last paid; null when it has no bills or payments. */
export function lastPaymentInfo(
  row: { balance: number; firstDate: string; lastPaymentDate: string },
  today: string
): { days: number | null; ago: string; level: PaymentLevel } | null {
  if (!row.firstDate) return null;

  const days = row.lastPaymentDate ? daysBetween(row.lastPaymentDate, today) : null;
  const since = days ?? daysBetween(row.firstDate, today);
  const ago = since < 0 ? "" : since === 0 ? "today" : since === 1 ? "yesterday" : `${since} days ago`;
  const due = balanceStatus(row.balance) === "due";
  const level = !due ? "none" : since > 60 ? "late" : since > 30 ? "slow" : days === null ? "none" : "recent";

  return { days, ago, level };
}

/** Whole percent of the billed amount received; 100 only when nothing is due. */
export function receivedPercent(row: { billed: number; received: number }): number {
  if (row.billed <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((toPaise(row.received) * 100) / toPaise(row.billed))));
}

/** `toReceive` adds only what parties owe; extra payments don't reduce it. */
export function summarizeBalances(rows: { billed: number; received: number; balance: number }[]) {
  const counts: Record<BalanceStatus, number> = { due: 0, settled: 0, extra: 0 };
  let toReceive = 0;
  let billed = 0;
  let received = 0;

  for (const row of rows) {
    counts[balanceStatus(row.balance)] += 1;
    if (row.balance > 0) toReceive += toPaise(row.balance);
    billed += toPaise(row.billed);
    received += toPaise(row.received);
  }

  return { counts, toReceive: toReceive / 100, billed: billed / 100, received: received / 100 };
}
