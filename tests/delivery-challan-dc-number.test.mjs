import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("migration 132 only adds a nullable dc_number column", () => {
  const sql = read("database/migrations/132_delivery_challan_dc_number.sql");
  assert.match(sql, /alter table public\.delivery_challans add column if not exists dc_number text;/);
  // The executed part (after "begin;") changes no rows and drops nothing.
  assert.doesNotMatch(sql.split("begin;")[1], /\b(update|delete|insert|drop)\b/i);
});

test("DC entry: optional DC No; blank is saved as NULL", () => {
  assert.match(read("components/deliveryChallan/deliveryChallan.schema.ts"), /dcNumber: z\.string\(\)\.trim\(\)\.max\(50/);
  assert.match(read("components/deliveryChallan/DeliveryChallanDialog.tsx"), /onChange=\{\(e\) => update\("dcNumber", e\.target\.value\)\}/);
  assert.match(read("components/services/deliveryChallan.service.ts"), /dc_number: values\.dcNumber\?\.trim\(\) \|\| null/);
});

test("DC print: DC NO label and number only when filled", () => {
  const overlay = read("components/deliveryChallan/deliveryChallanPdfOverlay.ts");
  assert.match(overlay, /if \(dcNumber\) \{\s*draws\.push\(\[FIELDS\.dcNumberLabel, "DC NO"\], \[FIELDS\.dcNumber, dcNumber\]\);/);
  const print = read("components/deliveryChallan/DeliveryChallanPrint.tsx");
  assert.match(print, /\{challan\.dcNumber\?\.trim\(\) \? \(/);
});
