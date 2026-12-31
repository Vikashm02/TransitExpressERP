// Read-only bills, ledger, receipts, lorry payments and other ERP records for the WhatsApp agent. Server-side only.
// - BILL RATE IS CONFIDENTIAL for everyone. The columns named here are the whole list: no bill rate, bid rate, per-LR bill
//   amount, per-LR freight, bill weight or profit is ever loaded, because each of them gives the rate away. A bill shows only
//   its total amount. Whoever may see that total may already open the bill in the ERP.
// - Each tool needs the same ERP permission as its screen. The model never writes a query; all totals are made here, with the
//   ERP's own rules (ledger.service.ts, reports.service.ts, lrCalculations.ts, lorrySettlement.ts, PayAdvancesDialog.tsx).

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { allRows, daysBetween, key, list, lrDigits, n, nullable, realDate, s, squash, type AgentData, type LrRow } from "./whatsappAgentData.ts";

type Row = Record<string, unknown>;
export const ERP_PERMISSIONS = ["billing", "ledger", "credit_notes", "debit_notes", "lorry_expenses", "purchase_orders", "delivery_challans", "asn_creations", "vehicle", "customers", "billing_parties", "material", "bids"] as const;
export type ErpPermission = typeof ERP_PERMISSIONS[number];
export type Party = { id: number; name: string; short: string; city: string; cycleDays: number };
export type ErpAccess = { can: Set<ErpPermission>; parties: Party[]; table: (name: keyof typeof TABLES) => Promise<Row[]> };

/** Every table and column this file can read. */
export const TABLES = {
  bills: ["bills", "id,bill_number,bill_date,billing_party_id,party_name,po_number,grand_total"],
  bill_lrs: ["bill_lrs", "id,bill_id,lr_id"],
  credit_notes: ["credit_notes", "id,credit_note_number,note_date,billing_party_id,amount,deduction"],
  debit_notes: ["debit_notes", "id,debit_note_number,note_date,billing_party_id,total_amount"],
  lorry_expenses: ["lorry_expenses", "id,lr_id,driver_advance,driver_advance_1_date,driver_advance_2,driver_advance_2_date,diesel_advance,loading_charges,unloading_charges,detention_charges,hamali,commission,other_expense,st_chalan,tds_percentage,other_deduction,final_amount_paid,balance_paid_on,broker_name,beneficiary_name,expense_status,entry_status"],
  lr_hire: ["lrs", "id,lorry_hire_rate,lorry_hire_type,charged_weight,lorry_hire_guaranteed_weight"],
  purchase_orders: ["purchase_orders", "id,po_number,issue_date,billing_party_id,consignor,consignee,material_id,allotted_weight,status"],
  delivery_challans: ["delivery_challans", "id,dc_number,lr_number,lr_date,consignor,consignee,po_number,description,qty,vehicle_number,by_name"],
  asn_creations: ["asn_creations", "id,asn_number,asn_date,lr_number,vehicle_number,driver_name,challan_invoice_number,expected_time_of_arrival"],
  vehicles: ["vehicles", "id,vehicle_number,vehicle_type,owner_name,owner_type,mobile,capacity,capacity_unit,transporter,driver_name,driver_mobile,insurance_expiry,permit_expiry,fitness_expiry,puc_expiry,status"],
  customers: ["customers", "id,code,name,gst,mobile,email,city,address,status"],
  billing_parties: ["billing_parties", "id,code,name,short_code,gst,mobile,email,city,address,concern_person,payment_cycle_days,status"],
  materials: ["materials", "id,material_code,material_name,category,hsn_code,unit,gst_percentage,status"],
  bids: ["transport_bids", "id,bid_reference,billing_party_name,consignor_name,consignee_name,status,source,pickup_location,dropoff_location,material_name,vehicle_type,total_quantity_mt,closes_at"],
} as const;

/** The ERP's own permission flags. The caller has already passed whatsapp_assistant_has_permission (linked, approved, not locked, not excluded). */
export async function loadErpAccess(admin: SupabaseClient, appUserId: string, signal: AbortSignal): Promise<ErpAccess> {
  const [user, permissions] = await Promise.all([
    admin.from("app_users").select("role,full_access,approval_status,is_locked").eq("id", appUserId).abortSignal(signal).maybeSingle(),
    admin.from("app_user_permissions").select("permission_key,permission_level,can_view,can_create,can_edit").eq("user_id", appUserId).abortSignal(signal),
  ]);
  if (user.error || permissions.error || !Array.isArray(permissions.data)) throw new Error("agent_data_unavailable");
  const u = user.data as Row | null, can = new Set<ErpPermission>();
  if (u && u.approval_status === "approved" && u.is_locked !== true) {
    const all = u.role === "creator" || u.role === "admin" || u.full_access === true;
    for (const k of ERP_PERMISSIONS) {
      const p = (permissions.data as Row[]).find((x) => x.permission_key === k);
      if (all || (p && (p.can_view === true || p.can_create === true || p.can_edit === true || ["view", "create_view", "edit"].includes(s(p.permission_level))))) can.add(k);
    }
  }
  const loaded = new Map<string, Promise<Row[]>>();
  const table = (name: keyof typeof TABLES) => {
    if (!loaded.has(name)) loaded.set(name, allRows((from, to) => admin.from(TABLES[name][0]).select(TABLES[name][1]).order("id").range(from, to).abortSignal(signal)));
    return loaded.get(name)!;
  };
  const parties = (await table("billing_parties")).map((p): Party => ({ id: Number(p.id), name: s(p.name), short: s(p.short_code), city: s(p.city), cycleDays: n(p.payment_cycle_days) ?? 0 }));
  return { can, parties, table };
}

const money = (v: number) => Math.round(v * 100) / 100 + 0;
const sum = <T>(rows: T[], of: (r: T) => number) => money(rows.reduce((t, r) => t + Math.round(of(r) * 100), 0) / 100);
const dateArgs = { date_from: nullable("string", "YYYY-MM-DD, inclusive; null = no start"), date_to: nullable("string", "YYYY-MM-DD, inclusive; null = no end") };
const partiesArg = list("Billing parties. Copy the name exactly from BILLING PARTIES, without the short name.");
const lrsArg = list("LR numbers; digits are enough");
const showArg = { type: "integer", description: "How many entries to return with details, 0 to 20. 0 for totals only." };
const oneOf = (values: readonly string[], description?: string) => ({ type: "string", enum: [...values], ...(description ? { description } : {}) });
const tool = (name: string, description: string, properties: Record<string, unknown>) => ({ type: "function", name, strict: true, description, parameters: { type: "object", additionalProperties: false, required: Object.keys(properties), properties } });

const PARTY_GROUPS = ["none", "billing_party", "month"] as const;
const HIRE_SHOW = ["all", "balance_due", "advance_pending", "status_pending", "status_completed", "not_entered"] as const;
const HIRE_GROUPS = ["none", "beneficiary", "broker", "vehicle", "consignee", "month"] as const;
const PAY_GROUPS = ["none", "beneficiary", "broker", "kind", "day", "month"] as const;
const RECORDS = ["purchase_orders", "delivery_challans", "asn", "vehicles", "consignors_consignees", "billing_parties", "materials", "bids"] as const;
const RECORD_DATES = ["main", "insurance_expiry", "permit_expiry", "fitness_expiry", "puc_expiry"] as const;

const erpTools: { needs: ErpPermission[]; tool: ReturnType<typeof tool>; run: (d: AgentData, e: ErpAccess, q: Row) => Promise<Row> }[] = [
  { needs: ["ledger", "billing", "credit_notes"], run: partyBalances, tool: tool("query_party_balances",
    "Ledger: how much each billing party (customer) still owes us. Billed minus received, with ageing and overdue amounts. Highest balance first.",
    { billing_parties: partiesArg, as_of: nullable("string", "YYYY-MM-DD for the position on an earlier day; null = now"), only: oneOf(["all", "owing", "overdue", "settled", "extra_paid"]), show_rows: showArg }) },
  { needs: ["billing", "credit_notes"], run: billsQuery, tool: tool("query_bills",
    "Bills raised on billing parties, with their amount and how much of each is still unpaid. Money received pays the oldest bill first. For LRs that are not billed yet use query_lrs with billed = unbilled.",
    { billing_parties: partiesArg, bill_numbers: list("Bill numbers"), lr_numbers: list("Find the bill these LRs are on; digits are enough"), ...dateArgs, payment: oneOf(["any", "pending", "overdue", "paid"], "pending = not fully paid yet"),
      group_by: oneOf(PARTY_GROUPS), sort: oneOf(["newest", "oldest", "largest"]), show_rows: showArg }) },
  { needs: ["credit_notes"], run: notesQuery("credit_notes"), tool: tool("query_credit_notes",
    "Credit notes = money received from billing parties. amount is the money received; deduction is only noted and never reduces the balance.",
    { billing_parties: partiesArg, note_numbers: list("Credit note numbers"), ...dateArgs, group_by: oneOf(PARTY_GROUPS), sort: oneOf(["newest", "oldest", "largest"]), show_rows: showArg }) },
  { needs: ["debit_notes"], run: notesQuery("debit_notes"), tool: tool("query_debit_notes", "Debit notes raised on billing parties. They are not part of the ledger balance.",
    { billing_parties: partiesArg, note_numbers: list("Debit note numbers"), ...dateArgs, group_by: oneOf(PARTY_GROUPS), sort: oneOf(["newest", "oldest", "largest"]), show_rows: showArg }) },
  { needs: ["lorry_expenses"], run: hireQuery, tool: tool("query_lorry_hire",
    "Financials: what we owe and have paid to lorry owners per LR - lorry hire, advances, deductions, balance due. balance_due follows the ERP: POD received, balance above zero, not paid yet.",
    { lr_numbers: lrsArg, vehicle: nullable("string", "Vehicle number or part of it"), beneficiary: nullable("string", "Name of who is paid, or part of it"), broker: nullable("string", "Broker name or part of it"),
      date_from: nullable("string", "LR date from, YYYY-MM-DD"), date_to: nullable("string", "LR date to, YYYY-MM-DD"), show: oneOf(HIRE_SHOW, "not_entered = LRs with no Financials entry"), group_by: oneOf(HIRE_GROUPS), sort: oneOf(["newest", "oldest", "largest_due"]), show_rows: showArg }) },
  { needs: ["lorry_expenses"], run: paymentsQuery, tool: tool("query_lorry_payments",
    "Payments already made to lorry owners, by the day they were paid: driver advances and final balances.",
    { kind: oneOf(["any", "advance", "balance"]), beneficiary: nullable("string", "Name or part of it"), broker: nullable("string", "Broker name or part of it"), lr_numbers: lrsArg, vehicle: nullable("string", "Vehicle number or part of it"),
      date_from: nullable("string", "Paid on or after, YYYY-MM-DD"), date_to: nullable("string", "Paid on or before, YYYY-MM-DD"), group_by: oneOf(PAY_GROUPS), sort: oneOf(["newest", "oldest", "largest"]), show_rows: showArg }) },
  { needs: [], run: recordsQuery, tool: tool("query_records",
    "Other ERP records. purchase_orders: allotted, used and remaining weight, highest usage first. delivery_challans, asn. vehicles: owner, driver and document expiry dates. consignors_consignees and billing_parties: contact, GST, address. materials: HSN, GST. bids: status and closing time.",
    { dataset: oneOf(RECORDS), search: nullable("string", "Words that must all be in the record: a number, name, city, status (e.g. Active). null = all"), date_field: oneOf(RECORD_DATES, "main = PO issue date, LR date of a challan, ASN date, bid closing date. The expiry dates are for vehicles."), ...dateArgs, show_rows: showArg }) },
];

export const canUse = (e: ErpAccess, name: string) => erpTools.some((t) => t.tool.name === name && t.needs.every((k) => e.can.has(k)));
export const erpToolList = (e: ErpAccess, d: AgentData) => erpTools.filter((t) => canUse(e, t.tool.name) && (d.canSeePod || !t.needs.includes("lorry_expenses")) && (t.run !== recordsQuery || RECORDS.some((r) => e.can.has(RECORD_SETS[r].needs)))).map((t) => t.tool);

export async function runErpTool(d: AgentData, e: ErpAccess, name: string, raw: unknown): Promise<Row> {
  const hit = erpTools.find((t) => t.tool.name === name);
  if (!hit) return { error: "Unknown tool." };
  if (!erpToolList(e, d).some((t) => t.name === name)) return { error: "This user has no permission for this in the ERP." };
  if (!raw || typeof raw !== "object") return { error: "The arguments were not readable." };
  const q = raw as Row;
  for (const [k, spec] of Object.entries(hit.tool.parameters.properties) as [string, { type: unknown; enum?: string[] }][]) {
    if (spec.enum && !spec.enum.includes(q[k] as string)) return { error: `Unknown option for ${k}.` };
    if (spec.type === "array" && (!Array.isArray(q[k]) || (q[k] as unknown[]).some((x) => typeof x !== "string"))) return { error: `${k} must be a list of text.` };
    if (Array.isArray(spec.type) && q[k] != null && typeof q[k] !== "string") return { error: `${k} must be text or null.` };
  }
  for (const k of ["date_from", "date_to", "as_of"]) if (q[k] != null && !realDate(String(q[k]))) return { error: `Not a real date: ${String(q[k]).slice(0, 20)}. Use YYYY-MM-DD.` };
  if (q.date_from && q.date_to && String(q.date_from) > String(q.date_to)) return { error: "date_from is after date_to." };
  try { return await hit.run(d, e, q); }
  catch (error) { if (error instanceof AskAgain) return { error: error.message }; throw error; }
}

/** A mistake the model can fix or ask the user about. */
class AskAgain extends Error {}

const inPeriod = (q: Row) => (date: string) => (!q.date_from && !q.date_to) || (date !== "" && (!q.date_from || date >= String(q.date_from)) && (!q.date_to || date <= String(q.date_to)));
const limit = (q: Row) => Math.max(0, Math.min(20, Math.trunc(Number(q.show_rows) || 0)));
const day = (v: unknown) => s(v).slice(0, 10);

function partyIds(e: ErpAccess, q: Row): Set<number> | null {
  const names = q.billing_parties as string[];
  if (!names.length) return null;
  const wanted = new Set(names.map(key)), hits = e.parties.filter((p) => wanted.has(key(p.name)));
  const found = new Set(hits.map((p) => key(p.name))), missing = names.filter((x) => !found.has(key(x)));
  if (missing.length) throw new AskAgain(`Not a billing party: ${missing.join("; ").slice(0, 200)}. Copy a name exactly from BILLING PARTIES or ask the user.`);
  return new Set(hits.map((p) => p.id));
}

/** Groups with their own totals; months in order, everything else largest first. */
function groups<T>(rows: T[], by: string, of: (r: T) => string, total: (rows: T[]) => Row, order: (t: Row) => number): Row {
  if (by === "none") return {};
  const map = new Map<string, { name: string; rows: T[] }>();
  for (const r of rows) { const name = of(r) || "(blank)", hit = map.get(key(name)); if (hit) hit.rows.push(r); else map.set(key(name), { name, rows: [r] }); }
  const out = [...map.values()].map((g) => ({ name: g.name, ...total(g.rows) }) as Row);
  const inTime = by === "month" || by === "day";
  out.sort((a, b) => inTime ? (s(a.name) < s(b.name) ? -1 : 1) : order(b) - order(a) || s(a.name).localeCompare(s(b.name)));
  return { group_count: out.length, groups: inTime ? out.slice(-31) : out.slice(0, 20) };
}

/** Name search that forgives spacing and dots; if nothing matches, the closest names go back to the model. */
function nameTest(wanted: unknown, names: string[], what: string): (name: string) => boolean {
  const words = key(s(wanted)).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  if (!words.length) return () => true;
  const test = (name: string) => { const k = key(name), joined = squash(name); return words.every((w) => k.includes(w) || (squash(w) !== "" && joined.includes(squash(w)))); };
  if (names.some(test)) return test;
  const pairs = (v: string) => { const x = squash(v); return new Set(Array.from({ length: Math.max(0, x.length - 1) }, (_, i) => x.slice(i, i + 2))); };
  const target = pairs(words.join(""));
  const near = [...new Set(names.filter(Boolean))].map((name) => { const p = pairs(name); let same = 0; for (const x of target) if (p.has(x)) same++; return { name, score: (2 * same) / (target.size + p.size || 1) }; })
    .filter((x) => x.score >= 0.4).sort((a, b) => b.score - a.score).slice(0, 8).map((x) => x.name);
  throw new AskAgain(`No ${what} matches "${s(wanted).slice(0, 60)}".${near.length ? ` Closest names: ${near.join(" | ")}. Use one if it is clearly meant, otherwise ask the user.` : " Ask the user for the name."}`);
}

type Bill = { id: number; no: string; date: string; partyId: number; party: string; po: string; amount: number; paid: number; balance: number; overdue: boolean };
/** Bills with the money received applied to the oldest bill first - the ERP's Outstanding Payment report. */
async function agedBills(d: AgentData, e: ErpAccess, asOf: string | null): Promise<{ bills: Bill[]; received: Map<number, number>; asOf: string }> {
  const [bills, notes] = await Promise.all([e.table("bills"), e.table("credit_notes")]);
  const names = new Map(e.parties.map((p) => [p.id, p])), until = (date: string) => !asOf || date <= asOf, today = asOf ?? d.today;
  const received = new Map<number, number>();
  for (const c of notes) if (until(day(c.note_date))) received.set(Number(c.billing_party_id), (received.get(Number(c.billing_party_id)) ?? 0) + Math.round((n(c.amount) ?? 0) * 100));
  const pool = new Map(received);
  const out = bills.filter((b) => until(day(b.bill_date))).map((b): Bill => ({ id: Number(b.id), no: s(b.bill_number), date: day(b.bill_date), partyId: Number(b.billing_party_id), party: names.get(Number(b.billing_party_id))?.name ?? s(b.party_name), po: s(b.po_number), amount: Math.round((n(b.grand_total) ?? 0) * 100), paid: 0, balance: 0, overdue: false }))
    .sort((a, b) => a.date === b.date ? a.no.localeCompare(b.no) : a.date < b.date ? -1 : 1);
  for (const b of out) {
    const left = pool.get(b.partyId) ?? 0, paid = Math.max(0, Math.min(b.amount, left));
    pool.set(b.partyId, left - paid);
    b.overdue = b.amount > paid && b.date <= today && daysBetween(b.date, today) > (names.get(b.partyId)?.cycleDays ?? 0);
    b.balance = (b.amount - paid) / 100; b.paid = paid / 100; b.amount /= 100;
  }
  return { bills: out, received: new Map([...received].map(([k, v]) => [k, v / 100])), asOf: today };
}

async function partyBalances(d: AgentData, e: ErpAccess, q: Row): Promise<Row> {
  const ids = partyIds(e, q), { bills, received, asOf } = await agedBills(d, e, q.as_of ? String(q.as_of) : null);
  const byParty = new Map<number, Bill[]>();
  for (const b of bills) byParty.set(b.partyId, [...(byParty.get(b.partyId) ?? []), b]);
  let rows = e.parties.filter((p) => !ids || ids.has(p.id)).map((p) => {
    const own = byParty.get(p.id) ?? [], billed = sum(own, (b) => b.amount), got = received.get(p.id) ?? 0, open = own.filter((b) => b.balance > 0), age = (b: Bill) => daysBetween(b.date, asOf);
    return { billing_party: p.name, balance: money(billed - got), billed, received: money(got), bills: own.length, unpaid_bills: open.length, overdue: sum(open.filter((b) => b.overdue), (b) => b.balance), payment_cycle_days: p.cycleDays || "not set",
      unpaid_0_30_days: sum(open.filter((b) => age(b) <= 30), (b) => b.balance), unpaid_31_60_days: sum(open.filter((b) => age(b) > 30 && age(b) <= 60), (b) => b.balance), unpaid_over_60_days: sum(open.filter((b) => age(b) > 60), (b) => b.balance), oldest_unpaid_bill: open[0]?.date ?? null };
  });
  if (q.only !== "all") rows = rows.filter((r) => q.only === "owing" ? r.balance > 0 : q.only === "overdue" ? r.overdue > 0 : q.only === "settled" ? r.balance === 0 : r.balance < 0);
  rows.sort((a, b) => b.balance - a.balance || a.billing_party.localeCompare(b.billing_party));
  return { as_of: asOf, parties: rows.length, parties_owing: rows.filter((r) => r.balance > 0).length, total_to_receive: sum(rows.filter((r) => r.balance > 0), (r) => r.balance), total_overdue: sum(rows, (r) => r.overdue),
    total_billed: sum(rows, (r) => r.billed), total_received: sum(rows, (r) => r.received), unpaid_bills: rows.reduce((t, r) => t + r.unpaid_bills, 0), rows: rows.slice(0, limit(q)), note: "A negative balance means the party has paid extra. LRs not billed yet are not included." };
}

const billKey = (v: string) => { const x = squash(v); return /^\d+$/.test(x) ? x.replace(/^0+/, "") : x; };
async function billsQuery(d: AgentData, e: ErpAccess, q: Row): Promise<Row> {
  const ids = partyIds(e, q), within = inPeriod(q), [{ bills }, links] = await Promise.all([agedBills(d, e, null), e.table("bill_lrs")]);
  const lrsOf = new Map<number, string[]>();
  for (const l of links) lrsOf.set(Number(l.bill_id), [...(lrsOf.get(Number(l.bill_id)) ?? []), s(l.lr_id)]);
  const numbers = new Set((q.bill_numbers as string[]).map(billKey).filter(Boolean)), lrs = new Set((q.lr_numbers as string[]).map(lrDigits).filter(Boolean)), out: Row = {};
  let onBill: Set<number> | null = null;
  if (lrs.size) {
    const wanted = d.rows.filter((r) => lrs.has(lrDigits(r.lr))), billOf = new Map(links.map((l) => [s(l.lr_id), Number(l.bill_id)])), known = new Set(wanted.map((r) => lrDigits(r.lr)));
    onBill = new Set(wanted.map((r) => billOf.get(r.id)).filter((x): x is number => x !== undefined));
    out.not_billed_yet = wanted.filter((r) => !billOf.has(r.id)).map((r) => r.lr);
    out.lr_not_found = [...lrs].filter((x) => !known.has(x));
  }
  const hits = bills.filter((b) => (!ids || ids.has(b.partyId)) && (!numbers.size || numbers.has(billKey(b.no))) && (!onBill || onBill.has(b.id)) && within(b.date)
    && (q.payment === "any" || (q.payment === "pending" ? b.balance > 0 : q.payment === "overdue" ? b.overdue : b.balance <= 0)));
  const total = (rows: Bill[]) => ({ bills: rows.length, bill_amount: sum(rows, (b) => b.amount), unpaid_bills: rows.filter((b) => b.balance > 0).length, unpaid_amount: sum(rows, (b) => b.balance) });
  // The amount of a one-LR bill is that LR's bill amount, which gives its rate away: never the LR and the amount together.
  const oneLr = (b: Bill) => (lrsOf.get(b.id)?.length ?? 0) <= 1;
  if (onBill && hits.some(oneLr)) return { ...out, total_bills: hits.length, note: "Amounts are left out: they would show the confidential bill rate of an LR.",
    rows: hits.slice(0, limit(q)).map((b) => ({ bill_no: b.no, bill_date: b.date, billing_party: b.party, lr_count: lrsOf.get(b.id)?.length ?? 0, payment: b.balance <= 0 ? "fully paid" : b.paid > 0 ? "partly paid" : "not paid", overdue: b.overdue })) };
  const t = total(hits), sorted = [...hits].sort((a, b) => q.sort === "largest" ? b.amount - a.amount : (`${a.date}|${a.no}` < `${b.date}|${b.no}` ? -1 : 1) * (q.sort === "oldest" ? 1 : -1)), lrNo = new Map(d.rows.map((r) => [r.id, r.lr]));
  return { ...out, total_bills: t.bills, total_bill_amount: t.bill_amount, unpaid_bills: t.unpaid_bills, total_unpaid_amount: t.unpaid_amount,
    ...groups(hits, s(q.group_by), (b) => q.group_by === "month" ? b.date.slice(0, 7) : b.party, total, (g) => Number(q.payment === "any" || q.payment === "paid" ? g.bill_amount : g.unpaid_amount)),
    rows: sorted.slice(0, limit(q)).map((b) => ({ bill_no: b.no, bill_date: b.date, billing_party: b.party, po_no: b.po, lr_count: lrsOf.get(b.id)?.length ?? 0, bill_amount: b.amount, paid: b.paid, unpaid: b.balance, overdue: b.overdue, days_since_bill: daysBetween(b.date, d.today),
      ...(hits.length === 1 && !oneLr(b) ? { lr_numbers: (lrsOf.get(b.id) ?? []).map((id) => lrNo.get(id)).filter(Boolean).slice(0, 80) } : {}) })) };
}

function notesQuery(kind: "credit_notes" | "debit_notes") {
  return async (_d: AgentData, e: ErpAccess, q: Row): Promise<Row> => {
    const ids = partyIds(e, q), within = inPeriod(q), credit = kind === "credit_notes", names = new Map(e.parties.map((p) => [p.id, p.name])), numbers = new Set((q.note_numbers as string[]).map(squash).filter(Boolean));
    const rows = (await e.table(kind)).map((r) => ({ no: s(credit ? r.credit_note_number : r.debit_note_number), date: day(r.note_date), partyId: Number(r.billing_party_id), party: names.get(Number(r.billing_party_id)) ?? "", amount: n(credit ? r.amount : r.total_amount) ?? 0, deduction: n(r.deduction) ?? 0 }))
      .filter((r) => (!ids || ids.has(r.partyId)) && (!numbers.size || numbers.has(squash(r.no))) && within(r.date));
    const total = (x: typeof rows) => ({ notes: x.length, amount: sum(x, (r) => r.amount), ...(credit ? { deduction: sum(x, (r) => r.deduction) } : {}) }), t = total(rows);
    rows.sort((a, b) => q.sort === "largest" ? b.amount - a.amount : (`${a.date}|${a.no}` < `${b.date}|${b.no}` ? -1 : 1) * (q.sort === "oldest" ? 1 : -1));
    return { total_notes: t.notes, total_amount: t.amount, ...(credit ? { total_deduction: t.deduction } : {}), ...groups(rows, s(q.group_by), (r) => q.group_by === "month" ? r.date.slice(0, 7) : r.party, total, (g) => Number(g.amount)),
      rows: rows.slice(0, limit(q)).map((r) => ({ number: r.no, date: r.date, billing_party: r.party, amount: r.amount, ...(credit ? { deduction: r.deduction } : {}) })) };
  };
}

type Hire = { lr: LrRow; entered: boolean; beneficiary: string; broker: string; status: string; hire: number; hireRate: number; hireType: string; advances: { slot: number; amount: number; date: string }[]; paidAdvance: number; pendingAdvance: number; other: Record<string, number>; finalPaid: number; paidOn: string; balance: number; due: number };
const cut = (w: number) => Math.floor(w * 10 + 1e-9) / 10; // Hire uses the weight cut to one decimal, like the ERP.
async function hires(d: AgentData, e: ErpAccess): Promise<Hire[]> {
  const [entries, terms] = await Promise.all([e.table("lorry_expenses"), e.table("lr_hire")]);
  const entryOf = new Map(entries.filter((x) => s(x.entry_status) !== "draft").map((x) => [s(x.lr_id), x])), termOf = new Map(terms.map((x) => [s(x.id), x]));
  return d.rows.map((lr): Hire => {
    const x = entryOf.get(lr.id) ?? {}, t = termOf.get(lr.id) ?? {}, v = (k: string) => n(x[k]) ?? 0, rate = n(t.lorry_hire_rate) ?? 0, type = s(t.lorry_hire_type);
    const unloading = (lr.pod?.unloadingWeight ?? 0) > 0 ? lr.pod!.unloadingWeight! : lr.unloadingWeight ?? 0;
    const hire = type === "Fixed" ? rate : type === "Per Ton (Loading)" ? rate * cut(lr.loadingWeight) : type === "Per Ton (Unloading)" ? rate * cut(unloading) : type === "Guaranteed Weight" ? rate * (n(t.lorry_hire_guaranteed_weight) ?? 0) : type === "Per Ton" ? rate * (n(t.charged_weight) ?? 0) : 0;
    const advances = [{ slot: 1, amount: v("driver_advance"), date: day(x.driver_advance_1_date) }, { slot: 2, amount: v("driver_advance_2"), date: day(x.driver_advance_2_date) }].filter((a) => a.amount > 0);
    const paidAdvance = advances.filter((a) => a.date).reduce((a, b) => a + b.amount, 0), pendingAdvance = advances.filter((a) => !a.date).reduce((a, b) => a + b.amount, 0), tds = (v("tds_percentage") / 100) * hire;
    const other = { diesel_advance: v("diesel_advance"), loading_charges: v("loading_charges"), unloading_charges: v("unloading_charges"), detention_charges: v("detention_charges"), hamali: v("hamali"), commission: v("commission"), other_expense: v("other_expense"), st_chalan: v("st_chalan"), other_deduction: v("other_deduction"), tds: money(tds) };
    const balance = money(hire - paidAdvance - other.diesel_advance + other.loading_charges + other.unloading_charges + other.detention_charges - other.hamali - other.commission - other.other_expense - tds - other.other_deduction - other.st_chalan - v("final_amount_paid"));
    const entered = entryOf.has(lr.id), paidOn = day(x.balance_paid_on);
    return { lr, entered, beneficiary: s(x.beneficiary_name), broker: s(x.broker_name), status: entered ? (s(x.expense_status) === "pending" ? "pending" : "completed") : "", hire: money(hire), hireRate: rate, hireType: type, advances, paidAdvance: money(paidAdvance), pendingAdvance: money(pendingAdvance), other, finalPaid: v("final_amount_paid"), paidOn, balance, due: entered && lr.pod && balance > 0 && !paidOn ? balance : 0 };
  });
}
function lrTests(q: Row, all: Hire[]): (h: Hire) => boolean {
  const lrs = new Set((q.lr_numbers as string[]).map(lrDigits).filter(Boolean)), vehicle = squash(s(q.vehicle));
  if (vehicle && vehicle.length < 3) throw new AskAgain("The vehicle number is too short: at least 3 characters.");
  const beneficiary = nameTest(q.beneficiary, all.map((h) => h.beneficiary), "beneficiary"), broker = nameTest(q.broker, all.map((h) => h.broker), "broker");
  return (h) => (!lrs.size || lrs.has(lrDigits(h.lr.lr))) && (!vehicle || squash(h.lr.vehicle).includes(vehicle)) && beneficiary(h.beneficiary) && broker(h.broker);
}

async function hireQuery(d: AgentData, e: ErpAccess, q: Row): Promise<Row> {
  const all = await hires(d, e), test = lrTests(q, all), within = inPeriod(q), show = s(q.show);
  const hits = all.filter((h) => test(h) && within(h.lr.lrDate) && (show === "not_entered" ? !h.entered : h.entered) && (show !== "balance_due" || h.due > 0) && (show !== "advance_pending" || h.pendingAdvance > 0) && (show !== "status_pending" || h.status === "pending") && (show !== "status_completed" || h.status === "completed"));
  const total = (x: Hire[]) => ({ lrs: x.length, lorry_hire: sum(x, (h) => h.hire), advance_paid: sum(x, (h) => h.paidAdvance), advance_pending: sum(x, (h) => h.pendingAdvance), final_paid: sum(x, (h) => h.finalPaid), balance_due: sum(x, (h) => h.due), lrs_with_balance_due: x.filter((h) => h.due > 0).length });
  const by = s(q.group_by), { lrs, ...t } = total(hits), size = show === "advance_pending" ? "advance_pending" : show === "balance_due" ? "balance_due" : "lorry_hire", order = (h: Hire) => `${h.lr.lrDate}|${lrDigits(h.lr.lr).padStart(12, "0")}`;
  const sorted = [...hits].sort((a, b) => q.sort === "largest_due" ? (show === "advance_pending" ? b.pendingAdvance - a.pendingAdvance : b.due - a.due) : (order(a) < order(b) ? -1 : 1) * (q.sort === "oldest" ? 1 : -1));
  return { total_lrs: lrs, ...t, ...groups(hits, by, (h) => by === "month" ? h.lr.lrDate.slice(0, 7) : by === "vehicle" ? h.lr.vehicle : by === "consignee" ? h.lr.consignee : by === "broker" ? h.broker : h.beneficiary, total, (g) => Number(g[size])),
    rows: sorted.slice(0, limit(q)).map((h) => ({ lr: h.lr.lr, lr_date: h.lr.lrDate, vehicle: h.lr.vehicle, from: h.lr.from, to: h.lr.to, pod_received: !!h.lr.pod, ...(h.entered ? { beneficiary: h.beneficiary, broker: h.broker, status: h.status } : { financials_entry: "not made yet" }),
      lorry_hire_rate: h.hireRate, lorry_hire_type: h.hireType, lorry_hire: h.hire, ...(h.entered ? { advances: h.advances.map((a) => ({ advance: a.slot, amount: a.amount, paid_on: a.date || "not paid yet" })), ...Object.fromEntries(Object.entries(h.other).filter(([, v]) => v !== 0)), final_paid: h.finalPaid, balance_paid_on: h.paidOn || null, balance_due: h.due, ...(h.lr.pod ? {} : { balance_note: "Balance is final only after the POD." }) } : {}) })) };
}

async function paymentsQuery(d: AgentData, e: ErpAccess, q: Row): Promise<Row> {
  const all = await hires(d, e), test = lrTests(q, all), within = inPeriod(q);
  const rows = all.filter(test).flatMap((h) => [...h.advances.filter((a) => a.date).map((a) => ({ h, kind: "advance", amount: a.amount, date: a.date })), ...(h.finalPaid > 0 ? [{ h, kind: "balance", amount: h.finalPaid, date: h.paidOn }] : [])]).filter((p) => (q.kind === "any" || p.kind === q.kind) && within(p.date));
  const total = (x: typeof rows) => ({ payments: x.length, amount: sum(x, (p) => p.amount) }), t = total(rows), by = s(q.group_by);
  rows.sort((a, b) => q.sort === "largest" ? b.amount - a.amount : (`${a.date}|${a.h.lr.lr}` < `${b.date}|${b.h.lr.lr}` ? -1 : 1) * (q.sort === "oldest" ? 1 : -1));
  return { total_payments: t.payments, total_amount: t.amount, advance_amount: sum(rows.filter((p) => p.kind === "advance"), (p) => p.amount), balance_amount: sum(rows.filter((p) => p.kind === "balance"), (p) => p.amount),
    ...groups(rows, by, (p) => by === "day" ? p.date : by === "month" ? p.date.slice(0, 7) : by === "kind" ? p.kind : by === "broker" ? p.h.broker : p.h.beneficiary, total, (g) => Number(g.amount)),
    rows: rows.slice(0, limit(q)).map((p) => ({ paid_on: p.date || "date not entered", kind: p.kind, amount: p.amount, beneficiary: p.h.beneficiary, broker: p.h.broker, lr: p.h.lr.lr, vehicle: p.h.lr.vehicle })) };
}

type RecordSet = { needs: ErpPermission; table: keyof typeof TABLES; date?: string; map: (r: Row, d: AgentData, e: ErpAccess, materials: Map<number, string>) => Row };
const RECORD_SETS: Record<typeof RECORDS[number], RecordSet> = {
  purchase_orders: { needs: "purchase_orders", table: "purchase_orders", date: "issue_date", map: (r, d, e, materials) => {
    const used = Math.round(d.rows.filter((x) => x.poId === s(r.id)).reduce((t, x) => t + x.loadingWeight, 0) * 1000) / 1000, allotted = n(r.allotted_weight) ?? 0;
    return { po_no: s(r.po_number), issue_date: day(r.issue_date), billing_party: e.parties.find((p) => p.id === Number(r.billing_party_id))?.name ?? "", sender: s(r.consignor), receiver: s(r.consignee), material: materials.get(Number(r.material_id)) ?? "", status: s(r.status), used_mt: used,
      ...(allotted > 0 ? { allotted_mt: allotted, remaining_mt: Math.round(Math.max(0, allotted - used) * 1000) / 1000, over_allotted_mt: Math.round(Math.max(0, used - allotted) * 1000) / 1000, used_percent: Math.round((used / allotted) * 1000) / 10 } : { allotted_mt: "not set" }) };
  } },
  delivery_challans: { needs: "delivery_challans", table: "delivery_challans", date: "lr_date", map: (r) => ({ dc_no: s(r.dc_number), lr: s(r.lr_number), lr_date: day(r.lr_date), sender: s(r.consignor), receiver: s(r.consignee), po_no: s(r.po_number), description: s(r.description), quantity: s(r.qty), vehicle: s(r.vehicle_number), by: s(r.by_name) }) },
  asn: { needs: "asn_creations", table: "asn_creations", date: "asn_date", map: (r) => ({ asn_no: s(r.asn_number), asn_date: day(r.asn_date), lr: s(r.lr_number), vehicle: s(r.vehicle_number), driver: s(r.driver_name), challan_invoice_no: s(r.challan_invoice_number), expected_arrival: s(r.expected_time_of_arrival) }) },
  vehicles: { needs: "vehicle", table: "vehicles", map: (r) => ({ vehicle: s(r.vehicle_number), type: s(r.vehicle_type), owner: s(r.owner_name), owner_type: s(r.owner_type), owner_mobile: s(r.mobile), capacity: `${s(r.capacity)} ${s(r.capacity_unit)}`.trim(), transporter: s(r.transporter), driver: s(r.driver_name), driver_mobile: s(r.driver_mobile), insurance_expiry: day(r.insurance_expiry), permit_expiry: day(r.permit_expiry), fitness_expiry: day(r.fitness_expiry), puc_expiry: day(r.puc_expiry), status: s(r.status) }) },
  consignors_consignees: { needs: "customers", table: "customers", map: (r) => ({ code: s(r.code), name: s(r.name), city: s(r.city), gst: s(r.gst), mobile: s(r.mobile), email: s(r.email), address: s(r.address), status: s(r.status) }) },
  billing_parties: { needs: "billing_parties", table: "billing_parties", map: (r) => ({ code: s(r.code), name: s(r.name), short_name: s(r.short_code), city: s(r.city), gst: s(r.gst), contact_person: s(r.concern_person), mobile: s(r.mobile), email: s(r.email), address: s(r.address), payment_cycle_days: n(r.payment_cycle_days) || "not set", status: s(r.status) }) },
  materials: { needs: "material", table: "materials", map: (r) => ({ code: s(r.material_code), name: s(r.material_name), category: s(r.category), hsn: s(r.hsn_code), unit: s(r.unit), gst_percent: n(r.gst_percentage), status: s(r.status) }) },
  bids: { needs: "bids", table: "bids", date: "closes_at", map: (r) => ({ reference: s(r.bid_reference), billing_party: s(r.billing_party_name), sender: s(r.consignor_name), receiver: s(r.consignee_name), status: s(r.status), source: s(r.source), from: s(r.pickup_location), to: s(r.dropoff_location), material: s(r.material_name), vehicle_type: s(r.vehicle_type), quantity_mt: n(r.total_quantity_mt), closes_on: istStamp(s(r.closes_at)) }) },
};
const istStamp = (v: string) => { const t = Date.parse(v); return Number.isFinite(t) ? new Date(t + 330 * 60000).toISOString().slice(0, 16).replace("T", " ") : ""; };

async function recordsQuery(d: AgentData, e: ErpAccess, q: Row): Promise<Row> {
  const set = RECORD_SETS[q.dataset as typeof RECORDS[number]], field = q.date_field === "main" ? set.date : s(q.date_field);
  if (!e.can.has(set.needs)) throw new AskAgain("This user has no permission for this in the ERP.");
  if ((q.date_from || q.date_to) && (!field || (q.date_field !== "main" && q.dataset !== "vehicles"))) throw new AskAgain("These records have no such date.");
  const [rows, materials] = await Promise.all([e.table(set.table), q.dataset === "purchase_orders" ? e.table("materials") : Promise.resolve([])]), names = new Map(materials.map((m) => [Number(m.id), s(m.material_name)]));
  const within = inPeriod(q), words = key(s(q.search)).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean), whole = squash(s(q.search));
  const hits = rows.filter((r) => !field || within(q.dataset === "bids" ? istStamp(s(r[field])).slice(0, 10) : day(r[field]))).map((r) => set.map(r, d, e, names)).filter((r) => {
    if (!words.length) return true;
    // Whole word starts, so "Active" does not also find "Inactive"; joined text for numbers such as XX00AB1234.
    const text = ` ${Object.values(r).map((v) => key(s(v)).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")).join(" ")}`;
    return words.every((w) => text.includes(` ${w}`)) || (whole.length >= 4 && /\d/.test(whole) && Object.values(r).some((v) => squash(s(v)).includes(whole)));
  });
  if (q.dataset === "purchase_orders") hits.sort((a, b) => Number(b.used_percent ?? 0) - Number(a.used_percent ?? 0) || Number(b.used_mt) - Number(a.used_mt));
  else if (field) { const col = { issue_date: "issue_date", lr_date: "lr_date", asn_date: "asn_date", closes_at: "closes_on" }[field] ?? field, sign = q.dataset === "vehicles" ? 1 : -1; hits.sort((a, b) => (s(a[col]) < s(b[col]) ? -1 : s(a[col]) > s(b[col]) ? 1 : 0) * sign); }
  return { total: hits.length, rows: hits.slice(0, limit(q)).map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== "" && v !== null))) };
}
