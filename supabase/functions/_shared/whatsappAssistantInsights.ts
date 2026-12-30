// r17 (owner 2026-10-22, live 15:00–15:03): "Last lr no. kya hai", "Sabse zyada gaadi kaunsa company ka laga hai abhi tak",
// "Sabse zyada kaunsa material transport hua hai abhi tak". Owner decisions: latest LR = the last one ENTERED in the ERP; top
// company -> ask 1 = Consignor / 2 = Consignee every time; top 5; materials too. The server (SQL 133r) does the counting.
// Detection is a closed vocabulary: anything outside it is not an insight question and continues on the reviewed paths.
import { resolveIntent } from "./whatsappAssistantIntent.ts";
import { displayText } from "./whatsappAssistantSchemas.ts";

export type InsightRequest =
  | { kind: "latest_lr" }
  | { kind: "rank_material" | "rank_party"; filters: { lrDateFrom?: string; lrDateTo?: string } };
type Language = "en" | "hi" | "hinglish";

const rawWords = (text: string) => text.normalize("NFC").toLowerCase().replace(/(?<![\p{L}\p{N}_])l\s*\.\s*r\s*\.?(?![\p{L}\p{N}_])/gu, " lr ")
  .replace(/[?.!,;:"'()।]+/gu, " ").trim().split(/\s+/u).filter(Boolean);
// r18 (owner 2026-10-22: "sabze zyada … kaunse company" was missed; "you should add these also"): staff spellings of the cue,
// question and dimension words are folded to one canonical word before the closed-vocabulary checks. Only these word classes
// are folded; company names, periods and every other word stay exactly as typed.
const zyadaLike = (x: string) => ["jada", "jda"].includes(x.replace(/z/gu, "j").replace(/[yih]/gu, "").replace(/(.)\1+/gu, "$1"));
function canon(x: string): string[] {
  const joined = /^(s[a]?b(?:h?a|hi)?[sz]e+y?)([zj][a-z]*)$/u.exec(x);   // "sabsezyada", "sabsejyada"
  if (joined && zyadaLike(joined[2])) return ["sabse", "zyada"];
  if (/^s[a]?b(?:h?a|hi)?[sz]e+y?$/u.test(x)) return ["sabse"];
  if (zyadaLike(x) || /^adhik(?:tam)?$/u.test(x)) return ["zyada"];
  if (/^(?:highest|maximum|max|most|top)$/u.test(x)) return ["most"];
  if (/^[ck][oa]?m?p[ae]?n[iey]+s?$/u.test(x) || /^c[ao]mapn[iy]e?s?$/u.test(x)) return ["company"];
  if (/^part[iy]e?s?$/u.test(x)) return ["party"];
  if (/^m[ae]t[ae]?r[iy]a?ls?$/u.test(x) || /^maa+l$/u.test(x) || /^sa+ma+n$/u.test(x)) return ["material"];
  if (/^k[ao]u?n(?:s[aeiy]|se)?$/u.test(x) || /^kis(?:ka|ki|ke|ko|ne)?$/u.test(x)) return ["kaunsa"];
  if (/^la?g[aei]?a?$/u.test(x) || /^lagg?[ae]$/u.test(x)) return ["laga"];
  if (/^hu[waei]+$/u.test(x)) return ["hua"];
  if (/^tra?n?sp[oa]r?t(?:ed|e)?$/u.test(x)) return ["transport"];
  if (x === "tk") return ["tak"];
  return [x];
}
const words = (text: string) => rawWords(text).flatMap(canon);
const set = (s: string) => new Set(s.split(/\s+/u));

const LATEST_CUE = set("last latest aakhri akhri akhiri aakhiri naya nayi newest recent");
const LATEST_VOCAB = set(`last latest aakhri akhri akhiri aakhiri sabse naya nayi newest recent lr lrs no number num nmbr nambar kya hai h tha kaun sa
  konsa kaunsa ka ki batao btao bolo bataiye the what is entered entry bana bna wala wali abhi tak ab which was of erp`);
const RANK_PAIRS = /(?<![\p{L}\p{N}_])(?:sabse|sab\s+se)\s+(?:zyada|jyada|jada|zada|jyaada|zyaada|adhik|jaada)(?![\p{L}\p{N}_])/iu;
const RANK_SINGLE = set("most top maximum max");
const MATERIAL = set("material materials maal samaan saman product products cargo माल सामग्री");
const PARTY = set("company companies compony kampani kampni party parties customer customers client clients consignor consignors consignee consignees sender receiver plant plants कंपनी पार्टी");
// Money words: a ranking question about bills/rates is a finance question and is never answered here.
const MONEY = set("bill bills billing billed freight bhada bhaada rate rates amount payment payments balance paisa paise rupee rupees rs invoice profit revenue kamai kharcha");
const FILLER = set(`sabse sab se zyada jyada jada zada jyaada zyaada adhik jaada most top maximum max kaunsa konsa kaunsi konsi kaun sa si kis kisne kiska kiski kiske
  ka ki ke ko hai h hain hua hue hui laga lagi lage lgi lga gaya gayi gaye gai transport transported bheja bheje bheji gaadi gadi gari gaari gaddi truck trucks
  vehicle vehicles lr lrs load loaded lode ne me mein main wala wali wale abhi tak ab total sab batao btao bolo bataiye dikhao kya which what the of by in
  for has have been was were are many trips trip number count`);
const TO_DATE = new Set(["", "abhi tak", "ab tak", "aaj tak", "till now", "so far"]);

/** A latest-LR or ranking question in the closed vocabulary, or null (then the message continues unchanged). */
export function detectInsight(text: string, now: Date): InsightRequest | null {
  if (text.length > 200) return null;
  const w = words(text);
  if (w.length === 0 || w.length > 16) return null;
  if (w.some((x) => MONEY.has(x))) return null;
  if (w.some((x) => /^(?:lrs?)$/u.test(x)) && w.some((x) => LATEST_CUE.has(x)) && w.every((x) => LATEST_VOCAB.has(x))) return { kind: "latest_lr" };
  const joined = w.join(" ");
  if (!RANK_PAIRS.test(joined) && !w.some((x) => RANK_SINGLE.has(x))) return null;
  const material = w.some((x) => MATERIAL.has(x)), party = w.some((x) => PARTY.has(x));
  if (material === party) return null;   // neither, or both: not a question this release answers
  // "is" stays (it is the Hinglish "this" of "is month"); the number in "top 5" is not a period.
  const rest = w.filter((x, i) => !FILLER.has(x) && !MATERIAL.has(x) && !PARTY.has(x) && !(/^[0-9]{1,2}$/u.test(x) && w[i - 1] === "most")).join(" ");
  const kind = material ? "rank_material" as const : "rank_party" as const;
  if (TO_DATE.has(rest)) return { kind, filters: {} };
  // The remaining words must be a period the reviewed parser reads on its own (no company, branch or other filter).
  const r = resolveIntent(`kitne LR ${rest}`, now, true);
  if (r.kind !== "query" || r.name !== "search_lrs") return null;
  const args = r.args as Record<string, unknown>;
  const extra = Object.entries(args).some(([k, v]) => !["lrDateFrom", "lrDateTo", "countOnly", "limit", "offset"].includes(k) && v !== null && v !== undefined);
  if (extra || (args.lrDateFrom == null && args.lrDateTo == null)) return null;
  const filters: { lrDateFrom?: string; lrDateTo?: string } = {};
  if (typeof args.lrDateFrom === "string") filters.lrDateFrom = args.lrDateFrom;
  if (typeof args.lrDateTo === "string") filters.lrDateTo = args.lrDateTo;
  return { kind, filters };
}

// r20 (owner 2026-10-28: "Anantapur ka last lr kya hai"; "Anantapur is a location ... ask from or to"): a latest-LR question
// about ONE place. The message must be the closed latest-LR vocabulary plus exactly one run of other words (the place, as
// typed, at most 4 words, letters only) and at most one side marker next to it: "X se" / "from X" = FROM (loading station),
// "X ko/tak/ke liye" / "to X" = TO (delivery station), "X ka" or no marker = ask (SQL 134l stores the 1/2 question).
// Anything else (digits, a period, a vehicle, money, two names) is not a place question and continues unchanged.
const FROM_AFTER = set("se से"), TO_AFTER = set("ko को tak tk तक"), NEUTRAL_AFTER = set("ka ki ke का की के");
const SIDE_WORDS = new Set([...FROM_AFTER, ...TO_AFTER, "from", "to", "liye", "लिए"]);
const PLACE_MARKERS = new Set([...FROM_AFTER, ...TO_AFTER, ...NEUTRAL_AFTER, "from", "to", "liye", "लिए", "k"]);
const NOT_A_PLACE = set(`gaadi gadi gari gaari gaddi truck trucks vehicle vehicles month mahina mahine mahine aaj kal parso today yesterday
  week hafta saal year pod pods company party consignor consignee sender receiver branch total kitne kitna kitni how many count list
  show dikhao detail details status number no`);
export type LatestPlaceRequest = { place: string; direction: "from" | "to" | null };
export function detectLatestPlace(text: string): LatestPlaceRequest | null {
  if (text.length > 120) return null;
  const raw = rawWords(text);
  if (raw.length === 0 || raw.length > 14) return null;
  const vocab = (x: string) => canon(x).every((c) => LATEST_VOCAB.has(c) && c !== "ka" && c !== "ki");
  const other = raw.map((x) => !vocab(x) && !PLACE_MARKERS.has(x) && !NEUTRAL_AFTER.has(x));
  const start = other.indexOf(true), end = other.lastIndexOf(true);
  if (start < 0 || other.slice(start, end + 1).some((o) => !o) || end - start + 1 > 4) return null;   // exactly one run of 1-4 words
  const run = raw.slice(start, end + 1);
  // The same words with the user's own capitals (the tokenisation is identical; only the case differs), for display.
  const typed = text.normalize("NFC").replace(/(?<![\p{L}\p{N}_])l\s*\.\s*r\s*\.?(?![\p{L}\p{N}_])/giu, " lr ")
    .replace(/[?.!,;:"'()।]+/gu, " ").trim().split(/\s+/u).filter(Boolean);
  if (typed.length !== raw.length) return null;
  if (run.some((x) => !/^[\p{L}\p{M}]{2,40}$/u.test(x) || NOT_A_PLACE.has(x) || MONEY.has(x))) return null;
  const rest = [...raw.slice(0, start), ...raw.slice(end + 1)];
  const restCanon = rest.flatMap(canon);
  if (!restCanon.some((x) => /^lrs?$/u.test(x)) || !restCanon.some((x) => LATEST_CUE.has(x))) return null;
  // The side marker must sit next to the place; any marker elsewhere makes the message something else.
  const after = raw[end + 1], after2 = raw[end + 2], before = raw[start - 1];
  let direction: "from" | "to" | null = null, used: number[] = [];
  if (after !== undefined && FROM_AFTER.has(after)) { direction = "from"; used = [end + 1]; }
  else if (after !== undefined && TO_AFTER.has(after)) { direction = "to"; used = [end + 1]; }
  else if ((after === "ke" || after === "k" || after === "के") && (after2 === "liye" || after2 === "लिए")) { direction = "to"; used = [end + 1, end + 2]; }
  else if (after !== undefined && NEUTRAL_AFTER.has(after)) used = [end + 1];
  else if (before === "from") { direction = "from"; used = [start - 1]; }
  else if (before === "to") { direction = "to"; used = [start - 1]; }
  // A from/to word anywhere else ("abhi tak" excepted, it is a period of the latest-LR vocabulary) is not this question.
  if (raw.some((x, i) => SIDE_WORDS.has(x) && !used.includes(i) && !(x === "tak" && raw[i - 1] === "abhi"))) return null;
  // "Anantapur station ka last LR": the word station names the kind of place, not part of its name.
  const words = typed.slice(start, end + 1);
  if (words.length > 1 && /^(?:station|stn|stesan|स्टेशन)$/iu.test(words[words.length - 1])) words.pop();
  return { place: words.join(" "), direction };
}

export function placeSideQuestion(place: string, language: Language): string {
  const p = displayText(place, 80);
  return language === "en" ? `Last LR for "${p}": loaded FROM ${p} (loading station) or delivered TO ${p} (delivery station)? Reply 1 for FROM or 2 for TO.`
    : language === "hi" ? `"${p}" का last LR: ${p} से (loading station) या ${p} तक (delivery station)? 1 = ${p} से, 2 = ${p} तक लिखें।`
    : `"${p}" ka last LR: ${p} SE (loading station) ya ${p} TAK (delivery station)? 1 = ${p} se, 2 = ${p} tak reply karein.`;
}

const ISO = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown) => { if (!Number.isSafeInteger(v) || (v as number) < 0) throw new Error("invalid_insight"); return v as number; };
const weight = (v: unknown) => { if (v === null || v === undefined) return null; if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error("invalid_insight"); return Math.round(v * 1000) / 1000; };
const date = (v: unknown) => { if (v === null || v === undefined) return null; if (typeof v !== "string" || !ISO.test(v)) throw new Error("invalid_insight"); return v; };
const label = (v: unknown) => { if (typeof v !== "string" || !v.trim() || v.length > 200) throw new Error("invalid_insight"); return displayText(v.trim(), 120); };

export function rankRoleQuestion(language: Language): string {
  return language === "en" ? "Top companies by Consignor (sender) or by Consignee (receiver)? Reply 1 for Consignor or 2 for Consignee."
    : language === "hi" ? "सबसे ज़्यादा किस तरफ़ की companies: Consignor (भेजने वाले) या Consignee (पाने वाले)? 1 = Consignor, 2 = Consignee लिखें।"
    : "Sabse zyada kis taraf ki companies dekhni hain: Consignor (bhejne wale) ya Consignee (paane wale)? 1 = Consignor, 2 = Consignee reply karein.";
}

/** Renders a server ranking. Strict shape: labels, counts and weights only (ids or money never reach the text). */
export function renderRanking(response: unknown, language: Language): string {
  if (!isObj(response) || response.status !== "ok" || !isObj(response.result)) throw new Error("invalid_insight");
  const r = response.result;
  const dim = r.dimension;
  if (dim !== "consignor" && dim !== "consignee" && dim !== "material") throw new Error("invalid_insight");
  if (!Array.isArray(r.rows) || r.rows.length > 5) throw new Error("invalid_insight");
  const total = count(r.total_count), unnamed = count(r.unnamed_count ?? 0);
  const from = date(r.lrDateFrom), to = date(r.lrDateTo);
  const rows = r.rows.map((x, i) => {
    if (!isObj(x) || x.rank !== i + 1) throw new Error("invalid_insight");
    return { label: label(x.label), n: count(x.lr_count), w: weight(x.loading_weight) };
  });
  const en = language === "en";
  const dimText = dim === "material" ? "Material" : dim === "consignor" ? (en ? "Consignor (sender)" : "Consignor (bhejne wale)") : (en ? "Consignee (receiver)" : "Consignee (paane wale)");
  const period = from && to ? (en ? `LR date ${from} to ${to}` : `LR date ${from} se ${to}`) : from ? (en ? `from ${from}` : `${from} se`) : to ? (en ? `up to ${to}` : `${to} tak`) : (en ? "till now" : "abhi tak");
  if (rows.length === 0) return en ? `No LRs found (${period}).` : `Koi LR nahi mila (${period}).`;
  const lines = [en ? `Top ${rows.length} ${dimText} (${period}):` : `Sabse zyada — Top ${rows.length} ${dimText} (${period}):`];
  rows.forEach((x, i) => lines.push(`${i + 1}. ${x.label} — ${x.n} LR${x.w !== null ? `, ${x.w} MT` : ""}`));
  lines.push(en ? `Total in period: ${total} LR` : `Is period me kul: ${total} LR`);
  if (unnamed > 0) lines.push(en ? `(${unnamed} LR without a ${dim === "material" ? "material" : "name"} are not ranked)` : `(${unnamed} LR me ${dim === "material" ? "material" : "naam"} nahi hai, unhe nahi gina)`);
  return lines.join("\n");
}

/** Renders the latest-entered LR (owner: "last one entered"). */
export function renderLatest(response: unknown, language: Language): string {
  if (!isObj(response) || response.status !== "ok" || !isObj(response.result)) throw new Error("invalid_insight");
  const en = language === "en";
  if (response.result.found === false) return en ? "No LR has been entered yet." : "Abhi tak koi LR entry nahi hai.";
  if (response.result.found !== true) throw new Error("invalid_insight");
  return latestLines(response.result.lr, en, (n) => en ? `Latest LR (last entered in the ERP): ${n}` : `Sabse latest LR (ERP me sabse last entry): ${n}`).join("\n");
}

/** r20: the latest-entered LR at one place (SQL 134l), or why there is none (the place is listed back, never guessed). */
export function renderLatestPlace(response: unknown, language: Language): string {
  if (!isObj(response) || response.status !== "ok" || !isObj(response.result)) throw new Error("invalid_insight");
  const r = response.result, en = language === "en";
  const dir = r.direction;
  if (dir !== "from" && dir !== "to" && dir !== null) throw new Error("invalid_insight");
  const place = label(r.place);
  if (r.found === true) {
    if (dir === null) throw new Error("invalid_insight");
    return latestLines(r.lr, en, (n) => dir === "from"
      ? (en ? `Latest LR entered FROM ${place} (loading station): ${n}` : `${place} SE (loading station) sabse last entry wala LR: ${n}`)
      : (en ? `Latest LR entered TO ${place} (delivery station): ${n}` : `${place} TAK (delivery station) sabse last entry wala LR: ${n}`)).join("\n");
  }
  if (r.found !== false || !Array.isArray(r.options) || r.options.length > 5) throw new Error("invalid_insight");
  const options = r.options.map(label);
  const side = dir === "from" ? (en ? "loading (FROM) station" : "loading (se) station") : dir === "to" ? (en ? "delivery (TO) station" : "delivery (tak) station")
    : (en ? "loading or delivery station" : "loading ya delivery station");
  const marker = dir === "to" ? "tak" : dir === "from" ? "se" : "ka";
  if (r.reason === "ambiguous" && options.length > 1) {
    return en ? `Several ${side}s match "${place}": ${options.join(", ")}. Please ask with the full name, e.g. "${options[0]} ${dir === "to" ? "to" : "from"} last LR".`
      : `"${place}" naam se kai ${side} hain: ${options.join(", ")}. Poora naam likh kar poochhein, jaise "${options[0]} ${marker} last LR".`;
  }
  if (r.reason === "suggest" && options.length > 0) {
    return en ? `No ${side} named "${place}" was found in the LRs. Did you mean: ${options.join(" / ")}? Ask again with that name, e.g. "${options[0]} ka last LR".`
      : `"${place}" naam ka koi ${side} LR me nahi mila. Kya aapka matlab: ${options.join(" / ")}? Waise likh kar poochhein, jaise "${options[0]} ${marker} last LR".`;
  }
  if (r.reason !== "none" || options.length !== 0) throw new Error("invalid_insight");
  return en ? `No ${side} named "${place}" was found in the LRs. (The last LR of a company is not available yet.)`
    : `"${place}" naam ka koi ${side} LR me nahi mila. (Company ka last LR abhi yeh assistant nahi bata sakta.)`;
}

/** The detail lines of one LR (shared by the whole-ERP and the place answer). Strict: unknown shapes throw. */
function latestLines(lr: unknown, en: boolean, heading: (lrNumber: string) => string): string[] {
  if (!isObj(lr) || typeof lr.lr_number !== "string" || !/^[A-Za-z0-9/-]{1,30}$/u.test(lr.lr_number)) throw new Error("invalid_insight");
  const opt = (v: unknown) => (typeof v === "string" && v.trim() ? displayText(v.trim(), 120) : null);
  const entered = typeof lr.entered_at === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}$/u.test(lr.entered_at) ? lr.entered_at : null;
  const lines = [heading(lr.lr_number)];
  const d = date(lr.lr_date); if (d) lines.push(`LR date: ${d}`);
  const from = opt(lr.from_station), to = opt(lr.to_station); if (from || to) lines.push(`Route: ${from ?? "?"} → ${to ?? "?"}`);
  const cr = opt(lr.consignor); if (cr) lines.push(`Consignor: ${cr}`);
  const ce = opt(lr.consignee); if (ce) lines.push(`Consignee: ${ce}`);
  const v = opt(lr.vehicle_number); if (v) lines.push(`${en ? "Vehicle" : "Gaadi"}: ${v}`);
  const st = opt(lr.status); if (st) lines.push(`Status: ${st}`);
  if (entered) lines.push(`${en ? "Entered" : "Entry"}: ${entered} (IST)`);
  return lines;
}
