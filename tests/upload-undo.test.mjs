import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const sql = read("database/migrations/138_upload_undo.sql");

test("all six uploads save through the one-step import, with no per-row saves left", () => {
  for (const [file, module] of [
    ["lr/LRBulkUploadDialog", "lr"], ["pod/PodBulkUploadDialog", "pod"], ["lorryExpense/LorryExpenseBulkUploadDialog", "financials"],
    ["billing/BillingBulkUploadDialog", "billing"], ["creditNote/CreditNoteBulkUploadDialog", "credit_notes"], ["debitNote/DebitNoteBulkUploadDialog", "debit_notes"],
  ]) {
    const src = read(`components/${file}.tsx`);
    assert.match(src, new RegExp(`importUpload\\("${module}", fileName, `), file);
    assert.doesNotMatch(src, /rollbackUploadBatch|createPod\(|createBill\(|createLorryExpense\(|create(Credit|Debit)Note\(/, file);
  }
});

test("the migration changes no existing table or row", () => {
  assert.doesNotMatch(sql, /alter table public\.(?!upload_batch)/);
  assert.doesNotMatch(sql, /drop |truncate/i);
  const topLevel = sql.replace(/\$\$[\s\S]*?\$\$/g, "");
  assert.doesNotMatch(topLevel, /^\s*(update|delete|insert)\b/im);
});

test("undo is Creator-only, checks first, and deletes only listed records", () => {
  const undo = sql.slice(sql.indexOf("create function public.undo_upload"));
  assert.ok(undo.indexOf("is_creator()") < undo.indexOf("upload_undo_blockers") && undo.indexOf("upload_undo_blockers") < undo.indexOf("delete from"));
  const deletes = [...undo.matchAll(/delete from public\.(\w+) t using public\.upload_batch_items i where i\.batch_id = p_batch and i\.entity = '(\w+)' and i\.action = 'insert' and t\.id::text = i\.record_id;/g)];
  assert.equal(deletes.length, undo.match(/delete from/g).length);
  for (const [, table, entity] of deletes) assert.equal(table, entity);
  assert.match(sql, /revoke all on function[\s\S]*public\.undo_upload\(bigint\) from public, anon, authenticated;/);
});
