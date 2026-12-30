// Private typed allowlist for future WhatsApp assistant orchestration.
// This module deliberately exports tool methods, never a service-role client
// or a generic RPC/table/query interface to an LLM-facing caller.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

import { validateOperationalArguments, validateStoredOperationalArguments, type ToolName, type ObjectValue } from "./whatsappAssistantSchemas.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const LR_STATUS = new Set(["Open", "In Transit", "Delivered", "Billed", "Cancelled"]);
const LR_ENTRY_STATUS = new Set(["final"]);

type JsonObject = Record<string, unknown>;
type SharedFilters = {
  lrDateFrom?: string;
  lrDateTo?: string;
  createdAtFrom?: string;
  createdAtTo?: string;
  consignor?: string;
  consignee?: string;
  vehicleNumber?: string;
  countOnly?: boolean;
  limit?: number;
  offset?: number;
};

export type WhatsappAssistantTools = ReturnType<typeof createWhatsappAssistantTools>;

export type WhatsappAssistantConversation = Readonly<{ senderPhone: string; eventId: string }>;
export type PartyRolePlanInput = Readonly<{ operation: ToolName; filters: ObjectValue; entityEvidence: string }>;

function semanticOperation(name: ToolName, input: ObjectValue): string {
  if (name === "search_lrs") return input.countOnly === true ? "lr_count" : "lr_list";
  if (name === "search_pending_pods") return input.countOnly === true ? "pending_pod_count" : "pending_pod_list";
  if (name === "get_lr_detail") return "lr_detail";
  return "pod_detail";
}
const VERIFIABLE_FIELDS = new Set(["consignor", "consignee", "partySearch", "bookingBranch", "fromStation", "toStation"]);
function sparseFilters(args: ObjectValue): ObjectValue {
  return Object.fromEntries(Object.entries(args).filter(([, value]) => value !== null && value !== undefined));
}

export function createWhatsappAssistantTools(admin: SupabaseClient, appUserId: string, conversation?: WhatsappAssistantConversation) {
  if (!UUID.test(appUserId)) throw new Error("Invalid resolved WhatsApp ERP identity.");
  if (conversation && (!/^\+[1-9][0-9]{7,14}$/.test(conversation.senderPhone) || !/^[1-9][0-9]*$/.test(conversation.eventId))) {
    throw new Error("Invalid trusted WhatsApp conversation identity.");
  }

  return Object.freeze({
    partyRoleBegin: async (plan: PartyRolePlanInput, signal?: AbortSignal): Promise<JsonObject> => {
      if (!conversation) return { status: "unavailable" };
      const args = validateStoredOperationalArguments(plan.operation, plan.filters);
      return invoke(admin, "whatsapp_internal_party_role_begin", {
        p_app_user_id: appUserId, p_sender_phone_e164: conversation.senderPhone,
        p_event_id: conversation.eventId, p_operation: semanticOperation(plan.operation, args),
        p_filters: sparseFilters(args), p_entity_evidence: requiredText(plan.entityEvidence, 200, "Entity evidence"),
      }, signal);
    },
    // r17 (SQL 133r): latest LR entered, top materials, and the "top companies" side question. One event-bound RPC.
    // r20 (SQL 134l): kind latest_place = the latest LR entered at one place; filters = { place, direction: from | to | null }.
    insightQuery: async (kind: "latest_lr" | "latest_place" | "rank_material" | "rank_party", filters: { lrDateFrom?: string; lrDateTo?: string } | { place: string; direction: "from" | "to" | null }, signal?: AbortSignal): Promise<JsonObject> => {
      if (!conversation) return { status: "unavailable" };
      if (!["latest_lr", "latest_place", "rank_material", "rank_party"].includes(kind)) throw new Error("Invalid insight kind");
      if (kind === "latest_place" && !("place" in filters && typeof filters.place === "string" && filters.place.trim().length >= 2 && filters.place.length <= 80
        && [null, "from", "to"].includes(filters.direction))) throw new Error("Invalid place query");
      return invoke(admin, "whatsapp_internal_insight_query", {
        p_app_user_id: appUserId, p_sender_phone_e164: conversation.senderPhone, p_event_id: conversation.eventId,
        p_kind: kind, p_filters: kind === "latest_lr" ? {} : filters,
      }, signal);
    },
    partyRoleContinue: async (selection: string, signal?: AbortSignal): Promise<JsonObject> => {
      if (!conversation) return { status: "no_pending" };
      return invoke(admin, "whatsapp_internal_party_role_continue", {
        p_app_user_id: appUserId, p_sender_phone_e164: conversation.senderPhone,
        p_event_id: conversation.eventId, p_selection: requiredText(selection, 200, "Role selection"),
      }, signal);
    },
    // One fixed INTERNAL RPC includes permission checks, entity resolution and
    // the answer query. No resolver retry, fallback or model-controlled identity.
    operationalQuery: async (name: ToolName, input: ObjectValue, signal?: AbortSignal, verifiedFields: readonly string[] = []): Promise<JsonObject> => {
      const args = validateOperationalArguments(name, input);
      if (!conversation) throw new Error("Trusted conversation identity is required for operational execution.");
      // r8: reference fields whose meaning the user's OWN words made explicit (computed by the runtime from the message,
      // never from model output). Only fields present in the validated arguments; omitted entirely when empty.
      const verified = [...new Set(verifiedFields)].filter((f) => VERIFIABLE_FIELDS.has(f) && typeof args[f] === "string").sort();
      return invoke(admin, "whatsapp_internal_event_bound_begin", {
          p_app_user_id: appUserId, p_sender_phone_e164: conversation.senderPhone,
          p_event_id: conversation.eventId, p_operation: name, p_filters: verified.length ? { ...args, verifiedFields: verified.join(",") } : args,
        }, signal);
    },
    continuePending: async (selection: string, signal?: AbortSignal): Promise<JsonObject> => {
      if (!conversation) return { status: "no_pending" };
      const safeSelection = requiredText(selection, 200, "Pending selection");
      return invoke(admin, "whatsapp_internal_operational_continue", {
        p_app_user_id: appUserId, p_sender_phone_e164: conversation.senderPhone,
        p_event_id: conversation.eventId, p_selection: safeSelection,
      }, signal);
    },
    searchLrs: async (input: SharedFilters & {
      lrNumber?: string;
      partySearch?: string;
      material?: string;
      status?: string;
      entryStatus?: string;
    }, signal?: AbortSignal): Promise<JsonObject> => {
      if (!conversation) throw new Error("Trusted conversation identity is required for operational execution.");
      return invokeResult(admin, "whatsapp_internal_event_bound_execute", { p_app_user_id: appUserId, p_sender_phone_e164: conversation.senderPhone, p_event_id: conversation.eventId, p_operation: semanticOperation("search_lrs", input as ObjectValue), p_filters: validateStoredOperationalArguments("search_lrs", input as ObjectValue) }, signal);
    },

    getLrDetail: async (lrNumber: string, signal?: AbortSignal): Promise<JsonObject> => {
      if (!conversation) throw new Error("Trusted conversation identity is required for operational execution.");
      return invokeResult(admin, "whatsapp_internal_event_bound_execute", { p_app_user_id: appUserId, p_sender_phone_e164: conversation.senderPhone, p_event_id: conversation.eventId, p_operation: "lr_detail", p_filters: validateStoredOperationalArguments("get_lr_detail", { lrNumber, countOnly: false, limit: 10, offset: 0 }), }, signal);
    },

    searchPendingPods: async (input: SharedFilters & { minPendingDays?: number }, signal?: AbortSignal): Promise<JsonObject> => {
      if (!conversation) throw new Error("Trusted conversation identity is required for operational execution.");
      return invokeResult(admin, "whatsapp_internal_event_bound_execute", { p_app_user_id: appUserId, p_sender_phone_e164: conversation.senderPhone, p_event_id: conversation.eventId, p_operation: semanticOperation("search_pending_pods", input as ObjectValue), p_filters: validateStoredOperationalArguments("search_pending_pods", input as ObjectValue) }, signal);
    },

    getPodDetail: async (lrNumber: string, signal?: AbortSignal): Promise<JsonObject> => {
      if (!conversation) throw new Error("Trusted conversation identity is required for operational execution.");
      return invokeResult(admin, "whatsapp_internal_event_bound_execute", { p_app_user_id: appUserId, p_sender_phone_e164: conversation.senderPhone, p_event_id: conversation.eventId, p_operation: "pod_detail", p_filters: validateStoredOperationalArguments("get_pod_detail", { lrNumber, countOnly: false, limit: 10, offset: 0 }), }, signal);
    },
  });
}

// whatsapp_internal_event_bound_execute answers with the operational envelope {status:"ok",result}; the
// legacy sanitizers take the inner result. Any other status (clarification, rejected, already_processed) stays an error.
async function invokeResult(admin: SupabaseClient, rpc: string, args: JsonObject, signal?: AbortSignal): Promise<JsonObject> {
  const data = await invoke(admin, rpc, args, signal);
  const result = data.result;
  if (data.status !== "ok" || !result || typeof result !== "object" || Array.isArray(result)) throw new Error("Invalid WhatsApp operational query response.");
  return result as JsonObject;
}

async function invoke(admin: SupabaseClient, rpc: string, args: JsonObject, signal?: AbortSignal): Promise<JsonObject> {
  // supabase-js 2.49.1 pins postgrest-js 1.19.2, whose RPC builder inherits
  // abortSignal(). It cancels the HTTP fetch, not guaranteed PostgreSQL work.
  // Signal is trusted call metadata, never an RPC argument or model parameter.
  signal?.throwIfAborted();
  const query = admin.rpc(rpc, args);
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  signal?.throwIfAborted();
  if (error) throw new Error("WhatsApp operational query was not available.");
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid WhatsApp operational query response.");
  return data as JsonObject;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized ? normalized.slice(0, max) : null;
}
function requiredText(value: unknown, max: number, label: string): string {
  const normalized = text(value, max);
  if (!normalized) throw new Error(`${label} is required.`);
  return normalized;
}
function date(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !DATE.test(value)) throw new Error("Invalid calendar date.");
  return value;
}
function timestamp(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !ISO_TIMESTAMP.test(value)) throw new Error("Invalid timestamp boundary.");
  return value;
}
function status(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !LR_STATUS.has(value)) throw new Error("Invalid LR status.");
  return value;
}

function entryStatus(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !LR_ENTRY_STATUS.has(value)) throw new Error("Invalid LR entry status.");
  return value;
}
function boundedInteger(value: unknown, minimum: number, maximum: number, fallback: number): number {
  if (value == null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value)) throw new Error("Invalid numeric tool argument.");
  return Math.min(maximum, Math.max(minimum, value));
}
function limit(value: unknown): number { return boundedInteger(value, 1, 20, 20); }
function offset(value: unknown): number { return boundedInteger(value, 0, 1_000_000, 0); }
