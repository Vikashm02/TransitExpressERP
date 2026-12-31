/** Extra charges on a bill (migration 139): detention, loading expense, ... */
export interface BillCharge {
  /** The LR it is for; "" = the whole bill. */
  lrId: string;
  description: string;
  amount: number;
}

/** A charge while it is being typed. */
export interface BillChargeDraft {
  key: number;
  lrId: string;
  description: string;
  amount: string;
}

export const CHARGE_SUGGESTIONS = ["Detention", "Loading Expense", "Unloading Expense", "Additional Charges"];

let nextKey = 0;
export function newChargeDraft(charge?: BillCharge): BillChargeDraft {
  nextKey += 1;
  return {
    key: nextKey,
    lrId: charge?.lrId ?? "",
    description: charge?.description ?? "",
    amount: charge ? String(charge.amount) : "",
  };
}

const parseAmount = (text: string) => Number(text.replace(/,/g, "").trim());

export function chargesTotal(charges: { amount: number | string }[]): number {
  const total = charges.reduce((sum, { amount }) => {
    const value = typeof amount === "string" ? parseAmount(amount) : amount;
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);
  return Math.round(total * 100) / 100;
}

/** Turns the typed rows into charges. Untouched empty rows are ignored. */
export function readChargeDrafts(
  drafts: BillChargeDraft[],
  billLrIds: string[],
): { charges: BillCharge[]; error: string | null } {
  const charges: BillCharge[] = [];
  for (const draft of drafts) {
    const description = draft.description.trim();
    if (!description && !draft.amount.trim()) continue;
    const amount = Math.round(parseAmount(draft.amount) * 100) / 100;
    if (!description) return { charges: [], error: "Write a description for every extra charge." };
    if (!(amount > 0)) return { charges: [], error: `Enter an amount above 0 for "${description}".` };
    if (draft.lrId && !billLrIds.includes(draft.lrId)) {
      return { charges: [], error: `The LR chosen for "${description}" is not on this bill. Choose another LR.` };
    }
    charges.push({ lrId: draft.lrId, description, amount });
  }
  return { charges, error: null };
}
