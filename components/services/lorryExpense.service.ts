import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/supabaseFetchAll";
import { objectToCamelCase, objectToSnakeCase, omitServerFields } from "@/lib/caseMapping";
import type {
  LorryExpense,
  LorryExpenseStatus,
} from "@/components/lorryExpense/lorryExpense.schema";
import { emitNotificationEvent } from "@/components/services/notification.service";

/** A persisted Financials / Lorry Expense row — one per LR (`lr_id` UNIQUE). */
export interface LorryExpenseRecord extends LorryExpense {
  id: number;
  /** Draft vs finalized entry (migration 034). Defaults to final. */
  entryStatus: "draft" | "final";
  created_at?: string;
}

function normalizeExpenseStatus(value: unknown): LorryExpenseStatus {
  return value === "pending" ? "pending" : "completed";
}

const TABLE = "lorry_expenses";

const DATE_KEYS = [
  "driverAdvance1Date",
  "driverAdvance2Date",
  "balancePaidOn",
] as const;

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function toRow(values: LorryExpense) {
  const row = objectToSnakeCase(values);
  // Digits break generic toSnakeCase (driverAdvance1Date → driver_advance1_date).
  delete row.driver_advance1_date;
  delete row.driver_advance2_date;
  delete row.driver_advance2;
  row.driver_advance_1_date = emptyToNull(values.driverAdvance1Date);
  row.driver_advance_2_date = emptyToNull(values.driverAdvance2Date);
  row.driver_advance_2 = values.driverAdvance2;
  row.balance_paid_on = emptyToNull(values.balancePaidOn);
  return row;
}

function fromRow(row: Record<string, unknown>): LorryExpenseRecord {
  const { id, created_at, updated_at: _updated_at, entry_status, ...rest } = row;

  const expense = objectToCamelCase<LorryExpense>(rest);
  const record = expense as Record<string, unknown>;

  for (const key of DATE_KEYS) {
    if (record[key] == null) record[key] = "";
  }

  if (record.driverAdvance2 == null) record.driverAdvance2 = 0;
  if (record.detentionCharges == null) record.detentionCharges = 0;
  if (record.brokerName == null) record.brokerName = "";
  if (record.beneficiaryName == null) record.beneficiaryName = "";
  if (record.stChalan == null) record.stChalan = 0;
  if (record.tdsPercentage == null) record.tdsPercentage = 0;
  if (record.otherDeduction == null) record.otherDeduction = 0;
  if (record.finalAmountPaid == null) record.finalAmountPaid = 0;
  if (record.remarks == null) record.remarks = "";
  record.expenseStatus = normalizeExpenseStatus(record.expenseStatus);
  // Live `lorry_expenses.lr_id` is uuid; keep a string for Zod / UI.
  record.lrId = String(record.lrId ?? "");

  return {
    ...(record as LorryExpense),
    id: id as number,
    entryStatus: entry_status === "draft" ? "draft" : "final",
    created_at: created_at as string | undefined,
  };
}

export async function getLorryExpenses(): Promise<LorryExpenseRecord[]> {
  const data = await fetchAllPages((from, to) =>
    supabase
      .from(TABLE)
      .select("*")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to)
  );

  return data.map(fromRow);
}

/** `lrId` is the live `lrs.id` uuid string (`lorry_expenses.lr_id` is uuid). */
export async function getLorryExpenseByLrId(lrId: string): Promise<LorryExpenseRecord | null> {
  const { data, error } = await supabase
    .from(TABLE)
    .select("*")
    .eq("lr_id", lrId)
    .maybeSingle();

  if (error) throw error;

  return data ? fromRow(data) : null;
}

/** Distinct non-empty broker names from saved Financials rows (DB-backed suggestions). */
export async function getBrokerNameSuggestions(): Promise<string[]> {
  const data = await fetchAllPages((from, to) =>
    supabase.from(TABLE).select("id, broker_name").order("id", { ascending: true }).range(from, to)
  );
  return uniqueNonEmpty(data.map((row) => String(row.broker_name ?? "")));
}

/** Distinct non-empty beneficiary names from saved Financials rows. */
export async function getBeneficiaryNameSuggestions(): Promise<string[]> {
  const data = await fetchAllPages((from, to) =>
    supabase.from(TABLE).select("id, beneficiary_name").order("id", { ascending: true }).range(from, to)
  );
  return uniqueNonEmpty(data.map((row) => String(row.beneficiary_name ?? "")));
}

function uniqueNonEmpty(values: string[]): string[] {
  return Array.from(
    new Set(values.map((value) => value.trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));
}

export async function createLorryExpense(values: LorryExpense): Promise<LorryExpenseRecord> {
  const { data, error } = await supabase
    .from(TABLE)
    .insert(toRow(values))
    .select()
    .single();

  if (error) throw error;

  const record = fromRow(data);
  if (record.entryStatus !== "draft") {
    void emitNotificationEvent({
      ruleKey: "financials.created",
      title: "Financials created",
      body: `Financial entry for LR #${record.lrId}`,
      href: "/lorry-expenses",
      payload: { id: record.id, lrId: record.lrId },
    });
  }
  return record;
}

export async function updateLorryExpense(id: number, values: LorryExpense): Promise<LorryExpenseRecord> {
  const sanitized = omitServerFields(values as unknown as Record<string, unknown>) as LorryExpense;

  const { data, error } = await supabase
    .from(TABLE)
    .update(toRow(sanitized))
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;

  const record = fromRow(data);
  if (record.entryStatus !== "draft") {
    void emitNotificationEvent({
      ruleKey: "financials.updated",
      title: "Financials updated",
      body: `Financial entry for LR #${record.lrId}`,
      href: "/lorry-expenses",
      payload: { id: record.id, lrId: record.lrId },
    });

    if (
      values.finalAmountPaid != null ||
      values.stChalan != null ||
      values.otherDeduction != null ||
      values.tdsPercentage != null ||
      values.balancePaidOn != null
    ) {
      void emitNotificationEvent({
        ruleKey: "financials.settlement_updated",
        title: "Settlement updated",
        body: `Settlement fields changed for LR #${record.lrId}`,
        href: "/lorry-expenses",
        payload: { id: record.id, lrId: record.lrId },
      });
    }
  }

  return record;
}

export async function deleteLorryExpense(id: number): Promise<void> {
  const { error } = await supabase.from(TABLE).delete().eq("id", id);

  if (error) throw error;
}

/* ==========================================================
   PAY PENDING ADVANCES (migration 130)
   Fills only the paid date of the ticked pending advances; the amount
   typed must equal their total, or nothing is saved.
========================================================== */

export interface PendingAdvancePayment {
  expenseId: number;
  slot: 1 | 2;
  amount: number;
}

export async function payPendingAdvances(
  items: PendingAdvancePayment[],
  paymentDate: string,
  amountPaid: number
): Promise<{ advancesPaid: number; total: number }> {
  const { data, error } = await supabase.rpc("pay_pending_advances", {
    p_items: items.map((i) => ({ expense_id: i.expenseId, slot: i.slot, amount: i.amount })),
    p_payment_date: paymentDate,
    p_amount: amountPaid,
  });
  if (error) throw error;
  const d = (data ?? {}) as Record<string, unknown>;
  return { advancesPaid: Number(d.advancesPaid ?? 0), total: Number(d.total ?? 0) };
}
