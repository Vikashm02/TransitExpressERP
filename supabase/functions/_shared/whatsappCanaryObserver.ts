// Observational only. No imports, routing decisions, payload mutation or I/O
// except bounded fixed-schema diagnostics. Unknown values never become log text.
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Obj : undefined;
const phone = (v: unknown): v is string => typeof v === "string" && /^\+?[1-9][0-9]{7,14}$/.test(v);
const opaque = (v: unknown): v is string => typeof v === "string" && /^prc_[0-9a-f]{32}$/.test(v);
const iso = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v);
const category = (v: unknown, allowed: string[]) => typeof v === "string" && allowed.includes(v) ? v : "OTHER";
const type = (v: unknown) => v === undefined ? "missing" : v === null ? "null" : Array.isArray(v) ? "array" : typeof v === "object" ? "object" : typeof v === "string" ? "string" : "OTHER";
const shape = (v: unknown) => Array.isArray(v) ? "array" : type(v);
const inactive = { boundary(_s: string, _m: boolean, _g: boolean) {}, inspect(_p: unknown) {}, match(_s: string) {}, finish() {} };
export function createObserver(method: string, env: (key: string) => string | undefined) {
  try {
    if (method !== "POST" || env("WHATSAPP_CANARY_OBSERVER_ENABLED") !== "true") return inactive;
    const expiry = env("WHATSAPP_CANARY_OBSERVER_EXPIRES_AT");
    const deadline = iso(expiry) ? Date.parse(expiry) : NaN;
    const start = Date.now();
    if (!Number.isFinite(start) || !Number.isFinite(deadline) || start >= deadline || deadline - start > 300000) return inactive;
    let records = 0, matched = "not_reached";
    // Recheck absolute expiry on EVERY operation, independently of transport flag.
    const active = () => { const now = Date.now(); return Number.isFinite(now) && now >= start && now < deadline && deadline - now <= 300000; };
    const emit = (stage: string, fields: Obj) => {
      try {
        if (!active() || records >= 4) return;
        records++;
        console.info("[WhatsApp canary observer] " + JSON.stringify({ build: "observer-v98-local-1", stage, ...fields }));
      } catch { /* Observation cannot alter request handling. */ }
    };
    const safe = (fn: () => void) => { try { if (active()) fn(); } catch { /* No raw exceptions. */ } };
    emit("received", {});
    return {
      boundary(status: string, meta: boolean, gupshup: boolean) {
        safe(() => emit("boundary", { status: category(status, ["misconfigured", "authenticated", "rejected"]), meta, gupshup }));
      },
      inspect(payload: unknown) {
        safe(() => {
          const p = obj(payload);
          const handset = env("WHATSAPP_CANARY_HANDSET"), rawIds = env("WHATSAPP_CANARY_CHOICE_IDS"), expires = env("WHATSAPP_CANARY_EXPIRES_AT");
          const ids = rawIds?.split(",") ?? [];
          const idsValid = ids.length === 3 && new Set(ids).size === 3 && ids.every(opaque);
          const time = iso(expires) ? Date.parse(expires) : NaN, now = Date.now();
          const entries = Array.isArray(p?.entry) ? p.entry : [];
          const messages: Obj[] = [];
          let scanned = 0, truncated = false, changesShape = "missing", messagesShape = "missing";
          let fieldMatches = false, productMatches = false, statuses = false;
          // Bounded observer work. This traversal never supplies data to routing.
          outer: for (const entry of entries) {
            if (++scanned > 32) { truncated = true; break; }
            const changes = obj(entry)?.changes; changesShape = shape(changes);
            if (!Array.isArray(changes)) continue;
            for (const change of changes) {
              if (++scanned > 32) { truncated = true; break outer; }
              const c = obj(change), value = obj(c?.value);
              fieldMatches ||= c?.field === "messages";
              productMatches ||= value?.messaging_product === "whatsapp";
              statuses ||= Array.isArray(value?.statuses) && value.statuses.length > 0;
              messagesShape = shape(value?.messages);
              if (!Array.isArray(value?.messages)) continue;
              for (const raw of value.messages) {
                if (++scanned > 32 || messages.length === 3) { truncated = true; break outer; }
                const m = obj(raw), i = obj(m?.interactive);
                const kind = category(i?.type, ["list_reply", "button_reply"]);
                const selected = kind === "OTHER" ? undefined : obj(i?.[kind]);
                const choice = selected?.id;
                const other = kind === "list_reply" ? "button_reply" : "list_reply";
                const allowed = kind === "list_reply" ? ["id", "title", "description"] : ["id", "title"];
                messages.push({
                  message: category(m?.type, ["text", "interactive", "button", "image", "audio", "video", "document", "sticker", "location", "contacts", "reaction", "unsupported"]),
                  interactive: kind,
                  sender_format: phone(m?.from),
                  handset_equal: phone(m?.from) && phone(handset) ? m.from.replace(/^\+/, "") === handset.replace(/^\+/, "") : false,
                  message_id_type: type(m?.id), message_id_bounded: typeof m?.id === "string" && m.id.length > 0 && m.id.length <= 512,
                  conflicting: m?.text !== undefined || m?.button !== undefined || Boolean(i && Object.hasOwn(i, other)),
                  interactive_extra_keys: Boolean(i && Object.keys(i).some(k => !["type", "list_reply", "button_reply"].includes(k))),
                  selected_extra_keys: Boolean(selected && Object.keys(selected).some(k => !allowed.includes(k))),
                  title_type: type(selected?.title), description_type: type(selected?.description),
                  selected_id_type: type(choice), selected_id_format: opaque(choice),
                  configured_id_equal: idsValid && typeof choice === "string" && ids.includes(choice),
                  consignee_equal: idsValid && typeof choice === "string" && ids[1] === choice,
                });
              }
            }
          }
          emit("structure", {
            json: p ? "object" : "invalid_or_nonobject",
            transport_enabled: env("WHATSAPP_TRANSPORT_CANARY_ENABLED") === "true",
            handset_present: handset !== undefined, handset_format: phone(handset),
            ids_present: rawIds !== undefined, ids_format: idsValid,
            expiry_present: expires !== undefined, expiry_format: iso(expires), clock_valid: Number.isFinite(now),
            transport_expiry: !Number.isFinite(time) ? "invalid" : now >= time ? "expired" : time - now > 300000 ? "too_far" : "valid",
            root: p?.object === "whatsapp_business_account" ? "meta" : "OTHER",
            entry_shape: shape(p?.entry), changes_shape: changesShape, messages_shape: messagesShape,
            field_matches: fieldMatches, product_matches: productMatches, statuses_present: statuses,
            message_count: truncated ? "capped" : messages.length === 0 ? "zero" : messages.length === 1 ? "one" : "two_or_three",
            truncated,
            legacy_top: Boolean(p && p.type !== undefined && obj(p.payload)),
            legacy_nested: Boolean(obj(p?.payload)?.type !== undefined),
            messages,
          });
        });
      },
      match(status: string) { safe(() => { matched = category(status, ["all_matched", "partial", "unmatched"]); }); },
      finish() { safe(() => emit("complete", { matcher: matched })); },
    };
  } catch { return inactive; }
}
