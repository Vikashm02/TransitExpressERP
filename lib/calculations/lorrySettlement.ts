/**
 * Shared Financials / Lorry Expenses settlement totals.
 *
 * Total Expenses (TE) includes only:
 *   Driver Advance 1/2, Diesel Advance (historical), Loading, Unloading,
 *   Detention Charges.
 *
 * Balance Payable (BP) directional rules:
 *   Driver Advance 1/2, Diesel Advance:  TE ↑  BP ↓
 *   Loading / Unloading / Detention:     TE ↑  BP ↑
 *   Hamali / Commission / Other Expense /
 *   TDS / Other Deduction / ST Chalan /
 *   Final Amount Paid:                   TE unchanged  BP ↓
 *
 * Pending advance: a Driver Advance 1/2 amount with no date is only PLANNED
 * (to be paid later, e.g. in the evening's bulk payment). It is not counted
 * in Total Expenses / Balance Payable / Profit until its date is filled —
 * pass `driverAdvance1Date` / `driverAdvance2Date` to apply this.
 *
 * TDS: `tdsPercentage` is 0 (NIL) or 1 (1% of lorryHireAmount).
 * Balance Paid On is a date only — not used in calculations.
 */
export interface LorrySettlementInput {
  lorryHireAmount: number;
  /** Driver Advance 1 (existing `driverAdvance` column). */
  driverAdvance?: number;
  driverAdvance2?: number;
  /** Paid dates. When given (even ""), an advance without a date is pending and not counted. */
  driverAdvance1Date?: string | null;
  driverAdvance2Date?: string | null;
  /** Historical only — hidden from new Financials UI, still applied when present. */
  dieselAdvance?: number;
  loadingCharges?: number;
  unloadingCharges?: number;
  detentionCharges?: number;
  hamali?: number;
  commission?: number;
  otherExpense?: number;
  stChalan?: number;
  otherDeduction?: number;
  /** Actual final payment clearing remaining balance — BP ↓, TE unchanged. */
  finalAmountPaid?: number;
  /** 0 ("NIL") or 1 ("1%") — same meaning as pods.tds_percentage. */
  tdsPercentage?: number;
}

export interface LorrySettlementResult {
  /** Sum of expense types that increase Total Expenses. */
  totalExpenses: number;
  /** 1% of `lorryHireAmount` when `tdsPercentage` is 1, else 0. */
  tdsAmount: number;
  /** Lorry Hire Amount adjusted per the directional rules above. */
  balancePayable: number;
}

export function calculateLorrySettlement(input: LorrySettlementInput): LorrySettlementResult {
  const {
    lorryHireAmount,
    driverAdvance1Date,
    driverAdvance2Date,
    dieselAdvance = 0,
    loadingCharges = 0,
    unloadingCharges = 0,
    detentionCharges = 0,
    hamali = 0,
    commission = 0,
    otherExpense = 0,
    stChalan = 0,
    otherDeduction = 0,
    finalAmountPaid = 0,
    tdsPercentage = 0,
  } = input;
  const driverAdvance = countedAdvance(input.driverAdvance, driverAdvance1Date);
  const driverAdvance2 = countedAdvance(input.driverAdvance2, driverAdvance2Date);

  const totalExpenses =
    driverAdvance +
    driverAdvance2 +
    dieselAdvance +
    loadingCharges +
    unloadingCharges +
    detentionCharges;

  const tdsAmount = (tdsPercentage / 100) * lorryHireAmount;

  const balancePayable =
    lorryHireAmount -
    driverAdvance -
    driverAdvance2 -
    dieselAdvance +
    loadingCharges +
    unloadingCharges +
    detentionCharges -
    hamali -
    commission -
    otherExpense -
    tdsAmount -
    otherDeduction -
    stChalan -
    finalAmountPaid;

  return { totalExpenses, tdsAmount, balancePayable };
}

/** An advance counts once paid (dated). Without the date argument it always counts (older callers). */
function countedAdvance(amount: number | undefined, date: string | null | undefined): number {
  if (date === undefined) return amount ?? 0;
  return (date ?? "").trim() ? amount ?? 0 : 0;
}

/** Planned advances still to be paid: amount entered, date empty. */
export function pendingAdvances(expense: {
  driverAdvance?: number;
  driverAdvance1Date?: string | null;
  driverAdvance2?: number;
  driverAdvance2Date?: string | null;
}): { slot: 1 | 2; amount: number }[] {
  const out: { slot: 1 | 2; amount: number }[] = [];
  if ((expense.driverAdvance ?? 0) > 0 && !(expense.driverAdvance1Date ?? "").trim()) out.push({ slot: 1, amount: expense.driverAdvance ?? 0 });
  if ((expense.driverAdvance2 ?? 0) > 0 && !(expense.driverAdvance2Date ?? "").trim()) out.push({ slot: 2, amount: expense.driverAdvance2 ?? 0 });
  return out;
}

/** Financials Profit/Loss = Bill Amount − Total Expenses (not Hire). */
export function calculateFinancialProfitLoss(billAmount: number, totalExpenses: number): number {
  return billAmount - totalExpenses;
}
