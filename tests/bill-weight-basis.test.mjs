import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { computeBillingLine } from "../lib/calculations/billingCalculations.ts";
import { weightHeading } from "../components/billing/billPrintLayout.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const lr = (billRateType, billRate = 1000) => ({ billRateType, billRate, loadingWeight: 30, guaranteedWeight: 25 });
const pod = { unloadingWeight: 29 };

test("per-ton LRs are charged on the weight chosen for the bill", () => {
  for (const type of ["Per Ton (Loading)", "Per Ton (Unloading)"]) {
    assert.deepEqual(computeBillingLine(lr(type), pod, "loading"), { ready: true, weight: 30, rate: 1000, freight: 30000 });
    assert.deepEqual(computeBillingLine(lr(type), pod, "unloading"), { ready: true, weight: 29, rate: 1000, freight: 29000 });
  }
});

test("a fixed amount never changes, only the weight shown", () => {
  assert.deepEqual(computeBillingLine(lr("Fixed", 50000), pod, "loading"), { ready: true, weight: 30, rate: 50000, freight: 50000 });
  assert.deepEqual(computeBillingLine(lr("Fixed", 50000), pod, "unloading"), { ready: true, weight: 29, rate: 50000, freight: 50000 });
});

test("unloading weight without a POD cannot be billed and never falls back to loading", () => {
  for (const type of ["Fixed", "Per Ton (Loading)", "Per Ton (Unloading)"]) {
    for (const missing of [undefined, { unloadingWeight: 0 }]) {
      assert.deepEqual(computeBillingLine(lr(type), missing, "unloading"), { ready: false, weight: 0, rate: 1000, freight: 0 });
    }
  }
});

test("guaranteed weight ignores the choice; no choice keeps the old rules", () => {
  assert.equal(computeBillingLine(lr("Guaranteed Weight"), pod, "unloading").freight, 25000);
  assert.equal(computeBillingLine(lr("Fixed"), pod).weight, 30);
  assert.equal(computeBillingLine(lr("Per Ton (Loading)"), pod).weight, 30);
  assert.equal(computeBillingLine(lr("Per Ton (Unloading)"), pod).weight, 29);
  assert.equal(computeBillingLine(lr("Per Ton (Unloading)"), undefined).ready, false);
});

test("the printed heading names the weight; older bills keep WEIGHT", () => {
  assert.equal(weightHeading("loading"), "LOADING WEIGHT");
  assert.equal(weightHeading("unloading"), "UNLOADING WEIGHT");
  assert.equal(weightHeading(null), "WEIGHT");
  const print = read("components/billing/BillPrint.tsx");
  assert.equal(print.match(/<th>\{weightHeading\(bill\.weightBasis\)\}<\/th>/g).length, 2);
});

test("only LRs that can be billed are saved, and the choice is stored", () => {
  const dialog = read("components/billing/BillDialog.tsx");
  assert.match(dialog, /const lrIds = selectedRows\.map/);
  assert.match(read("components/billing/useUnbilledLrs.ts"), /row\.ready && selectedLrIds\.has/);
  assert.match(read("components/services/billing.service.ts"), /weight_basis: values\.weightBasis \?\? null/);
});
