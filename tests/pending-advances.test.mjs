import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { calculateLorrySettlement, pendingAdvances } from "../lib/calculations/lorrySettlement.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("an advance without a date is pending and not counted", () => {
  const base = { lorryHireAmount: 50000, driverAdvance: 20000, driverAdvance2: 5000 };
  const pending = calculateLorrySettlement({ ...base, driverAdvance1Date: "", driverAdvance2Date: "" });
  assert.equal(pending.totalExpenses, 0);
  assert.equal(pending.balancePayable, 50000);
  const paid1 = calculateLorrySettlement({ ...base, driverAdvance1Date: "2026-12-04", driverAdvance2Date: "" });
  assert.equal(paid1.totalExpenses, 20000);
  assert.equal(paid1.balancePayable, 30000);
  // Older callers without dates keep the old behaviour.
  assert.equal(calculateLorrySettlement(base).balancePayable, 25000);
  assert.deepEqual(pendingAdvances({ driverAdvance: 20000, driverAdvance1Date: "", driverAdvance2: 5000, driverAdvance2Date: "2026-12-04" }), [{ slot: 1, amount: 20000 }]);
});

test("Financials screens pass the advance dates; filter, summary and Pay advances exist", () => {
  for (const p of ["components/lorryExpense/LorryExpenseListPage.tsx", "components/lorryExpense/LorryExpenseDialog.tsx"]) {
    const src = read(p);
    assert.match(src, /driverAdvance1Date: (expense|values)\.driverAdvance1Date,/, p);
    assert.match(src, /driverAdvance2Date: (expense|values)\.driverAdvance2Date,/, p);
  }
  const page = read("components/lorryExpense/LorryExpenseListPage.tsx");
  assert.match(page, /\{ value: "pending", label: "Pending advances \(no date\)" \}/);
  assert.match(page, /label="Advance entered on"/);
  assert.match(page, /<PayAdvancesDialog/);
});

test("Pay advances: user date, amount must match, only dates filled, no 48h limit", () => {
  const dialog = read("components/lorryExpense/PayAdvancesDialog.tsx");
  assert.match(dialog, /const \[paymentDate, setPaymentDate\] = useState\(""\);/, "payment date is never pre-filled");
  assert.match(dialog, /const mismatch = amount !== null && Math\.round\(amount \* 100\) !== Math\.round\(toPay \* 100\);/);
  assert.match(dialog, /const toPay = round2\(total - creditUsed\);/);
  const mig = read("database/migrations/130_pay_pending_advances.sql");
  assert.match(mig, /update public\.lorry_expenses set driver_advance_1_date = p_payment_date where id = v_row\.id;/);
  assert.match(mig, /update public\.lorry_expenses set driver_advance_2_date = p_payment_date where id = v_row\.id;/);
  assert.match(mig, /does not match the total of the ticked advances/);
  assert.doesNotMatch(mig, /48h|staff_within/);
  assert.doesNotMatch(mig, /public\.lrs/);
});

test("Pay advances shows all pending advances until a beneficiary is chosen", () => {
  const dialog = read("components/lorryExpense/PayAdvancesDialog.tsx");
  assert.match(dialog, /<AllPendingOverview groups=\{groups\} onChoose=\{chooseBeneficiary\} noun=\{noun\} \/>/);
  assert.match(dialog, /\{ value: ALL_BENEFICIARIES, label: `All beneficiaries \(all pending \$\{noun\}s\)` \}/);
  // Paying stays per beneficiary: the submit button only appears once one is chosen.
  assert.match(dialog, /\{beneficiary && !showHistory \? \(\s+<Button disabled=/);
});
