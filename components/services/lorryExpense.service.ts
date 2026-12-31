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

/** Also used by the bulk upload, so both save the same columns. */
export function lorryExpenseToRow(values: LorryExpense) {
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
  if (record.advanceHireType == null) record.advanceHireType = "Per Ton (Loading)";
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

/** LR ids (uuid strings) that already have a Financials entry. Read-only. */
export async function getLrIdsWithFinancials(): Promise<Set<string>> {
  const data = await fetchAllPages((from, to) =>
    supabase.from(TABLE).select("id, lr_id").order("id", { ascending: true }).range(from, to)
  );
  return new Set(data.map((row) => String(row.lr_id ?? "")).filter(Boolean));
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
    .insert(lorryExpenseToRow(values))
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
    .update(lorryExpenseToRow(sanitized))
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

/** A saved bulk payment (migration 131) — what the JPG receipt shows. */
export interface PaymentReceipt {
  receiptNo: string;
  kind: "advance" | "balance";
  beneficiary: string;
  paymentDate: string;
  total: number;
  creditUsed: number;
  amountPaid: number;
  /** hireRate: the LR's lorry hire rate as printed, e.g. "₹810 / MT (Loading)" ("" if unknown). */
  lines: { lrNumber: string; vehicleNumber: string; lrDate: string; route: string; hireRate: string; kind: string; amount: number }[];
  /** Bank paid slip in the private "payment-slips" storage ("" when none; migration 133). */
  bankSlipPath: string;
  /** When / to whom the receipt was mailed ("" = not mailed yet; migration 134). */
  emailedAt: string;
  emailedTo: string;
}

/** LR lorry hire rate for the slip: "₹810 / MT (Loading)", "₹45,000 Fixed". */
export function formatHireRate(type: unknown, rate: unknown): string {
  const value = Number(rate);
  if (!Number.isFinite(value) || value <= 0) return "";
  const amount = `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const kind = String(type ?? "").trim();
  if (!kind || kind === "Fixed") return `${amount} Fixed`;
  const perTon = /^Per Ton(?: \((.+)\))?$/.exec(kind);
  if (perTon) return `${amount} / MT${perTon[1] ? ` (${perTon[1]})` : ""}`;
  return `${amount} (${kind})`;
}

/** Adds each LR's lorry hire rate to a just-saved receipt (read-only; the slip still works without it). */
async function withHireRates(receipt: PaymentReceipt): Promise<PaymentReceipt> {
  const numbers = Array.from(new Set(receipt.lines.map((l) => l.lrNumber).filter(Boolean)));
  if (numbers.length === 0) return receipt;
  const { data, error } = await supabase.from("lrs").select("lr_number, lorry_hire_type, lorry_hire_rate").in("lr_number", numbers);
  if (error) {
    console.error("Lorry hire rates for the receipt could not be loaded", error);
    return receipt;
  }
  const rates = new Map((data ?? []).map((lr) => [String(lr.lr_number), formatHireRate(lr.lorry_hire_type, lr.lorry_hire_rate)]));
  return { ...receipt, lines: receipt.lines.map((l) => ({ ...l, hireRate: rates.get(l.lrNumber) ?? l.hireRate })) };
}

function toReceipt(data: unknown): PaymentReceipt {
  const d = (data ?? {}) as Record<string, unknown>;
  const lines = Array.isArray(d.lines) ? (d.lines as Record<string, unknown>[]) : [];
  return {
    receiptNo: String(d.receiptNo ?? ""),
    kind: d.kind === "balance" ? "balance" : "advance",
    beneficiary: String(d.beneficiary ?? ""),
    paymentDate: String(d.paymentDate ?? ""),
    total: Number(d.total ?? 0),
    creditUsed: Number(d.creditUsed ?? 0),
    amountPaid: Number(d.amountPaid ?? 0),
    bankSlipPath: "",
    emailedAt: "",
    emailedTo: "",
    lines: lines.map((l) => ({
      lrNumber: String(l.lrNumber ?? ""),
      vehicleNumber: String(l.vehicleNumber ?? ""),
      lrDate: String(l.lrDate ?? ""),
      route: String(l.route ?? ""),
      hireRate: "",
      kind: String(l.kind ?? ""),
      amount: Number(l.amount ?? 0),
    })),
  };
}

/** Advances: fills only the paid dates; amount paid + credit must equal the ticked total. */
export async function payPendingAdvances(
  items: PendingAdvancePayment[],
  paymentDate: string,
  amountPaid: number,
  creditUsed: number,
  beneficiary: string
): Promise<PaymentReceipt> {
  const { data, error } = await supabase.rpc("pay_pending_advances", {
    p_items: items.map((i) => ({ expense_id: i.expenseId, slot: i.slot, amount: i.amount })),
    p_payment_date: paymentDate,
    p_amount: amountPaid,
    p_credit_used: creditUsed,
    p_beneficiary: beneficiary,
  });
  if (error) throw error;
  return withHireRates(toReceipt(data));
}

/** Balances (POD created): adds to Final Amount Paid and sets Balance Paid On. */
export async function payLrBalances(
  items: { expenseId: number; amount: number }[],
  paymentDate: string,
  amountPaid: number,
  creditUsed: number,
  beneficiary: string
): Promise<PaymentReceipt> {
  const { data, error } = await supabase.rpc("pay_lr_balances", {
    p_items: items.map((i) => ({ expense_id: i.expenseId, amount: i.amount })),
    p_payment_date: paymentDate,
    p_amount: amountPaid,
    p_credit_used: creditUsed,
    p_beneficiary: beneficiary,
  });
  if (error) throw error;
  return withHireRates(toReceipt(data));
}

const LINE_KIND_LABEL: Record<string, string> = {
  advance1: "Driver Advance 1",
  advance2: "Driver Advance 2",
  balance: "Balance",
};

/**
 * Saved receipts of one kind (newest first), rebuilt from the payment
 * register so they can be viewed and shared again. Read-only.
 * LR date and route come from the LR as it is today.
 */
export async function getPaymentHistory(kind: "advance" | "balance"): Promise<PaymentReceipt[]> {
  const payments = await fetchAllPages((from, to) =>
    supabase
      .from("financial_payments")
      .select("id, kind, receipt_no, beneficiary, payment_date, total_due, credit_used, amount_paid, bank_slip_path, receipt_emailed_at, receipt_emailed_to, financial_payment_lines(id, lr_id, lr_number, vehicle_number, line_kind, amount)")
      .eq("kind", kind)
      .order("payment_date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to)
  );

  type Line = { id: number; lr_id: string | null; lr_number: string | null; vehicle_number: string | null; line_kind: string; amount: number };
  const lrIds = Array.from(new Set(payments.flatMap((p) =>
    ((p.financial_payment_lines ?? []) as Line[]).map((l) => l.lr_id).filter((id): id is string => Boolean(id)))));
  const lrInfo = new Map<string, { lrDate: string; route: string; hireRate: string }>();
  for (let i = 0; i < lrIds.length; i += 200) {
    const { data, error } = await supabase.from("lrs").select("id, lr_date, from_station, to_station, lorry_hire_type, lorry_hire_rate").in("id", lrIds.slice(i, i + 200));
    if (error) throw error;
    for (const lr of data ?? []) {
      lrInfo.set(String(lr.id), {
        lrDate: String(lr.lr_date ?? ""),
        route: `${lr.from_station ?? ""} → ${lr.to_station ?? ""}`,
        hireRate: formatHireRate(lr.lorry_hire_type, lr.lorry_hire_rate),
      });
    }
  }

  return payments.map((p) => ({
    receiptNo: String(p.receipt_no ?? ""),
    kind: p.kind === "balance" ? "balance" : "advance",
    beneficiary: String(p.beneficiary ?? ""),
    paymentDate: String(p.payment_date ?? ""),
    total: Number(p.total_due ?? 0),
    creditUsed: Number(p.credit_used ?? 0),
    amountPaid: Number(p.amount_paid ?? 0),
    bankSlipPath: String(p.bank_slip_path ?? ""),
    emailedAt: String(p.receipt_emailed_at ?? ""),
    emailedTo: String(p.receipt_emailed_to ?? ""),
    lines: ((p.financial_payment_lines ?? []) as Line[])
      .slice()
      .sort((a, b) => a.id - b.id)
      .map((l) => ({
        lrNumber: String(l.lr_number ?? ""),
        vehicleNumber: String(l.vehicle_number ?? ""),
        lrDate: l.lr_id ? lrInfo.get(l.lr_id)?.lrDate ?? "" : "",
        route: l.lr_id ? lrInfo.get(l.lr_id)?.route ?? "" : "",
        hireRate: l.lr_id ? lrInfo.get(l.lr_id)?.hireRate ?? "" : "",
        kind: LINE_KIND_LABEL[l.line_kind] ?? l.line_kind,
        amount: Number(l.amount ?? 0),
      })),
  }));
}

/** Credit already used per beneficiary (upper-cased name), from earlier receipts. */
export async function getCreditUsedByBeneficiary(): Promise<Map<string, number>> {
  const { data, error } = await supabase.from("financial_payments").select("beneficiary, credit_used");
  if (error) throw error;
  const used = new Map<string, number>();
  for (const row of data ?? []) {
    const key = String(row.beneficiary ?? "").trim().toUpperCase();
    used.set(key, (used.get(key) ?? 0) + (Number(row.credit_used) || 0));
  }
  return used;
}

/** The POD's unloading weight for an LR (0 when no POD yet). Read-only. */
export async function getPodUnloadingWeight(lrNumber: string): Promise<number> {
  if (!lrNumber.trim()) return 0;
  const { data, error } = await supabase.from("pods").select("unloading_weight").eq("lr_number", lrNumber).limit(1);
  if (error) throw error;
  return Number(data?.[0]?.unloading_weight ?? 0) || 0;
}

/**
 * Emails a saved payment receipt with its JPG to the accounts address
 * (edge function email-payment-receipt). The server builds the subject and
 * details from the saved payment; only the picture is sent from here.
 * Returns where and when it went (the server also records this on the payment).
 */
export const RECEIPT_EMAIL_TIMEOUT_MS = 45_000;

/** A receipt mail that failed; retryable = worth trying again later. */
export class ReceiptEmailError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = "ReceiptEmailError";
  }
}

export async function emailPaymentReceipt(receiptNo: string, jpg: Blob): Promise<{ to: string[]; emailedAt: string }> {
  const bytes = new Uint8Array(await jpg.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const { data, error } = await supabase.functions.invoke("email-payment-receipt", {
    body: { receiptNo, imageBase64: btoa(binary) },
    // One try never hangs for ever; the background sender tries again.
    timeout: RECEIPT_EMAIL_TIMEOUT_MS,
  });
  if (error) {
    // No answer at all: internet down, or the 45 s limit was reached.
    if ((error as { name?: string }).name === "FunctionsFetchError") {
      throw new ReceiptEmailError("Could not reach the mail server (slow or no internet).", true);
    }
    // Non-2xx: show the function's own message when it sent one. A bad
    // receipt no. / picture or no permission will not get better by retrying.
    const context = (error as { context?: Response }).context;
    const status = Number(context?.status ?? 0);
    const message = await context?.json?.().then((b: { error?: string }) => b?.error).catch(() => undefined);
    throw new ReceiptEmailError(message || "Could not send the receipt email.", !(status === 400 || status === 403 || status === 404));
  }
  const result = (data ?? {}) as { to?: unknown; emailedAt?: unknown };
  return {
    to: Array.isArray(result.to) ? result.to.map(String) : [],
    emailedAt: String(result.emailedAt ?? new Date().toISOString()),
  };
}

/** When the receipt was last mailed ("" = never), read from the database. */
export async function getReceiptEmailedAt(receiptNo: string): Promise<{ emailedAt: string; emailedTo: string }> {
  const { data, error } = await supabase
    .from("financial_payments")
    .select("receipt_emailed_at, receipt_emailed_to")
    .eq("receipt_no", receiptNo)
    .maybeSingle();
  if (error) throw error;
  return { emailedAt: String(data?.receipt_emailed_at ?? ""), emailedTo: String(data?.receipt_emailed_to ?? "") };
}

/* ==========================================================
   BANK PAID SLIP (migration 133) — private "payment-slips" storage.
   Files are only added, never overwritten or deleted.
========================================================== */

const BANK_SLIP_BUCKET = "payment-slips";
const BANK_SLIP_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};
export const BANK_SLIP_ACCEPT = Object.keys(BANK_SLIP_TYPES).join(",");
export const BANK_SLIP_MAX_BYTES = 10 * 1024 * 1024;

/** Message when a picked file cannot be a bank slip, else "". */
export function bankSlipFileProblem(file: File): string {
  if (!BANK_SLIP_TYPES[file.type]) return "Bank slip must be a photo/screenshot (JPG, PNG) or a PDF.";
  if (file.size > BANK_SLIP_MAX_BYTES) return "Bank slip is larger than 10 MB.";
  return "";
}

/** Uploads the bank slip for a saved payment and links it. Returns its path. */
export async function uploadPaymentBankSlip(receiptNo: string, file: File): Promise<string> {
  const problem = bankSlipFileProblem(file);
  if (problem) throw new Error(problem);
  const path = `${receiptNo}/${Date.now()}.${BANK_SLIP_TYPES[file.type]}`;
  const { error: uploadError } = await supabase.storage
    .from(BANK_SLIP_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (uploadError) throw uploadError;
  const { error } = await supabase.rpc("set_payment_bank_slip", { p_receipt_no: receiptNo, p_path: path });
  if (error) throw error;
  return path;
}

/** Downloads a bank slip (private storage). */
export async function downloadPaymentBankSlip(path: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from(BANK_SLIP_BUCKET).download(path);
  if (error) throw error;
  return data;
}
