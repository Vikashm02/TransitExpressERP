import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { weightBasisOfLines } from "../lib/calculations/billingCalculations.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const line = (weight, loadingWeight, unloadingWeight) => ({ weight, loadingWeight, unloadingWeight });

test("the weight a bill uses is told from its lines only when it is certain", () => {
  assert.equal(weightBasisOfLines([line(30, 30, 29.5), line(25, 25, 25)]), "loading");
  assert.equal(weightBasisOfLines([line(29.5, 30, 29.5), line(25, 25, 25)]), "unloading");
  assert.equal(weightBasisOfLines([line(30, 30, undefined)]), "loading");
  assert.equal(weightBasisOfLines([line(25, 25, 25)]), null); // both the same
  assert.equal(weightBasisOfLines([line(30, 30, 29.5), line(24.9, 25, 24.9)]), null); // mixed
  assert.equal(weightBasisOfLines([line(28, 30, 29.5)]), null); // guaranteed weight
  assert.equal(weightBasisOfLines([line(0, undefined, undefined)]), null);
  assert.equal(weightBasisOfLines([]), null);
});

test("migration 143 only adds lines: nothing already on a bill is changed or removed", () => {
  const sql = read("database/migrations/143_add_lrs_to_bill.sql").replace(/--.*$/gm, "");
  assert.doesNotMatch(sql, /\bdelete\b|\bdrop\b|\btruncate\b|alter table public\.(?!bill_lr_history)/i);
  assert.doesNotMatch(sql, /update public\.bill_lrs/i);
  const updates = sql.match(/update public\.[a-z_]+ set[^;]+;/g).map((text) => text.replace(/\s+/g, " "));
  assert.equal(updates.length, 2);
  assert.equal(updates[0], "update public.lrs set status = 'Billed' where id = v_lr.id;");
  assert.match(updates[1], /^update public\.bills set bill_date = .* where id = p_bill_id;$/);
  assert.doesNotMatch(updates[1], /bill_number|billing_party_id/);
  // Outside the function no row is touched.
  assert.doesNotMatch(sql.replace(/\$\$[\s\S]*?\$\$/g, ""), /^\s*(update|insert)\b/im);
});

test("the function refuses a billed LR, another party's LR, a late edit and a wrong amount", () => {
  const sql = read("database/migrations/143_add_lrs_to_bill.sql");
  for (const text of ["is already on bill", "belongs to another billing party", "its edit time is over", "do not match"]) assert.ok(sql.includes(text), text);
  assert.match(sql, /revoke all on function public\.add_lrs_to_bill[^;]+from public, anon, authenticated;/);
});

test("Edit Bill saves added LRs in one step and uses the same list as Create Bill", () => {
  const edit = read("components/billing/EditBillDialog.tsx");
  assert.match(edit, /if \(added\.length > 0\) \{[\s\S]*?await addLrsToBill\([^;]+;\s*\} else \{/);
  for (const file of ["EditBillDialog.tsx", "BillDialog.tsx"]) assert.match(read(`components/billing/${file}`), /<UnbilledLrList/, file);
});
