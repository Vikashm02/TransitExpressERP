// Read-only LR/POD data for the WhatsApp agent. Server-side only.
// - The columns below are the whole list: no rate, bill amount, hire, advance or profit column is loaded here. Bills, balances
//   and lorry payments are in whatsappAgentErp.ts; the bill rate is confidential and is loaded nowhere.
// - The model never writes a query. It fills in LrQuery; the filtering, counting and weight totals happen here.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const LR_COLUMNS = "id,lr_number,lr_date,created_at,booking_branch,consignor,consignee,from_station,to_station,vehicle_number,vehicle_type,transporter,material,material_description,packages,loading_weight,unloading_weight,dc_number,po_number,invoice_number,status,driver_name,driver_mobile,billing_party,billing_party_id,purchase_order_id,eway_bill_number";
const POD_COLUMNS = "id,lr_number,pod_date,unloading_date,unloading_weight,proof_url,created_at";
const PAGE = 1000, MAX_PAGES = 40;

export type LrRow = {
  id: string; billingParty: string; driver: string; driverMobile: string; poId: string; eway: string;
  lr: string; lrDate: string; createdDate: string; branch: string; consignor: string; consignee: string; from: string; to: string;
  vehicle: string; vehicleType: string; transporter: string; material: string; materialDescription: string; packages: number | null;
  loadingWeight: number; unloadingWeight: number | null; dc: string; po: string; invoice: string; status: string;
  pod: { podDate: string; unloadingDate: string; unloadingWeight: number | null; proof: boolean; enteredDate: string } | null;
};
export type AgentData = { rows: LrRow[]; canSeePod: boolean; today: string };

export const s = (v: unknown) => (v == null ? "" : String(v).trim());
export const n = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
/** Calendar date in India for a timestamp. */
export const istDate = (at: Date | string) => {
  const t = new Date(at).getTime();
  return Number.isFinite(t) ? new Date(t + 330 * 60000).toISOString().slice(0, 10) : "";
};

export async function allRows(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const { data, error } = await page(i * PAGE, i * PAGE + PAGE - 1);
    if (error || !Array.isArray(data)) throw new Error("agent_data_unavailable");
    out.push(...data as Record<string, unknown>[]);
    if (data.length < PAGE) return out;
  }
  throw new Error("agent_data_too_large"); // Never answer a count from part of the data.
}

/** Loads final, not cancelled LRs, after the same ERP permission check the other assistant lookups use. */
export async function loadAgentData(admin: SupabaseClient, appUserId: string, now: Date, signal: AbortSignal, partyNames: Map<string, string> = new Map()): Promise<AgentData | null> {
  const allowed = async (key: string) => {
    const { data, error } = await admin.rpc("whatsapp_assistant_has_permission", { p_app_user_id: appUserId, p_permission_key: key }).abortSignal(signal);
    if (error) throw new Error("agent_data_unavailable");
    return data === true;
  };
  const [lrAllowed, canSeePod] = await Promise.all([allowed("lr"), allowed("pod")]);
  if (!lrAllowed) return null;
  const [lrs, pods] = await Promise.all([
    allRows((from, to) => admin.from("lrs").select(LR_COLUMNS).or("entry_status.is.null,entry_status.eq.final").order("id").range(from, to).abortSignal(signal)),
    canSeePod ? allRows((from, to) => admin.from("pods").select(POD_COLUMNS).order("id").range(from, to).abortSignal(signal)) : Promise.resolve([]),
  ]);
  const podByLr = new Map(pods.map((p) => [s(p.lr_number), p]));
  const rows = lrs.filter((r) => s(r.status) !== "Cancelled").map((r): LrRow => {
    const p = podByLr.get(s(r.lr_number));
    return {
      id: s(r.id), billingParty: partyNames.get(s(r.billing_party_id)) ?? s(r.billing_party), driver: s(r.driver_name), driverMobile: s(r.driver_mobile), poId: s(r.purchase_order_id), eway: s(r.eway_bill_number),
      lr: s(r.lr_number), lrDate: s(r.lr_date), createdDate: istDate(s(r.created_at)), branch: s(r.booking_branch), consignor: s(r.consignor), consignee: s(r.consignee),
      from: s(r.from_station), to: s(r.to_station), vehicle: s(r.vehicle_number), vehicleType: s(r.vehicle_type), transporter: s(r.transporter), material: s(r.material),
      materialDescription: s(r.material_description), packages: n(r.packages), loadingWeight: n(r.loading_weight) ?? 0, unloadingWeight: n(r.unloading_weight),
      dc: s(r.dc_number), po: s(r.po_number), invoice: s(r.invoice_number), status: s(r.status),
      pod: p ? { podDate: s(p.pod_date), unloadingDate: s(p.unloading_date), unloadingWeight: n(p.unloading_weight), proof: s(p.proof_url) !== "", enteredDate: istDate(s(p.created_at)) } : null,
    };
  });
  return { rows, canSeePod, today: istDate(now) };
}

const NAME_FIELDS = { consignors: "consignor", consignees: "consignee", fromStations: "from", toStations: "to", branches: "branch", materials: "material", vehicleTypes: "vehicleType", transporters: "transporter", billingParties: "billingParty" } as const;
type NameField = keyof typeof NAME_FIELDS;
export const key = (v: string) => v.toUpperCase().replace(/\s+/g, " ").trim();

/** Every name that really occurs in the LRs: what the model matches a misspelt name against. */
export function knownNames(data: AgentData): Record<NameField, string[]> {
  const out = {} as Record<NameField, string[]>;
  for (const [field, column] of Object.entries(NAME_FIELDS) as [NameField, keyof LrRow][]) {
    const seen = new Map<string, { name: string; count: number }>();
    for (const row of data.rows) {
      const name = String(row[column] ?? "");
      if (!name) continue;
      const hit = seen.get(key(name));
      if (hit) hit.count++; else seen.set(key(name), { name, count: 1 });
    }
    out[field] = [...seen.values()].sort((a, b) => b.count - a.count).slice(0, 150).map((x) => x.name);
  }
  return out;
}

export const DATE_BASIS = ["lr_date", "entry_date", "pod_date", "unloading_date"] as const;
export const GROUP_BY = ["none", "consignor", "consignee", "from", "to", "route", "branch", "material", "vehicle", "vehicle_type", "transporter", "billing_party", "day", "month"] as const;
export type LrQuery = {
  date_basis: typeof DATE_BASIS[number]; date_from: string | null; date_to: string | null;
  consignors: string[]; consignees: string[]; from_stations: string[]; to_stations: string[]; branches: string[]; materials: string[]; vehicle_types: string[]; transporters: string[];
  lr_numbers: string[]; vehicle: string | null; reference: string | null;
  billing_parties: string[]; billed: "any" | "billed" | "unbilled";
  pod: "any" | "pending" | "received"; min_pending_days: number | null;
  group_by: typeof GROUP_BY[number]; sort: "newest" | "oldest"; show_rows: number;
};

export const list = (description: string) => ({ type: "array", items: { type: "string" }, description });
export const nullable = (type: string, description: string) => ({ type: [type, "null"], description });
export const lrQueryTool = {
  type: "function", name: "query_lrs", strict: true,
  description: "Search, count and total the ERP's LRs (one LR = one loaded truck trip) and their PODs. Filters combine with AND; several values inside one list combine with OR. Always returns the exact total count and total loading weight in MT.",
  parameters: {
    type: "object", additionalProperties: false,
    required: ["date_basis", "date_from", "date_to", "consignors", "consignees", "from_stations", "to_stations", "branches", "materials", "vehicle_types", "transporters", "lr_numbers", "vehicle", "reference", "billing_parties", "billed", "pod", "min_pending_days", "group_by", "sort", "show_rows"],
    properties: {
      date_basis: { type: "string", enum: [...DATE_BASIS], description: "lr_date normally. entry_date = the day the LR was entered. pod_date / unloading_date only when the question is about when PODs came or trucks unloaded." },
      date_from: nullable("string", "YYYY-MM-DD, inclusive; null = no start"), date_to: nullable("string", "YYYY-MM-DD, inclusive; null = no end"),
      consignors: list("Senders. Copy exactly from KNOWN NAMES."), consignees: list("Receivers. Copy exactly from KNOWN NAMES."),
      from_stations: list("Loading places. Copy exactly from KNOWN NAMES."), to_stations: list("Delivery places. Copy exactly from KNOWN NAMES."),
      branches: list("Copy exactly from KNOWN NAMES."), materials: list("Copy exactly from KNOWN NAMES."), vehicle_types: list("Copy exactly from KNOWN NAMES."), transporters: list("Copy exactly from KNOWN NAMES."),
      lr_numbers: list("LR numbers; digits are enough, e.g. 19813"), vehicle: nullable("string", "Vehicle number or any part of it, e.g. last 4 digits"),
      reference: nullable("string", "A DC, PO or invoice number"),
      billing_parties: list("Who is billed. Copy exactly from BILLING PARTIES, without the short name."),
      billed: { type: "string", enum: ["any", "billed", "unbilled"], description: "unbilled = no bill made for the LR yet" },
      pod: { type: "string", enum: ["any", "pending", "received"] }, min_pending_days: nullable("integer", "Only LRs entered at least this many days ago"),
      group_by: { type: "string", enum: [...GROUP_BY], description: "Break the total up, for which/top/most/-wise questions" },
      sort: { type: "string", enum: ["newest", "oldest"] }, show_rows: { type: "integer", description: "How many LRs to return with details, 0 to 20. 0 for a count." },
    },
  },
} as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const realDate = (v: string) => DATE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
export const squash = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const lrDigits = (v: string) => v.replace(/\D/g, "").replace(/^0+/, "");
export const daysBetween = (from: string, to: string) => Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000));
const round = (v: number) => Math.round(v * 1000) / 1000;

export function runLrQuery(data: AgentData, raw: unknown): Record<string, unknown> {
  const bad = (error: string) => ({ error });
  if (!raw || typeof raw !== "object") return bad("The arguments were not readable.");
  const q = raw as LrQuery;
  if (!DATE_BASIS.includes(q.date_basis) || !GROUP_BY.includes(q.group_by) || !["any", "pending", "received"].includes(q.pod) || !["any", "billed", "unbilled"].includes(q.billed)) return bad("Unknown option.");
  for (const d of [q.date_from, q.date_to]) if (d !== null && (typeof d !== "string" || !realDate(d))) return bad(`Not a real date: ${String(d).slice(0, 20)}. Use YYYY-MM-DD.`);
  if (q.date_from && q.date_to && q.date_from > q.date_to) return bad("date_from is after date_to.");
  const podNeeded = q.pod !== "any" || q.date_basis === "pod_date" || q.date_basis === "unloading_date";
  if (podNeeded && !data.canSeePod) return bad("This user has no POD permission in the ERP.");

  // A name the ERP does not have is an error the model must fix or ask about, never a silent zero.
  const known = knownNames(data);
  const wanted = {
    consignors: q.consignors, consignees: q.consignees, fromStations: q.from_stations, toStations: q.to_stations,
    branches: q.branches, materials: q.materials, vehicleTypes: q.vehicle_types, transporters: q.transporters, billingParties: q.billing_parties,
  } as Record<NameField, string[]>;
  const tests: ((r: LrRow) => boolean)[] = [];
  for (const [field, names] of Object.entries(wanted) as [NameField, string[]][]) {
    if (!Array.isArray(names) || names.some((x) => typeof x !== "string")) return bad(`${field} must be a list of names.`);
    if (!names.length) continue;
    const real = new Set(known[field].map(key));
    const unknown = names.filter((x) => !real.has(key(x)));
    if (unknown.length) return bad(`Not in ${field}: ${unknown.join("; ").slice(0, 200)}. Copy a name exactly from KNOWN NAMES, check the other side (sender/receiver/place), or ask the user.`);
    const set = new Set(names.map(key)), column = NAME_FIELDS[field];
    tests.push((r) => set.has(key(String(r[column]))));
  }
  if (!Array.isArray(q.lr_numbers)) return bad("lr_numbers must be a list.");
  if (q.lr_numbers.length) {
    const set = new Set(q.lr_numbers.map((x) => lrDigits(String(x))).filter(Boolean));
    if (!set.size) return bad("No digits in the LR number.");
    tests.push((r) => set.has(lrDigits(r.lr)));
  }
  if (q.vehicle) {
    const v = squash(q.vehicle);
    if (v.length < 3) return bad("The vehicle number is too short: at least 3 characters.");
    tests.push((r) => squash(r.vehicle).includes(v));
  }
  if (q.reference) {
    const v = squash(q.reference);
    if (!v) return bad("The DC/PO/invoice number is empty.");
    tests.push((r) => [r.dc, r.po, r.invoice].some((x) => squash(x) === v || (v.length >= 5 && squash(x).includes(v))));
  }
  if (q.billed !== "any") tests.push((r) => (r.status === "Billed") === (q.billed === "billed")); // Same rule as the bill screen.
  if (q.pod === "pending") tests.push((r) => !r.pod);
  if (q.pod === "received") tests.push((r) => !!r.pod);
  if (q.min_pending_days) tests.push((r) => daysBetween(r.createdDate, data.today) >= Number(q.min_pending_days));
  const dateOf = (r: LrRow) => q.date_basis === "lr_date" ? r.lrDate : q.date_basis === "entry_date" ? r.createdDate : q.date_basis === "pod_date" ? r.pod?.podDate ?? "" : r.pod?.unloadingDate ?? "";
  if (q.date_from || q.date_to || q.date_basis === "pod_date" || q.date_basis === "unloading_date") {
    tests.push((r) => { const d = dateOf(r); return d !== "" && (!q.date_from || d >= q.date_from) && (!q.date_to || d <= q.date_to); });
  }

  const hits = data.rows.filter((r) => tests.every((t) => t(r)));
  const weight = (rows: LrRow[]) => round(rows.reduce((sum, r) => sum + r.loadingWeight, 0));
  const out: Record<string, unknown> = { total_lrs: hits.length, total_loading_weight_mt: weight(hits) };
  if (q.group_by !== "none") {
    const groupOf = (r: LrRow) => ({ consignor: r.consignor, consignee: r.consignee, from: r.from, to: r.to, route: `${r.from} -> ${r.to}`, branch: r.branch, material: r.material, vehicle: r.vehicle,
      vehicle_type: r.vehicleType, transporter: r.transporter, billing_party: r.billingParty, day: dateOf(r), month: dateOf(r).slice(0, 7), none: "" })[q.group_by] || "(blank)";
    const groups = new Map<string, LrRow[]>();
    for (const r of hits) { const g = key(groupOf(r)); groups.set(g, [...(groups.get(g) ?? []), r]); }
    const sorted = [...groups].map(([name, rows]) => ({ name, lrs: rows.length, loading_weight_mt: weight(rows) }));
    sorted.sort((a, b) => q.group_by === "day" || q.group_by === "month" ? (a.name < b.name ? -1 : 1) : b.lrs - a.lrs || b.loading_weight_mt - a.loading_weight_mt);
    out.group_count = sorted.length;
    out.groups = q.group_by === "day" || q.group_by === "month" ? sorted.slice(-31) : sorted.slice(0, 20);
  }
  const show = Math.max(0, Math.min(20, Math.trunc(Number(q.show_rows) || 0)));
  if (show) {
    const order = (r: LrRow) => `${r.lrDate}|${lrDigits(r.lr).padStart(12, "0")}`;
    const rows = [...hits].sort((a, b) => (order(a) < order(b) ? -1 : 1) * (q.sort === "oldest" ? 1 : -1)).slice(0, show);
    out.rows = rows.map((r) => ({
      lr: r.lr, lr_date: r.lrDate, entered_on: r.createdDate, branch: r.branch, sender: r.consignor, receiver: r.consignee, from: r.from, to: r.to, vehicle: r.vehicle, vehicle_type: r.vehicleType,
      transporter: r.transporter, material: r.material, material_description: r.materialDescription, packages: r.packages, loading_weight_mt: r.loadingWeight, unloading_weight_mt: r.pod?.unloadingWeight ?? r.unloadingWeight,
      dc_no: r.dc, po_no: r.po, invoice_no: r.invoice, eway_bill_no: r.eway, driver: r.driver, driver_mobile: r.driverMobile, billing_party: r.billingParty, billed: r.status === "Billed",
      ...(data.canSeePod ? { pod: r.pod ? { received: true, pod_date: r.pod.podDate, unloading_date: r.pod.unloadingDate, proof_uploaded: r.pod.proof } : { received: false, pending_days: daysBetween(r.createdDate, data.today) } } : {}),
    }));
  }
  return out;
}
