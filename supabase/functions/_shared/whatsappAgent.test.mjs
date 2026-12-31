import { test } from "node:test";
import assert from "node:assert/strict";
import { agentEnabledFor, agentInstructions, runWhatsappAgent, unsupportedNumbers } from "./whatsappAgent.ts";
import { knownNames, loadAgentData, lrQueryTool, runLrQuery } from "./whatsappAgentData.ts";

const USER = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-30T07:00:00Z");
const lr = (n, date, consignor, consignee, extra = {}) => ({ id: `id${n}`, lr_number: `LR${n}`, lr_date: date, created_at: `${date}T20:00:00Z`, booking_branch: "Shahabad", consignor, consignee,
  from_station: "NAGPUR ", to_station: "KODLA", vehicle_number: "KA32AB6005", vehicle_type: "Truck", material: "RDF", loading_weight: "30.10", status: "Open", billing_party: "OLD NAME", billing_party_id: 1, bill_rate: 777, ...extra });
const LRS = [
  lr(20001, "2026-12-01", "ZIGMA - NAGPUR", "SHREE CEMENT LIMITED - KODLA"),
  lr(20002, "2026-12-10", "ZIGMA - TIRUPATI", "SHREE CEMENT LIMITED - KODLA", { loading_weight: "20.20" }),
  lr(20003, "2026-11-10", "ZIGMA - NAGPUR", "ACC LIMITED WADI", { dc_number: "0076", po_number: "1234567890" }),
  lr(20004, "2026-12-11", "ZIGMA - NAGPUR", "ACC LIMITED WADI", { status: "Cancelled" }),
];
const PODS = [{ id: 1, lr_number: "LR20001", pod_date: "2026-12-05", unloading_date: "2026-12-04", unloading_weight: "29.9", proof_url: "x", created_at: "2026-12-05T05:00:00Z" }];
function admin({ lrAllowed = true, pod = true, error = null, lrs = LRS } = {}) {
  const calls = [];
  const thenable = (v) => ({ abortSignal: () => Promise.resolve(v) });
  return { calls,
    rpc: (name, args) => { calls.push([name, args]); return thenable({ data: args.p_permission_key === "lr" ? lrAllowed : pod, error: null }); },
    from: (table) => { const q = { select: (c) => { calls.push([table, c]); return q; }, or: () => q, order: () => q, range: (a, b) => thenable({ data: (table === "lrs" ? lrs : PODS).slice(a, b + 1), error }) }; return q; } };
}
const load = (options) => loadAgentData(admin(options), USER, NOW, new AbortController().signal);
const query = (over = {}) => ({ date_basis: "lr_date", date_from: null, date_to: null, consignors: [], consignees: [], from_stations: [], to_stations: [], branches: [], materials: [], vehicle_types: [], transporters: [],
  lr_numbers: [], vehicle: null, reference: null, billing_parties: [], billed: "any", pod: "any", min_pending_days: null, group_by: "none", sort: "newest", show_rows: 0, ...over });

test("the LR/POD lookup reads no money column, for any question", async () => {
  const a = admin();
  await loadAgentData(a, USER, NOW, new AbortController().signal);
  const columns = a.calls.filter(([t]) => t === "lrs" || t === "pods").map(([, c]) => c).join(",").replace(/billing_party(_id)?|eway_bill_number/g, "");
  assert.doesNotMatch(columns, /\*|rate|bill|hire|advance|profit|amount|freight|commission|hamali|charge|chal+an|value|deduction|tds|paid/i);
  assert.doesNotMatch(JSON.stringify(runLrQuery(await load(), query({ show_rows: 20 }))), /777/);
});
test("without the ERP's LR permission nothing is loaded; without POD permission PODs stay hidden", async () => {
  const a = admin({ lrAllowed: false });
  assert.equal(await loadAgentData(a, USER, NOW, new AbortController().signal), null);
  assert.ok(!a.calls.some(([t]) => t === "lrs"));
  const data = await load({ pod: false });
  assert.match(runLrQuery(data, query({ pod: "pending" })).error, /permission/);
  assert.ok(!("pod" in runLrQuery(data, query({ show_rows: 1 })).rows[0]));
});
test("all pages are counted, and a failed read is never answered from part of the data", async () => {
  const many = Array.from({ length: 2345 }, (_, i) => lr(30000 + i, "2026-12-02", "A", "B"));
  assert.equal(runLrQuery(await load({ lrs: many }), query()).total_lrs, 2345);
  await assert.rejects(load({ error: { code: "x" } }));
});
test("counts, weights, dates, groups and cancelled LRs", async () => {
  const data = await load();
  assert.deepEqual(runLrQuery(data, query({ date_from: "2026-12-01", date_to: "2026-12-30", consignees: ["shree cement limited - kodla"] })), { total_lrs: 2, total_loading_weight_mt: 50.3 });
  assert.equal(runLrQuery(data, query()).total_lrs, 3);
  assert.deepEqual(runLrQuery(data, query({ group_by: "consignee" })).groups[0], { name: "SHREE CEMENT LIMITED - KODLA", lrs: 2, loading_weight_mt: 50.3 });
  assert.equal(runLrQuery(data, query({ pod: "pending" })).total_lrs, 2);
  assert.equal(runLrQuery(data, query({ date_basis: "pod_date", date_from: "2026-12-05", date_to: "2026-12-05" })).total_lrs, 1);
  // 20:00 UTC is already the next day in India.
  assert.equal(runLrQuery(data, query({ date_basis: "entry_date", date_from: "2026-12-11", date_to: "2026-12-11" })).total_lrs, 1);
});
test("billed or not follows the bill screen; the billing party can be asked for", async () => {
  const data = await load({ lrs: [...LRS, lr(20005, "2026-12-12", "SENDER A", "RECEIVER B", { status: "Billed", billing_party: "PARTY TWO", billing_party_id: 2 })] });
  assert.equal(runLrQuery(data, query({ billed: "unbilled" })).total_lrs, 3);
  assert.equal(runLrQuery(data, query({ billed: "billed", show_rows: 1 })).rows[0].billed, true);
  assert.deepEqual(runLrQuery(data, query({ billing_parties: ["party two"], group_by: "billing_party" })).groups.map((g) => [g.name, g.lrs]), [["PARTY TWO", 1]]);
});
test("LR by digits, vehicle by last 4, DC and PO numbers, latest LR", async () => {
  const data = await load();
  const row = runLrQuery(data, query({ lr_numbers: ["lr 20001"], show_rows: 1 })).rows[0];
  assert.equal(row.unloading_weight_mt, 29.9);
  assert.equal(row.pod.received, true);
  assert.equal(runLrQuery(data, query({ vehicle: "6005" })).total_lrs, 3);
  assert.equal(runLrQuery(data, query({ reference: "0076" })).total_lrs, 1);
  assert.equal(runLrQuery(data, query({ reference: "1234567890" })).total_lrs, 1);
  assert.equal(runLrQuery(data, query({ show_rows: 1 })).rows[0].lr, "LR20002");
});
test("a name the ERP does not have is an error, never a silent zero", async () => {
  const data = await load();
  assert.match(runLrQuery(data, query({ consignees: ["SREE CEMNT"] })).error, /Not in consignees/);
  assert.match(runLrQuery(data, query({ date_from: "2026-02-31" })).error, /Not a real date/);
  assert.ok(runLrQuery(data, null).error && runLrQuery(data, {}).error);
});
test("the tool schema is strict and the model is shown the real names", async () => {
  assert.deepEqual([...lrQueryTool.parameters.required].sort(), Object.keys(lrQueryTool.parameters.properties).sort());
  const data = await load(), text = agentInstructions(data, NOW);
  assert.deepEqual(knownNames(data).consignees, ["SHREE CEMENT LIMITED - KODLA", "ACC LIMITED WADI"]);
  assert.match(text, /Wednesday 2026-12-30/);
  assert.match(text, /Receivers \(consignees\): SHREE CEMENT LIMITED - KODLA \| ACC LIMITED WADI/);
});
test("off by default; on per user or for all", () => {
  assert.equal(agentEnabledFor(USER, () => undefined), false);
  assert.equal(agentEnabledFor(USER, () => "someone-else"), false);
  assert.equal(agentEnabledFor(USER, () => ` ${USER.toUpperCase()} , x`), true);
  assert.equal(agentEnabledFor(USER, () => "all"), true);
});
test("numbers that are not in the data are caught; dates, commas, names and choices are not", () => {
  const src = ['{"total_lrs":1311,"rows":[{"lr":"LR20001","lr_date":"2026-12-01","loading_weight_mt":30.1}]}'];
  assert.deepEqual(unsupportedNumbers("Total *1,311* LR. LR20001, 01-12-2026, 30.10 MT", src), []);
  assert.deepEqual(unsupportedNumbers("1. LR20001\n2. LR20001", src), []);
  assert.deepEqual(unsupportedNumbers("Total 1312 LR", src), ["1312"]);
  assert.deepEqual(unsupportedNumbers("BHUMI - PUNE UNIT 2 bhejne wala ya paane wala? 1 ya 2 likhein", [], ["BHUMI - PUNE UNIT 2"]).filter((x) => x !== "2"), []);
});

const reply = (text) => ({ output: [{ type: "message", content: [{ type: "output_text", text }] }] });
const call = (args) => ({ output: [{ type: "function_call", call_id: "c1", name: "query_lrs", arguments: JSON.stringify(args) }] });
async function agent(script, over = {}) {
  const bodies = [];
  const result = await runWhatsappAgent(over.text ?? "sri cemnt kodla ko is mahine kitni gadi lgi", { env: (k) => (k === "OPENAI_API_KEY" ? "k" : undefined), now: () => NOW, loadData: () => load(), history: over.history,
    fetch: async (_url, init) => { bodies.push(JSON.parse(init.body)); const next = script.shift(); return { ok: next !== null, status: 500, json: async () => next }; } });
  return { result, bodies };
}
test("looks up, then answers from the result", async () => {
  const { result, bodies } = await agent([call(query({ date_from: "2026-12-01", date_to: "2026-12-30", consignees: ["SHREE CEMENT LIMITED - KODLA"] })), reply("Is mahine Shree Cement Kodla ko *2* LR lage, 50.3 MT.")]);
  assert.match(result.text, /\*2\* LR/);
  assert.match(bodies[1].input.at(-1).output, /"total_lrs":2/);
  assert.equal(bodies[0].store, false);
});
test("thinking models get an effort, not a temperature, and their items go back unchanged", async () => {
  const thinking = { type: "reasoning", id: "r1", encrypted_content: "e" }, first = call(query());
  first.output.unshift(thinking);
  const { result, bodies } = await agent([first, { output: [{ type: "message", phase: "commentary", content: [{ type: "output_text", text: "Checking 9" }] }, ...reply("Total 3 LR.").output] }]);
  assert.equal(result.text, "Total 3 LR.");
  assert.equal(bodies[0].model, "gpt-6.1-terra");
  assert.deepEqual(bodies[0].reasoning, { effort: "low" });
  assert.ok(!("temperature" in bodies[0]));
  assert.deepEqual(bodies[1].input.slice(1).map((i) => i.type), ["reasoning", "function_call", "function_call_output"]);
});
test("a model the account cannot use is replaced by the backup model once", async () => {
  const { result, bodies } = await agent([null, reply("Kaunsa?")]);
  assert.equal(result.text, "Kaunsa?");
  assert.deepEqual(bodies.map((b) => [b.model, b.temperature]), [["gpt-6.1-terra", undefined], ["gpt-4.1", 0]]);
});
test("follow-ups carry the earlier turns", async () => {
  const { bodies } = await agent([reply("Kaunsa?")], { text: "aur wadi ka?", history: [{ user: "kodla ka kitna", reply: "2 LR" }] });
  assert.deepEqual(bodies[0].input.map((i) => i.content), ["kodla ka kitna", "2 LR", "aur wadi ka?"]);
});
test("an invented number is sent back once, then the older assistant takes over", async () => {
  assert.equal((await agent([reply("99 LR hain."), call(query()), reply("Total 3 LR.")])).result.text, "Total 3 LR.");
  assert.equal((await agent([reply("99 LR hain."), reply("98 LR hain.")])).result, null);
});
test("provider failure or endless lookups give no answer instead of a wrong one", async () => {
  assert.equal((await agent([null, null])).result, null);
  assert.equal((await agent([{ ...reply("Total 3"), status: "incomplete" }])).result, null);
  assert.equal((await agent(Array.from({ length: 9 }, () => call(query())))).result, null);
});
