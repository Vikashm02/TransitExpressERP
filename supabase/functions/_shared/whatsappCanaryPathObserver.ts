// Diagnostic only: called after existing authentication. Never returns authority
// or data to routing. No imports or payload mutations; output contains paths only.
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Obj : undefined;
const allowed = new Set(["id", "from", "type", "timestamp", "interactive", "list_reply", "button_reply", "postbackText", "postback_text", "payload", "context", "metadata", "text", "body", "title", "description", "reply", "button", "value", "data", "message", "referral", "gsId", "gs_id"]);
const opaque = (v: string) => /^prc_[0-9a-f]{32}$/.test(v);
export function observeOpaquePaths(payload: Obj, env: (key: string) => string | undefined): void {
  try {
    if (env("WHATSAPP_CANARY_PATH_OBSERVER_ENABLED") !== "true") return;
    const expiry = env("WHATSAPP_CANARY_PATH_OBSERVER_EXPIRES_AT");
    if (!expiry || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(expiry)) return;
    const deadline = Date.parse(expiry), start = Date.now();
    const live = () => { const now = Date.now(); return Number.isFinite(now) && now >= start && now < deadline && deadline - now <= 300000; };
    if (!Number.isFinite(start) || !Number.isFinite(deadline) || !live()) return;
    const handset = env("WHATSAPP_CANARY_HANDSET"), configured = env("WHATSAPP_CANARY_CHOICE_IDS");
    if (!handset || !/^\+?[1-9][0-9]{7,14}$/.test(handset) || !configured) return;
    const ids = configured.split(",");
    if (ids.length !== 3 || new Set(ids).size !== 3 || !ids.every(opaque)) return;
    if (payload.object !== "whatsapp_business_account" || !Array.isArray(payload.entry)) return;
    const summaries: Array<{ result: string; paths: string[]; complete: boolean }> = [];
    let discovery = 0, discoveryTruncated = false;
    outer: for (const entry of payload.entry) {
      if (++discovery > 64 || !live()) { discoveryTruncated = true; break; }
      const changes = obj(entry)?.changes;
      if (!Array.isArray(changes)) continue;
      for (const change of changes) {
        if (++discovery > 64 || !live()) { discoveryTruncated = true; break outer; }
        const c = obj(change), value = obj(c?.value);
        if (c?.field !== "messages" || value?.messaging_product !== "whatsapp" || !Array.isArray(value.messages)) continue;
        for (const raw of value.messages) {
          if (++discovery > 64 || !live()) { discoveryTruncated = true; break outer; }
          const m = obj(raw);
          // Exact equality: no normalization, alternate sender fields or scanning
          // of other senders' properties. from is the only field read before gate.
          if (!m || !Object.hasOwn(m, "from") || m.from !== handset) continue;
          if (summaries.length === 3) { discoveryTruncated = true; break outer; }
          let nodes = 0, truncated = false;
          const paths = new Set<string>();
          const visit = (v: unknown, path: string, depth: number): void => {
            if (!live() || ++nodes > 256 || depth > 6) { truncated = true; return; }
            if (typeof v === "string") {
              if (ids.includes(v)) {
                if (!paths.has(path) && paths.size === 8) { truncated = true; return; }
                paths.add(path);
              }
              return;
            }
            if (v === null || typeof v !== "object") return;
            // Iterate incrementally; do not materialize unbounded Object.keys.
            for (const key in v) {
              if (!Object.hasOwn(v, key)) continue;
              if (nodes >= 256 || paths.size >= 8 || !live()) { truncated = true; break; }
              const segment = Array.isArray(v) ? "[*]" : "." + (allowed.has(key) ? key : "OTHER");
              visit((v as Obj)[key], path + segment, depth + 1);
            }
          };
          visit(m, "$", 0);
          summaries.push({ result: paths.size ? "exact_found" : truncated ? "truncated_inconclusive" : "not_found_complete", paths: [...paths], complete: !truncated });
        }
      }
    }
    // One bounded record, only if at least one exact-handset message was inspected.
    // Recheck expiry independently at emission, even if transport is disabled.
    if (summaries.length && live()) {
      console.info("[WhatsApp canary path observer] " + JSON.stringify({ build: "path-observer-local-1", discovery_truncated: discoveryTruncated, messages: summaries }));
    }
  } catch { /* Never expose errors or affect production routing. */ }
}
