import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/supabaseFetchAll";
import type { Bill } from "@/components/billing/billing.schema";
import type { BillCharge } from "@/components/billing/billCharges";
import type { WeightBasis } from "@/lib/calculations/billingCalculations";
import { getBillingParty, type BillingPartyRecord } from "./billingParty.service";
import { getLRs, updateLR, type LRRecord } from "./lr.service";
import { getPods } from "./pod.service";
import { discardUnlinedBill } from "./uploadRollback.service";

const BILLS_TABLE = "bills";
const BILL_LRS_TABLE = "bill_lrs";
const BILL_CHARGES_TABLE = "bill_charges";

export interface BillLineInput {
  /** `lrs.id` is `uuid` live (not `bigint`) — an LR primary-key string. */
  lrId: string;
  weight: number;
  rate: number;
  freight: number;
}

export interface BillLineRecord extends BillLineInput {
  id: number;
  billId: number;
  /** Resolved from `lr.service.ts` (never duplicated into `bill_lrs`). */
  lr: LRRecord | null;
}

/** A persisted Bill row, with `billingPartyName`/`lrCount` resolved via a
 * Supabase embedded-resource select rather than stored/duplicated columns. */
export interface BillRecord {
  id: number;
  billNumber: string;
  billDate: string;
  billingPartyId: number;
  billingPartyName: string;
  poNumber: string;
  /** null = not recorded (bills made before this was asked, and uploads). */
  weightBasis: WeightBasis | null;
  totalWeight: number;
  totalFreight: number;
  grandTotal: number;
  lrCount: number;
  created_at?: string;
}

export interface BillDetail {
  bill: BillRecord;
  billingParty: BillingPartyRecord | null;
  lines: BillLineRecord[];
  charges: BillCharge[];
}

interface BillRow {
  id: number;
  bill_number: string;
  bill_date: string;
  billing_party_id: number;
  po_number: string;
  weight_basis?: WeightBasis | null;
  total_weight: number;
  total_freight: number;
  grand_total: number;
  created_at?: string;
  /** Billing party details as on the bill (migration 119); null on older databases. */
  party_name?: string | null;
  party_address?: string | null;
  party_city?: string | null;
  party_gst?: string | null;
  billing_parties?: { name: string } | { name: string }[] | null;
  bill_lrs?: { count: number }[] | null;
}

function fromRow(row: BillRow): BillRecord {
  const billingPartiesValue = row.billing_parties;
  const billingPartyName = Array.isArray(billingPartiesValue)
    ? billingPartiesValue[0]?.name ?? ""
    : billingPartiesValue?.name ?? "";

  return {
    id: row.id,
    billNumber: row.bill_number,
    billDate: row.bill_date,
    billingPartyId: row.billing_party_id,
    billingPartyName,
    poNumber: row.po_number,
    weightBasis: row.weight_basis ?? null,
    totalWeight: row.total_weight,
    totalFreight: row.total_freight,
    grandTotal: row.grand_total,
    lrCount: row.bill_lrs?.[0]?.count ?? 0,
    created_at: row.created_at,
  };
}

/* ==========================================================
   GET ALL BILLS
========================================================== */

export async function getBills(): Promise<BillRecord[]> {
  const data = await fetchAllPages((from, to) =>
    supabase
      .from(BILLS_TABLE)
      .select("*, billing_parties(name), bill_lrs(count)")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to)
  );

  return data.map((row) => fromRow(row as unknown as BillRow));
}

/* ==========================================================
   GET ONE BILL (with its LR lines, for View/Print)
========================================================== */

export async function getBill(id: number): Promise<BillDetail> {
  const { data: billRow, error: billError } = await supabase
    .from(BILLS_TABLE)
    .select("*, billing_parties(name), bill_lrs(count)")
    .eq("id", id)
    .single();

  if (billError) throw billError;

  const bill = fromRow(billRow as unknown as BillRow);

  const [linesResult, chargesResult, masterParty, lrs] = await Promise.all([
    supabase.from(BILL_LRS_TABLE).select("*").eq("bill_id", id).order("id"),
    supabase.from(BILL_CHARGES_TABLE).select("lr_id, description, amount").eq("bill_id", id).order("id"),
    getBillingParty(bill.billingPartyId).catch(() => null),
    getLRs(),
  ]);

  // An issued bill prints the billing party details stored on the bill, so a
  // later master rename does not silently change it (unless approved, mig. 119).
  const snapshot = billRow as unknown as BillRow;
  const billingParty: BillingPartyRecord | null =
    masterParty && snapshot.party_name != null
      ? {
          ...masterParty,
          name: snapshot.party_name ?? masterParty.name,
          address: snapshot.party_address ?? masterParty.address,
          city: snapshot.party_city ?? masterParty.city,
          gst: snapshot.party_gst ?? masterParty.gst,
        }
      : masterParty;

  if (linesResult.error) throw linesResult.error;
  // Never show or print a bill with its charges silently missing.
  if (chargesResult.error) throw chargesResult.error;

  // Every LR referenced by a Bill line is resolved live from `lr.service.ts`
  // here — never duplicated into `bill_lrs`, matching the same "resolve,
  // don't duplicate" pattern `pod.service.ts` uses for Consignee/etc.
  // `LRRecord.id` is declared `number` (a pre-existing, unrelated mismatch
  // in lr.service.ts) but is actually the `uuid` string `lrs.id` at
  // runtime — `String(...)` here is a no-op on that real value, just a
  // type-safe way to key this Billing-local map by string.
  const lrById = new Map(lrs.map((lr) => [String(lr.id), lr]));

  const lines: BillLineRecord[] = (linesResult.data ?? []).map((row) => ({
    id: row.id as number,
    billId: row.bill_id as number,
    lrId: row.lr_id as string,
    weight: row.weight as number,
    rate: row.rate as number,
    freight: row.freight as number,
    lr: lrById.get(row.lr_id as string) ?? null,
  }));

  const charges: BillCharge[] = (chargesResult.data ?? []).map((row) => ({
    lrId: (row.lr_id as string | null) ?? "",
    description: row.description as string,
    amount: Number(row.amount),
  }));

  return { bill, billingParty, lines, charges };
}

/* ==========================================================
   UPDATE BILL (Bill Date / PO Number only — `bill_lrs`,
   `bill_number`, and every total/amount derived from them are never
   touched here; new LRs go through addLrsToBill)
========================================================== */

export interface BillUpdateInput {
  billDate: string;
  poNumber: string;
}

export async function updateBill(id: number, values: BillUpdateInput): Promise<BillRecord> {
  const { data, error } = await supabase
    .from(BILLS_TABLE)
    .update({
      bill_date: values.billDate,
      po_number: values.poNumber,
    })
    .eq("id", id)
    .select("*, billing_parties(name), bill_lrs(count)")
    .single();

  if (error) throw error;

  return fromRow(data as unknown as BillRow);
}

/* ==========================================================
   EXTRA CHARGES (migration 139)
   Replaces the bill's charges and its grand total in one step;
   freight, weights, rates and LRs are never touched.
========================================================== */

export async function saveBillCharges(billId: number, charges: BillCharge[]): Promise<void> {
  const { error } = await supabase.rpc("save_bill_charges", {
    p_bill_id: billId,
    p_charges: charges.map((charge) => ({ lr_id: charge.lrId || null, description: charge.description, amount: charge.amount })),
  });
  if (error) throw error;
}

/* ==========================================================
   ADD LRs TO A BILL (migration 143)
   Saves the new lines, totals, date, PO number and charges in one
   step, or nothing at all. LRs already on the bill never change.
========================================================== */

export interface AddedBillLine extends BillLineInput {
  /** Billed on a guaranteed weight, so the bill is no longer only loading or unloading. */
  guaranteed: boolean;
}

/** `charges`: the bill's full list of extra charges; null keeps them as they are. */
export async function addLrsToBill(
  billId: number,
  values: BillUpdateInput,
  lines: AddedBillLine[],
  charges: BillCharge[] | null,
): Promise<void> {
  const { error } = await supabase.rpc("add_lrs_to_bill", {
    p_bill_id: billId,
    p_bill_date: values.billDate,
    p_po_number: values.poNumber,
    p_lines: lines.map(({ lrId, ...line }) => ({ lr_id: lrId, ...line })),
    p_charges: charges && charges.map((charge) => ({ lr_id: charge.lrId || null, description: charge.description, amount: charge.amount })),
  });
  if (error) throw error;
}

/** LRs on any bill, whatever their own status says. */
export async function getBilledLrIds(): Promise<Set<string>> {
  const rows = await fetchAllPages((from, to) =>
    supabase.from(BILL_LRS_TABLE).select("lr_id").order("id").range(from, to)
  );
  return new Set(rows.map((row) => String(row.lr_id)));
}

/* ==========================================================
   CREATE BILL (Bill row + its LR lines)
========================================================== */

/**
 * Creates a Bill and its LR lines together. Supabase's JS client has no
 * multi-statement transaction, so if the line insert fails after the bill
 * row was created, the bill row is deleted again as a best-effort
 * compensating rollback — a Bill with zero LR lines must never persist.
 */
export async function createBill(values: Bill, lines: BillLineInput[], charges: BillCharge[] = []): Promise<BillRecord> {
  const totalWeight = lines.reduce((sum, line) => sum + line.weight, 0);
  const totalFreight = lines.reduce((sum, line) => sum + line.freight, 0);

  const { data: billRow, error: billError } = await supabase
    .from(BILLS_TABLE)
    .insert({
      bill_number: values.billNumber,
      bill_date: values.billDate,
      billing_party_id: values.billingPartyId,
      po_number: values.poNumber,
      weight_basis: values.weightBasis ?? null,
      total_weight: totalWeight,
      total_freight: totalFreight,
      // GST is payable by the Billing Party (reverse charge) — Grand
      // Total never adds GST on top of Total Freight, per the reference.
      grand_total: totalFreight,
    })
    .select()
    .single();

  if (billError) throw billError;

  const billId = billRow.id as number;

  // Before the LR lines: if this fails, the bill (still without LRs) is removed.
  if (charges.length > 0) {
    try {
      await saveBillCharges(billId, charges);
    } catch (chargesError) {
      await discardUnlinedBill(billId).catch((rollbackError) => console.error(rollbackError));
      throw chargesError;
    }
  }

  const { error: linesError } = await supabase.from(BILL_LRS_TABLE).insert(
    lines.map((line) => ({
      bill_id: billId,
      lr_id: line.lrId,
      weight: line.weight,
      rate: line.rate,
      freight: line.freight,
    }))
  );

  if (linesError) {
    await discardUnlinedBill(billId).catch((rollbackError) => console.error(rollbackError));
    throw linesError;
  }

  return fromRow({ ...(billRow as BillRow), bill_lrs: [{ count: lines.length }] });
}

/* ==========================================================
   DELETE BILL
   Deletes the Bill row; `bill_lrs` cascade-delete with their parent
   (migration 014 `on delete cascade`).

   Associated LRs were marked `"Billed"` at Bill creation time
   (BillingListPage / BillingBulkUploadDialog). Status is workflow-
   controlled (RemarksSection.tsx): New LR → Open, POD saved →
   Delivered, Billing → Billed. After the Bill is removed, each LR that
   still shows `"Billed"` is restored to the only status the workflow
   would have left it in without this Bill:
     - `"Delivered"` if a POD exists for that LR
     - `"Open"` otherwise
   No other LR fields are touched. LRs that do not belong to this Bill
   are never modified.
========================================================== */

export async function deleteBill(id: number): Promise<void> {
  // Capture this Bill's LR links before the cascade removes them.
  const { data: lines, error: linesError } = await supabase
    .from(BILL_LRS_TABLE)
    .select("lr_id")
    .eq("bill_id", id);

  if (linesError) throw linesError;

  const lrIds = (lines ?? []).map((row) => String(row.lr_id));

  const { error } = await supabase.from(BILLS_TABLE).delete().eq("id", id);

  if (error) throw error;

  if (lrIds.length === 0) return;

  const [lrs, pods] = await Promise.all([getLRs(), getPods()]);
  const podLrNumbers = new Set(pods.map((pod) => pod.lrNumber));

  const targets = lrs.filter((lr) => lrIds.includes(String(lr.id)) && lr.status === "Billed");

  await Promise.all(
    targets.map((lr) => {
      const nextStatus = podLrNumbers.has(lr.lrNumber) ? "Delivered" : "Open";
      return updateLR(lr.id, { ...lr, status: nextStatus });
    })
  );
}
