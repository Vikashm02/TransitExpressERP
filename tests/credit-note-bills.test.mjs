import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { againstBillText, billsTotal, notesByBill, sortForPicking, splitBillNumbers } from "../lib/creditNoteBills.ts";
import { createdStats, statusStats } from "../lib/pageStats.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("bill numbers typed in Excel are split, trimmed and not repeated", () => {
  assert.deepEqual(splitBillNumbers(" 0101, 0102 / 0103;0101\n"), ["0101", "0102", "0103"]);
  assert.deepEqual(splitBillNumbers("  "), []);
});

test("ledger text says Bill or Bills", () => {
  assert.equal(againstBillText(["101"]), "Against Bill 101");
  assert.equal(againstBillText(["101", "102"]), "Against Bills 101, 102");
});

test("bills already on another credit note are found and listed last", () => {
  const used = notesByBill([
    { id: 1, creditNoteNumber: "X-CN-001", billNumbers: ["101"] },
    { id: 2, creditNoteNumber: "X-CN-002", billNumbers: ["101", "103"] },
  ], 2);
  assert.deepEqual([...used], [["101", ["X-CN-001"]]]);
  const bills = [
    { billNumber: "101", billDate: "2026-12-30", grandTotal: 1 },
    { billNumber: "102", billDate: "2026-11-01", grandTotal: 1 },
    { billNumber: "103", billDate: "2026-12-01", grandTotal: 1 },
  ];
  assert.deepEqual(sortForPicking(bills, used).map((bill) => bill.billNumber), ["103", "102", "101"]);
});

test("the chosen bills are added in paise", () => {
  assert.equal(billsTotal([{ grandTotal: 0.1 }, { grandTotal: 0.2 }]), 0.3);
});

test("bill numbers never take part in the ledger balance", () => {
  const ledger = read("components/services/ledger.service.ts");
  for (const line of ledger.split("\n")) {
    if (/balance|credit:|debit:/i.test(line)) assert.doesNotMatch(line, /billNumbers|bill_numbers/);
  }
});

test("the database change only adds a column and keeps old rows valid", () => {
  const sql = read("database/migrations/141_credit_note_bill_numbers.sql");
  assert.match(sql, /add column bill_numbers text\[\] not null default '\{\}'/i);
  assert.doesNotMatch(sql, /^\s*(delete from|drop table|truncate)/im);
});

test("page banner figures", () => {
  assert.deepEqual(
    statusStats("Drivers", [{ status: "Active" }, { status: "Inactive" }, { status: null }]).map((stat) => stat.value),
    [3, 1, 2]
  );
  const now = new Date(2027, 0, 2, 12);
  const at = (...parts) => ({ created_at: new Date(...parts).toISOString() });
  assert.deepEqual(
    createdStats("PODs", [at(2027, 0, 2, 9), at(2027, 0, 1, 9), at(2026, 11, 31, 9), {}], now).map((stat) => stat.value),
    [4, 2, 1]
  );
});

test("ledger Excel dates are written as the same day, not the day before", () => {
  const source = read("components/ledger/LedgerExportDialog.tsx");
  assert.match(source, /new Date\(`\$\{value\}T00:00:00Z`\)/);
  assert.doesNotMatch(source, /parseISO/);
});
