import type { PurchaseOrderLrRow, PurchaseOrderRecord } from "@/components/services/purchaseOrder.service";
import type { PurchaseOrder } from "./purchaseOrder.schema";

/** One LR value a PO edit will change (same rules as migration 129's po_lr_sync). */
export interface PoLrChange {
  lrNumber: string;
  field: "Billing Party" | "Consignee" | "Consignor" | "Material";
  oldValue: string;
  newValue: string;
  billed: boolean;
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").trim().toUpperCase() === (b ?? "").trim().toUpperCase();

/**
 * What saving `next` over `current` will change on the PO's linked LRs.
 * `names` are the master names of the newly chosen Billing Party /
 * Consignee / Material. Billed LRs are listed so the change can be refused
 * before saving (the database refuses it too).
 */
export function poLrChangePreview(
  current: PurchaseOrderRecord,
  next: PurchaseOrder,
  lrs: PurchaseOrderLrRow[],
  names: { billingParty: string; consignee: string; material: string }
): { changes: PoLrChange[]; billed: string[] } {
  const partyChanged = next.billingPartyId !== current.billingPartyId;
  const consigneeChanged = Boolean(next.consigneeId) && next.consigneeId !== (current.consigneeId ?? 0);
  const consignorChanged = !same(next.consignor, current.consignor);
  const materialChanged = next.materialId != null && next.materialId !== (current.materialId ?? null);
  if (!partyChanged && !consigneeChanged && !consignorChanged && !materialChanged) return { changes: [], billed: [] };

  const changes: PoLrChange[] = [];
  for (const lr of lrs) {
    const billed = lr.status === "Billed";
    const add = (field: PoLrChange["field"], oldValue: string, newValue: string) => {
      if (oldValue.trim() !== newValue.trim()) changes.push({ lrNumber: lr.lrNumber, field, oldValue, newValue, billed });
    };
    if (partyChanged) add("Billing Party", lr.billingParty, names.billingParty);
    if (consigneeChanged) add("Consignee", lr.consignee, names.consignee);
    if (consignorChanged) add("Consignor", lr.consignor, next.consignor ?? "");
    if (materialChanged) add("Material", lr.material, names.material);
  }
  const billed = [...new Set(lrs.filter((lr) => lr.status === "Billed").map((lr) => lr.lrNumber))];
  return { changes, billed: changes.length > 0 ? billed : [] };
}
