import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("PO Master has a read-only View LRs window listing the PO's LRs", () => {
  const page = read("components/purchaseOrder/PurchaseOrderListPage.tsx");
  assert.match(page, /const canViewLrs = hasPermission\("lr", "view"\);/);
  assert.match(page, /label: "View LRs"/);
  assert.match(page, /<PurchaseOrderLrsDialog key=\{lrsPo\?\.id \?\? "none"\}/);

  const svc = read("components/services/purchaseOrder.service.ts");
  const fn = svc.slice(svc.indexOf("export async function getPurchaseOrderLrs"));
  assert.match(fn, /\.eq\("purchase_order_id", po\.id\)/);
  assert.match(fn, /\.is\("purchase_order_id", null\)\s+\.ilike\("po_number", escaped\)/);
  assert.doesNotMatch(fn, /\.(insert|update|upsert|delete)\(/);
  // Same rule as the PO's Used (MT): final, not Cancelled.
  assert.match(svc, /countsInUsed: entryStatus === "final" && status !== "Cancelled"/);

  const dialog = read("components/purchaseOrder/PurchaseOrderLrsDialog.tsx");
  assert.match(dialog, /href=\{`\/lr\?view=\$\{encodeURIComponent\(lr\.id\)\}`\}/);
});
