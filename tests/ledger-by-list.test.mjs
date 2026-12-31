import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { balanceStatus, buildPartyBalances, fullLedgerPeriod, receivedPercent, summarizeBalances } from "../lib/ledgerBalances.ts";

const parties = [
  { id: 1, name: "Beta" },
  { id: 2, name: "Alpha" },
  { id: 3, name: "Gamma" },
  { id: 4, name: "Delta" },
];
const bills = [
  { billingPartyId: 1, billDate: "2026-05-01", grandTotal: 1000.1 },
  { billingPartyId: 1, billDate: "2026-04-01", grandTotal: 0.2 },
  { billingPartyId: 3, billDate: "2026-06-01", grandTotal: 5000 },
  { billingPartyId: 4, billDate: "2026-06-01", grandTotal: 100 },
];
const notes = [
  { billingPartyId: 1, noteDate: "2026-07-01", amount: 500.3, deduction: 99 },
  { billingPartyId: 4, noteDate: "2026-07-01", amount: 150, deduction: 0 },
];

test("every party is listed, highest balance first, extra paid last", () => {
  const rows = buildPartyBalances(parties, bills, notes);
  assert.deepEqual(rows.map((r) => [r.party.name, r.balance]), [
    ["Gamma", 5000], ["Beta", 500], ["Alpha", 0], ["Delta", -50],
  ]);
});

test("equal balances go by name", () => {
  assert.deepEqual(buildPartyBalances(parties, [], []).map((r) => r.party.name), ["Alpha", "Beta", "Delta", "Gamma"]);
});

test("the opened period covers every entry, even a future-dated one", () => {
  const beta = buildPartyBalances(parties, bills, notes).find((r) => r.party.id === 1);
  assert.deepEqual(fullLedgerPeriod(beta, "2026-12-31"), { fromDate: "2026-04-01", toDate: "2026-12-31" });
  assert.deepEqual(fullLedgerPeriod(beta, "2026-06-01"), { fromDate: "2026-04-01", toDate: "2026-07-01" });
  assert.deepEqual(fullLedgerPeriod({ firstDate: "", lastDate: "" }, "2026-12-31"), { fromDate: "2026-12-31", toDate: "2026-12-31" });
  assert.deepEqual(fullLedgerPeriod({ firstDate: "2027-01-05", lastDate: "2027-01-05" }, "2026-12-31"), { fromDate: "2026-12-31", toDate: "2027-01-05" });
});

test("the page offers both ways and ignores answers that arrive late", () => {
  const page = readFileSync(new URL("../components/ledger/LedgerPage.tsx", import.meta.url), "utf8");
  assert.match(page, /By List/);
  assert.match(page, /By Search/);
  assert.match(page, /request !== requestRef\.current/);
});

test("the summary counts each group and never nets extra payments off", () => {
  assert.deepEqual(summarizeBalances(buildPartyBalances(parties, bills, notes)), {
    counts: { due: 2, settled: 1, extra: 1 }, toReceive: 5500, billed: 6100.3, received: 650.3,
  });
  assert.equal(balanceStatus(0.01), "due");
});

test("received percent shows 100 only when the bill is fully paid", () => {
  assert.equal(receivedPercent({ billed: 1000, received: 999.99 }), 99);
  assert.equal(receivedPercent({ billed: 1000, received: 1000 }), 100);
  assert.equal(receivedPercent({ billed: 1000, received: 1500 }), 100);
  assert.equal(receivedPercent({ billed: 0, received: 50 }), 0);
});

test("only the on-screen ledger fits the phone; the PDF copy stays A4", () => {
  const src = (p) => readFileSync(new URL("../components/ledger/" + p, import.meta.url), "utf8");
  assert.match(src("LedgerPage.tsx"), /<LedgerStatementView[\s\S]*?fitScreen\s*\/>/);
  assert.doesNotMatch(src("LedgerExportDialog.tsx"), /fitScreen/);
});
