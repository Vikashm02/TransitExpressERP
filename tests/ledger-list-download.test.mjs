import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// "@/lib/x" and extensionless imports, as the app's bundler reads them.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) return next(new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, context);
    if (/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier) && !context.parentURL?.includes("node_modules")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

const { buildLedgerListWorkbook, lastPaymentLine, ledgerListFileName, paginate, rupeeFormat } = await import("../components/ledger/ledgerListExport.ts");
const { buildPartyBalances, lastPaymentInfo, summarizeBalances } = await import("../lib/ledgerBalances.ts");
const ExcelJS = (await import("exceljs")).default;

const parties = [{ id: 1, name: "ABC LTD" }, { id: 2, name: "DEF LTD" }, { id: 3, name: "GHI LTD" }, { id: 4, name: "JKL LTD" }];
const all = buildPartyBalances(
  parties,
  [
    { billingPartyId: 1, billDate: "2026-05-01", grandTotal: 12345678.9 },
    { billingPartyId: 2, billDate: "2026-06-30", grandTotal: 1000 },
    { billingPartyId: 3, billDate: "2026-06-01", grandTotal: 500 },
  ],
  [
    { billingPartyId: 1, noteDate: "2026-07-01", amount: 345678.45 },
    { billingPartyId: 2, noteDate: "2026-06-01", amount: 1500.25 },
    { billingPartyId: 3, noteDate: "2026-06-02", amount: 500 },
  ]
);
const ranked = all.map((row, index) => ({ row, rank: index + 1 }));

async function read(rows, filterLabel = "All") {
  const view = { rows, filterLabel, summary: summarizeBalances(all), partyCount: all.length };
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await buildLedgerListWorkbook(view, "SAMPLE EXPRESS", "2027-01-01"));
  return book.getWorksheet("Ledger");
}

test("Excel holds every party with exact numbers, not text", async () => {
  const sheet = await read(ranked);
  const line = (n) => [1, 2, 3, 4, 5, 6, 7].map((c) => sheet.getRow(n).getCell(c).value);
  assert.deepEqual(line(9), [1, "ABC LTD", 12345678.9, 345678.45, 12000000.45, "To receive", 0.02]);
  assert.deepEqual(line(10), [2, "GHI LTD", 500, 500, 0, "No balance", 1]);
  assert.deepEqual(line(11), [3, "JKL LTD", 0, 0, 0, "No balance", null]);
  assert.deepEqual(line(12), [4, "DEF LTD", 1000, 1500.25, -500.25, "Extra paid", 1]);
  assert.equal(sheet.getCell("K12").value.toISOString().slice(0, 10), "2026-06-30");
  assert.equal(sheet.getCell("H9").value.toISOString().slice(0, 10), "2026-07-01");
  assert.deepEqual([sheet.getCell("I9").value, sheet.getCell("J9").value], [345678.45, 184]);
  assert.equal(sheet.getCell("H11").value, null);
  assert.equal(sheet.getCell("C4").value, 12000000.45);
  assert.deepEqual(sheet.getCell("E13").value, { formula: "SUM(E9:E12)", result: 11999500.2 });
});

test("a chosen group gives only those parties, and an empty one still opens", async () => {
  const extra = await read(ranked.slice(3), "Extra paid");
  assert.match(extra.getCell("A2").value, /Showing: Extra paid \(1 of 4 parties\)/);
  assert.equal(extra.getCell("A9").value, 4);
  assert.equal(extra.getCell("E10").value.result, -500.25);
  assert.equal((await read([], "Extra paid")).getCell("E9").value, 0);
});

test("amounts use Indian commas", () => {
  assert.equal(rupeeFormat(999), '"₹"##,##0.00');
  assert.equal(rupeeFormat(-150000), '"₹"##\\,##\\,##0.00');
  assert.equal(rupeeFormat(10000000), '"₹"##\\,##\\,##\\,##0.00');
});

test("PDF pages hold every party once, in order", () => {
  for (const count of [0, 1, 9, 10, 20, 21, 48]) {
    const items = Array.from({ length: count }, (_, i) => i);
    const pages = paginate(items, 9, 11);
    assert.deepEqual(pages.flat(), items);
    assert.ok(pages.length >= 1 && pages.every((page, i) => page.length <= (i ? 11 : 9)));
    assert.ok(pages.slice(1).every((page) => page.length > 0));
  }
});

test("the file name says which parties and the day", () => {
  assert.equal(ledgerListFileName("All", "2027-01-01", "pdf"), "Ledger-All-Parties-2027-01-01.pdf");
  assert.equal(ledgerListFileName("Extra paid", "2027-01-01", "xlsx"), "Ledger-Extra-paid-2027-01-01.xlsx");
});

test("the download only reads: the list on screen goes into the file", () => {
  const list = readFileSync(new URL("../components/ledger/LedgerPartyList.tsx", import.meta.url), "utf8");
  const button = readFileSync(new URL("../components/ledger/LedgerListDownload.tsx", import.meta.url), "utf8");
  assert.match(list, /rows: visible/);
  assert.doesNotMatch(button, /supabase|\.(insert|update|delete)\(/);
});

test("last payment is the newest money received, adding up the same day", () => {
  const bills = [{ billingPartyId: 1, billDate: "2026-12-30", grandTotal: 1000 }, { billingPartyId: 2, billDate: "2026-10-01", grandTotal: 100 }];
  const notes = [["2026-11-20", 10], ["2026-12-02", 20.5], ["2026-12-02", 30], ["2026-12-31", 0], ["2026-09-01", 5]]
    .map(([noteDate, amount]) => ({ billingPartyId: 1, noteDate, amount }));
  const [one, two, none] = buildPartyBalances(parties.slice(0, 3), bills, notes);

  assert.deepEqual([one.lastPaymentDate, one.lastPaymentAmount], ["2026-12-02", 50.5]);
  assert.deepEqual(lastPaymentLine(one, "2027-01-01"), { title: "Last payment 30 days ago", detail: "02 Dec 2026 · ₹ 50.50", level: "recent" });
  assert.deepEqual(lastPaymentLine(two, "2027-01-01"), { title: "No payment yet", detail: "First bill 92 days ago", level: "late" });
  assert.equal(lastPaymentLine(none, "2027-01-01"), null);
});

test("the colour follows the days, and only when money is due", () => {
  const level = (lastPaymentDate, balance = 1) => lastPaymentInfo({ balance, firstDate: "2026-01-01", lastPaymentDate }, "2027-01-01");
  assert.deepEqual(level("2027-01-01"), { days: 0, ago: "today", level: "recent" });
  assert.equal(level("2026-12-31").ago, "yesterday");
  assert.deepEqual(["2026-12-02", "2026-12-01", "2026-11-02", "2026-11-01", ""].map((d) => level(d).level), ["recent", "slow", "slow", "late", "late"]);
  assert.equal(lastPaymentInfo({ balance: 1, firstDate: "2026-12-12", lastPaymentDate: "" }, "2027-01-01").level, "none");
  assert.equal(level("2026-01-01", 0).level, "none");
  assert.deepEqual(level("2027-01-05"), { days: -4, ago: "", level: "recent" });
});
