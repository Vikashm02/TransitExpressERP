import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { poLrChangePreview } from "../components/purchaseOrder/poLrChangePreview.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const mig = read("database/migrations/129_po_edit_updates_its_lrs.sql");

const po = { id: 69, poNumber: "1201071852", billingPartyId: 18, billingPartyName: "M/S: RE SUSTAINABILITY SERVICE PVT LTD",
  consigneeId: 75, consignee: "M/S ACC LIMITED- CHANDA CEMENT", consignor: "M/S SUSBDE LOC NAGPUR PVT LTD", materialId: 5, materialName: "UNSHREDDED RDF" };
const lr = (n, over = {}) => ({ id: n, lrNumber: n, billingParty: po.billingPartyName, consignee: po.consignee, consignor: po.consignor,
  material: po.materialName, status: "Open", ...over });
const names = { billingParty: "M/S ACC LIMITED - CHANDA", consignee: po.consignee, material: po.materialName };

test("preview lists each LR: current value -> new value", () => {
  const { changes, billed } = poLrChangePreview(po, { ...po, billingPartyId: 4 }, [lr("LR20252"), lr("LR20256")], names);
  assert.deepEqual(changes.map((c) => [c.lrNumber, c.field, c.oldValue, c.newValue]), [
    ["LR20252", "Billing Party", "M/S: RE SUSTAINABILITY SERVICE PVT LTD", "M/S ACC LIMITED - CHANDA"],
    ["LR20256", "Billing Party", "M/S: RE SUSTAINABILITY SERVICE PVT LTD", "M/S ACC LIMITED - CHANDA"],
  ]);
  assert.deepEqual(billed, []);
});

test("no change to those 4 fields -> no preview; billed LRs are reported", () => {
  assert.equal(poLrChangePreview(po, { ...po, allottedWeight: 600 }, [lr("LR1")], names).changes.length, 0);
  const r = poLrChangePreview(po, { ...po, billingPartyId: 4 }, [lr("LR1", { status: "Billed" })], names);
  assert.deepEqual(r.billed, ["LR1"]);
});

test("database: billed LRs block the change; unbilled LRs follow quietly and are logged", () => {
  assert.match(mig, /exists \(select 1 from public\.bill_lrs bl where bl\.lr_id = l\.id\)/);
  assert.match(mig, /raise exception 'PO % cannot change its Billing Party, Consignee, Consignor or Material/);
  assert.match(mig, /update public\.lrs set billing_party_id = new\.billing_party_id, customer = v_bp_name/);
  assert.match(mig, /perform set_config\('app\.suppress_lr_updated_notifications', 'on', true\);/);
  assert.match(mig, /insert into public\.po_lr_change_log/);
  // Steps aside during master renames (migration 119) so nothing is updated twice.
  assert.equal((mig.match(/if coalesce\(current_setting\('app\.system_snapshot_refresh', true\), 'off'\) = 'on' then return/g) ?? []).length, 2);
  assert.doesNotMatch(mig, /\bdelete\s+from\b/i);
});

test("PO form shows the preview before saving", () => {
  const page = read("components/purchaseOrder/PurchaseOrderListPage.tsx");
  assert.match(page, /const preview = poLrChangePreview\(editing, parsed\.data, linked/);
  assert.match(page, /<th className="px-3 py-2">Now in LR<\/th><th className="px-3 py-2">Will become<\/th>/);
});
