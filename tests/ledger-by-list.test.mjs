import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { buildPartyBalances, fullLedgerPeriod } from "../lib/ledgerBalances.ts";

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
