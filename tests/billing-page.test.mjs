import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";

// Lets the test run the real code (extensionless imports).
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && context.parentURL && !/\.\w+$/.test(specifier)) {
      const file = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(file)) return next(file.href, context);
    }
    return next(specifier, context);
  },
});
const { BILL_SORTS, billingMonths, chartMoney, sortBills } = await import("../lib/billingOverview.ts");
const { partyInitials } = await import("../lib/partyAvatar.ts");

const bill = (billNumber, billDate, grandTotal, lrCount = 1, created_at = "") => ({ billNumber, billDate, grandTotal, lrCount, created_at });

test("months: bills are added by bill date, across a year end", () => {
  const months = billingMonths([
    bill("1", "2027-01-05", 100.5), bill("2", "2027-01-31", 200), bill("3", "2026-12-31", 50),
    bill("4", "2026-08-01", 7), bill("5", "2026-07-31", 999), bill("6", "", 999),
  ], new Date(2027, 0, 31));
  assert.deepEqual(months.map((m) => m.key), ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01"]);
  assert.deepEqual(months.map((m) => [m.total, m.count]), [[7, 1], [0, 0], [0, 0], [0, 0], [50, 1], [300.5, 2]]);
  assert.equal(months[5].fullLabel, "Jan 2027");
});

test("chart amounts stay short", () => {
  assert.deepEqual([0, 45000, 100000, 9500000, 12500000].map(chartMoney), ["–", "0.5 L", "1 L", "95 L", "1.25 Cr"]);
});

test("every sort works, on a copy, with bill numbers in number order", () => {
  const bills = [bill("998", "2026-12-01", 5, 3, "2026-12-03"), bill("1002", "2026-12-09", 1, 9, "2026-12-01"), bill("0999", "2026-11-01", 9, 1, "2026-12-09")];
  const order = (sort) => sortBills(bills, sort).map((b) => b.billNumber);
  assert.deepEqual(order("date-desc"), ["1002", "998", "0999"]);
  assert.deepEqual(order("amount-desc"), ["0999", "998", "1002"]);
  assert.deepEqual(order("number-asc"), ["998", "0999", "1002"]);
  assert.deepEqual(order("created-desc"), ["0999", "998", "1002"]);
  assert.deepEqual(order("lrs-desc"), ["1002", "998", "0999"]);
  for (const { key } of BILL_SORTS) assert.equal(order(key).length, 3, key);
  assert.deepEqual(bills.map((b) => b.billNumber), ["998", "1002", "0999"]);
});

test("initials skip M/S", () => {
  assert.deepEqual(["M/S SAMPLE CEMENT LTD", "Alpha", ""].map(partyInitials), ["SC", "A", "?"]);
});

test("the list keeps exact amounts and every permission rule", () => {
  const table = readFileSync(new URL("../components/billing/BillingTable.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(table, /shortMoney\(/);
  assert.match(table, /label: "Edit".*show: canStaffEditRecord\(isAdmin, canEdit, bill\)/);
  assert.match(table, /label: "Delete".*show: canDelete/);
});
