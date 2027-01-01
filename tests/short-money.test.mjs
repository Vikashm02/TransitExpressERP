import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { fullMoney, shortMoney } from "../lib/shortMoney.ts";

test("big totals read as crore and lakh", () => {
  assert.equal(shortMoney(25000000), "₹ 2.5 Cr");
  assert.equal(shortMoney(9500000), "₹ 95 Lakhs");
  assert.equal(shortMoney(27123456.78), "₹ 2.71 Cr");
  assert.equal(shortMoney(5901571.8), "₹ 59.02 Lakhs");
  assert.equal(shortMoney(100000), "₹ 1 Lakh");
  assert.equal(shortMoney(-250000), "₹ -2.5 Lakhs");
  assert.equal(shortMoney(1234567890123), "₹ 1,23,456.79 Cr");
});
test("just under a crore never reads as 100 lakh", () => {
  assert.equal(shortMoney(9999000), "₹ 99.99 Lakhs");
  assert.equal(shortMoney(9999999), "₹ 1 Cr");
});
test("below one lakh the full amount stays", () => {
  assert.equal(shortMoney(99999.5), "₹ 99,999.50");
  assert.equal(shortMoney(0), "₹ 0.00");
  assert.equal(fullMoney(27123456.78), "₹ 2,71,23,456.78");
});
test("prints, PDF and bills keep exact amounts", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.match(read("components/ledger/LedgerStatementView.tsx"), /printOnly}>₹ \{money\(value\)\}/);
  for (const path of ["components/billing/BillPrint.tsx", "components/billing/BillDialog.tsx", "components/billing/EditBillDialog.tsx", "components/ledger/LedgerExportDialog.tsx"]) assert.doesNotMatch(read(path), /shortMoney/);
});
