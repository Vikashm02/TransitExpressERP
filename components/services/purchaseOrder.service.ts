import { readPartyIdentity } from "@/components/lr/partyIdentity";
import { supabase } from "@/lib/supabase";
import { purchaseOrderSchema, type PurchaseOrder } from "@/components/purchaseOrder/purchaseOrder.schema";

export interface PurchaseOrderRecord extends PurchaseOrder {
  id: number;
  billingPartyName: string;
  consignee: string;
  usedWeight: number;
  materialName: string;
  /** When the PO was marked Temporary (null for Permanent POs). */
  temporarySince: string | null;
}

export interface MakePermanentResult {
  oldPoNumber: string;
  newPoNumber: string;
  lrsUpdated: number;
  billsWithOldNumber: { billNumber: string; billDate: string }[];
}

export type PurchaseOrderLookup = Pick<PurchaseOrderRecord, "id" | "poNumber" | "issueDate" | "billingPartyId" | "consigneeId" | "materialId">;
export type PurchaseOrderParty = { id: number; name: string; code: string };

export async function getPurchaseOrders(): Promise<PurchaseOrderRecord[]> {
  const { data, error } = await supabase.rpc("get_purchase_orders");
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: Number(row.id),
    billingPartyId: Number(row.billing_party_id),
    billingPartyName: String(row.billing_party_name),
    consignor: String(row.consignor ?? ""),
    consigneeId: readPartyIdentity(row.consignee_id) ?? 0,
    consignee: String(row.consignee ?? ""),
    materialId: readPartyIdentity(row.material_id) ?? null,
    materialName: String(row.material_name ?? ""),
    poNumber: String(row.po_number),
    issueDate: String(row.issue_date),
    allottedWeight: Number(row.allotted_weight),
    usedWeight: Number(row.used_weight),
    status: row.status === "Inactive" ? "Inactive" : "Active",
    // Absent until migration 118 is applied: every PO reads as Permanent.
    isTemporary: row.is_temporary === true,
    temporarySince: typeof row.temporary_since === "string" ? row.temporary_since : null,
  }));
}

export async function getPurchaseOrderParties(): Promise<PurchaseOrderParty[]> {
  const { data, error } = await supabase.rpc("get_purchase_order_billing_parties");
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: Number(row.id), name: String(row.name), code: String(row.code),
  }));
}

/** PO-entry-only Customer Master lookup; does not depend on LR permissions. */
export async function getPurchaseOrderCustomers(): Promise<PurchaseOrderParty[]> {
  const { data, error } = await supabase.rpc("get_purchase_order_customers");
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: Number(row.id), name: String(row.name), code: String(row.code),
  }));
}

export async function getActiveLrPurchaseOrders(billingPartyId: number | null | undefined, consignor: string, consigneeId: number | null | undefined, materialId: number | null | undefined): Promise<PurchaseOrderLookup[]> {
  if (billingPartyId == null || consigneeId == null || materialId == null || !consignor.trim()) return [];
  readPartyIdentity(billingPartyId);
  readPartyIdentity(consigneeId);
  readPartyIdentity(materialId);
  const { data, error } = await supabase.rpc("get_lr_purchase_orders_by_party_consignee_material_id", {
    p_billing_party_id: billingPartyId, p_consignor: consignor, p_consignee_id: consigneeId, p_material_id: materialId,
  });
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: Number(row.id), billingPartyId: Number(row.billing_party_id), consigneeId: readPartyIdentity(row.consignee_id) ?? 0, materialId: readPartyIdentity(row.material_id),
    poNumber: String(row.po_number), issueDate: String(row.issue_date),
  })).filter((row: PurchaseOrderLookup) => row.billingPartyId === billingPartyId && row.consigneeId === consigneeId && row.materialId === materialId);
}

export async function getPurchaseOrderMaterials(): Promise<{ id: number; name: string }[]> {
  const { data, error } = await supabase.rpc("get_purchase_order_materials");
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({ id: readPartyIdentity(row.id)!, name: String(row.material_name) }));
}

export async function savePurchaseOrder(id: number | null, values: PurchaseOrder): Promise<void> {
  const parsed = purchaseOrderSchema.parse(values);
  if (id === null && parsed.materialId == null) throw new Error("Select Material before creating a PO.");
  const row = {
    billing_party_id: parsed.billingPartyId,
    ...(parsed.materialId !== undefined ? { material_id: parsed.materialId } : {}),
    consignor: parsed.consignor,
    consignee_id: parsed.consigneeId,
    po_number: parsed.poNumber,
    issue_date: parsed.issueDate,
    allotted_weight: parsed.allottedWeight || null,
    status: parsed.status,
    // Sent only when marking Temporary, so ordinary PO saves never depend on
    // migration 118. Temporary → Permanent goes through makePurchaseOrderPermanent.
    ...(parsed.isTemporary ? { is_temporary: true } : {}),
  };
  const query = id === null
    ? supabase.from("purchase_orders").insert(row)
    : supabase.from("purchase_orders").update(row).eq("id", id);
  const { error } = await query.select("id").single();
  if (error) throw error;
}

/**
 * Replace a Temporary PO's number/date with the permanent ones. One database
 * step updates the PO and every LR linked to it (DCs follow via LR sync).
 * Bills are not changed; those still showing the old number are returned.
 */
export async function makePurchaseOrderPermanent(
  purchaseOrderId: number,
  poNumber: string,
  issueDate: string
): Promise<MakePermanentResult> {
  const { data, error } = await supabase.rpc("make_purchase_order_permanent", {
    p_purchase_order_id: purchaseOrderId,
    p_po_number: poNumber.trim().toUpperCase(),
    p_issue_date: issueDate,
  });
  if (error) throw error;
  const result = (data ?? {}) as Record<string, unknown>;
  const bills = Array.isArray(result.billsWithOldNumber) ? result.billsWithOldNumber : [];
  return {
    oldPoNumber: String(result.oldPoNumber ?? ""),
    newPoNumber: String(result.newPoNumber ?? ""),
    lrsUpdated: Number(result.lrsUpdated ?? 0),
    billsWithOldNumber: bills.map((b: Record<string, unknown>) => ({
      billNumber: String(b.billNumber ?? ""),
      billDate: String(b.billDate ?? ""),
    })),
  };
}

/** Whether a PO is Temporary; false when unknown (e.g. before migration 118). */
export async function getPurchaseOrderIsTemporary(purchaseOrderId: number): Promise<boolean> {
  const { data, error } = await supabase
    .from("purchase_orders")
    .select("is_temporary")
    .eq("id", purchaseOrderId)
    .maybeSingle();
  if (error || !data) return false;
  return (data as { is_temporary?: unknown }).is_temporary === true;
}

/* ==========================================================
   LRs MADE WITH A PO (read-only)
========================================================== */

export interface PurchaseOrderLrRow {
  id: string;
  lrNumber: string;
  lrDate: string;
  consignor: string;
  consignee: string;
  vehicleNumber: string;
  /** Billing party name on the LR. */
  billingParty: string;
  material: string;
  from: string;
  to: string;
  loadingWeight: number;
  status: string;
  entryStatus: string;
  /** Final and not Cancelled — the LRs the PO's "Used (MT)" adds up. */
  countsInUsed: boolean;
}

const PO_LR_COLUMNS =
  "id, lr_number, lr_date, consignor, consignee, customer, material, vehicle_number, from_station, to_station, loading_weight, status, entry_status";

function toPoLrRow(row: Record<string, unknown>): PurchaseOrderLrRow {
  const entryStatus = String(row.entry_status ?? "final");
  const status = String(row.status ?? "");
  return {
    id: String(row.id),
    lrNumber: String(row.lr_number ?? ""),
    lrDate: String(row.lr_date ?? ""),
    consignor: String(row.consignor ?? ""),
    consignee: String(row.consignee ?? ""),
    vehicleNumber: String(row.vehicle_number ?? ""),
    billingParty: String(row.customer ?? ""),
    material: String(row.material ?? ""),
    from: String(row.from_station ?? ""),
    to: String(row.to_station ?? ""),
    loadingWeight: Number(row.loading_weight ?? 0) || 0,
    status,
    entryStatus,
    countsInUsed: entryStatus === "final" && status !== "Cancelled",
  };
}

/**
 * LRs linked to this PO, plus older LRs that only carry the same PO number
 * (made before the PO link existed). Read-only; needs LR view permission.
 */
export async function getPurchaseOrderLrs(
  po: Pick<PurchaseOrderRecord, "id" | "poNumber">
): Promise<{ linked: PurchaseOrderLrRow[]; sameNumberOnly: PurchaseOrderLrRow[] }> {
  const escaped = po.poNumber.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
  const [linked, sameNumber] = await Promise.all([
    supabase.from("lrs").select(PO_LR_COLUMNS).eq("purchase_order_id", po.id).order("lr_date").order("lr_number"),
    escaped
      ? supabase
          .from("lrs")
          .select(PO_LR_COLUMNS)
          .is("purchase_order_id", null)
          .ilike("po_number", escaped)
          .order("lr_date")
          .order("lr_number")
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (linked.error) throw linked.error;
  if (sameNumber.error) throw sameNumber.error;
  return {
    linked: (linked.data ?? []).map((r) => toPoLrRow(r as Record<string, unknown>)),
    sameNumberOnly: (sameNumber.data ?? []).map((r) => toPoLrRow(r as Record<string, unknown>)),
  };
}
