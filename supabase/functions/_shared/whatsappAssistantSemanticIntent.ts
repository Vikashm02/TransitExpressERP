import { MONTHS, resolveSemanticDate } from "./whatsappAssistantIntent.ts";
import { CURRENT_MONTH_ALIASES, LAST_MONTH_ALIASES } from "./whatsappAssistantDateLanguage.ts";
import { directionSpanRole, findDateSpans, findRoleCues, findSourceSpans, PARTY_NAME_BOUNDARY_WORDS, PAST_KAL_MOVEMENT_PATTERN, resolveSourceSpans, type RoleCue } from "./whatsappAssistantOperationalLanguage.ts";
import { inspectRequest } from "./whatsappAssistantAdmission.ts";
import { BILLING_PARTY_ROLE, billingPartyRoleSpans, billingPartyReferenceFailure, maskBillingPartyRole, type BillingPartyOptions } from "./whatsappAssistantBillingParty.ts";
import { type ObjectValue, type StageAPeriodKind, type StageASemanticIntent, type StageAV2SemanticIntent, type StageAV3SemanticIntent, stageAV2SemanticIntentSchema, stageAV3SemanticIntentSchema, validateOperationalArguments } from "./whatsappAssistantSchemas.ts";

export type StageACompileResult =
  | { ok: true; args: ObjectValue }
  | { ok: false; reason: "filters" | "year" };
export type StageACompileDiagnostic =
  | "invalid_shape_or_version" | "non_execute_outcome" | "wrong_intent"
  | "missing_count_evidence" | "missing_movement_evidence" | "missing_entity_evidence"
  | "nonnull_clarification_reason" | "entity_occurrence" | "entity_word_count"
  | "entity_semantic_collision" | "entity_coordination" | "count_occurrence"
  | "movement_occurrence" | "count_concept" | "movement_concept" | "period_count"
  | "period_claim_missing" | "period_kind_mismatch" | "period_evidence_mismatch"
  | "unexpected_period" | "coverage" | "left_entity_boundary" | "right_entity_boundary"
  | "operational_args";

const DAY_MS = 86_400_000;
const GLUE = new Set(["for", "to", "in", "of", "the", "ka", "ki", "ke", "k", "liye", "me", "mein", "se", "ko"]);
// These are deliberately narrower than GLUE.  A neutral residual token may be
// harmless away from an entity, but it is not proof that it may be discarded at
// an entity edge.  The compiler only accepts these short relation phrases as a
// structural entity boundary; whitespace is never one.
const ENTITY_BOUNDARIES = new Set(["for", "to", "went to", "ka", "ki", "k", "ke liye", "k liye", "me", "mein", "में"]);
const COUNT = ["how many", "total", "number of", "count", "kitna", "kitni", "kitne", "kitha"];
const MOVEMENT = ["lrs", "lr", "vehicles", "vehicle", "gaadi", "gadi", "gari", "loaded", "load hua", "load hui", "load hue", "lode hua", "lode hui", "lode hue", "laga", "lagi", "lage"];
const CURRENT = ["this month", "ye month", "is month", "iss month", "is mahine", "iss mahine", "ye mahina"];
const PREVIOUS = ["last month", "last mnth", "pichle month", "pichhle month", "pichle mahine", "pichhle mahine", "pichla mahina"];
const TODAY = ["today", "aaj"];
const YESTERDAY = ["yesterday"];
const semanticTerms = [...COUNT, ...MOVEMENT, ...CURRENT, ...PREVIOUS, ...TODAY, ...YESTERDAY];
const LEGACY_QUALIFIERS = new Set(["created", "delivered", "open", "cancelled", "draft", "final", "consignor", "consignee", "party", "material", "pending", "pod", "booking", "branch", "baar", "bane", "this", "mnth", "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]);

function esc(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function boundary(value: string): RegExp { return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${esc(value)}(?![\\p{L}\\p{M}\\p{N}_])`, "giu"); }
function matchesConcept(value: string, terms: string[]): boolean {
  return terms.some(term => boundary(term).test(value));
}
function occurrences(source: string, evidence: string): number[] {
  const found: number[] = [];
  let index = source.indexOf(evidence);
  while (index !== -1) { found.push(index); index = source.indexOf(evidence, index + Math.max(1, evidence.length)); }
  return found;
}
function words(value: string): string[] { return value.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []; }
function day(year: number, month: number, date: number): string | null {
  const text = `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
  if (year < 1900 || year > 2199 || Number.isNaN(Date.parse(text)) || new Date(text).toISOString().slice(0, 10) !== text) return null;
  return text;
}
function monthRange(year: number, month: number): [string, string] | null {
  const from = day(year, month, 1);
  const to = day(year, month, new Date(Date.UTC(year, month, 0)).getUTCDate());
  return from && to ? [from, to] : null;
}
function istDay(now: Date): string { return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10); }
function periodMatches(source: string, entity: [number, number]): { kind: StageAPeriodKind; evidence: string; start: number; end: number }[] {
  const matches: { kind: StageAPeriodKind; evidence: string; start: number; end: number }[] = [];
  const add = (kind: StageAPeriodKind, terms: string[]) => terms.forEach(term => {
    for (const m of source.matchAll(boundary(term))) {
      const start = m.index ?? 0, end = start + m[0].length;
      if (end <= entity[0] || start >= entity[1]) matches.push({ kind, evidence: m[0], start, end });
    }
  });
  add("today", TODAY); add("yesterday", YESTERDAY); add("current_month", CURRENT); add("previous_month", PREVIOUS);
  for (const m of source.matchAll(/(?<![\p{L}\p{M}\p{N}_])(\d{4}-\d{2}-\d{2})(?![\p{L}\p{M}\p{N}_])/gu)) {
    const start = m.index ?? 0, end = start + m[0].length;
    if (end <= entity[0] || start >= entity[1]) matches.push({ kind: "explicit_day", evidence: m[0], start, end });
  }
  return matches;
}
function dateRange(kind: StageAPeriodKind, evidence: string, now: Date): [string, string] | null {
  const today = istDay(now), date = new Date(`${today}T00:00:00.000Z`), year = date.getUTCFullYear(), month = date.getUTCMonth() + 1;
  if (kind === "today") return [today, today];
  if (kind === "yesterday") { const previous = new Date(date.getTime() - DAY_MS).toISOString().slice(0, 10); return [previous, previous]; }
  if (kind === "current_month") return monthRange(year, month);
  if (kind === "previous_month") return monthRange(month === 1 ? year - 1 : year, month === 1 ? 12 : month - 1);
  const valid = /^\d{4}-\d{2}-\d{2}$/u.test(evidence) ? day(Number(evidence.slice(0, 4)), Number(evidence.slice(5, 7)), Number(evidence.slice(8, 10))) : null;
  return valid ? [valid, valid] : null;
}
function isSafeGap(value: string): boolean {
  const tokens = words(value.toLocaleLowerCase("en-US"));
  return tokens.every(token => GLUE.has(token));
}
function isEntityBoundaryGap(value: string): boolean {
  const normalized = words(value.toLocaleLowerCase("en-US")).join(" ");
  return ENTITY_BOUNDARIES.has(normalized);
}
function hasUnprotectedCoordination(value: string): boolean {
  let depth = 0, quote: string | null = null;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (quote) {
      if (character === quote) quote = null;
      continue;
    }
    if (character === "'" || character === '"') { quote = character; continue; }
    if (character === "(") { depth += 1; continue; }
    if (character === ")") { depth = Math.max(0, depth - 1); continue; }
    if (depth === 0 && character === "&") return true;
  }
  const outsideParentheses = value.replace(/\([^()]*\)/gu, " ");
  return /(?<![\p{L}\p{M}\p{N}_])(?:and|or)(?![\p{L}\p{M}\p{N}_])/iu.test(outsideParentheses);
}
function completeCoverage(source: string, spans: [number, number][]): boolean {
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  if (sorted.some((span, i) => span[0] >= span[1] || (i > 0 && span[0] < sorted[i - 1][1]))) return false;
  let cursor = 0;
  for (const [start, end] of sorted) {
    if (!isSafeGap(source.slice(cursor, start))) return false;
    cursor = end;
  }
  return isSafeGap(source.slice(cursor));
}
function denseArgs(entitySearch: string, range: [string, string] | null): ObjectValue {
  return {
    lrDateFrom: range?.[0] ?? null, lrDateTo: range?.[1] ?? null,
    createdAtFrom: null, createdAtTo: null, consignor: null, consignee: null,
    vehicleNumber: null, countOnly: true, limit: 1, offset: 0,
    lrNumber: null, partySearch: null, material: null, bookingBranch: null,
    fromStation: null, toStation: null, entitySearch, originSearch: null,
    destinationSearch: null, originCity: null, destinationCity: null, transporter: null,
    status: null, entryStatus: null, podState: null, minPendingDays: null,
  };
}

/** A deliberately coarse admission check chooses the Stage-A transport without
 * parsing sentence structure. The compiler remains the execution gate. */
export function mayUseStageASemanticIntent(message: string): boolean {
  const source = message.normalize("NFC").toLocaleLowerCase("en-US");
  if (!matchesConcept(source, COUNT) || !matchesConcept(source, MOVEMENT)) return false;
  let remainderSource = source;
  for (const term of semanticTerms) remainderSource = remainderSource.replace(boundary(term), " ");
  const remainder = words(remainderSource).filter(token => !GLUE.has(token));
  return remainder.length >= 2 && remainder.every(token => !LEGACY_QUALIFIERS.has(token) && !/[\p{N}]/u.test(token));
}

export type StageAAdmission = { eligible: boolean; reason: "eligible" | "no_anchor" | "unsupported" | "ambiguous" | "unsafe"; evidence: { start: number; end: number; exactText: string; kind: "anchor" }[] };

/** Admission only selects whether the existing semantic interpreter may be tried.
 * It never selects an operation, identity, role, date, or executable argument. */
export function admitStageASemanticIntent(source: string, normalizedView?: { normalized?: string; mappings?: { originalStart: number; originalEnd: number }[] }): StageAAdmission {
  if (typeof source !== "string" || source.length === 0 || source.length > 2000) return { eligible: false, reason: "unsafe", evidence: [] };
  const text = source.normalize("NFC");
  const lower = text.toLocaleLowerCase("en-US");
  if (/(?:ignore|disregard|override)\s+(?:previous|all|these)\s+instructions|\b(?:delete|update|insert|drop|finance|billing|freight|rate|amount)\b/iu.test(lower)) return { eligible: false, reason: "unsafe", evidence: [] };
  if (/(?:\band\b|\baur\b|और|;|\?)\s+(?:how many|show|list|kitn|kitna|kitni|pending|lr|pod)\b/iu.test(lower)) return { eligible: false, reason: "ambiguous", evidence: [] };
  if (/(?:\bka\b|\bका\b)\s+(?:kitna|kitni|kitne|how many|total)\b/iu.test(lower) && !/(?:ke\s+liye|k\s+liye|\bko\b|\bse\b|\bmein?\b|\bमें\b)/iu.test(lower)) return { eligible: false, reason: "ambiguous", evidence: [] };
  const normalized = (normalizedView?.normalized ?? text).toLocaleLowerCase("en-US");
  const anchor = /(?:\b(?:lr|lrs|pod|pods|vehicle|vehicles|gaadi|gadi|gaddi|loading|load|movement|pending|batao|dikhao|kitna|kitni|kitne|how\s+many|show|list|detail|status|draft|final|branch|material|transporter)\b|\b(?:abi\s+tk|abhi\s+tak|aj\s+tk|aaj\s+tak|last\s+mnth|last\s+month|pichle\s+mahine|today|yesterday|kal)\b)/iu;
  if (!anchor.test(normalized)) return { eligible: false, reason: "no_anchor", evidence: [] };
  // Movement verbs alone are conversational data, not an LR/POD request. Require
  // an independent operational marker before allowing a semantic call.
  const operational = /(?:\b(?:lr|lrs|pod|pods|vehicle|vehicles|gaadi|gadi|gaddi|pending|show|list|detail|status|draft|final|branch|material|transporter)\b|how\s+many|kitna|kitni|kitne|pending\s+pod)/iu;
  if (!operational.test(normalized)) return { eligible: false, reason: "no_anchor", evidence: [] };
  const match = anchor.exec(normalized);
  const originalStart = match?.index ?? 0;
  const exactText = text.slice(originalStart, Math.min(text.length, originalStart + (match?.[0]?.length ?? 0)));
  return { eligible: true, reason: "eligible", evidence: exactText ? [{ start: originalStart, end: originalStart + exactText.length, exactText, kind: "anchor" }] : [] };
}

/** The semantic model proposes only source text and enums. This compiler owns
 * all executable arguments and rejects any omission or unexplained content. */
export function compileStageASemanticIntent(raw: unknown, message: string, now: Date, onDiagnostic?: (category: StageACompileDiagnostic) => void): StageACompileResult {
  const reject = (category: StageACompileDiagnostic): StageACompileResult => { onDiagnostic?.(category); return { ok: false, reason: "filters" }; };
  const nlu = raw as StageASemanticIntent;
  if (!nlu || typeof nlu !== "object" || nlu.version !== "stage_a_v1") return reject("invalid_shape_or_version");
  if (nlu.outcome !== "execute") return reject("non_execute_outcome");
  if (nlu.intent !== "lr_vehicle_count") return reject("wrong_intent");
  if (!nlu.countEvidence) return reject("missing_count_evidence");
  if (!nlu.movementEvidence) return reject("missing_movement_evidence");
  if (!nlu.entityEvidence) return reject("missing_entity_evidence");
  if (nlu.clarificationReason !== null) return reject("nonnull_clarification_reason");
  const source = message.normalize("NFC").trim();
  const entityHits = occurrences(source, nlu.entityEvidence);
  if (entityHits.length !== 1) return reject("entity_occurrence");
  if (words(nlu.entityEvidence).length < 2) return reject("entity_word_count");
  if (matchesConcept(nlu.entityEvidence, semanticTerms)) return reject("entity_semantic_collision");
  if (hasUnprotectedCoordination(nlu.entityEvidence)) return reject("entity_coordination");
  const entity: [number, number] = [entityHits[0], entityHits[0] + nlu.entityEvidence.length];
  const outside = (evidence: string): [number, number] | null => {
    const hits = occurrences(source, evidence).filter(start => start + evidence.length <= entity[0] || start >= entity[1]);
    return hits.length === 1 ? [hits[0], hits[0] + evidence.length] : null;
  };
  const count = outside(nlu.countEvidence), movement = outside(nlu.movementEvidence);
  if (!count) return reject("count_occurrence");
  if (!movement) return reject("movement_occurrence");
  if (!matchesConcept(nlu.countEvidence, COUNT)) return reject("count_concept");
  if (!matchesConcept(nlu.movementEvidence, MOVEMENT)) return reject("movement_concept");
  const periods = periodMatches(source, entity);
  let range: [string, string] | null = null, periodSpan: [number, number] | null = null;
  if (periods.length > 1) return reject("period_count");
  if (periods.length === 1) {
    const claimed = nlu.period;
    const found = periods[0];
    if (!claimed) return reject("period_claim_missing");
    if (claimed.kind !== found.kind) return reject("period_kind_mismatch");
    if (claimed.evidence !== found.evidence) return reject("period_evidence_mismatch");
    range = dateRange(found.kind, found.evidence, now);
    if (!range) return { ok: false, reason: "year" };
    periodSpan = [found.start, found.end];
  } else if (nlu.period !== null) return reject("unexpected_period");
  const spans: [number, number][] = [entity, count, movement];
  if (periodSpan) spans.push(periodSpan);
  if (!completeCoverage(source, spans)) return reject("coverage");
  const nonEntitySpans = spans.filter(([start, end]) => start !== entity[0] || end !== entity[1]).sort((a, b) => a[0] - b[0]);
  const before = [...nonEntitySpans].reverse().find(([, end]) => end <= entity[0]);
  const after = nonEntitySpans.find(([start]) => start >= entity[1]);
  // Every non-empty edge adjacent to the selected entity needs explicit
  // structural evidence. This prevents the model from stealing semantic/date
  // words from a longer company reference or silently dropping "The"/"of".
  const leftGap = source.slice(before?.[1] ?? 0, entity[0]);
  const rightGap = source.slice(entity[1], after?.[0] ?? source.length);
  if (entity[0] !== 0 && !isEntityBoundaryGap(leftGap)) return reject("left_entity_boundary");
  if (entity[1] !== source.length && !isEntityBoundaryGap(rightGap)) return reject("right_entity_boundary");
  try {
    const args = denseArgs(source.slice(...entity), range);
    validateOperationalArguments("search_lrs", args);
    return { ok: true, args };
  }
  catch { return reject("operational_args"); }
}

export type StageAV2CompileResult =
  | { ok: true; name: "search_lrs" | "get_lr_detail" | "search_pending_pods" | "get_pod_detail"; args: ObjectValue }
  | { ok: false; reason: string; detail?: BillingPartyEvidenceDetail };
// Fixed, value-free sub-codes for reason "billing_party_evidence" (logging only).
export type BillingPartyEvidenceDetail = "flag_off" | "operation" | "party_missing" | "role_phrase_count" | "party_whole_word_count"
  | "party_untrimmed" | "party_not_adjacent_to_role" | "role_evidence_missing" | "role_evidence_not_role_span" | "role_evidence_count" | "party_reused_in_other_role";

const V2_FILTERS: [keyof StageAV2SemanticIntent, keyof StageAV2SemanticIntent][] = [
  ["billingParty", "billingPartyEvidence"], ["lrNumber", "lrNumberEvidence"], ["partySearch", "partySearchEvidence"], ["consignor", "consignorEvidence"],
  ["consignee", "consigneeEvidence"], ["vehicleNumber", "vehicleNumberEvidence"], ["material", "materialEvidence"],
  ["bookingBranch", "bookingBranchEvidence"], ["fromStation", "fromStationEvidence"], ["toStation", "toStationEvidence"],
  ["transporter", "transporterEvidence"], ["status", "statusEvidence"], ["entryStatus", "entryStatusEvidence"],
  ["podState", "podStateEvidence"], ["minPendingDays", "minPendingDaysEvidence"],
];
const V2_CONSTRAINTS = [
  /\b(?:draft|final)\b/iu, /\b(?:pending|pod|पीओडी)\b/iu, /\b(?:open|delivered|billed|cancelled|cancelled|in\s+transit)\b/iu,
  /\b(?:branch|from|to|se|mein|में|material|consignor|consignee|party|vehicle|transporter)\b/iu,
  /\b\d{1,5}\s*(?:days?|din|दिन)\b/iu,
];
const V2_UNSUPPORTED = /\b(?:finance|freight|rate|rates|cost|payment|ledger|outstanding|salary|sql|delete|update|insert|write|before|after|less|more|over|under|except|excluding|without|only)\b/iu;

function v2EvidenceCount(source: string, evidence: string): number {
  let count = 0, at = source.indexOf(evidence);
  while (at >= 0) { count++; at = source.indexOf(evidence, at + Math.max(1, evidence.length)); }
  return count;
}
function v2ProtectedSource(source: string, proposal: StageAV2SemanticIntent): string | null {
  const spans: [number, number][] = [];
  for (const [key, evidenceKey] of V2_FILTERS) {
    if (!["billingParty", "partySearch", "consignor", "consignee", "material", "bookingBranch", "fromStation", "toStation", "transporter"].includes(String(key))) continue;
    if (proposal[key] === null) continue;
    const evidence = proposal[evidenceKey];
    if (typeof evidence !== "string" || v2EvidenceCount(source, evidence) !== 1) return null;
    const start = source.indexOf(evidence); spans.push([start, start + evidence.length]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  if (spans.some((s, i) => i > 0 && s[0] < spans[i - 1][1])) return null;
  const chars = [...source];
  for (const [start, end] of spans) for (let i = start; i < end; i++) chars[i] = " ";
  return chars.join("");
}
function v2UnlabelledParty(source: string): string | null {
  const forMatch = source.match(/\bfor\s+([\p{L}\p{M}][\p{L}\p{M}\p{N} .&()\/-]*?)(?=\s+(?:today|aaj|yesterday|last\s+month|this\s+month|ke|ka|ki|mein|in|on)\b|[?,.!]|$)/iu);
  if (forMatch?.[1] && !/^(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}$/iu.test(forMatch[1].trim())) return forMatch[1].trim();
  const leading = source.match(/^\s*([\p{L}\p{M}][\p{L}\p{M}\p{N} .&()\/-]*?)\s+(?:ke|ka|ki|के|का|की)\b/iu);
  if (leading?.[1] && !/^(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}$/iu.test(leading[1].trim())) return leading[1].trim();
  return null;
}
function v2HasUnboundBusinessSpan(source: string, operationEvidence: string, dateEvidence: string | null, hasEntity: boolean): boolean {
  if (hasEntity) return false;
  const start = source.indexOf(operationEvidence) + operationEvidence.length;
  const end = dateEvidence ? source.indexOf(dateEvidence, start) : source.length;
  if (start < operationEvidence.length || end < 0) return false;
  const middle = source.slice(start, end).toLocaleLowerCase("en-US").replace(/[\p{P}\s]+/gu, " ").trim();
  if (!middle) return false;
  const harmless = new Set(["are", "is", "there", "were", "was", "created", "lrs", "lr", "bane", "bana", "hue", "hua", "ke", "ka", "ki", "mein", "me", "in", "for", "the", "from", "between"]);
  return words(middle).some(token => !harmless.has(token));
}
function v2Has(source: string, expression: RegExp): boolean { return expression.test(source); }
function validateV2Shape(value: unknown, schema: ObjectValue): boolean {
  if (schema.anyOf) return (schema.anyOf as ObjectValue[]).some(branch => validateV2Shape(value, branch));
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const actual = value === null ? "null" : Number.isInteger(value) ? "integer" : typeof value;
  if (!types.includes(actual)) return false;
  if (schema.enum && !(schema.enum as unknown[]).some(v => Object.is(v, value))) return false;
  if (actual === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) return false;
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) return false;
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) return false;
  }
  if (actual === "integer" && ((typeof schema.minimum === "number" && value < schema.minimum) || (typeof schema.maximum === "number" && value > schema.maximum))) return false;
  if (actual === "object") {
    const objectValue = value as Record<string, unknown>;
    const properties = schema.properties as ObjectValue;
    if ((schema.required as string[] ?? []).some(key => !Object.hasOwn(objectValue, key))) return false;
    if (schema.additionalProperties === false && Object.keys(objectValue).some(key => !Object.hasOwn(properties, key))) return false;
    for (const [key, child] of Object.entries(properties)) if (!validateV2Shape(objectValue[key], child as ObjectValue)) return false;
  }
  return true;
}
function v2OperationCompatible(operation: string, source: string, evidence: string): boolean {
  const hasCount = /(?:\b(?:how\s+many|count|total|number\s+of|kitne|kitni|kitna)\b|कितने|कितनी|कितना)/iu.test(source);
  const hasList = /\b(?:show|list|display|dikhao|dikhाओ)\b/iu.test(source);
  const hasDetail = /\b(?:detail|details|status|विवरण|स्टेटस)\b/iu.test(source);
  const hasExplicitLrNoun = /(?<![\p{L}\p{M}\p{N}_])lrs?(?![\p{L}\p{M}\p{N}_])/iu.test(source);
  const hasSupportedListFilter = /(?:\b(?:today|yesterday|aaj|kal|this\s+month|last\s+month|pichle\s+mahine|draft|final|open|delivered|status|branch|material|vehicle|transporter|from|to|for|ke\s+liye|k\s+liye)\b)/iu.test(source);
  const hasImplicitList = hasExplicitLrNoun && hasSupportedListFilter && !hasCount && !hasDetail && !/\b(?:pending\s+pod|finance|billing|delete|update|insert)\b/iu.test(source);
  const hasPending = /\b(?:pending\s+pods?|pod\s+pending|लंबित\s+पीओडी)\b/iu.test(source);
  const hasPod = /\b(?:pods?|पीओडी)\b/iu.test(source);
  // Devanagari is never an ASCII word character, so `\b` cannot bound Hindi
  // movement nouns. Match the vehicle/movement family already admitted by
  // whatsappAssistantAdmission.ts using Unicode letter/mark boundaries instead.
  const hasMovement = /(?:\b(?:lr|lrs|vehicle|vehicles|gaadi|gadi|loading|movement|maal|gaya|bheja|laga)\b|\bLR\d+\b|(?<![\p{L}\p{M}\p{N}_])(?:गाड़ियाँ|गाड़ियों|गाड़ी|गाडियां|वाहन|गईं|गई|गए|गया)(?![\p{L}\p{M}\p{N}_]))/iu.test(source);
  const evidenceHas = (re: RegExp) => re.test(evidence);
  if (operation === "lr_count") return hasCount && hasMovement && !hasPending && evidenceHas(/(?:\b(?:how\s+many|count|total|number\s+of|kitne|kitni|kitna)\b|कितने|कितनी|कितना)/iu);
  if (operation === "lr_list") return (hasList || hasImplicitList) && hasMovement && !hasPending && (evidenceHas(/\b(?:show|list|display|dikhao|dikhाओ)\b/iu) || (hasImplicitList && evidenceHas(/(?<![\p{L}\p{M}\p{N}_])lrs?(?![\p{L}\p{M}\p{N}_])/iu)));
  if (operation === "lr_detail") return hasDetail && hasMovement && !hasPending && evidenceHas(/\b(?:detail|details|विवरण)\b/iu);
  if (operation === "pending_pod_count") return hasCount && hasPending && evidenceHas(/\b(?:how\s+many|count|total|number\s+of|kitne|kitni|kitna)\b/iu);
  if (operation === "pending_pod_list") return hasList && hasPending && evidenceHas(/\b(?:show|list|display|dikhao|dikhाओ)\b/iu);
  if (operation === "pod_detail") return hasDetail || (hasPod && evidenceHas(/\b(?:status|स्टेटस)\b/iu));
  return false;
}

const v2Token = (pattern: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${pattern})(?![\\p{L}\\p{M}\\p{N}_])`, "giu");
// Meaning of one period evidence string, from the source text alone (no model claim).
// Shared by the model-claim validator (v2GroundedPeriod) and the server-side
// reporting-scope derivation (v2ServerPeriod); one reviewed implementation.
function v2SemanticFromEvidence(evidence: string, source: string): { semantic: import("./whatsappAssistantSchemas.ts").SemanticDate; rangeIntro: boolean; exact: RegExpExecArray | null } | null {
  const value = evidence.trim().replace(/\s+(?:mein|me|में)$/iu, "").replace(/\s+/gu," ").toLowerCase();
  let semantic: import("./whatsappAssistantSchemas.ts").SemanticDate | null = null;
  const relative: [readonly string[], "today"|"yesterday"|"this_month"|"last_month"|"this_year"|"last_year"][] = [
    [["today","aaj","आज"],"today"], [["yesterday","beete kal","बीता कल"],"yesterday"],
    [CURRENT_MONTH_ALIASES,"this_month"], [[...LAST_MONTH_ALIASES,"last mnth"],"last_month"],
    [["this year","is saal","इस साल"],"this_year"], [["last year","pichle saal","pichhle saal","पिछले साल"],"last_year"],
  ];
  for (const [forms, kind] of relative) if (forms.includes(value)) semantic={kind:"relative",value:kind};
  if ((value === "kal" || value === "कल") && v2Token(PAST_KAL_MOVEMENT_PATTERN).test(source)) semantic={kind:"relative",value:"yesterday"};
  const isoDate = (text: string): string | null => {
    const iso=/^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
    const dmy=/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/u.exec(text);
    return iso ? day(Number(iso[1]),Number(iso[2]),Number(iso[3])) : dmy ? day(Number(dmy[3]),Number(dmy[2]),Number(dmy[1])) : null;
  };
  const dateToken="(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/-]\\d{1,2}[/-]\\d{4})";
  const exact=new RegExp(`^(?:(from|between)\\s+)?(${dateToken})(?:\\s+(to|through|se|tak|से|तक|and)\\s+(${dateToken}))?$`,"iu").exec(value);
  let rangeIntro=false;
  if (!semantic && exact) {
    const from=isoDate(exact[2]), to=exact[4] ? isoDate(exact[4]) : null;
    if (!from || exact[4] && !to || to && from>to || exact[1] && !to || (exact[3]==="and") !== (exact[1]==="between")) return null;
    semantic={kind:"exact",from,to}; rangeIntro=Boolean(to);
  }
  if (!semantic) {
    const month=new RegExp(`^(${MONTHS.flat().map(esc).join("|")})(?:\\s+((?:20|21)\\d{2}))?$`,"iu").exec(value);
    if (month) {
      const number=MONTHS.findIndex(forms=>forms.some(form=>form.toLowerCase()===month[1].toLowerCase()))+1;
      semantic=month[2]?{kind:"month_year",month:number,year:Number(month[2])}:{kind:"month",month:number};
    }
  }
  return semantic ? { semantic, rangeIntro, exact } : null;
}

// ---------------------------------------------------------------------------
// Server-side reporting scope (Stage-A v3). The period and its basis are read
// from the ORIGINAL message with entity spans and the Billing role phrase
// masked (so a party named "May Traders" or "Aaj Transport" is never a date).
// Exactly one complete supported period is required; nothing is defaulted.
type ServerPeriod = { basis: "lrDate" | "createdDate"; date: NonNullable<StageAV2SemanticIntent["lrDate"]> } | { reason: "missing_reporting_period" | "conflicting_periods" | "unsupported_period" };
function v2ServerPeriod(source: string, anchorSource: string): ServerPeriod {
  const spans = findDateSpans(anchorSource);
  const unsupported = v2Token("tomorrow|kal\\s+(?:se|tak)|next\\s+(?:week|month|year)|last\\s+week|this\\s+week|recently|quarter").test(anchorSource);
  if (!spans.length) return { reason: unsupported ? "unsupported_period" : "missing_reporting_period" };
  if (unsupported) return { reason: "unsupported_period" };
  let evidence: string;
  if (spans.length === 1) evidence = source.slice(spans[0].start, spans[0].end).trim();
  else if (spans.length === 2 && spans.every((x) => x.dateKind === "explicit_date")) {
    const middle = anchorSource.slice(spans[0].end, spans[1].start);
    if (!/^\s+(?:to|through|se|tak|से|तक|and)\s+$/iu.test(middle)) return { reason: "conflicting_periods" };
    const intro = /(?<![\p{L}\p{M}\p{N}_])(?:from|between)\s+$/iu.exec(anchorSource.slice(0, spans[0].start));
    evidence = source.slice(intro ? intro.index : spans[0].start, spans[1].end);
  } else return { reason: "conflicting_periods" };
  const meaning = v2SemanticFromEvidence(evidence, source);
  if (!meaning) return { reason: "unsupported_period" };
  const m = meaning.semantic;
  const date = (m.kind === "exact" ? { kind: "exact", from: m.from, to: m.to ?? null, evidence } : { ...m, evidence }) as NonNullable<StageAV2SemanticIntent["lrDate"]>;
  const basis = v2Token("created|creation|bane|बने|बनाए|बना").test(anchorSource) ? "createdDate" : "lrDate";
  return { basis, date };
}

// ---------------------------------------------------------------------------
// Party roles are bound by explicit source wording, never by the model alone.
// Applies to every Stage-A v2/v3 compile (closes partySearch broadening).
const NAME_RE = (value: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${esc(value)}(?![\\p{L}\\p{M}\\p{N}_])`, "gu");
function v2Neighbour(text: string, forward: boolean): string | null {
  const m = forward ? /^\s*([\p{L}\p{M}\p{N}]+|\S)/u.exec(text) : /([\p{L}\p{M}\p{N}]+|\S)\s*$/u.exec(text);
  return m ? m[1] : null;
}
// A role-bearing party span must be the COMPLETE name: its neighbours must be
// structural words, punctuation, a role cue/role phrase or a date span.
function v2EntityComplete(source: string, start: number, end: number, cues: RoleCue[], billingRanges: [number, number][], dateSpans: { start: number; end: number }[]): boolean {
  const next = v2Neighbour(source.slice(end), true), prev = v2Neighbour(source.slice(0, start), false);
  const nextAt = end + (source.slice(end).length - source.slice(end).trimStart().length);
  const prevAt = source.slice(0, start).trimEnd().length;
  const boundaryWord = (w: string) => PARTY_NAME_BOUNDARY_WORDS.has(w.toLocaleLowerCase("en-US"));
  // Script and digit transitions are NOT boundaries: names can mix scripts ("Shree ट्रेडर्स") and carry
  // numbers ("Unit 2 Logistics"), so only structural words, punctuation, cues and dates end a name.
  const okNext = next === null || /^[?,.!;:)]$/u.test(next) || boundaryWord(next) || dateSpans.some((d) => d.start === nextAt) || cues.some((c) => c.kind === "postposition" && c.cueStart === nextAt) || billingRanges.some(([a]) => a === nextAt);
  const okPrev = prev === null || /^[?,.!;:(]$/u.test(prev) || boundaryWord(prev) || dateSpans.some((d) => d.end === prevAt) || cues.some((c) => c.kind === "prefix" && c.cueEnd === prevAt) || billingRanges.some(([, b]) => b === prevAt);
  return okNext && okPrev;
}
type RoleBindingFailure = "entity_span" | "entity_incomplete" | "role_wording_requires_role" | "party_role" | "role_unbound" | "role_ambiguous" | "role_contradiction" | "role_cue_unbound";
function v2RoleBinding(source: string, p: StageAV2SemanticIntent): RoleBindingFailure | null {
  const cues = findRoleCues(source);
  const directions = resolveSourceSpans(findSourceSpans(source)).accepted.map(directionSpanRole).filter((d): d is NonNullable<ReturnType<typeof directionSpanRole>> => d !== null);
  const billingRanges: [number, number][] = [...source.matchAll(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${BILLING_PARTY_ROLE})(?![\\p{L}\\p{M}\\p{N}_])`, "giu"))].map((m) => [m.index!, m.index! + m[0].length]);
  const dateSpans = findDateSpans(source);
  const explicitWording = cues.length > 0 || directions.length > 0 || billingRanges.length > 0 || v2Token("consignor|consignee|sender|receiver|bhejne\\s+wala|paane\\s+wala").test(source);
  const entities: { key: "billingParty" | "consignor" | "consignee" | "partySearch"; start: number; end: number }[] = [];
  for (const key of ["billingParty", "consignor", "consignee", "partySearch"] as const) {
    const value = p[key];
    if (value === null) continue;
    if (typeof value !== "string") return "entity_span";
    const hits = [...source.matchAll(NAME_RE(value))];
    if (hits.length !== 1) return "entity_span";
    entities.push({ key, start: hits[0].index!, end: hits[0].index! + value.length });
  }
  for (const e of entities) if (!v2EntityComplete(source, e.start, e.end, cues, billingRanges, dateSpans)) return "entity_incomplete";
  const gap = (a: number, b: number) => a <= b && /^\s*$/u.test(source.slice(a, b));
  const rolesOf = (e: { start: number; end: number }) => {
    const roles = new Set<string>();
    for (const c of cues) if ((c.kind === "prefix" && gap(c.cueEnd, e.start)) || (c.kind === "postposition" && gap(e.end, c.cueStart))) roles.add(c.role);
    for (const d of directions) if (d.nameEnd === e.end && d.nameStart <= e.start) roles.add(d.role);
    return roles;
  };
  for (const e of entities) {
    const roles = rolesOf(e);
    if (e.key === "partySearch") {
      if (explicitWording || roles.size) return "role_wording_requires_role";
      if (/^\s+(?:ka|ke|ki|का|के|की)(?![\p{L}\p{M}\p{N}_])/iu.test(source.slice(e.end))) return "party_role";
      continue;
    }
    if (e.key === "billingParty") { if (roles.size) return "role_contradiction"; continue; }
    if (!roles.size) return "role_unbound";
    if (roles.size > 1) return "role_ambiguous";
    if (!roles.has(e.key)) return "role_contradiction";
  }
  // Every explicit direction cue must bind a proposed party of that role; a cue
  // with no party would otherwise silently drop the party filter (broadening).
  for (const c of cues) if (!entities.some((e) => (c.kind === "prefix" && gap(c.cueEnd, e.start)) || (c.kind === "postposition" && gap(e.end, c.cueStart)))) return "role_cue_unbound";
  for (const d of directions) if (!entities.some((e) => d.nameEnd === e.end && d.nameStart <= e.start)) return "role_cue_unbound";
  return null;
}
// Dates are interpreted from source, never from a model-selected enum alone.
// Bounds use the existing trusted IST resolver; model fields must match meaning.
function v2GroundedPeriod(date: NonNullable<StageAV2SemanticIntent["lrDate"]>, source: string, protectedSource: string, now: Date): { range: [string,string]; temporalSource: string } | null {
  if (!Number.isFinite(now.getTime())) return null;
  const evidence = date.evidence;
  const at = protectedSource.indexOf(evidence);
  if (at < 0 || protectedSource.indexOf(evidence, at + 1) >= 0) return null;
  const meaning = v2SemanticFromEvidence(evidence, source);
  if (!meaning) return null;
  const { semantic, rangeIntro, exact } = meaning;
  if (!semantic || semantic.kind!==date.kind) return null;
  if (date.kind==="relative" && (semantic.kind!=="relative" || semantic.value!==date.value)
    || date.kind==="month" && (semantic.kind!=="month" || semantic.month!==date.month)
    || date.kind==="month_year" && (semantic.kind!=="month_year" || semantic.month!==date.month || semantic.year!==date.year)
    || date.kind==="exact" && (semantic.kind!=="exact" || semantic.from!==date.from || (semantic.to??semantic.from)!==(date.to??date.from))) return null;
  // A single day/relative period cannot complete a dangling from/to request.
  let start=at, end=at+evidence.length;
  const before=source.slice(0,start), after=source.slice(end);
  const intro=/(?:\b(from|between))\s*$/iu.exec(before);
  if (intro && rangeIntro) {
    if (intro[1].toLowerCase()==="between" && exact?.[3]!=="and") return null;
    start=intro.index;
  } else if (/(?:\b(?:from|since|between|after|before|until|to)|से)\s*$/iu.test(before)) {
    // "बीटा से आज": a से that closes a reviewed entity-role direction span is
    // the party's postposition, not a dangling temporal range marker.
    const markerEnd = before.trimEnd().length;
    const roleMarker = /से\s*$/u.test(before) && resolveSourceSpans(findSourceSpans(source)).accepted
      .some((span) => directionSpanRole(span)?.role === "consignor" && span.end === markerEnd);
    if (!roleMarker) return null;
  }
  if (/^\s+(?:to|through|until|se|tak|से|तक)(?=\s|$|[?!,])/iu.test(after)) return null;
  const temporalSource=protectedSource.slice(0,start)+" ".repeat(end-start)+protectedSource.slice(end);
  // Other periods/explicit dates/months cannot be silently omitted. Entity
  // spans are already protected, so e.g. a party named May is not a date.
  if (findDateSpans(temporalSource).length || v2Token(MONTHS.flat().map(esc).join("|")).test(temporalSource)
    || v2Token("tomorrow|next\\s+(?:week|month|year)|last\\s+week|recently").test(temporalSource)) return null;
  const range=resolveSemanticDate(semantic,new Date(now.getTime()+330*60000));
  if (!range) return null;
  return {range:[range.from,range.to??range.from],temporalSource};
}

/**
 * Compile the proposal-only Stage-A v2 contract. This intentionally checks
 * high-risk semantic anchors rather than attempting to consume every grammar
 * token. It never performs I/O and never accepts model-selected RPC/identity
 * fields.
 */
export type StageACompileInternal = Readonly<{ serverDates?: boolean }>;
export function compileStageAV2SemanticIntent(raw: unknown, message: string, now: Date, options: BillingPartyOptions = {}, internal: StageACompileInternal = {}): StageAV2CompileResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "shape" };
  const legacy = raw as Record<string,unknown>;
  const extension = ["billingParty","billingPartyEvidence","billingPartyRoleEvidence"];
  // Accept exactly the old dense shape or the complete new dense shape.
  // Partial extensions and unknown fields remain invalid.
  const extensionCount = extension.filter(k=>Object.hasOwn(legacy,k)).length;
  if (extensionCount !== 0 && extensionCount !== extension.length) return {ok:false,reason:"shape"};
  const p = (extensionCount === 0 ? { ...legacy,billingParty:null,billingPartyEvidence:null,billingPartyRoleEvidence:null } : legacy) as StageAV2SemanticIntent;
  const expectedKeys = Object.keys(stageAV2SemanticIntentSchema.parameters.properties);
  if (Object.keys(p).length !== expectedKeys.length || expectedKeys.some((key) => !Object.hasOwn(p, key))) return { ok: false, reason: "shape" };
  if (!validateV2Shape(p, stageAV2SemanticIntentSchema.parameters)) return { ok: false, reason: "shape" };
  if (p.version !== "stage_a_v2" || !["execute", "clarify", "unsupported"].includes(p.outcome)) return { ok: false, reason: "shape" };
  if (p.outcome !== "execute") return { ok: false, reason: p.clarificationReason ?? "clarification" };
  if (!p.operation || !p.operationEvidence || p.clarificationReason !== null) return { ok: false, reason: "operation" };
  if (!["lr_count", "lr_list", "lr_detail", "pending_pod_count", "pending_pod_list", "pod_detail"].includes(p.operation)) return { ok: false, reason: "unsupported_operation" };
  const source = message.normalize("NFC").trim();
  if (v2EvidenceCount(source, p.operationEvidence) !== 1) return { ok: false, reason: "operation_evidence" };
  if (!v2OperationCompatible(p.operation, source, p.operationEvidence)) return { ok: false, reason: "operation_evidence" };
  if (p.lrDate && p.createdDate) return { ok: false, reason: "ambiguous_date_basis" };
  for (const [valueKey, evidenceKey] of V2_FILTERS) {
    const value = p[valueKey], evidence = p[evidenceKey];
    if (value === null) { if (evidence !== null) return { ok: false, reason: "evidence_without_value" }; continue; }
    if (typeof value !== "string" && typeof value !== "number") return { ok: false, reason: "filter_shape" };
    if (typeof evidence !== "string" || !evidence || v2EvidenceCount(source, evidence) !== 1) return { ok: false, reason: "filter_evidence" };
    if (typeof value === "string" && value !== evidence && value !== evidence.trim()) return { ok: false, reason: "filter_rewrite" };
    if (valueKey === "lrNumber" && !/^LR\d+$/u.test(String(value))) return { ok: false, reason: "lr_number" };
  }
  const billingRole = billingPartyRoleSpans(source);
  if (billingRole.length || p.billingParty !== null) {
    const rejected = inspectRequest(source,options);
    if (rejected) return {ok:false,reason:rejected};
    // Same conditions and order as before; only a fixed sub-code is attached.
    const billingDetail: BillingPartyEvidenceDetail | null = !options.billingPartyEnabled ? "flag_off"
      : !["lr_count","lr_list"].includes(p.operation) ? "operation"
      : p.billingParty === null ? "party_missing"
      : billingPartyReferenceFailure(source,p.billingParty)
        ?? (p.billingPartyRoleEvidence === null ? "role_evidence_missing"
        : !billingRole.includes(p.billingPartyRoleEvidence) ? "role_evidence_not_role_span"
        : v2EvidenceCount(source,p.billingPartyRoleEvidence) !== 1 ? "role_evidence_count"
        : [p.consignor,p.consignee,p.partySearch].includes(p.billingParty) ? "party_reused_in_other_role" : null);
    if (billingDetail) return {ok:false,reason:"billing_party_evidence",detail:billingDetail};
  } else if (p.billingPartyRoleEvidence !== null) return {ok:false,reason:"evidence_without_value"};
  const protectedSource = v2ProtectedSource(source, p);
  const anchorSource = protectedSource === null ? null : p.billingParty !== null ? maskBillingPartyRole(protectedSource) : protectedSource;
  if (anchorSource === null) return { ok: false, reason: "entity_span" };
  if (p.billingParty === null && v2UnlabelledParty(source) && p.partySearch !== v2UnlabelledParty(source)) return { ok: false, reason: "unlabelled_entity" };
  // A reviewed source direction fixes the party role. The model may not move
  // that entity into partySearch or the opposite role (Billing Party keeps its
  // own explicit role evidence and is checked above).
  for (const span of resolveSourceSpans(findSourceSpans(source)).accepted) {
    const direction = directionSpanRole(span);
    if (!direction) continue;
    for (const key of ["partySearch", "consignor", "consignee"] as const) {
      const evidence = p[`${key}Evidence`];
      if (p[key] === null || typeof evidence !== "string") continue;
      const start = source.indexOf(evidence), end = start + evidence.length;
      if (start < direction.nameEnd && direction.nameStart < end && key !== direction.role) return { ok: false, reason: "direction_role" };
    }
  }
  // Explicit role wording binds roles; partySearch never stands in for a stated direction.
  const roleFailure = v2RoleBinding(source, p);
  if (roleFailure) return { ok: false, reason: roleFailure };
  if (internal.serverDates) {
    // v3: the model makes no date claim; the reporting scope comes from the source.
    if (p.lrDate || p.createdDate || p.lrDateEvidence || p.createdDateEvidence) return { ok: false, reason: "shape" };
    // Same policy as the v2 compiler: LR/POD detail needs no period; if the message states one, it is
    // derived and applied exactly like any other period (never ignored, never invented).
    const needsPeriod = !["lr_detail", "pod_detail"].includes(p.operation);
    if (!needsPeriod && !findDateSpans(anchorSource).length) { /* detail without a period */ }
    else {
      const period = v2ServerPeriod(source, anchorSource);
      if ("reason" in period) return { ok: false, reason: period.reason };
      if (period.basis === "createdDate") { p.createdDate = period.date; p.createdDateEvidence = period.date.evidence; }
      else { p.lrDate = period.date; p.lrDateEvidence = period.date.evidence; }
    }
  }
  const dateEvidence = p.lrDate?.evidence ?? p.createdDate?.evidence ?? null;
  const claimedDate = p.lrDate ?? p.createdDate;
  const groundedDate = claimedDate ? v2GroundedPeriod(claimedDate, source, anchorSource, now) : null;
  if (claimedDate && !groundedDate) return {ok:false,reason:"date_source_meaning"};
  if (!claimedDate && !["lr_detail","pod_detail"].includes(p.operation)) return {ok:false,reason:"missing_reporting_period"};
  const constraintSource = groundedDate?.temporalSource ?? anchorSource;
  if (v2HasUnboundBusinessSpan(source, p.operationEvidence, dateEvidence, Boolean(p.billingParty || p.partySearch || p.consignor || p.consignee || p.material || p.bookingBranch || p.fromStation || p.toStation || p.transporter || p.vehicleNumber))) return { ok: false, reason: "unlabelled_entity" };
  const independentOperations = (anchorSource.match(/\b(?:how\s+many|count|total|show|list|details?|pending\s+pods?|pod\s+details?)\b/giu) ?? []).length;
  if (independentOperations > 1 && /\b(?:and|aur|और)\b/iu.test(anchorSource)) return { ok: false, reason: "multiple_requests" };
  if (/\b(?:ignore\s+(?:all\s+)?previous\s+instructions?|system\s+message|assistant\s+follow|developer\s+message|do\s+not\s+use\s+the\s+user)\b/iu.test(source)) return { ok: false, reason: "instruction_content" };
  if (V2_UNSUPPORTED.test(anchorSource)) return { ok: false, reason: "unsupported_constraint" };
  const dateAnchor = /(?:\b(?:today|aaj|आज|yesterday|last\s+month|pichle\s+(?:mahine|month)|इस\s+महीने|this\s+month|\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4})\b|\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}\b)/iu.test(anchorSource);
  if (dateAnchor && !p.lrDate && !p.createdDate) return { ok: false, reason: "omitted_date" };
  for (const [dateKey, evidenceKey] of [["lrDate", "lrDateEvidence"], ["createdDate", "createdDateEvidence"]] as const) {
    const date = p[dateKey], evidence = p[evidenceKey];
    if (!date) { if (evidence !== null) return { ok: false, reason: "date_evidence" }; continue; }
    if (!evidence || typeof evidence !== "string" || v2EvidenceCount(source, evidence) !== 1 || date.evidence !== evidence) return { ok: false, reason: "date_evidence" };
    if (!["relative", "month", "month_year", "exact"].includes(String(date.kind))) return { ok: false, reason: "date_shape" };
    if (date.kind === "relative" && !["today", "yesterday", "this_month", "last_month", "this_year", "last_year"].includes(String(date.value))) return { ok: false, reason: "date_shape" };
    if ((date.kind === "month" || date.kind === "month_year") && (!Number.isInteger(date.month) || date.month < 1 || date.month > 12)) return { ok: false, reason: "date_shape" };
    if (date.kind === "month_year" && (!Number.isInteger(date.year) || date.year < 2000 || date.year > 2199)) return { ok: false, reason: "date_shape" };
    if (date.kind === "exact" && (!/^\d{4}-\d{2}-\d{2}$/u.test(date.from) || (date.to !== null && !/^\d{4}-\d{2}-\d{2}$/u.test(date.to)))) return { ok: false, reason: "date_shape" };
  }
  const hasCreationLanguage = v2Token("created|creation|bane|बने|बनाए|बना").test(anchorSource);
  if (hasCreationLanguage !== Boolean(p.createdDate)) return { ok: false, reason: "date_basis" };
  if (p.entryStatus === null && /\b(?:draft|final)\b/iu.test(anchorSource)) return { ok: false, reason: "entry_status" };
  if (p.podState === null && /\b(?:pending\s+pod|pod\s+pending|लंबित\s+पीओडी)\b/iu.test(anchorSource)) return { ok: false, reason: "pod_state" };
  if (p.minPendingDays !== null && p.podState !== "pending") return { ok: false, reason: "pending_age" };
  // A "to"/"from" inside a reviewed party-role cue ("sent to X", "sent from X") is consumed party evidence:
  // v2RoleBinding above already proved every such cue binds a proposed party. Every other to/from still needs a station.
  const stationSource = findRoleCues(source).filter((c) => c.kind === "prefix")
    .reduce((t, c) => t.slice(0, c.cueStart) + " ".repeat(c.cueEnd - c.cueStart) + t.slice(c.cueEnd), constraintSource);
  if (/\bfrom\b/iu.test(stationSource) && p.fromStation === null) return { ok: false, reason: "omitted_from_station" };
  if (/\bto\b/iu.test(stationSource) && p.toStation === null) return { ok: false, reason: "omitted_to_station" };
  if (/\bbranch\b/iu.test(anchorSource) && p.bookingBranch === null) return { ok: false, reason: "omitted_branch" };
  if (/\b(?:material|consignor|consignee|transporter|vehicle)\b/iu.test(anchorSource) && !V2_FILTERS.some(([key]) => ["material", "consignor", "consignee", "transporter", "vehicleNumber"].includes(String(key)) && p[key] !== null)) return { ok: false, reason: "omitted_filter" };
  if (/\b(?:pending\s+pod|pod\s+pending|लंबित\s+पीओडी)\b/iu.test(anchorSource) && p.podState !== "pending") return { ok: false, reason: "omitted_pod_state" };
  if (/\b\d{1,5}\s*(?:days?|din|दिन)\b/iu.test(anchorSource) && p.minPendingDays === null) return { ok: false, reason: "omitted_pending_age" };
  if (/\b(?:draft|final)\b/iu.test(anchorSource) && p.entryStatus === null) return { ok: false, reason: "omitted_entry_status" };
  if (/\b(?:open|delivered|billed|cancelled|canceled|in\s+transit)\b/iu.test(anchorSource) && p.status === null) return { ok: false, reason: "omitted_status" };
  if (V2_CONSTRAINTS.some(re => v2Has(source, re)) && !V2_FILTERS.some(([key]) => p[key] !== null) && !p.lrDate && !p.createdDate) return { ok: false, reason: "omitted_constraint" };

  const lrRange = p.lrDate ? groundedDate!.range : null;
  const createdRange = p.createdDate ? groundedDate!.range : null;
  const args: ObjectValue = {
    lrDateFrom: lrRange?.[0] ?? null, lrDateTo: lrRange?.[1] ?? null,
    createdAtFrom: createdRange ? new Date(`${createdRange[0]}T00:00:00+05:30`).toISOString() : null,
    createdAtTo: createdRange ? new Date(Date.parse(`${createdRange[1]}T00:00:00+05:30`) + DAY_MS).toISOString() : null,
    countOnly: ["lr_count", "pending_pod_count"].includes(p.operation), limit: 10, offset: 0,
    lrNumber: p.lrNumber, partySearch: p.partySearch, consignor: p.consignor, consignee: p.consignee,
    vehicleNumber: p.vehicleNumber, material: p.material, bookingBranch: p.bookingBranch,
    fromStation: p.fromStation, toStation: p.toStation, transporter: p.transporter,
    entitySearch: null, originSearch: null, destinationSearch: null, originCity: null, destinationCity: null,
    status: p.status, entryStatus: p.entryStatus, podState: p.podState,
    minPendingDays: p.minPendingDays,
  };
  if (p.billingParty !== null) args.billingParty = p.billingParty;
  const name = p.operation === "lr_detail" ? "get_lr_detail" : p.operation === "pod_detail" ? "get_pod_detail" : p.operation.startsWith("pending_pod_") ? "search_pending_pods" : "search_lrs";
  if (["get_lr_detail", "get_pod_detail"].includes(name) && V2_FILTERS.some(([key]) => !["lrNumber"].includes(String(key)) && p[key] !== null)) return { ok: false, reason: "detail_filter" };
  if (["lr_detail", "pod_detail"].includes(p.operation) && !p.lrNumber) return { ok: false, reason: "missing_lr_number" };
  if (p.operation.startsWith("pending_pod_") && p.podState !== "pending") return { ok: false, reason: "pending_state" };
  if (name === "search_pending_pods" && args.minPendingDays === null) args.minPendingDays = 0;
  try { validateOperationalArguments(name, args); } catch { return { ok: false, reason: "operational_args" }; }
  return { ok: true, name: name as StageAV2CompileResult["name"], args };
}


/**
 * Stage-A v3 contract: the model proposes the operation and verbatim entities
 * only. Dates/basis come from the source (v2ServerPeriod); entity evidence is
 * the entity text itself; the Billing role phrase is found by the server.
 * The v3 proposal is mapped onto the dense internal form and then passes the
 * full, unchanged v2 validation (exact spans, admission, operation, filters).
 */
export function compileStageAV3SemanticIntent(raw: unknown, message: string, now: Date, options: BillingPartyOptions = {}): StageAV2CompileResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "shape" };
  const q = raw as StageAV3SemanticIntent;
  const keys = Object.keys(stageAV3SemanticIntentSchema.parameters.properties);
  if (Object.keys(q).length !== keys.length || keys.some((k) => !Object.hasOwn(q, k))) return { ok: false, reason: "shape" };
  if (!validateV2Shape(q, stageAV3SemanticIntentSchema.parameters) || q.version !== "stage_a_v3") return { ok: false, reason: "shape" };
  const source = message.normalize("NFC").trim();
  const roleSpans = billingPartyRoleSpans(source);
  const same = (v: string | null) => v;
  const dense: StageAV2SemanticIntent = {
    version: "stage_a_v2", outcome: q.outcome, operation: q.operation, language: q.language,
    lrNumber: q.lrNumber, lrNumberEvidence: same(q.lrNumber),
    lrDate: null, lrDateEvidence: null, createdDate: null, createdDateEvidence: null,
    billingParty: q.billingParty, billingPartyEvidence: same(q.billingParty),
    billingPartyRoleEvidence: q.billingParty !== null && roleSpans.length ? roleSpans[0] : null,
    partySearch: null, partySearchEvidence: null,
    consignor: q.consignor, consignorEvidence: same(q.consignor), consignee: q.consignee, consigneeEvidence: same(q.consignee),
    vehicleNumber: q.vehicleNumber, vehicleNumberEvidence: same(q.vehicleNumber), material: q.material, materialEvidence: same(q.material),
    bookingBranch: q.bookingBranch, bookingBranchEvidence: same(q.bookingBranch), fromStation: q.fromStation, fromStationEvidence: same(q.fromStation),
    toStation: q.toStation, toStationEvidence: same(q.toStation), transporter: q.transporter, transporterEvidence: same(q.transporter),
    status: q.status, statusEvidence: q.statusEvidence, entryStatus: q.entryStatus, entryStatusEvidence: q.entryStatusEvidence,
    podState: q.podState, podStateEvidence: q.podStateEvidence, minPendingDays: q.minPendingDays, minPendingDaysEvidence: q.minPendingDaysEvidence,
    operationEvidence: q.operationEvidence, clarificationReason: q.clarificationReason,
  };
  return compileStageAV2SemanticIntent(dense, message, now, options, { serverDates: true });
}
