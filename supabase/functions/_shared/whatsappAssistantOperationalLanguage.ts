import { CURRENT_MONTH_ALIASES, LAST_MONTH_ALIASES, RELATIVE_MONTH_PHRASE_PATTERN } from "./whatsappAssistantDateLanguage.ts";

// Composable source grammar for INTERNAL entities. No database identity, master
// spelling, branch name, or example sentence is embedded here. Model-selected
// roles are compared with this source evidence before any resolver is invoked.
export const INTERNAL_ENTITY_KEYS = ["consignor", "consignee", "partySearch", "material", "bookingBranch", "fromStation", "toStation", "entitySearch", "originSearch", "destinationSearch", "transporter", "vehicleNumber"] as const;
// Reused by the parser after entity extraction and by the bounded directional
// suffix boundary below. New movement wording must be reviewed in one place.
export const VEHICLE_COUNT_MOVEMENT_PATTERN = "रवाना\\s+(?:हुए|हुईं|हुई|हुआ)|ravana\\s+(?:hue|hui|hua)|(?:was|were)\\s+loaded|loaded\\s+(?:hua|hue|hui)|loaded|went|bhej(?:a|e|i)|(?:load|lode)\\s+(?:hua|hue|hui)|load|lode|laga\\s+tha|lagi\\s+thi|lage|lagi|laga|gaye|gaya|gayi|लगी|लगा|गई";
export const VEHICLE_COUNT_WORD_PATTERN = "kitna|kitne|kitni|kitha";
export const VEHICLE_WORD_PATTERN = "gaadi|gadi|gari";
// A bare `kal` is never a date. Only a complete count with an explicit
// past/completed movement predicate can establish yesterday.
export const PAST_KAL_MOVEMENT_PATTERN = `kal\\s+(?:${VEHICLE_COUNT_WORD_PATTERN})\\s+(?:${VEHICLE_WORD_PATTERN})\\s+(?:(?:load|lode)\\s+(?:hua|hue|hui)|loaded(?:\\s+(?:hua|hue|hui))?)`;
export type SourceSpanKind = "entity" | "temporal" | "direction" | "station_route" | "route" | "operation";
export type SourceSpanBoundary = "date_grammar" | "explicit_station_route" | "reviewed_direction" | "generic_route" | "explicit_label";
export type SourceSpan = { start: number; end: number; exactText: string; kind: SourceSpanKind; role?: string; boundaryEvidence?: SourceSpanBoundary };
export type SourceSpanResolution = { accepted: SourceSpan[]; ambiguous: boolean };
export type DateSpan = SourceSpan & { dateKind: "today" | "yesterday" | "current_month" | "previous_month" | "current_year" | "previous_year" | "explicit_date" | "month_year" | "all_time" | "range_to_today" };
export type BaselineDateResolver<T> = (source: string) => T;
export type LanguageTransformation = "abi_tk_to_abhi_tak" | "aj_tk_to_aaj_tak" | "last_mnth_to_last_month" | "gaddi_to_gaadi";
export type LanguageNormalizationMapping = { originalStart: number; originalEnd: number; normalizedStart: number; normalizedEnd: number; transformation: LanguageTransformation };
export type LanguageNormalizationView = { original: string; normalized: string; mappings: LanguageNormalizationMapping[]; protectedRanges: Array<[number, number]> };
/** Advisory-only spelling view. The original text remains authoritative. */
export function buildLanguageNormalizationView(input: string): LanguageNormalizationView {
  const original = input.normalize("NFC");
  const protectedRanges: Array<[number, number]> = [];
  for (const match of original.matchAll(/"[^"\r\n]*"|'[^'\r\n]*'/gu)) protectedRanges.push([match.index!, match.index! + match[0].length]);
  const rules: Array<[LanguageTransformation, RegExp, string]> = [
    ["abi_tk_to_abhi_tak", /\babi\s+tk\b/giu, "abhi tak"],
    ["aj_tk_to_aaj_tak", /\baj\s+tk\b/giu, "aaj tak"],
    ["last_mnth_to_last_month", /\blast\s+mnth\b/giu, "last month"],
    ["gaddi_to_gaadi", /\bgaddi\b/giu, "gaadi"],
  ];
  const mappings: LanguageNormalizationMapping[] = [];
  let normalized = "", cursor = 0;
  const candidates: Array<{ start: number; end: number; replacement: string; transformation: LanguageTransformation }> = [];
  for (const [transformation, pattern, replacement] of rules) {
    for (const match of original.matchAll(pattern)) {
      const start = match.index!, end = start + match[0].length;
      if (protectedRanges.some(([a, b]) => start >= a && end <= b)) continue;
      if (candidates.some((candidate) => start < candidate.end && candidate.start < end)) continue;
      candidates.push({ start, end, replacement, transformation });
    }
  }
  candidates.sort((a, b) => a.start - b.start);
  for (const candidate of candidates) {
    normalized += original.slice(cursor, candidate.start) + candidate.replacement;
    const normalizedStart = normalized.length - candidate.replacement.length;
    mappings.push({ originalStart: candidate.start, originalEnd: candidate.end, normalizedStart, normalizedEnd: normalized.length, transformation: candidate.transformation });
    cursor = candidate.end;
  }
  normalized += original.slice(cursor);
  return { original, normalized, mappings, protectedRanges };
}
const dateAlias = (values: readonly string[]) => values.map(value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
// Explicit calendar start used only by the bounded "<start> se/से aaj/abhi
// tak" range below. A day+month without a year is never a date on its own.
const rangeStartMonthNames = `(?:${dateAlias(["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"])}|जनवरी|फरवरी|फ़रवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर)`;
export const RANGE_TO_TODAY_START_PATTERN = `\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/-]\\d{1,2}[/-]\\d{4}|\\d{1,2}\\s+${rangeStartMonthNames}(?:\\s+\\d{4})?`;
export const RANGE_TO_TODAY_PATTERN = `(?:${RANGE_TO_TODAY_START_PATTERN})\\s+(?:se|से)\\s+(?:aaj|abhi|आज|अभी)\\s+(?:tak|तक)`;
const dateSpanPatterns: Array<[DateSpan["dateKind"], string]> = [
  // One atomic temporal span: an explicit start date bounded by today. It
  // contains the all-time wording, so that wording is not unbounded here.
  ["range_to_today", RANGE_TO_TODAY_PATTERN],
  ["all_time", "abhi\\s+tak|aaj\\s+tak|so\\s+far|till\\s+now"],
  ["today", "today|aaj|आज"],
  ["yesterday", "yesterday|kal|कल|beete\\s+kal|बीता\\s+कल"],
  ["current_month", `${dateAlias(CURRENT_MONTH_ALIASES)}`],
  ["previous_month", `${dateAlias(LAST_MONTH_ALIASES)}`],
  ["current_year", "this\\s+year|is\\s+saal|इस\\s+साल"],
  ["previous_year", "last\\s+year|pichle\\s+saal|pichhle\\s+saal|पिछले\\s+साल"],
  ["explicit_date", "\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/-]\\d{1,2}[/-]\\d{4}"],
  ["month_year", `(?:${dateAlias(["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"])}|(?:जनवरी|फरवरी|फ़रवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर))\\s+\\d{4}`],
];
const temporalSpanPattern = /(?<![\p{L}\p{M}\p{N}_])(?:abhi\s+tak|aaj\s+tak|so\s+far|till\s+now|today|yesterday|aaj|आज)(?![\p{L}\p{M}\p{N}_])/giu;
export function findDateSpans(input: string): DateSpan[] {
  const source = input.normalize("NFC");
  const spans: DateSpan[] = [];
  for (const [dateKind, pattern] of dateSpanPatterns) {
    const regex = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${pattern})(?:\\s+(?:mein|me|में|तक|tak))?(?![\\p{L}\\p{M}\\p{N}_])`, "giu");
    for (const match of source.matchAll(regex)) spans.push({ start: match.index!, end: match.index! + match[0].length, exactText: match[0], kind: "temporal", dateKind });
  }
  for (const match of source.matchAll(/(?<![\p{L}\p{M}\p{N}_])(?:from|to|through|se|तक|to)\s+\d{1,2}[/-]\d{1,2}[/-]\d{4}/giu)) spans.push({ start: match.index!, end: match.index! + match[0].length, exactText: match[0], kind: "temporal", dateKind: "explicit_date" });
  const ordered = spans.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const priority: Record<DateSpan["dateKind"], number> = { range_to_today: 6, all_time: 5, current_month: 4, previous_month: 4, current_year: 4, previous_year: 4, month_year: 3, explicit_date: 3, today: 2, yesterday: 2 };
  const atomic = ordered.filter((span, index) => !ordered.some((other, otherIndex) => otherIndex !== index && other.start <= span.start && other.end >= span.end && ((other.end - other.start) > (span.end - span.start) || (other.start === span.start && other.end === span.end && priority[other.dateKind] > priority[span.dateKind]))));
  return atomic.slice(0, 64);
}
/** Adapter used by tests and later integration: span evidence is kept separate
 * from the committed parser, while the resolver remains the sole authority
 * for calendar interpretation. */
export function baselineDateInterpretation<T>(input: string, resolver: BaselineDateResolver<T>): { spans: DateSpan[]; interpretation: T } {
  const source = input.normalize("NFC");
  return { spans: findDateSpans(source), interpretation: resolver(source) };
}
const directionalSpanPattern = /(?<![\p{L}\p{M}\p{N}_])([\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .&/()-]*?)\s+(se|से|ke\s+liye|k\s+liye|ko|को|mein|में|me)(?=\s+(?:abhi\s+tak|aaj\s+tak|so\s+far|till\s+now|aaj|आज|kitna|kitne|kitni|how|count))/giu;
/** Party role fixed by a reviewed direction span: X se/से is the source
 * (consignor); X k/ke liye, ko/को is the destination (consignee); r16: X mein/में/me has no role (the owner's "ask every time"). */
export function directionSpanRole(span: SourceSpan): { role: "consignor" | "consignee"; nameStart: number; nameEnd: number } | null {
  if (span.kind !== "direction" || !span.role) return null;
  const name = span.exactText.replace(/\s+(?:se|से|ke\s+liye|k\s+liye|ko|को|mein|में|me)$/iu, "");
  if (!name.trim() || name.length === span.exactText.length) return null;
  // r16 (owner 2026-10-22): "X mein/में/me" carries no role (ask every time); only se/से and ko/को/ke liye/k liye do.
  if (/^(?:mein|में|me)$/iu.test(span.role)) return null;
  return { role: span.role === "se" || span.role === "से" ? "consignor" : "consignee", nameStart: span.start, nameEnd: span.start + name.length };
}
const routeSpanPattern = /(?<![\p{L}\p{M}\p{N}_])([\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .&/()-]*?)\s+(se|से|to)\s+([\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .&/()-]*?)(?=\s+(?:kitna|kitne|kitni|how|count|last\s+month|this\s+month|today|yesterday|aaj|kal|$)|[,?!]|$)/giu;
export function findSourceSpans(input: string): SourceSpan[] {
  const source = input.normalize("NFC");
  const spans: SourceSpan[] = [];
  const dateSpans = findDateSpans(source);
  for (const match of dateSpans) spans.push(match);
  for (const match of source.matchAll(directionalSpanPattern)) {
    // "X se/से" is an entity-role direction only when its postposition does
    // not belong to date evidence: "1 aug se aaj tak" is a temporal range and
    // "1 aug se" attaches to a date, while "बीटा से आज" is a party direction.
    const nameStart = match.index!, nameEnd = nameStart + match[1].length, markerEnd = match.index! + match[0].length;
    if (dateSpans.some((date) => (date.start <= nameStart && date.end >= nameEnd) || (date.start < markerEnd && date.end >= markerEnd)) ||
      new RegExp(`(?:^|\\s)(?:${RANGE_TO_TODAY_START_PATTERN})$`, "iu").test(match[1].trim())) continue;
    spans.push({ start: match.index!, end: match.index! + match[0].length, exactText: match[0], kind: "direction", role: match[2].toLowerCase(), boundaryEvidence: "reviewed_direction" });
  }
  const stationRoutePattern = /(?<![\p{L}\p{M}\p{N}_])(?:from\s+)?[\p{L}\p{M}][\p{L}\p{M}\p{N} .&/-]*?\s+station\s+(?:se|से|to)\s+[\p{L}\p{M}][\p{L}\p{M}\p{N} .&/-]*?\s+station(?=\s|$|[,?!])/giu;
  for (const match of source.matchAll(stationRoutePattern)) spans.push({ start: match.index!, end: match.index! + match[0].length, exactText: match[0], kind: "station_route", boundaryEvidence: "explicit_station_route" });
  for (const match of source.matchAll(routeSpanPattern)) spans.push({ start: match.index!, end: match.index! + match[0].length, exactText: match[0], kind: "route", boundaryEvidence: "generic_route" });
  for (const match of source.matchAll(/(?<![\p{L}\p{M}\p{N}_])(?:consignee|consignor|party)\s*[:=]\s*("[^"]+"|'[^']+')/giu)) spans.push({ start: match.index!, end: match.index! + match[0].length, exactText: match[0], kind: "entity", role: match[0].split(/\s*[:=]/u)[0].toLowerCase(), boundaryEvidence: "explicit_label" });
  return spans.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
}
export function resolveSourceSpans(spans: SourceSpan[]): SourceSpanResolution {
  const accepted: SourceSpan[] = [];
  let ambiguous = false;
  const temporals = spans.filter((span) => span.kind === "temporal");
  for (const candidate of spans) {
    if (candidate.kind === "route" && temporals.some((date) => candidate.start < date.end && date.start < candidate.end)) continue;
    const overlap = accepted.find(span => candidate.start < span.end && span.start < candidate.end);
    if (!overlap) { accepted.push(candidate); continue; }
    if (candidate.kind === "direction" && overlap.kind === "route") {
      accepted.splice(accepted.indexOf(overlap), 1, candidate); continue;
    }
    if (candidate.kind === "station_route" && overlap.kind === "route") {
      accepted.splice(accepted.indexOf(overlap), 1, candidate); continue;
    }
    if (candidate.kind === "route" && overlap.kind === "station_route") continue;
    if (candidate.kind === "route" && overlap.kind === "direction") continue;
    if (candidate.kind === "temporal" && (overlap.kind === "entity" || overlap.kind === "direction")) continue;
    if (overlap.kind === "temporal" && (candidate.kind === "entity" || candidate.kind === "direction")) {
      accepted.splice(accepted.indexOf(overlap), 1, candidate); continue;
    }
    ambiguous = true;
  }
  return { accepted: accepted.sort((a, b) => a.start - b.start), ambiguous };
}
const boundary = `[\\p{L}\\p{M}\\p{N}_]`;
const token = (s: string) => new RegExp(`(?<!${boundary})(?:${s})(?!${boundary})`, "giu");
const acceptedDirectionalConjunction = `(?:k|ke)\\s+liye`;
const fallbackSafetyDirectionalConjunction = `(?:k|ke)[\\s./,&:;_\\-]*liye`;
export function hasDirectionalMarkerForFallbackSafety(value: string): boolean {
  return token(fallbackSafetyDirectionalConjunction).test(value);
}
const labels: Record<string, string> = {
  "consignor|sender|loading party|प्रेषक": "consignor",
  "consignee|receiver|delivery party|प्राप्तकर्ता": "consignee",
  "party|पार्टी": "partySearch", "material|सामग्री": "material",
  "booking branch|branch|शाखा": "bookingBranch",
  "from station|source city|source|origin city": "fromStation",
  "to station|destination city|destination": "toStation",
  "transporter|vendor": "transporter",
};
const stops = `k|ke|ka|ki|liye|mein|me|se|to|for|in|on|from|के|का|की|में|से|तक|lrs?|pods?|gaadi|gadi|gari|truck|vehicle|kitne|kitni|kitna|kitha|how|count|show|list|dikhao|batao|pending|present|drafts?|final|status|created|creation|last|this|today|yesterday|consignor|consignee|material|party|branch|booking|source|destination|transporter|vendor|कितने|कितनी|गाड़ी`;
const entity = `("[^"\\r\\n]+"|'[^'\\r\\n]+'|[\\p{L}\\p{M}\\p{N}][\\p{L}\\p{M}\\p{N} .&/-]*?)`;
// Company names in the reviewed directional/consignee constructions only may
// contain balanced, single-level, non-empty parenthesized groups, as in
// Customer Master labels such as "X WORK (Y CEMENT)". Unbalanced, nested or
// empty groups never match, so they remain unconsumed and fail closed. The
// generic `entity` grammar above deliberately stays unchanged.
const nameChars = `\\p{L}\\p{M}\\p{N} .&/-`;
const nameGroup = `\\([${nameChars}]*[\\p{L}\\p{M}\\p{N}][${nameChars}]*\\)`;
const directionalNameTail = `(?:[${nameChars}]|${nameGroup})*?`;
// Quoted names obey the same parenthesis contract: any character except the
// quote, a line break or a parenthesis, plus balanced single-level non-empty
// groups. Quote characters cannot appear in an unquoted name, so a malformed
// quoted name cannot be partially matched from inside either.
const quotedGroup = (q: string) => `\\((?=[^${q}()\\r\\n]*[\\p{L}\\p{M}\\p{N}])[^${q}()\\r\\n]*\\)`;
const quotedName = (q: string) => `${q}(?:[^${q}()\\r\\n]|${quotedGroup(q)})+${q}`;
const directionalName = `(${quotedName('"')}|${quotedName("'")}|[\\p{L}\\p{M}\\p{N}]${directionalNameTail})`;
const quotedDirectionalSuffix = `(?=\\s+(?:(?:${acceptedDirectionalConjunction})|ka\\s+(?:${VEHICLE_COUNT_WORD_PATTERN})\\s+(?:(?:${VEHICLE_WORD_PATTERN})\\s+)?(?:load|lode|loaded)\\s+(?:hua|hue|hui)))`;
function hasSafeDirectionalParentheses(value: string): boolean {
  let inGroup = false;
  let groupHasLetterOrDigit = false;
  for (const char of value) {
    if (char === "(") {
      if (inGroup) return false;
      inGroup = true;
      groupHasLetterOrDigit = false;
    } else if (char === ")") {
      if (!inGroup || !groupHasLetterOrDigit) return false;
      inGroup = false;
    } else if (inGroup && /[\p{L}\p{N}]/u.test(char)) {
      groupHasLetterOrDigit = true;
    }
  }
  return !inGroup;
}
// A suffix directional span must begin at a plausible entity, not at the
// count phrase that can naturally precede it in Hinglish word order.
const directionalEntity = `(?!(?:${VEHICLE_COUNT_WORD_PATTERN}|कितने|कितनी|${VEHICLE_WORD_PATTERN}|truck|vehicle|गाड़ी|वाहन|how|count)(?!${boundary}))${directionalName}`;
const dateMask = "\uE000";
// "between" ends an entity only when a (masked) date follows it directly, so
// "X between <date> and <date>" keeps X exact while a name containing the word
// ("Kaveri Between Rivers") is never cut short.
const end = `(?=\\s+(?:${stops}|so\\s+far|till\\s+now|abhi\\s+tak|aaj\\s+tak)(?!${boundary})|\\s+between\\s*${dateMask}|\\s*${dateMask}|$|[,?!])`;
// The generic entity boundary remains narrow. This is used only after an
// explicit directional suffix and permits reviewed movement predicates.
const directionalMovementEnd = `(?=\\s+(?:${VEHICLE_COUNT_MOVEMENT_PATTERN})(?!${boundary})|\\s+abhi\\s+tak\\s+(?:${VEHICLE_COUNT_WORD_PATTERN})\\s+(?:${VEHICLE_WORD_PATTERN})\\s+(?:laga|lagi|load|lode|loaded)(?!${boundary})|\\s+(?:${stops})(?!${boundary})|\\s*${dateMask}|$|[,?!])`;
const directionalVehicleMovementEnd = `(?=\\s+(?:${VEHICLE_COUNT_WORD_PATTERN})\\s+(?:${VEHICLE_WORD_PATTERN})\\s+(?:${VEHICLE_COUNT_MOVEMENT_PATTERN}|bhej(?:a|e|i))(?!${boundary}))`;
function clean(raw: string): string {
  const value = raw.replace(/^["']|["']$/g, "").trim();
  if (!value || value.length > 200 || /[%_\\\p{Cc}\p{Cf}]/u.test(value)) throw new Error("nlu_entity");
  return value;
}
export function extractInternalEntities(input: string): { source: string; fields: Record<string, string> } {
  let source = input;
  const fields: Record<string, string> = {};
  let explicitQuotedRole = false;
  const sourceSpans = findSourceSpans(source);
  const sourceSpanResolution = resolveSourceSpans(sourceSpans);
  const isSourceDirection = (span: SourceSpan) => span.kind === "direction" && (span.role === "se" || span.role === "से");
  const protectedDirectionalTemporal = sourceSpanResolution.accepted.some(isSourceDirection) &&
    sourceSpanResolution.accepted.some((span) => span.kind === "temporal") &&
    !sourceSpanResolution.accepted.some((span) => span.kind === "station_route") &&
    sourceSpans.some((span) => span.kind === "route" && sourceSpanResolution.accepted.some((date) => date.kind === "temporal" && span.start < date.end && date.start < span.end));
  // This is the only runtime span bridge: when a reviewed `se` direction and
  // atomic temporal span collide with a generic route, preserve exact source
  // evidence and prevent the route from consuming the date phrase.
  if (protectedDirectionalTemporal) {
    const sourceDirection = sourceSpanResolution.accepted.find(isSourceDirection);
    if (sourceDirection) {
      fields.consignor = source.slice(sourceDirection.start, sourceDirection.end).replace(/\s+(?:se|से)$/iu, "").trim();
      source = `${source.slice(0, sourceDirection.start)}${" ".repeat(sourceDirection.end - sourceDirection.start)}${source.slice(sourceDirection.end)}`;
    }
    // Only unbounded all-time wording is compiled from the raw-source span by
    // the parser. Every other period (today, a month, a bounded range) stays
    // in the source so the date grammar must still consume it; blanking it
    // here silently dropped the period and broadened the query.
    for (const temporal of sourceSpanResolution.accepted.filter((span) => span.kind === "temporal" && (span as DateSpan).dateKind === "all_time")) {
      source = `${source.slice(0, temporal.start)}${" ".repeat(temporal.end - temporal.start)}${source.slice(temporal.end)}`;
    }
  }
  // Do this before any generic extraction. If a quoted directional candidate
  // has malformed parentheses, it must not fall through and be reinterpreted
  // as a smaller generic entity (notably for the reviewed `ka ... load hua` form).
  const quotedDirectionalCandidate = new RegExp(`(?:"([^"\\r\\n]*)"|'([^'\\r\\n]*)')${quotedDirectionalSuffix}`, "giu");
  for (const match of source.matchAll(quotedDirectionalCandidate)) {
    const value = match[1] ?? match[2];
    if (!hasSafeDirectionalParentheses(value)) throw new Error("unsafe_directional_parentheses");
  }
  const unlabelled = (raw: string) => {
    const value = clean(raw);
    if (/^kal$/iu.test(value)) return false;
    return !new RegExp(`^(?:${stops}|abhi\\s+tak|total|open|delivered|cancelled|canceled|billed|us|that|those|all|sab)(?!${boundary})`, "iu").test(value);
  };
  const put = (key: string, value: string) => {
    if (Object.hasOwn(fields, key)) throw new Error("duplicate_entity");
    fields[key] = clean(value);
  };
  // Labels are evidence of role, not mere proximity of a model-chosen value.
  for (const [label, key] of Object.entries(labels)) {
    source = source.replace(new RegExp(`(?<!${boundary})(?:${label})\\s*[:=]?\\s*${entity}${end}`, "giu"), (whole, value) => {
      if (new RegExp(`^(?:${stops})(?!${boundary})`, "iu").test(value)) return whole;
      put(key, value); if ((key === "consignee" || key === "consignor") && /^\s*["']/u.test(value)) explicitQuotedRole = true; return " ".repeat(whole.length);
    });
  }
  // A quoted, explicitly role-labeled entity establishes the entity boundary;
  // only then may a following temporal phrase be consumed as separate evidence.
  if (explicitQuotedRole) {
    source = source.replace(/(?:\s+)(?:so\s+far|till\s+now|abhi\s+tak|aaj\s+tak)(?=\s*\??\s*$)/iu, (value) => " ".repeat(value.length));
  }
  source = source.replace(token("[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{1,4}"), value => { put("vehicleNumber", value.toUpperCase()); return " ".repeat(value.length); });
  source = source.replace(/\b(?:vehicle\s+(\d{4})|(\d{4})\s+(?:gaadi|gadi|vehicle))\b/giu, (whole,a,b) => { put("vehicleNumber",a ?? b); return " ".repeat(whole.length); });
  // "X ke account mein" is a generic LR reference ONLY inside this complete,
  // past-tense movement count. It never establishes a party role or billing query.
  source = source.replace(new RegExp(`^\\s*${entity}\\s+ke\\s+account\\s+mein(?=\\s+${PAST_KAL_MOVEMENT_PATTERN}(?!${boundary}))`, "iu"), (whole, value) => {
    if (!unlabelled(value) || token(`${RELATIVE_MONTH_PHRASE_PATTERN}|today|yesterday|aaj|kal|(?:january|february|march|april|may|june|july|august|september|october|november|december)\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2}`).test(value)) return whole;
    put("entitySearch", value); return " ".repeat(whole.length);
  });
  // An explicit `station` suffix is the only concise physical-route grammar.
  // Keep station snapshots separate from Customer Master city identity.
  const stationName = `([\\p{L}\\p{M}][\\p{L}\\p{M}\\p{N} .&/-]*?)`;
  source = source.replace(new RegExp(`^\\s*(?:from\\s+)?${stationName}\\s+station\\s+(?:se|से|to)\\s+${stationName}\\s+station(?=\\s|$|[,?!])`, "giu"), (whole, a, b) => {
    put("fromStation", a); put("toStation", b); return " ".repeat(whole.length);
  });
  // A bare single-token route is company-location grammar. It is resolved only
  // against stable directional Customer Master identities with an exact city.
  // Multi-word references continue through the existing party-route resolver.
  const station = `([\\p{L}\\p{M}][\\p{L}\\p{M}\\p{N}&/-]*)`;
  if (!protectedDirectionalTemporal) {
    source = source.replace(new RegExp(`^\\s*(?:from\\s+)?${station}\\s+(?:se|से|to)\\s+(?!(?:kitna|kitne|kitni|how|count|gaadi|gadi|lrs?|vehicles?)(?!${boundary}))${station}(?=\\s|$|[,?!])`, "giu"), (whole, a, b) => {
      put("originCity", a); put("destinationCity", b); return " ".repeat(whole.length);
    });
  }
  // At the beginning of a directional reference, "ye mahina X" can be either
  // a date followed by X or the start of a company name. Never drop the prefix.
  // Guards use the same directional company-name syntax as the extraction below.
  if (new RegExp(`^\\s*ye\\s+mahina\\s+[\\p{L}\\p{M}]${directionalNameTail}\\s+(?:(?:k|ke)\\s+liye|ka\\s+(?:kitna|kitni|kitha)\\s+(?:(?:gaadi|gadi|gari)\\s+)?(?:load|lode|loaded))\\b`, "iu").test(source)) throw new Error("ambiguous_date_entity");
  // Do not reinterpret a suffix after a completed movement as a company name
  // beginning with "load hua" (or a trailing fragment of that predicate).
  if (token(`(?:${VEHICLE_COUNT_WORD_PATTERN})\\s+(?:${VEHICLE_WORD_PATTERN})\\s+(?:load|lode|loaded)\\s+(?:hua|hue|hui)\\s+${directionalName}\\s+${acceptedDirectionalConjunction}`).test(source)) throw new Error("ambiguous_directional_entity");
  // Mask date phrases only in the scan, retaining them verbatim in the source.
  // This allows '<date> <entity> ke ...' without consuming the date as a name.
  const pastKal = token(PAST_KAL_MOVEMENT_PATTERN).test(source);
  const dateCandidates = token(`${RANGE_TO_TODAY_PATTERN}|abhi\\s+tak|aaj\\s+tak|so\\s+far|till\\s+now|${RELATIVE_MONTH_PHRASE_PATTERN}|today|yesterday|aaj|आज|beete kal|बीता कल|${pastKal ? "kal|" : ""}last (?:mnth|year)|this (?:mnth|year)|(?:pichle|pichhle) saal|is saal|इस साल|(?:पिछले) साल|(?:जनवरी|फरवरी|फ़रवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)(?: \\d{4})?|\\d{4}-\\d{2}-\\d{2}`);
  const protectedEntityTemporal = sourceSpanResolution.accepted.filter((span) => span.kind === "direction" || span.kind === "entity");
  let scan = source.replace(dateCandidates, (matched, offset: number) =>
    /^(?:abhi\s+tak|aaj\s+tak|so\s+far|till\s+now)$/iu.test(matched) &&
    protectedEntityTemporal.some((entitySpan) => offset >= entitySpan.start && offset + matched.length <= entitySpan.end)
      ? matched : dateMask.repeat(matched.length));
  // Successful extraction deliberately accepts only the reviewed whitespace
  // grammar below. This broader, token-bounded marker is fallback safety only:
  // plausible separator variants must not be swallowed by generic entitySearch.
  const hasDirectionalMarker = hasDirectionalMarkerForFallbackSafety(scan);
  // A single message that independently assigns the same business reference
  // to both source and destination is contradictory. Fail closed before either
  // role can be consumed and before generic entity search can collapse it.
  const hasSourceMovement = /(?:^|\s)(?:se|से)\s+(?:kitna|kitne|kitni|kitha)\s+(?:gaadi|gadi|gari)\s+(?:load|lode|loaded|laga|lagi|lage|gaye|gaya|gayi|bhej(?:a|e|i)|लगी|लगा|गई)\b/iu.test(scan);
  const hasDestinationMovement = /(?:^|\s)(?:ko|को|mein|में|me)\s+(?:kitna|kitne|kitni|kitha)\s+(?:gaadi|gadi|gari)\s+(?:load|lode|loaded|laga|lagi|lage|gaye|gaya|gayi|bhej(?:a|e|i)|लगी|लगा|गई)\b/iu.test(scan);
  if (hasSourceMovement && hasDestinationMovement) throw new Error("conflicting_direction");
  const consume = (pattern: RegExp, callback: (...values: string[]) => void | false) => {
    const matches = [...scan.matchAll(pattern)];
    for (const m of matches) {
      // Never let an entity span consume a masked date (or any hidden source).
      if (m[0].split("").some((_c, j) => scan[m.index! + j] === " " && /\S/u.test(source[m.index! + j] ?? ""))) continue;
      // Pure numeric references belong to LR/vehicle grammars, not parties.
      if (m.slice(1).some(v => /^(?:\d+|LR\s*\d+)$/iu.test(v?.trim() ?? ""))) continue;
      if (callback(...m.slice(1)) === false) continue;
      source = source.slice(0, m.index) + " ".repeat(m[0].length) + source.slice(m.index! + m[0].length);
    }
    scan = scan.split("").map((c, i) => source[i] === " " ? " " : c).join("");
  };
  // A suffix branch label is as explicit as a prefix label.
  consume(new RegExp(`(?:^|(?<=\\s))${entity}\\s+(?:booking\\s+)?branch(?!${boundary})(?:\\s+(?:se|से))?`, "giu"), v => put("bookingBranch", v));
  consume(new RegExp(`(?:^|(?<=\\s))${entity}\\s+(?:transporter|vendor)(?!${boundary})`, "giu"), v => put("transporter", v));
  // "X k/ke liye" is destination-party grammar, not an unlabelled party
  // search. Keep the postposition out of the value sent to the resolver.
  consume(new RegExp(`(?:^|(?<=\\s))${directionalEntity}\\s+${acceptedDirectionalConjunction}${directionalMovementEnd}`, "giu"), v => put("consignee", v));
  consume(new RegExp(`(?:^|(?<=\\s))${directionalEntity}\\s+के\\s+लिए${directionalMovementEnd}`, "giu"), v => put("consignee", v));
  // `ka` is deliberately not a role marker: its direction is ambiguous.
  // Explicit destination postpositions retain bounded source evidence.
  consume(new RegExp(`(?:^|(?<=\\s))${directionalEntity}\\s+(?:ko|को)${directionalVehicleMovementEnd}`, "giu"), v => put("consignee", v));
  // r16 (owner 2026-10-22: "X me" -> ask every time): "X mein/me/में" no longer fixes the consignee; it gets the role question.
  const directionalSourceMovementEnd = protectedDirectionalTemporal
    ? `(?=\\s+${dateMask}\\s+(?:${VEHICLE_COUNT_WORD_PATTERN})\\s+(?:${VEHICLE_WORD_PATTERN})\\s+(?:${VEHICLE_COUNT_MOVEMENT_PATTERN}|bhej(?:a|e|i))(?!${boundary}))`
    : directionalVehicleMovementEnd;
  consume(new RegExp(`(?:^|(?<=\\s))${directionalEntity}\\s+(?:se|से)(?:${directionalSourceMovementEnd})`, "giu"), v => put("consignor", v));
  // Do not let the generic entity fallback reinterpret ambiguous `X ka`
  // movement wording as an either-party search.
  if (new RegExp(`(?:^|(?<=\\s))${directionalEntity}\\s+ka\\s+(?:${VEHICLE_COUNT_WORD_PATTERN})\\s+(?:${VEHICLE_WORD_PATTERN})\\s+(?:${VEHICLE_COUNT_MOVEMENT_PATTERN})(?!${boundary})`, "iu").test(scan)) {
    throw new Error("ambiguous_direction");
  }
  // A movement explicitly going to an entity establishes destination-side
  // direction before generic X-to-Y route grammar can inspect the phrase.
  consume(new RegExp(`(?<!${boundary})(?:went|go|going)\\s+to\\s+${entity}${end}`, "giu"), v => { if (!unlabelled(v)) return false; put("destinationSearch", v); });
  // Directional references are unresolved party/location/branch references.
  // Only explicitly labelled source/destination cities request aggregation.
  consume(new RegExp(`(?:^|(?<=\\s))${entity}\\s+(?:se|से|to)\\s+${entity}${end}`, "giu"), (a,b) => { if (new RegExp(`^(?:${stops})(?!${boundary})`, "iu").test(b)) return false; put("originSearch",a); put("destinationSearch",b); });
  consume(new RegExp(`(?:^|(?<=\\s))${entity}\\s+(?:jane\\s+wali|jaane\\s+wali|जाने\\s+वाली)${end}`, "giu"), v => put("destinationSearch",v));
  consume(new RegExp(`(?:^|(?<=\\s))${entity}\\s+(?:se|से)(?=\\s+(?:kitne|kitni|how|count|gaadi|gadi|lrs?|truck|कितने|कितनी))`, "giu"), v => put("originSearch",v));
  const hasDirectionalEntity = () => ["consignor", "consignee", "partySearch", "originSearch", "destinationSearch", "originCity", "destinationCity"]
    .some(key => Object.hasOwn(fields, key));
  // A directional marker may not fall back to generic entitySearch merely
  // because unsupported residual words prevented directional extraction.
  if (!hasDirectionalMarker && !hasDirectionalEntity()) {
    // English in/for wording establishes a generic entity reference. A movement
    // explicitly going to an entity establishes destination-side direction.
    consume(new RegExp(`(?<!${boundary})(?:in|for)\\s+${entity}${end}`, "giu"), v => { if (!unlabelled(v)) return false; put("entitySearch", v); });
    consume(new RegExp(`(?:^|(?<=\\s))${entity}\\s+(?:ke|ka|ki|mein|me|में|के|का|की)(?=\\s+(?:ke|ka|ki|के|का|की|kitne|kitni|kitna|pending|pods?|lrs?|gaadi|gadi|count|show|list|dikhao|कितने|कितनी))`, "giu"), v => { if (!unlabelled(v)) return false; put("entitySearch",v); });
    consume(new RegExp(`(?:^|(?<=\\s))${entity}(?=\\s+(?:kitna|kitni|kitne)(?!${boundary}))`, "giu"), v => { if (!unlabelled(v)) return false; put("entitySearch",v); });
  }
  return { source, fields };
}

// ---------------------------------------------------------------------------
// Explicit party-role cues (consignor / consignee), reviewed in one place.
// A cue fixes the role of the party span adjacent to it; it never invents a
// party, and a party with no adjacent cue has NO role (callers must clarify,
// never default a role or fall back to a dual consignor-or-consignee search).
//   prefix cues      : "<cue> NAME"   (consignor/consignee labels, sent by, received by)
//   postposition cues: "NAME <marker> ... <verb>" where the verb fixes direction
//                      (X ne ... bheje = consignor; X ne ... receive kiye = consignee;
//                       X ने ... भेजे = consignor; X को ... मिले = consignee; X ko ... mile = consignee)
// Existing reviewed direction spans (X se / X ko|ke liye|mein + count word) are
// reported through directionSpanRole() and are combined by the caller.
export type RoleCue = { role: "consignor" | "consignee"; kind: "prefix" | "postposition"; cueStart: number; cueEnd: number; cue: string };
const UB = "(?<![\\p{L}\\p{M}\\p{N}_])", UE = "(?![\\p{L}\\p{M}\\p{N}_])";
// Business rule (WHATSAPP_AGENT.md): from/se = consignor; to/ko = consignee. English direction cues are a
// movement verb + preposition directly before the name; a bare "from X"/"to X" stays unbound because it is also
// station-route and date-range wording.
const EN_MOVE_VERB = "sent|dispatched|despatched|delivered|shipped|supplied|transported|moved|loaded|went|gone|going|came|coming";
const PREFIX_ROLE_CUES: Array<["consignor" | "consignee", string]> = [
  ["consignor", "consignor\\s*[:=]?"], ["consignee", "consignee\\s*[:=]?"],
  ["consignor", "sent\\s+by"], ["consignor", "dispatched\\s+by"], ["consignee", "received\\s+by"],
  ["consignee", `(?:${EN_MOVE_VERB})\\s+(?:out\\s+)?to`], ["consignor", `(?:${EN_MOVE_VERB}|received)\\s+from`],
];
const SEND_VERB = "bheje|bheja|bheji|bhejte|dispatch\\s+(?:kiye|kiya|ki|hue|hua)|भेजे|भेजा|भेजी|भेजीं";
// Movement verbs that give a postposition its direction without a send/receive verb ("X se ... gaye", "X ko ... gaye").
const MOVE_VERB = "gaye|gaya|gayi|gayin|gai|gaye\\s+hain|nikle|nikla|nikli|aaye|aaya|aayi|load\\s+(?:hue|hua|kiye|kiya)|गए|गये|गया|गई|गयीं|निकले|निकला|आए|आये|आया|आई";
const RECEIVE_VERB = "receive\\s+(?:kiye|kiya|ki|hue|hua)|mile|mila|mili|मिले|मिला|मिली|मिलीं|प्राप्त\\s+(?:किए|किया|की|हुए)";
const POSTPOSITION_ROLE_CUES: Array<[string, string]> = [["ne|ने", "agent"], ["ko|को", "recipient"], ["se|से", "source"]];
export function findRoleCues(input: string): RoleCue[] {
  const source = input.normalize("NFC");
  const cues: RoleCue[] = [];
  for (const [role, pattern] of PREFIX_ROLE_CUES)
    for (const m of source.matchAll(new RegExp(`${UB}(?:${pattern})(?=\\s|$)`, "giu"))) cues.push({ role, kind: "prefix", cueStart: m.index!, cueEnd: m.index! + m[0].length, cue: m[0] });
  const send = new RegExp(`${UB}(?:${SEND_VERB})${UE}`, "iu"), receive = new RegExp(`${UB}(?:${RECEIVE_VERB})${UE}`, "iu");
  const move = new RegExp(`${UB}(?:${MOVE_VERB})${UE}`, "iu");
  // A postposition that belongs to a date ("1 aug se", "2026-09-01 se") is temporal evidence, never a party role.
  const dates = findDateSpans(source);
  const temporal = (start: number) => dates.some((d) => (d.start <= start && start < d.end) || /^\s*$/u.test(source.slice(d.end, start)) && d.end <= start);
  for (const [marker, kind] of POSTPOSITION_ROLE_CUES) {
    for (const m of source.matchAll(new RegExp(`${UB}(?:${marker})${UE}`, "giu"))) {
      // The verb must follow the marker in the same clause (no sentence break between them).
      const rest = source.slice(m.index! + m[0].length).split(/[.?!;\n]/u)[0];
      const s = send.test(rest), r = receive.test(rest), mv = move.test(rest);
      if (kind === "source") {
        // "X se ... bheje/gaye/aaye/mile": X is the source of the movement.
        if ((s || r || mv) && !temporal(m.index!)) cues.push({ role: "consignor", kind: "postposition", cueStart: m.index!, cueEnd: m.index! + m[0].length, cue: m[0] });
        continue;
      }
      if (kind === "agent") {
        if (s && !r) cues.push({ role: "consignor", kind: "postposition", cueStart: m.index!, cueEnd: m.index! + m[0].length, cue: m[0] });
        else if (r && !s) cues.push({ role: "consignee", kind: "postposition", cueStart: m.index!, cueEnd: m.index! + m[0].length, cue: m[0] });
        else if (r && s) { cues.push({ role: "consignor", kind: "postposition", cueStart: m.index!, cueEnd: m.index! + m[0].length, cue: m[0] }); cues.push({ role: "consignee", kind: "postposition", cueStart: m.index!, cueEnd: m.index! + m[0].length, cue: m[0] }); }
      } else if (r || s || mv) {
        // "X ko ... mile" (received) and "X ko ... bheje" (sent to X): X is the destination.
        cues.push({ role: "consignee", kind: "postposition", cueStart: m.index!, cueEnd: m.index! + m[0].length, cue: m[0] });
      }
    }
  }
  // Station-route wording ("Nagpur se Raipur", "from Nagpur to Raipur") names stations, not parties: a cue inside
  // or directly introducing an accepted route span is not a party-role cue.
  const routes = resolveSourceSpans(findSourceSpans(source)).accepted.filter((sp) => sp.kind === "route" || sp.kind === "station_route");
  const inRoute = (c: RoleCue) => routes.some((r) => (c.kind === "postposition" && r.start <= c.cueStart && c.cueStart < r.end)
    || (c.kind === "prefix" && c.cueEnd <= r.start && /^\s*$/u.test(source.slice(c.cueEnd, r.start))));
  // "from X to Y" is route wording: a from-cue counts only when no "to" follows in the same clause.
  const fromRoute = (c: RoleCue) => /\sfrom$/iu.test(c.cue) && /(?<![\p{L}\p{M}\p{N}_])to(?![\p{L}\p{M}\p{N}_])/iu.test(source.slice(c.cueEnd).split(/[.?!;\n]/u)[0]);
  return cues.filter((c) => !inRoute(c) && !fromRoute(c)).sort((a, b) => a.cueStart - b.cueStart);
}
// Words that may legitimately surround a complete party name. A party span whose
// neighbouring word is not one of these, not a role cue and not a date span is
// treated as a partial name (fail closed: the caller clarifies).
export const PARTY_NAME_BOUNDARY_WORDS = new Set([
  "ke", "ka", "ki", "के", "का", "की", "ne", "ने", "ko", "को", "se", "से", "mein", "में", "me", "in", "on", "for", "from", "to", "of", "by",
  "were", "was", "is", "are", "had", "has", "have", "this", "last", "pichle", "pichhle", "पिछले", "इस", "the", "lrs", "lr", "kitne", "kitni", "kitna",
  "कितने", "कितनी", "कितना", "how", "count", "show", "list", "dikhao", "please", "bane", "bana", "created", "today", "yesterday", "aaj", "आज",
  "sent", "received", "dispatched", "liye", "kal", "कल",
  "delivered", "shipped", "supplied", "went", "gone", "came", "loaded", "out",
  // temporal neighbours: a name ends where a (possibly unsupported) period begins
  "next", "between", "during", "till", "until", "upto", "since", "tomorrow", "within",
  // comparison prepositions ("X vs Y", "X बनाम Y") separate names
  "vs", "versus", "बनाम",
]);
