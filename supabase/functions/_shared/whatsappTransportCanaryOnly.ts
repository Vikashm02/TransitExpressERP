// Isolated transport-only addition to deployed v70. No ERP/model/send imports.
// OFF returns the original payload, before reading canary data or the clock.
// No durable deduplication is claimed: repeated authenticated deliveries may log
// repeated boolean matches. No headers, phones, message IDs or selectors are logged.
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Obj : undefined;
const roles = ["consignor", "consignee", "billing_party"] as const;
const opaque = /^prc_[0-9a-f]{32}$/;
export function filterCanaryReplies(payload: Obj, env: (key: string) => string | undefined) {
  const unchanged = { payload, allMatched: false };
  if (env("WHATSAPP_TRANSPORT_CANARY_ENABLED") !== "true") return unchanged;
  const handset = env("WHATSAPP_CANARY_HANDSET");
  const configured = env("WHATSAPP_CANARY_CHOICE_IDS");
  const expires = env("WHATSAPP_CANARY_EXPIRES_AT");
  if (!handset || !/^\+?[1-9][0-9]{7,14}$/.test(handset) || !configured || !expires
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(expires)) return unchanged;
  const ids = configured.split(",");
  if (ids.length !== 3 || new Set(ids).size !== 3 || !ids.every(id => opaque.test(id))) return unchanged;
  const now = Date.now(), deadline = Date.parse(expires);
  if (!Number.isFinite(deadline) || now >= deadline || deadline - now > 300000) return unchanged;
  if (payload.object !== "whatsapp_business_account" || !Array.isArray(payload.entry)) return unchanged;
  let matches = 0, remaining = 0;
  const entries = payload.entry.map(entry => {
    const e = obj(entry);
    if (!e || !Array.isArray(e.changes)) return entry;
    return { ...e, changes: e.changes.map(change => {
      const c = obj(change), value = obj(c?.value);
      if (!c || c.field !== "messages" || !value || value.messaging_product !== "whatsapp" || !Array.isArray(value.messages)) return change;
      const messages = value.messages.filter(raw => {
        const m = obj(raw), interactive = obj(m?.interactive);
        const kind = interactive?.type;
        const other = kind === "list_reply" ? "button_reply" : "list_reply";
        const selected = kind === "list_reply" || kind === "button_reply" ? obj(interactive?.[kind]) : undefined;
        const choice = selected?.id;
        const exact = m?.type === "interactive" && m.text === undefined && m.button === undefined
          && typeof m.id === "string" && m.id.length > 0 && m.id.length <= 512
          && typeof m.from === "string" && /^\+?[1-9][0-9]{7,14}$/.test(m.from)
          && m.from.replace(/^\+/, "") === handset.replace(/^\+/, "")
          && interactive && !Object.hasOwn(interactive, other)
          && Object.keys(interactive).every(k => ["type", "list_reply", "button_reply"].includes(k))
          && selected && Object.keys(selected).every(k => (kind === "list_reply" ? ["id", "title", "description"] : ["id", "title"]).includes(k))
          && (selected.title === undefined || typeof selected.title === "string")
          && (selected.description === undefined || typeof selected.description === "string")
          && typeof choice === "string" && opaque.test(choice);
        const index = exact ? ids.indexOf(choice as string) : -1;
        if (index >= 0) {
          matches++;
          console.info(`[WhatsApp transport canary] equality=true role=${roles[index]}`);
          return false;
        }
        remaining++; return true;
      });
      return { ...c, value: { ...value, messages } };
    }) };
  });
  return { payload: matches ? { ...payload, entry: entries } : payload, allMatched: matches > 0 && remaining === 0 };
}
