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
  const totals = new Map<number, { billed: number; received: number; first: string; last: string }>();

  function add(partyId: number, date: string, billed: number, received: number) {
    const entry = totals.get(partyId) ?? { billed: 0, received: 0, first: date, last: date };
    entry.billed += billed;
    entry.received += received;
    if (date < entry.first) entry.first = date;
    if (date > entry.last) entry.last = date;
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
