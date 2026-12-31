import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chargesTotal, newChargeDraft, readChargeDrafts } from "../components/billing/billCharges.ts";
import { chargeRowText } from "../components/billing/billPrintLayout.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const draft = (lrId, description, amount) => ({ ...newChargeDraft(), lrId, description, amount });

test("typed charges become amounts; empty rows are ignored", () => {
  const { charges, error } = readChargeDrafts([draft("a", " Detention, 3 days ", "7,500"), draft("", "", ""), draft("", "Loading", "10.5")], ["a"]);
  assert.equal(error, null);
  assert.deepEqual(charges, [
    { lrId: "a", description: "Detention, 3 days", amount: 7500 },
    { lrId: "", description: "Loading", amount: 10.5 },
  ]);
  assert.equal(chargesTotal(charges), 7510.5);
});

test("a charge without amount, description or a billed LR is refused", () => {
  for (const bad of [draft("a", "Detention", ""), draft("a", "Detention", "0"), draft("a", "Detention", "-5"), draft("a", "Detention", "abc"), draft("a", "", "500"), draft("b", "Detention", "500")]) {
    const result = readChargeDrafts([bad], ["a"]);
    assert.ok(result.error);
    assert.deepEqual(result.charges, []);
  }
});

test("a half-typed amount never breaks the total on screen", () => {
  assert.equal(chargesTotal([{ amount: "abc" }, { amount: "1,000" }, { amount: "" }]), 1000);
  assert.equal(chargesTotal([{ amount: 0.1 }, { amount: 0.2 }]), 0.3);
});

test("printed charge row names the LR, or nothing for the whole bill", () => {
  assert.equal(chargeRowText("Detention", "LR01234"), "LR 01234: Detention");
  assert.equal(chargeRowText("Detention", undefined), "Detention");
});

test("the migration touches only grand_total, and only inside the save function", () => {
  const sql = read("database/migrations/139_bill_extra_charges.sql");
  assert.doesNotMatch(sql, /alter table public\.(?!bill_charge)|drop |truncate/i);
  const updates = sql.match(/update public\.[^;]+;/g);
  assert.deepEqual(updates, ["update public.bills set grand_total = total_freight + v_total where id = p_bill_id;"]);
  assert.doesNotMatch(sql.replace(/\$\$[\s\S]*?\$\$/g, ""), /^\s*(update|delete|insert)\b/im);
});

test("both print places pass the charges, and editing saves them only when changed", () => {
  for (const file of ["components/billing/ShareBillDialog.tsx", "app/billing/[id]/print/page.tsx"]) assert.match(read(file), /charges=\{detail\.charges\}/);
  assert.match(read("components/billing/EditBillDialog.tsx"), /if \(chargesChanged\) await saveBillCharges/);
});
