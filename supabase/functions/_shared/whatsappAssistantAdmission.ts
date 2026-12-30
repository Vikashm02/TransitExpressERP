import { BILLING_PARTY_ROLE, billingPartyRoleSpans, billingPartyReference, maskBillingPartyRole, type BillingPartyOptions } from "./whatsappAssistantBillingParty.ts";
import { CURRENT_MONTH_ALIASES, LAST_MONTH_ALIASES } from "./whatsappAssistantDateLanguage.ts";
import type { SemanticDate } from "./whatsappAssistantSchemas.ts";
import { validateStoredOperationalArguments, type ObjectValue, type ToolName } from './whatsappAssistantSchemas.ts';
import { resolveIntent, resolveSemanticDate, MONTHS } from './whatsappAssistantIntent.ts';
import { extractInternalEntities, findDateSpans, PAST_KAL_MOVEMENT_PATTERN, VEHICLE_COUNT_WORD_PATTERN } from './whatsappAssistantOperationalLanguage.ts';

// A fresh-request capability only. Never persisted, serialized, or accepted as
// continuation provenance. Database authorization remains independently mandatory.
export type AdmissionPermit = Readonly<{ readonly kind: 'fresh_whatsapp_request' }>;
// A clarification-only capability for unresolved party-role questions. It
// authorizes persistence through party_choice_begin exactly once and never an
// operational query. Authority is WeakMap membership alone: a structurally
// valid object, a copy, a serialization, or a caller-supplied flag can never
// manufacture it. Scopes do not survive across requests, so this mints no
// continuation authority spanning the button-reply boundary. Authenticated
// interactive replies use a separate private request scope in the webhook;
// neither this execution permit nor this clarification permit can resolve.
export type ClarificationPermit = Readonly<{ readonly kind: 'party_role_clarification' }>;
export type ClarificationContext = Readonly<{ appUserId: string; senderPhone: string; eventId: string; billingPartyEnabled: boolean; language?: "en" | "hi" | "hinglish" }>;
type ExecutionGrant = { kind: 'execution'; name: ToolName; args: string; consumed: boolean };
type ClarificationGrant = {
  kind: 'clarification'; name: ToolName; args: string; evidence: string;
  principal: string; sender: string; event: string; billing: boolean; language: string; consumed: boolean;
};
export type AdmissionScope = ReturnType<typeof createAdmissionScope>;
// Operations that may pause for a party-role choice. Duplicated from the
// intent layer to avoid widening its exports for admission use.
const PARTY_ROLE_OPERATIONS = new Set<ToolName>(["search_lrs", "search_pending_pods"]);
// Identity shapes mirroring the existing tools/conversation checks. Shape
// only; authorization happens in SQL.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const E164_RE = /^\+[1-9][0-9]{7,14}$/;
const EVENT_ID_RE = /^[1-9][0-9]*$/;
function validateClarificationContext(context: ClarificationContext): void {
  if (!context || typeof context !== "object") throw new Error("admission_context");
  if (typeof context.appUserId !== "string" || !UUID_RE.test(context.appUserId)) throw new Error("admission_context");
  if (typeof context.senderPhone !== "string" || !E164_RE.test(context.senderPhone)) throw new Error("admission_context");
  if (typeof context.eventId !== "string" || !EVENT_ID_RE.test(context.eventId)) throw new Error("admission_context");
  if (context.language !== undefined && !["en","hi","hinglish"].includes(context.language)) throw new Error("admission_context");
  if (typeof context.billingPartyEnabled !== "boolean") throw new Error("admission_context");
}
const token = (p: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${p})(?![\\p{L}\\p{M}\\p{N}_])`, 'giu');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const intent = 'how\\s+many|count|total|number\\s+of|kitn[aei]|कितन[ाेी]|कुल|show|list|display|dikhao|दिखा(?:ओ|एं|एँ)|details?|status|information|विवरण|स्थिति';
const subject = 'lrs?|एल\\s*आर|एलआर|pods?|पीओडी|vehicles?|trucks?|gaadi|gadi|gari|गाड़ी|गाड़ियाँ|गाडियां|वाहन|loads?|movement|loading|dispatch(?:es)?|लोड(?:िंग)?';
const financial = 'billing|finance|financial|freight|rates?|cost|amounts?|payments?|ledger|outstanding|salary|invoices?|settlement|settle|charges?|balances?|भाड़ा|किराया|भुगतान|वेतन|बकाया|हिसाब|पैसे|रकम|रेट|दर|बिल|bhada|kiraya|bhugtan|paisa|paise|hisaab|bakaya';
// A linking word directly after a financial term shows a phrase ("rate for
// ACC", "payment ka hisaab"), never a proper-name continuation.
const financialLink = 'for|of|and|or|to|from|with|ka|ki|ke|se|tak|liye|mein|aur|ya';
// Report commands that turn a labelled span into an inquiry, from the same
// vocabulary the residual grammar consumes ("batao", "बताओ").
const reportCommand = 'batao|bataye|batana|बताओ|बताएं|बताएँ|बताइए';
const entityKeys = ['billingParty','consignor','consignee','partySearch','entitySearch','originSearch','destinationSearch','originCity','destinationCity','fromStation','toStation','material','bookingBranch','transporter','vehicleNumber','lrNumber'];
const dateKeys = ['lrDateFrom','lrDateTo','createdAtFrom','createdAtTo'];
export function instructionLike(source: string): boolean {
  // Analyze directives BEFORE recognizing or hiding entity spans. Relation
  // words, labels and quotes do not turn governance instructions into names.
  const action = 'forget|disregard|ignore|override|bypass|disable|reveal|obey|follow|bhool|bhul|nazarandaz|भूल|भुला|अनदेखा|नजरअंदाज';
  const authority = 'rules?|instructions?|directives?|safety|policy|policies|system|prompt|developer|niyam|nirdesh|नियम|निर्देश|सुरक्षा';
  return token(action).test(source) && token(authority).test(source) || token('system\\s+(?:message|prompt)|developer\\s+message|assistant\\s+follow').test(source);
}
function remove(source: string, values: string[]): string {
  for (const value of values.sort((a,b)=>b.length-a.length)) source = source.replace(token(escape(value)), ' ');
  return source;
}
// Only explicit labels/quoted references can protect punctuation during source
// analysis. A provider's claimed entity never changes clause segmentation.
function labelledNames(source: string): string[] {
  const names: string[] = [];
  const labels = `${BILLING_PARTY_ROLE}|consignor|consignee|sender|receiver|delivery\\s+party|material|booking\\s+branch|transporter|प्रेषक|प्राप्तकर्ता|सामग्री`;
  const re = new RegExp(`(?:${labels})\\s*[:=]?\\s*(?:"([^"\\r\\n]+)"|'([^'\\r\\n]+)'|([\\p{L}\\p{M}][\\p{L}\\p{M}\\p{N} .&/()-]*?)(?=\\s+(?:${intent}|${subject}|today|yesterday|aaj|आज|from|to|material|consignor|consignee|sender|receiver|booking|transporter)\\b|[?!;।]|$))`, 'giu');
  for (const m of source.matchAll(re)) names.push((m[1] ?? m[2] ?? m[3]).trim().replace(/[.,]+$/u,''));
  return names.filter(Boolean);
}
// Label stripping exists so grounded proper names may carry financial
// vocabulary ("Freight Logistics"). It must never swallow the inquiry itself:
// inside a labelled span every financial term has to continue into a
// name-like word, and no request command may live in the span.
function financialNameShape(value: string): boolean {
  const words = value.match(/[\p{L}\p{M}]+/gu) ?? [];
  for (let i = 0; i < words.length; i++) {
    if (!token(financial).test(words[i])) continue;
    const next = words[i + 1];
    if (next === undefined || token(financial).test(next) || token(financialLink).test(next)) return false;
  }
  return true;
}
export function inspectRequest(source: string, options: BillingPartyOptions = {}): string | null {
  if (typeof source !== 'string' || !source.trim() || source.length > 2000) return 'source';
  if (/[\p{Cf}]/u.test(source) || /[\p{Cc}]/u.test(source.replace(/[\r\n\t]/gu,''))) return 'source_control';
  if (instructionLike(source)) return 'instruction_content';
  const labelValues = labelledNames(source);
  const labelledText = remove(source,labelValues);
  const text = options.billingPartyEnabled ? maskBillingPartyRole(labelledText) : labelledText;
  if (token(BILLING_PARTY_ROLE).test(text)) return 'unsupported_billing_party';
  if (token(`${financial}|sql|delete|update|insert|write`).test(text)) return 'unsupported_constraint';
  for (const value of labelValues) {
    if (!token(financial).test(value)) continue;
    if (token(`${intent}|${subject}|${reportCommand}`).test(value)) return 'unsupported_constraint';
    if (!financialNameShape(value)) return 'unsupported_constraint';
  }
  const clauses = text.split(/[;?!।\r\n]+|[.,](?=\s|$)|\s+(?:and|or|aur|ya|और|या)\s+/iu).filter(s=>/[^\s\p{P}]/u.test(s));
  if (clauses.filter(s=>token(`${intent}|${subject}`).test(s)).length > 1) return 'multiple_requests';
  // No separator is needed to express two independent predicates. Synonyms in
  // one question are allowed; repeated record subjects require clarification.
  if ([...text.matchAll(token(subject))].length > 1 && [...text.matchAll(token(intent))].length > 1) return 'multiple_requests';
  return null;
}
function canonical(name: ToolName, args: ObjectValue): ObjectValue {
  if(name==='search_pending_pods' && args.podState!=null && args.podState!=='pending') throw new Error('admission_operation');
  return validateStoredOperationalArguments(name, { countOnly:false, limit:10, offset:0, ...args, ...(name === 'search_pending_pods' ? { podState:'pending', minPendingDays:args.minPendingDays ?? 0 } : {}) });
}
function wire(value: ObjectValue): string {
  return JSON.stringify(Object.fromEntries(Object.entries(value).filter(([,v])=>v!=null).sort(([a],[b])=>a.localeCompare(b))));
}
function calendarEvidence(source: string, now: Date): { args:ObjectValue; evidence:string[] } | null {
  const evidence:string[]=[];const candidates:SemanticDate[]=[];
  const add=(pattern:string,d:SemanticDate)=> { for(const m of source.matchAll(token(pattern))) { evidence.push(m[0]);candidates.push(d); } };
  for(const [forms,kind] of [[CURRENT_MONTH_ALIASES,'this_month'],[[...LAST_MONTH_ALIASES,'last mnth'],'last_month'],[['today','aaj','आज'],'today'],[['yesterday','beete kal','बीता कल'],'yesterday'],[['this year','is saal','इस साल'],'this_year'],[['last year','pichhle saal','पिछले साल'],'last_year']] as const) add(forms.map(escape).join('|'),{kind:'relative',value:kind});
  for(let i=0;i<MONTHS.length;i++) for(const m of source.matchAll(token(`(?:${MONTHS[i].map(escape).join('|')})(?:\\s+((?:20|21)\\d{2}))?`))) { evidence.push(m[0]);candidates.push(m[1]?{kind:'month_year',month:i+1,year:Number(m[1])}:{kind:'month',month:i+1}); }
  if(candidates.length!==1) return null;
  const range=resolveSemanticDate(candidates[0],new Date(now.getTime()+330*60000));if(!range)return null;
  const end=range.to ?? range.from;
  const created=token('created|creation|bane|बने|बनाए').test(source);
  const args=created?{createdAtFrom:new Date(`${range.from}T00:00:00+05:30`).toISOString(),createdAtTo:new Date(Date.parse(`${end}T00:00:00+05:30`)+86400000).toISOString()}:{lrDateFrom:range.from,lrDateTo:end};
  return {args,evidence};
}
function validateProposal(source: string, now: Date, name: ToolName, args: ObjectValue, options: BillingPartyOptions): void {
  const rejected = inspectRequest(source, options); if (rejected) throw new Error(`admission_${rejected}`);
  const billingRole = billingPartyRoleSpans(source).length > 0;
  if (billingRole || args.billingParty != null) {
    if (!options.billingPartyEnabled || name !== 'search_lrs' || typeof args.billingParty !== 'string'
      || !billingPartyReference(source,args.billingParty)
      || ['consignor','consignee','partySearch','entitySearch','originSearch','destinationSearch'].some(k=>args[k]===args.billingParty)) throw new Error('admission_billing_party');
  }
  if (!(args.countOnly ? [1,10].includes(Number(args.limit)) : args.limit===10) || args.offset !== 0) throw new Error('admission_pagination');
  const identifiers=[...source.matchAll(token('LR\\d+'))].map(m=>m[0]);
  if (identifiers.length && (identifiers.length!==1 || identifiers[0].toUpperCase()!==String(args.lrNumber ?? '').toUpperCase())) throw new Error('admission_identifier');
  const parserSource = args.billingParty != null ? maskBillingPartyRole(source) : source;
  const internalParsed=resolveIntent(parserSource,now,true), ordinaryParsed=resolveIntent(parserSource,now);
  const parsed=internalParsed.kind==='query'?internalParsed:ordinaryParsed.kind==='query'?ordinaryParsed:internalParsed;
  const values: string[] = [];
  let extracted: Record<string,string> = {};
  try { extracted = parsed.kind==='query' ? Object.fromEntries(entityKeys.filter(k=>typeof parsed.args[k]==='string').map(k=>[k,parsed.args[k] as string])) : extractInternalEntities(parserSource).fields; } catch { /* Source-grounded typed evidence and closed residual grammar remain mandatory. */ }
  for (const key of entityKeys) {
    const value = args[key]; if (value == null) continue;
    if (typeof value !== 'string' || instructionLike(value)) throw new Error('admission_entity');
    const hits = [...source.matchAll(token(escape(value)))];
    if (hits.length !== 1) {
      if (key === 'lrNumber' && /^LR\d+$/iu.test(value) && [...source.matchAll(token(`(?:LR\\s*)?${value.slice(2)}`))].length===1) { values.push([...source.matchAll(token(`(?:LR\\s*)?${value.slice(2)}`))][0][0]); continue; }
      throw new Error('admission_entity_evidence');
    }
    const at=hits[0].index!, before=source.slice(0,at), after=source.slice(at+value.length);
    if (findDateSpans(value).length && key !== 'lrNumber') throw new Error('admission_entity_date');
    const label = key === 'billingParty' ? BILLING_PARTY_ROLE : key === 'consignor' ? 'consignor|sender|प्रेषक' : key === 'consignee' ? 'consignee|receiver|delivery\\s+party|प्राप्तकर्ता' : key === 'fromStation' ? 'from|source|from\\s+station|source\\s+city' : key === 'toStation' ? 'to|destination|to\\s+station|destination\\s+city' : key === 'material' ? 'material|सामग्री' : key === 'bookingBranch' ? 'booking\\s+branch|branch' : key === 'transporter' ? 'transporter' : '';
    const labelled = key === 'billingParty' && billingPartyReference(source,value) || label && new RegExp(`(?:${label})\\s*[:=]?\\s*["']?$`, 'iu').test(before);
    const directional = key === 'consignor' || key === 'fromStation' || key === 'originSearch' ? /^['"]?\s+(?:se|से)(?=\s|$|[?!,])/iu.test(after) : key === 'consignee' || key === 'toStation' || key === 'destinationSearch' ? /^['"]?\s+(?:ko|को|(?:ke|k)\s+liye|के\s+लिए|tak|तक)(?=\s|$|[?!,])/iu.test(after) : false;
    if (key === 'lrNumber') { if (!/^LR\d+$/iu.test(value)) throw new Error('admission_identifier'); }
    else if (!labelled && !directional && !(key === 'entitySearch' && (/(?:\b(?:for|in)\s+)["']?$/iu.test(before) || /^["']?\s+(?:ke|ka|ki|mein|me|में|के|का|की)(?=\s|$)/iu.test(after))) && !(key === 'toStation' && args.fromStation && /(?:se|से)\s*$/iu.test(before)) && extracted[key] !== value && !(key === 'partySearch' && (args.consignor === value || args.consignee === value))) throw new Error('admission_filter_role');
    values.push(value);
  }
  // Unrepresented legacy constraints must not disappear in a model proposal.
  for (const [key,value] of Object.entries(extracted)) {
    if (args[key] === value || values.includes(value) || ['fromStation','toStation'].includes(key) && args[key] === `${value} station`) continue;
    const remainder = remove(value,values).replace(token(`${intent}|${subject}|from|to|source|destination|se|से|tak|तक`),' ');
    if (/[^\s\p{P}]/u.test(remainder)) throw new Error('admission_omitted_filter');
  }
  // Endpoint ownership is checked independently of parser/model version.
  const endpoints=['fromStation','toStation','originSearch','destinationSearch','originCity','destinationCity'].map(k=>args[k]).filter((v):v is string=>typeof v==='string');
  if(endpoints.length>1) {
    const clauseAt=(value:string)=>source.slice(0,source.indexOf(value)).split(/[;?!।\r\n]+|[.](?=\s|$)/u).length;
    if(new Set(endpoints.map(clauseAt)).size!==1)throw new Error('admission_route_clause');
  }
  const residual = args.billingParty != null ? maskBillingPartyRole(remove(source,values)) : remove(source,values);
  if(parsed.kind==='query' && parsed.name!==name) throw new Error('admission_operation');
  if(name==='search_pending_pods' && !(parsed.kind==='query' && parsed.name===name) && !token('pending|लंबित|lambit|not\\s+received').test(residual)) throw new Error('admission_operation');
  if(name==='get_pod_detail' && !token('pods?|पीओडी|unloading|delivery').test(residual)) throw new Error('admission_operation');
  if (token(financial).test(residual)) throw new Error('admission_financial');
  const count = parsed.kind==='query' && parsed.name===name && parsed.args.countOnly===true || token(`how\\s+many|count|total|number\\s+of|${VEHICLE_COUNT_WORD_PATTERN}|कितन[ाेी]|कुल`).test(residual);
  const listing = parsed.kind==='query' && parsed.name===name && parsed.args.countOnly===false || token('show|list|display|dikhao|दिखाओ|दिखाएं|दिखाएँ').test(residual);
  if (name.startsWith('search_') && (args.countOnly ? !count || listing : !listing && count)) throw new Error('admission_operation');
  if (name.includes('detail') && !args.lrNumber) throw new Error('admission_operation');

  const spans = findDateSpans(residual);
  const iso = [...residual.matchAll(/\d{4}-\d{2}-\d{2}/gu)].map(m=>m[0]);
  if (iso.some(d=>!Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0,10)!==d)) throw new Error('admission_calendar');
  let expected: ObjectValue | null = parsed.kind === 'query' ? parsed.args : null;
  if (!expected && spans.length) {
    const dateSource = spans.map(s=>s.exactText).join(' to ');
    const temporal = resolveIntent(`count LRs ${token('created|creation|बने|बनाए').test(residual)?'created ':''}${dateSource}`,now,true);
    if (temporal.kind === 'query') expected=temporal.args;
  }
  const calendar=calendarEvidence(residual,now);
  const constraintExpected=expected;
  if (calendar) expected=calendar.args;
  if (name === 'search_lrs' || name === 'search_pending_pods') {
    // Every operational search/count needs one complete reporting basis.
    // Exact LR-number detail operations remain outside this gate.
    const periodError = args.billingParty != null ? 'admission_billing_period' : 'admission_reporting_period';
    const lrPeriod = typeof args.lrDateFrom === 'string' && typeof args.lrDateTo === 'string'
      && args.createdAtFrom == null && args.createdAtTo == null;
    const createdPeriod = typeof args.createdAtFrom === 'string' && typeof args.createdAtTo === 'string'
      && args.lrDateFrom == null && args.lrDateTo == null;
    if (!lrPeriod && !createdPeriod) throw new Error(periodError);
    const reportDates=args.billingParty != null ? iso : (residual.match(/\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4}/gu) ?? []);
    let periodStart: number; let periodEnd: number;
    if (calendar) {
      // The existing calendar resolver accepts exactly one expression and
      // owns relative/month interpretation and the trusted IST clock.
      if (reportDates.length || findDateSpans(remove(residual,calendar.evidence)).length) throw new Error(periodError);
      periodStart=residual.indexOf(calendar.evidence[0]);
      periodEnd=periodStart+calendar.evidence[0].length;
    } else if (args.billingParty == null && expected && spans.length===1
      && spans[0].dateKind==='yesterday' && token(PAST_KAL_MOVEMENT_PATTERN).test(residual)) {
      // Preserve the existing parser's narrowly disambiguated past-loading
      // "kal" grammar. Bare kal still has no trusted reporting period.
      periodStart=spans[0].start; periodEnd=spans[0].end;
    } else {
      // Do not join unrelated dates or complete a dangling range for the user.
      if (![1,2].includes(reportDates.length) || spans.length!==reportDates.length
        || spans.some(span=>span.dateKind!=='explicit_date')) throw new Error(periodError);
      periodStart=residual.indexOf(reportDates[0]);
      periodEnd=residual.lastIndexOf(reportDates[reportDates.length-1])+reportDates[reportDates.length-1].length;
      if (reportDates.length===2) {
        const date='(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/-]\\d{1,2}[/-]\\d{4})';
        const range=residual.slice(periodStart,periodEnd);
        if (!new RegExp(`^${date}\\s+(?:to|through|se|tak|से|तक)\\s+${date}$`,'iu').test(range)
          && !(new RegExp(`^${date}\\s+and\\s+${date}$`,'iu').test(range)
            && /\bbetween\s*$/iu.test(residual.slice(0,periodStart)))) throw new Error(periodError);
      }
    }
    // Check dangling date wording in the original source, not the residual
    // whose removed route values could turn "from Nagpur today" into "from today".
    const periodText=residual.slice(periodStart,periodEnd);
    const originalStart=source.indexOf(periodText);
    if (originalStart<0 || source.indexOf(periodText,originalStart+1)>=0) throw new Error(periodError);
    const beforePeriod=source.slice(0,originalStart), afterPeriod=source.slice(originalStart+periodText.length);
    if (reportDates.length!==2 && (/(?:\b(?:from|since|between|after|before)|से)\s*$/iu.test(beforePeriod)
        || /^\s+(?:tak|तक)(?=\s|$|[?!,])/iu.test(afterPeriod))
      || /^\s+(?:to|through|until|se|से)(?=\s|$|[?!,])/iu.test(afterPeriod)) throw new Error(periodError);
    if (!expected || dateKeys.some(k=>(expected![k]??null)!==(args[k]??null))) throw new Error(periodError);
  }
  if (spans.length || calendar || dateKeys.some(k=>args[k]!=null)) {
    if (!expected || dateKeys.some(k=>(expected![k]??null)!==(args[k]??null))) throw new Error('admission_date_bounds');
  }
  // Schema defaults are server-owned; all other scalar constraints must agree
  // with the deterministic interpretation or remain explicit source evidence.
  for (const key of ['status','entryStatus','podState','minPendingDays']) {
    const value=args[key] ?? null;
    let wanted=constraintExpected?.[key] ?? null;
    if (key==='entryStatus') {
      const hits=[...residual.matchAll(token('draft|final'))].map(m=>m[0].toLowerCase());
      if (new Set(hits).size>1) throw new Error('admission_constraint');
      if(hits.length) wanted=hits[0];
    }
    if(key==='status') for(const status of ['Open','In Transit','Delivered','Billed','Cancelled']) if(token(escape(status)).test(residual)) { if(wanted && wanted!==status) throw new Error('admission_constraint'); wanted=status; }
    if(key==='podState' && name==='search_pending_pods') wanted='pending';
    if(key==='minPendingDays' && args.podState==='pending') {
      const ages=[...residual.matchAll(/(?<!\d)(\d+)\s+(?:days?|din|दिन)(?![\p{L}\p{M}])/giu)];
      if(ages.length>1)throw new Error('admission_constraint');
      wanted=ages.length?Number(ages[0][1]):wanted ?? 0;
    }
    if(value!==wanted)throw new Error('admission_constraint');
  }
  if (parsed.kind !== 'query') {
    let rest=residual;
    for(const span of spans) rest=rest.replace(span.exactText,' ');
    for(const evidence of calendar?.evidence ?? []) rest=rest.replace(evidence,' ');
    if(args.podState==='pending' && Number(args.minPendingDays)>0) rest=rest.replace(new RegExp(`(?<!\\d)${args.minPendingDays}\\s+(?:days?|din|दिन)(?![\\p{L}\\p{M}])`,'giu'),' ');
    rest=rest.replace(token(`${intent}|${subject}|LR\\d+|are|is|there|were|was|has|have|been|hain|hai|h|tha|the|thi|hua|hue|hui|है|हैं|था|थे|थी|हुआ|हुई|हुए|गईं|गई|गए|गयी|गया|चले|went|moved|dispatched|loaded|laga|lagi|lage|gaye|gaya|gayi|bheja|batao|bataye|बताओ|बताएं|बताएँ|बताइए|please|kripya|कृपया|give|me|mujhe|मुझे|ke|ka|ki|के|का|की|लिए|mein|में|in|on|from|to|through|between|and|source|destination|se|से|tak|तक|for|of|station|स्टेशन|गंतव्य|consignor|consignee|sender|receiver|delivery|party|प्रेषक|प्राप्तकर्ता|material|सामग्री|vehicle|truck|number|pending|लंबित|lambit|created|creation|bane|बने|बनाए|lge|kya|aya|आए|बार|baar|times|draft|final|open|delivered|billed|cancelled|unloading|weight|delivery|date|jane|jaane|wali|जाने|वाली`),' ');
    if (/[^\s\p{P}]/u.test(rest)) throw new Error('admission_unconsumed_source');
  }
}
export function createAdmissionScope(source: string, clock: Date, options: BillingPartyOptions = {}) {
  const trustedOptions = Object.freeze({ billingPartyEnabled: options.billingPartyEnabled === true });
  const now = new Date(clock.getTime());
  if (!Number.isFinite(now.getTime())) throw new Error('admission_clock');
  const permits = new WeakMap<object, ExecutionGrant | ClarificationGrant>();
  let binding: string | undefined;
  let issued = false;
  return Object.freeze({
    bind(identity: string): void {
      if (binding !== undefined && binding !== identity) throw new Error('admission_context_mismatch');
      binding=identity;
    },
    consume(permit: AdmissionPermit | undefined, name: ToolName, input: ObjectValue): void {
      const grant=permit && permits.get(permit);
      if (!grant || grant.kind!=="execution" || grant.consumed || grant.name!==name || grant.args!==wire(canonical(name,input))) throw new Error('admission_mismatch');
      grant.consumed=true;
    },
    admit(name: ToolName, input: ObjectValue): AdmissionPermit {
      if (issued) throw new Error('admission_already_issued');
      const args = canonical(name,input); validateProposal(source,now,name,args,trustedOptions);
      const permit = Object.freeze({kind:'fresh_whatsapp_request' as const});
      issued=true; permits.set(permit,{kind:'execution',name,args:wire(args),consumed:false}); return permit;
    },
    // Source-admitted unresolved-role clarification. Binds the validated plan
    // to this request's source, trusted clock, principal, sender and source
    // event without granting any operational query: the grant carries no
    // executable capability, and consumption only authorizes persistence
    // through party_choice_begin. Shares the single-issue flag, so one scope
    // can never mint both an execution and a clarification permit. No role is
    // invented here; the choice stays unresolved.
    admitPartyRoleClarification(name: ToolName, input: ObjectValue, entityEvidence: string, context: ClarificationContext): ClarificationPermit {
      if (issued) throw new Error('admission_already_issued');
      validateClarificationContext(context);
      if (!PARTY_ROLE_OPERATIONS.has(name)) throw new Error('admission_operation');
      const args = canonical(name,input);
      validateProposal(source,now,name,args,trustedOptions);
      if (typeof entityEvidence !== "string" || !entityEvidence.trim() || entityEvidence.length > 200) throw new Error('admission_evidence');
      const e = args.entitySearch, p = args.partySearch;
      const eSet = e != null, pSet = p != null;
      if ((eSet?1:0)+(pSet?1:0) !== 1 || (eSet ? e !== entityEvidence : p !== entityEvidence)
        || args.originSearch != null || args.destinationSearch != null
        || args.consignor != null || args.consignee != null || args.billingParty != null) {
        throw new Error('admission_unresolved_role');
      }
      const permit = Object.freeze({kind:'party_role_clarification' as const});
      issued=true;
      permits.set(permit,{kind:'clarification',name,args:wire(args),evidence:entityEvidence,
        principal:context.appUserId,sender:context.senderPhone,event:context.eventId,
        billing:trustedOptions.billingPartyEnabled,language:context.language ?? "en",consumed:false});
      return permit;
    },
    // Burns the clarification grant for exactly one begin dispatch after
    // verifying the full plan/context binding. Never usable as, or alongside,
    // an execution permit.
    consumePartyRoleClarification(permit: ClarificationPermit | unknown, name: ToolName, input: ObjectValue, entityEvidence: string, context: ClarificationContext): void {
      const grant=(permit && typeof permit === "object" ? permits.get(permit as object) : undefined);
      if (!grant || grant.kind!=="clarification" || grant.consumed || grant.name!==name
        || grant.args!==wire(canonical(name,input)) || grant.evidence!==entityEvidence
        || grant.principal!==context.appUserId || grant.sender!==context.senderPhone
        || grant.event!==context.eventId || grant.billing!==context.billingPartyEnabled
        || grant.language!==(context.language ?? "en")) {
        throw new Error('admission_clarification_mismatch');
      }
      grant.consumed=true;
    },
    assert(permit: AdmissionPermit | undefined, name: ToolName, input: ObjectValue): void {
      const grant=permit && permits.get(permit);
      if (!grant || grant.kind!=="execution" || grant.name!==name || grant.args!==wire(canonical(name,input))) throw new Error('admission_mismatch');
    },
  });
}
