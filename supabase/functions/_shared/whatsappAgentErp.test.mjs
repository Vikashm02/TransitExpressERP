import { test } from "node:test";
import assert from "node:assert/strict";
import { agentInstructions, runWhatsappAgent } from "./whatsappAgent.ts";
import { loadAgentData } from "./whatsappAgentData.ts";
import { ERP_PERMISSIONS, erpToolList, loadErpAccess, runErpTool, TABLES } from "./whatsappAgentErp.ts";

// Made-up names and numbers. 777/888/999 are the confidential values: they must never come out anywhere.
const USER = "11111111-1111-4111-8111-111111111111", NOW = new Date("2026-12-31T07:00:00Z");
const lr = (n, date, extra = {}) => ({ id: `id${n}`, lr_number: `LR${n}`, lr_date: date, created_at: `${date}T05:00:00Z`, booking_branch: "Main", consignor: "ALPHA MILLS", consignee: "BETA WORKS", from_station: "EAST", to_station: "WEST",
  vehicle_number: `KA01AB${n}`, loading_weight: "20.19", unloading_weight: "0", status: "Billed", billing_party_id: 1, purchase_order_id: 7, bill_rate: 777, bill_amount: 888, profit_amount: 999, lorry_hire_type: "Per Ton (Unloading)", lorry_hire_rate: "1000", ...extra });
const DB = {
  app_users: [{ id: USER, role: "staff", full_access: true, approval_status: "approved", is_locked: false }],
  app_user_permissions: [],
  billing_parties: [{ id: 1, code: "BP1", name: "ALPHA MILLS LTD", short_code: "AML", city: "EAST", payment_cycle_days: 30, account_number: "555", status: "Active" }, { id: 2, code: "BP2", name: "GAMMA FOODS", short_code: "", city: "WEST", status: "Active" }, { id: 3, code: "BP3", name: "DELTA CO", status: "Inactive" }],
  bills: [
    { id: 1, bill_number: "0101", bill_date: "2026-10-01", billing_party_id: 1, party_name: "ALPHA", grand_total: "1000.10", total_weight: 777, total_freight: 888 },
    { id: 2, bill_number: "0102", bill_date: "2026-12-20", billing_party_id: 1, party_name: "ALPHA", grand_total: "500.20", total_weight: 777, total_freight: 888 },
    { id: 3, bill_number: "0103", bill_date: "2026-12-25", billing_party_id: 2, party_name: "GAMMA", grand_total: "300", total_weight: 777, total_freight: 888 },
  ],
  bill_lrs: [{ id: 1, bill_id: 1, lr_id: "id1001", rate: 777, freight: 888, weight: 1 }, { id: 2, bill_id: 1, lr_id: "id1002", rate: 777, freight: 888 }, { id: 3, bill_id: 2, lr_id: "id1004", rate: 777, freight: 888 }],
  credit_notes: [{ id: 1, credit_note_number: "CN1", note_date: "2026-11-15", billing_party_id: 1, amount: "600.05", deduction: 50 }, { id: 2, credit_note_number: "CN2", note_date: "2026-12-26", billing_party_id: 2, amount: 350, deduction: 0 }],
  debit_notes: [{ id: 1, debit_note_number: "DN1", note_date: "2026-12-01", billing_party_id: 1, total_amount: 70 }],
  lrs: [lr(1001, "2026-10-01"), lr(1002, "2026-10-02", { lorry_hire_type: "Fixed", lorry_hire_rate: "9000" }), lr(1003, "2026-12-28", { status: "Open", lorry_hire_type: "Per Ton (Loading)" }), lr(1004, "2026-12-29", { status: "Open" })],
  pods: [{ id: 1, lr_number: "LR1001", unloading_weight: "20.09", created_at: "2026-10-05T05:00:00Z" }, { id: 2, lr_number: "LR1002", unloading_weight: "20", created_at: "2026-10-05T05:00:00Z" }],
  lorry_expenses: [
    { id: 1, lr_id: "id1001", driver_advance: 5000, driver_advance_1_date: "2026-10-01", driver_advance_2: 2000, driver_advance_2_date: null, unloading_charges: 300, hamali: 100, tds_percentage: 1, final_amount_paid: 0, beneficiary_name: "RAVI K. ROADLINES", broker_name: "SAM", expense_status: "pending", entry_status: "final" },
    { id: 2, lr_id: "id1002", driver_advance: 4000, driver_advance_1_date: "2026-10-02", final_amount_paid: 5000, balance_paid_on: "2026-12-30", beneficiary_name: "MOHAN TRANSPORT", broker_name: "SAM", expense_status: "completed", entry_status: "final" },
    { id: 3, lr_id: "id1003", driver_advance: 1500, driver_advance_1_date: "2026-12-30", beneficiary_name: "Ravi K Roadlines", expense_status: "pending", entry_status: "final" },
  ],
  purchase_orders: [{ id: 7, po_number: "PO-77", issue_date: "2026-09-01", billing_party_id: 1, consignor: "ALPHA MILLS", consignee: "BETA WORKS", material_id: 5, allotted_weight: 100, status: "Active" }, { id: 8, po_number: "PO-88", issue_date: "2026-09-02", billing_party_id: 1, allotted_weight: 0, status: "Inactive" }],
  delivery_challans: [{ id: 1, dc_number: "0055", lr_number: "LR1003", lr_date: "2026-12-28", vehicle_number: "KA01AB1003" }],
  asn_creations: [{ id: 1, asn_number: "A9", asn_date: "2026-12-28", lr_number: "LR1003" }],
  vehicles: [{ id: 1, vehicle_number: "KA01AB1001", owner_name: "RAVI", insurance_expiry: "2027-01-10", status: "Active", account_number: "555", pan: "SECRET" }, { id: 2, vehicle_number: "KA01AB1002", insurance_expiry: "2027-06-10", status: "Active" }],
  customers: [{ id: 1, name: "BETA WORKS", city: "WEST", status: "Active" }], materials: [{ id: 5, material_name: "SAND", hsn_code: "2505" }],
  transport_bids: [{ id: "b1", bid_reference: "BID-1", status: "Live", bid_rate: 777, winning_rate: 777, market_vehicle_quote: 888, closes_at: "2026-12-31T20:00:00Z" }],
};
/** Returns only the columns that were asked for, like the real database. */
function admin(db = DB, reads = []) {
  const later = (v) => ({ abortSignal: () => Object.assign(Promise.resolve(v), { maybeSingle: async () => ({ ...v, data: v.data[0] ?? null }) }) });
  return { reads, rpc: () => later({ data: true, error: null }), from: (table) => {
    let columns = [];
    const rows = () => db[table].map((r) => Object.fromEntries(columns.map((c) => [c, r[c] ?? null])));
    const q = { select: (c) => { reads.push([table, c]); columns = c.split(","); return q; }, or: () => q, order: () => q, range: (a, b) => later({ data: rows().slice(a, b + 1), error: null }), eq: () => later({ data: rows(), error: null }) };
    return q;
  } };
}
async function open({ db = DB, reads = [] } = {}) {
  const a = admin(db, reads), signal = new AbortController().signal, erp = await loadErpAccess(a, USER, signal);
  const data = { ...(await loadAgentData(a, USER, NOW, signal, new Map(erp.parties.map((p) => [String(p.id), p.name])))), erp };
  return { data, erp, reads, run: (name, args = {}) => runErpTool(data, erp, name, { ...DEFAULTS[name], ...args }) };
}
const D = { date_from: null, date_to: null, show_rows: 20 };
const DEFAULTS = {
  query_party_balances: { billing_parties: [], as_of: null, only: "all", show_rows: 20 },
  query_bills: { ...D, billing_parties: [], bill_numbers: [], lr_numbers: [], payment: "any", group_by: "none", sort: "oldest" },
  query_credit_notes: { ...D, billing_parties: [], note_numbers: [], group_by: "none", sort: "newest" }, query_debit_notes: { ...D, billing_parties: [], note_numbers: [], group_by: "none", sort: "newest" },
  query_lorry_hire: { ...D, lr_numbers: [], vehicle: null, beneficiary: null, broker: null, show: "all", group_by: "none", sort: "oldest" },
  query_lorry_payments: { ...D, kind: "any", beneficiary: null, broker: null, lr_numbers: [], vehicle: null, group_by: "none", sort: "newest" },
  query_records: { ...D, dataset: "purchase_orders", search: null, date_field: "main" },
};
const DATASETS = ["purchase_orders", "delivery_challans", "asn", "vehicles", "consignors_consignees", "billing_parties", "materials", "bids"];

test("the bill rate, and anything that gives it away, is never read or returned - even for the owner", async () => {
  const { run, reads } = await open(), out = [];
  for (const name of Object.keys(DEFAULTS)) if (name !== "query_records") out.push(await run(name));
  for (const dataset of DATASETS) out.push(await run("query_records", { dataset }));
  assert.ok(out.every((r) => !r.error), JSON.stringify(out.find((r) => r.error)));
  assert.doesNotMatch(JSON.stringify(out), /\b(777|888|999|555)\b|SECRET/);
  const columns = [...new Set([...reads.map(([, c]) => c), ...Object.values(TABLES).map(([, c]) => c)].flatMap((c) => c.split(",")))];
  assert.ok(!columns.includes("*"));
  assert.deepEqual(columns.filter((c) => /rate|freight|profit|bill_amount|total_weight|quote|cost|account|ifsc|bank|pan\b|aadha/.test(c)), ["lorry_hire_rate"]);
});
test("balances follow the ledger; ageing pays the oldest bill first", async () => {
  const { run } = await open(), r = await run("query_party_balances");
  assert.deepEqual(r.rows.map((x) => [x.billing_party, x.balance]), [["ALPHA MILLS LTD", 900.25], ["DELTA CO", 0], ["GAMMA FOODS", -50]]);
  assert.equal(r.total_to_receive, 900.25);
  assert.equal(r.total_overdue, 400.05);
  assert.deepEqual([r.rows[0].unpaid_0_30_days, r.rows[0].unpaid_31_60_days, r.rows[0].unpaid_over_60_days], [500.2, 0, 400.05]);
  assert.equal((await run("query_party_balances", { as_of: "2026-10-31" })).total_to_receive, 1000.1);
  assert.equal((await run("query_party_balances", { only: "extra_paid" })).parties, 1);
});
test("bills: unpaid, by LR, by number, by month; no weight beside the amount", async () => {
  const { run } = await open(), r = await run("query_bills", { payment: "pending" });
  assert.deepEqual([r.total_bills, r.total_unpaid_amount], [2, 900.25]);
  assert.ok(!/weight/.test(JSON.stringify(r)));
  const one = await run("query_bills", { lr_numbers: ["1001", "1003", "9999"] });
  assert.deepEqual([one.rows[0].bill_no, one.rows[0].lr_numbers, one.not_billed_yet, one.lr_not_found], ["0101", ["LR1001", "LR1002"], ["LR1003"], ["9999"]]);
  assert.equal((await run("query_bills", { bill_numbers: ["101"] })).total_bills, 1);
  assert.deepEqual((await run("query_bills", { group_by: "month" })).groups.map((g) => [g.name, g.bill_amount]), [["2026-10", 1000.1], ["2026-12", 800.2]]);
});
test("a bill with one LR never shows that LR and the amount together", async () => {
  const { run } = await open(), byLr = await run("query_bills", { lr_numbers: ["1004"], group_by: "month" }), byBill = await run("query_bills", { bill_numbers: ["0102"] });
  assert.deepEqual([byLr.rows[0].bill_no, byLr.rows[0].payment], ["0102", "not paid"]);
  assert.doesNotMatch(JSON.stringify(byLr), /500|amount":/);
  assert.equal(byBill.rows[0].bill_amount, 500.2);
  assert.doesNotMatch(JSON.stringify(byBill), /1004/);
});
test("credit and debit notes", async () => {
  const { run } = await open();
  const r = await run("query_credit_notes", { date_from: "2026-11-01", date_to: "2026-11-30" });
  assert.deepEqual([r.total_notes, r.total_amount, r.total_deduction], [1, 600.05, 50]);
  assert.equal((await run("query_debit_notes", { billing_parties: ["alpha mills ltd"] })).total_amount, 70);
});
test("lorry hire uses the ERP's weights, advances and balance rule", async () => {
  const { run } = await open(), r = await run("query_lorry_hire", { lr_numbers: ["1001"] }), row = r.rows[0];
  // 1000 x 20.0 (POD weight 20.09 cut to one decimal) - 5000 + 300 - 100 - 1% TDS; the undated 2000 is only planned.
  assert.deepEqual([row.lorry_hire, row.balance_due, r.advance_paid, r.advance_pending], [20000, 15000, 5000, 2000]);
  assert.equal((await run("query_lorry_hire", { show: "balance_due" })).total_lrs, 1); // LR1003 has no POD, LR1002 is paid.
  assert.equal((await run("query_lorry_hire", { show: "not_entered" })).rows[0].lr, "LR1004");
  assert.equal((await run("query_lorry_hire", { beneficiary: "ravi k roadlines" })).total_lrs, 2);
  assert.match((await run("query_lorry_hire", { beneficiary: "mohn trnsport" })).error, /MOHAN TRANSPORT/);
  const paid = await run("query_lorry_payments", { date_from: "2026-12-30", date_to: "2026-12-30" });
  assert.deepEqual([paid.total_amount, paid.advance_amount, paid.balance_amount], [6500, 1500, 5000]);
});
test("other records: PO usage, status words, expiry dates", async () => {
  const { run } = await open();
  const po = await run("query_records", { search: "active" });
  assert.deepEqual([po.total, po.rows[0].used_mt, po.rows[0].remaining_mt, po.rows[0].material], [1, 80.76, 19.24, "SAND"]);
  assert.equal((await run("query_records", { dataset: "vehicles", date_field: "insurance_expiry", date_from: "2026-12-31", date_to: "2027-01-31" })).total, 1);
  assert.equal((await run("query_records", { dataset: "bids" })).rows[0].closes_on, "2027-01-01 01:30");
  assert.match((await run("query_records", { dataset: "materials", date_from: "2026-12-01" })).error, /no such date/);
});
test("each tool needs its own ERP permission, and refuses even if it is called anyway", async () => {
  const staff = (views, user = {}) => ({ ...DB, app_users: [{ ...DB.app_users[0], full_access: false, ...user }], app_user_permissions: views.map((permission_key) => ({ permission_key, can_view: true })) });
  const names = async (db) => { const { erp, data } = await open({ db }); return erpToolList(erp, data).map((t) => t.name); };
  assert.deepEqual(await names(staff([])), []);
  assert.deepEqual(await names(staff(["lorry_expenses"])), ["query_lorry_hire", "query_lorry_payments"]);
  assert.deepEqual(await names(staff(["ledger"])), []);
  assert.deepEqual(await names(staff(ERP_PERMISSIONS, { is_locked: true })), []);
  const { run, reads } = await open({ db: staff(["purchase_orders"]) });
  assert.match((await run("query_bills")).error, /no permission/);
  assert.match((await run("query_records", { dataset: "vehicles" })).error, /no permission/);
  assert.equal((await run("query_records")).total, 2);
  assert.ok(!reads.some(([t]) => ["bills", "vehicles", "lorry_expenses", "credit_notes"].includes(t)));
});
test("wrong arguments are errors, never a silent zero", async () => {
  const { run } = await open();
  assert.match((await run("query_bills", { billing_parties: ["ALFA"] })).error, /Not a billing party/);
  assert.match((await run("query_bills", { date_from: "2026-02-31" })).error, /Not a real date/);
  assert.match((await run("query_bills", { payment: "x" })).error, /Unknown option/);
  assert.match((await run("query_bills", { bill_numbers: null })).error, /list/);
  assert.match((await run("nope")).error, /Unknown tool/);
});
test("schemas are strict; the rate rule and the user's own tools are in the instructions", async () => {
  const { data, erp } = await open();
  for (const t of erpToolList(erp, data)) assert.deepEqual([...t.parameters.required].sort(), Object.keys(t.parameters.properties).sort());
  const text = agentInstructions(data, NOW);
  assert.match(text, /BILL RATE IS CONFIDENTIAL, for every person including the owner/);
  assert.match(text, /Money tools for this user: query_party_balances, query_bills/);
  assert.match(text, /ALPHA MILLS LTD = AML/);
});

const say = (text) => ({ output: [{ type: "message", content: [{ type: "output_text", text }] }] });
const use = (name, args) => ({ output: [{ type: "function_call", call_id: "c1", name, arguments: JSON.stringify({ ...DEFAULTS[name], ...args }) }] });
async function agent(text, script) {
  const { data } = await open(), bodies = [];
  const result = await runWhatsappAgent(text, { env: (k) => (k === "OPENAI_API_KEY" ? "k" : undefined), now: () => NOW, loadData: async () => data, fetch: async (_u, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, json: async () => script.shift() }; } });
  return { result, bodies };
}
test("money answers come from the result", async () => {
  const { result, bodies } = await agent("sabse zyada balance kiska", [use("query_party_balances", { show_rows: 1 }), say("Sabse zyada ALPHA MILLS LTD: ₹900.25")]);
  assert.match(result.text, /900\.25/);
  assert.ok(bodies[0].tools.some((t) => t.name === "query_bills"));
});
test("a rate worked out from a bill amount is not sent, also when it is hidden in a tool call", async () => {
  const guess = say("Bill 0101 ka rate ₹49.53 per MT hai");
  assert.equal((await agent("bill 0101 ka rate", [use("query_bills", { bill_numbers: ["0101"] }), guess, guess])).result, null);
  assert.equal((await agent("bill 0101 ka rate", [use("query_bills", { bill_numbers: ["0101", "49.53"] }), guess, guess])).result, null);
});
