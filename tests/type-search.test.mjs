import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { searchRows } from "../lib/typeSearch.ts";

const parties = [
  { name: "M/S ABC LIMITED - NORTH", other: "CODE1 GST-ONE" },
  { name: "M/S X Y WORKS LIMITED - SOUTH", other: "CODE2 SOUTH" },
  { name: "SAMPLE TECH LIMITED - EAST", other: "CODE3 EAST" },
  { name: "DEMO TRADERS", other: "CODE4 08ABCFN" },
];
const find = (q) => searchRows(parties, q, (p) => p.name, (p) => p.other).map((p) => p.name);

test("finds a party by any words of its name, in any order", () => {
  assert.deepEqual(find("north abc"), ["M/S ABC LIMITED - NORTH"]);
  assert.deepEqual(find("xy works"), ["M/S X Y WORKS LIMITED - SOUTH"]);
  assert.deepEqual(find("sampletech"), ["SAMPLE TECH LIMITED - EAST"]);
});

test("codes and GST are used only when no name matches", () => {
  assert.deepEqual(find("abc"), ["M/S ABC LIMITED - NORTH"]);
  assert.deepEqual(find("code4"), ["DEMO TRADERS"]);
  assert.deepEqual(find("08abcfn"), ["DEMO TRADERS"]);
});

test("nothing typed lists all; no match lists none", () => {
  assert.equal(find("").length, 4);
  assert.equal(find("  ").length, 4);
  assert.deepEqual(find("zzz"), []);
  assert.deepEqual(find("--"), []);
});

test("Hindi text and vehicle numbers match", () => {
  const rows = ["KA01D 0001", "नमूना ट्रांसपोर्ट"];
  assert.deepEqual(searchRows(rows, "ka01d0001", (r) => r), ["KA01D 0001"]);
  assert.deepEqual(searchRows(rows, "नमूना", (r) => r), ["नमूना ट्रांसपोर्ट"]);
});

test("the forms search as you type, without a separate Search window", () => {
  for (const [file, box] of [
    ["ledger/LedgerPage.tsx", "BillingPartySearchBox"],
    ["billing/BillDialog.tsx", "BillingPartySearchBox"],
    ["creditNote/CreditNoteDialog.tsx", "BillingPartySearchBox"],
    ["debitNote/DebitNoteDialog.tsx", "BillingPartySearchBox"],
    ["reports/BillingSummaryReportPage.tsx", "BillingPartySearchBox"],
    ["reports/LRSummaryReportPage.tsx", "BillingPartySearchBox"],
    ["reports/OutstandingPaymentReportPage.tsx", "BillingPartySearchBox"],
    ["asn/AsnDialog.tsx", "LRSearchBox"],
    ["deliveryChallan/DeliveryChallanDialog.tsx", "LRSearchBox"],
    ["lr/sections/MaterialSection.tsx", "LrMaterialSearchBox"],
    ["lr/sections/VehicleSection.tsx", "TransporterSearchBox"],
    ["lr/sections/VehicleSection.tsx", "DriverSearchBox"],
  ]) {
    const src = readFileSync(new URL("../components/" + file, import.meta.url), "utf8");
    assert.match(src, new RegExp(`<${box}\\b`), file);
    assert.doesNotMatch(src, /setLookupOpen/, file);
  }
});
