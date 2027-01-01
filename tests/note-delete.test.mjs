import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nextNoteNumber } from "../lib/noteNumber.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const numbers = (from, to, prefix = "ABC-CN-") => Array.from({ length: to - from + 1 }, (_, i) => prefix + String(from + i).padStart(3, "0"));

test("without a deleted note the next number is count + 1, as before", () => {
  assert.equal(nextNoteNumber("ABC-CN-", 0, []), "ABC-CN-001");
  assert.equal(nextNoteNumber("ABC-CN-", 32, numbers(1, 32)), "ABC-CN-033");
  assert.equal(nextNoteNumber("ABC-CN-", 999, numbers(1, 999)), "ABC-CN-1000");
});

test("after older notes are deleted the next number is still free", () => {
  assert.equal(nextNoteNumber("ABC-CN-", 30, numbers(3, 32)), "ABC-CN-033");
});

test("other parties' and odd numbers are ignored", () => {
  assert.equal(nextNoteNumber("ABC-CN-", 1, ["ABC-CN-001", "ABC-DN-050", "XABC-CN-090", "ABC-CN-OLD", "ABC-CN-7A"]), "ABC-CN-002");
});

for (const [Kind, kind] of [["Credit", "credit"], ["Debit", "debit"]]) {
  test(`${kind} notes: Delete is for the Creator only, asks first, and removes one note`, () => {
    const page = read(`components/${kind}Note/${Kind}NoteListPage.tsx`);
    const table = read(`components/${kind}Note/${Kind}NoteTable.tsx`);
    const service = read(`components/services/${kind}Note.service.ts`);
    assert.match(page, /canDelete=\{isCreator\}/);
    assert.match(page, /onDelete=\{setDeleteTarget\}/);
    assert.match(page, /cannot be undone/);
    assert.equal(page.match(new RegExp(`delete${Kind}Note\\(`, "g")).length, 1);
    assert.match(table, /canDelete = false/);
    assert.match(table, /label: "Delete"[\s\S]*hidden: \(\) => !canDelete/);
    assert.equal(service.match(/\.delete\(\)/g).length, 1);
    assert.match(service, /\.delete\(\)\.eq\("id", id\)\.select\("id"\)/);
  });
}

test("uploads number notes by the same rule, and the SQL touches nothing else", () => {
  const sql = read("database/migrations/140_note_number_after_delete.sql");
  assert.equal(sql.match(/greatest\(\n/g).length, 2);
  assert.equal(sql.match(/^create /gim).length, 1);
  assert.doesNotMatch(sql, /count\(\*\) \+ 1/);
  assert.doesNotMatch(sql, /^\s*(drop|alter|truncate|delete|grant)\b/im);
});
