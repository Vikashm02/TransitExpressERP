import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { computeBillingLine } from "../lib/calculations/billingCalculations.ts";
import { financialsMismatch, isBlankRateDraft, readRateDraft } from "../components/billing/billRates.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const draft = (kind, rate, guaranteedWeight = "") => ({ kind, rate, guaranteedWeight });
const typed = (...args) => readRateDraft(draft(...args)).rate;
const lr = { billRateType: "Per Ton (Unloading)", billRate: 1900, guaranteedWeight: 0, loadingWeight: 30 };
const pod = { unloadingWeight: 29 };

test("the bill is calculated from the typed rate, on the weight chosen for the bill", () => {
  const line = (rate, basis, p = pod) => computeBillingLine({ ...lr, ...rate }, p, basis);
  assert.deepEqual(line(typed("Per Ton", "1,950"), "loading"), { ready: true, weight: 30, rate: 1950, freight: 58500 });
  assert.deepEqual(line(typed("Per Ton", "1950"), "unloading"), { ready: true, weight: 29, rate: 1950, freight: 56550 });
  assert.equal(line(typed("Fixed", "22000"), "loading").freight, 22000);
  assert.deepEqual(line(typed("Guaranteed Weight", "1460", "25"), "unloading", null), { ready: true, weight: 25, rate: 1460, freight: 36500 });
  assert.equal(line(typed("Per Ton", "1950"), "unloading", null).ready, false);
});

test("a blank, zero or unclear rate is never accepted", () => {
  assert.ok(isBlankRateDraft(draft("Fixed", " ")));
  for (const rate of ["", "0", "abc", "-5", "1900/-", "1e5"]) assert.equal(typed("Per Ton", rate), null, rate);
  assert.equal(typed("", "1900"), null);
  assert.match(readRateDraft(draft("Guaranteed Weight", "1460")).error, /guaranteed weight/);
});

test("Financials is compared on rate, type and guaranteed weight", () => {
  assert.equal(financialsMismatch(lr, typed("Per Ton", "1900")), null);
  assert.equal(financialsMismatch(lr, typed("Per Ton", "1950")), "Financials: ₹1,900 per MT, this bill: ₹1,950 per MT");
  assert.equal(financialsMismatch(lr, typed("Fixed", "1900")), "Financials: ₹1,900 per MT, this bill: ₹1,900 fixed");
  assert.equal(financialsMismatch({ ...lr, billRateType: "Fixed", billRate: 0 }, typed("Fixed", "22000")), "no bill rate in Financials yet, this bill: ₹22,000 fixed");
  const guaranteed = { billRateType: "Guaranteed Weight", billRate: 1460, guaranteedWeight: 25 };
  assert.equal(financialsMismatch(guaranteed, typed("Guaranteed Weight", "1460", "25")), null);
  assert.match(financialsMismatch(guaranteed, typed("Guaranteed Weight", "1460", "26")), /25 MT guaranteed, this bill: ₹1,460 × 26 MT/);
});

test("the typed rate never goes to the LR or Financials", () => {
  for (const file of ["BillDialog.tsx", "EditBillDialog.tsx", "UnbilledLrList.tsx", "useUnbilledLrs.ts", "BillRateFields.tsx", "RateCheckDialog.tsx", "billRates.ts", "BillingBulkUploadDialog.tsx"]) {
    assert.doesNotMatch(read(`components/billing/${file}`), /updateLR|updateLrFinancials|update_lr_financials|LorryExpense\(/, file);
  }
  assert.match(read("components/billing/BillingListPage.tsx"), /updateLR\(lr\.id, \{ \.\.\.lr, status: "Billed" \}\)/);
});
