import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";


const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
test("advance estimate uses the advance hire type; Financials use the POD's unloading weight", () => {
  const helpers = read("lib/calculations/financialsWeights.ts");
  assert.match(helpers, /return pod > 0 \? \{ \.\.\.lr, unloadingWeight: pod \} : lr;/);
  assert.match(helpers, /calculateLR\(\{ \.\.\.withPodUnloadingWeight\(lr, podUnloadingWeight\), lorryHireType: advanceHireType \}\)\.lorryHireAmount/);
  for (const p of ["components/lorryExpense/LorryExpenseListPage.tsx", "components/lorryExpense/LorryExpenseDialog.tsx"]) {
    assert.match(read(p), /calculateLR\(withPodUnloadingWeight\(/, p);
  }
  const dialog = read("components/lorryExpense/LorryExpenseDialog.tsx");
  assert.match(dialog, /label="Hire type for advance"/);
  assert.match(dialog, /label="Advance amount \(estimate\)"/);
});

test("database: numbered receipts, credit, pay balance only after POD, full balance only, LRs untouched", () => {
  const mig = read("database/migrations/131_financials_payments_register.sql");
  assert.match(mig, /'ADV-' else 'BAL-'/);
  assert.match(mig, /if not exists \(select 1 from public\.pods p where p\.lr_number = v_lr\.lr_number\) then/);
  assert.match(mig, /round\(coalesce\(p_amount, -1\) \+ v_credit, 2\) <> round\(v_total, 2\)/);
  assert.match(mig, /set final_amount_paid = coalesce\(final_amount_paid, 0\) \+ v_amount, balance_paid_on = p_payment_date/);
  assert.match(mig, /if v_row\.balance_paid_on is not null then/);
  assert.doesNotMatch(mig, /update public\.lrs/);
  assert.doesNotMatch(mig, /\bdelete\s+from\b/i);
});

test("screens: Pay balance mode, credit shown, receipt JPG share after saving", () => {
  const dialog = read("components/lorryExpense/PayAdvancesDialog.tsx");
  assert.match(dialog, /if \(row\.hasPod && row\.balancePayable > 0 && !row\.balancePaidOn\)/);
  assert.match(dialog, /if \(row\.hasPod && row\.balancePayable < 0\) groupFor\(row\)\.credit \+= -row\.balancePayable;/);
  assert.match(dialog, /Use credit from earlier overpayment/);
  const page = read("components/lorryExpense/LorryExpenseListPage.tsx");
  assert.match(page, /onClick=\{\(\) => openPay\("balance"\)\}/);
  assert.match(page, /<PaymentReceiptShareDialog\s+key=\{receipt\?\.receiptNo \?\? "none"\}\s+receipt=\{receipt\}/);
  const receipt = read("components/lorryExpense/PaymentReceiptShareDialog.tsx");
  assert.match(receipt, /toBlob\(canvas, "image\/jpeg"\)/);
  // Copy/Share need the browser's "user just clicked" permission, so the
  // image is prepared when the dialog opens, not after the click.
  assert.match(receipt, /Promise\.all\(\[toBlob\(canvas, "image\/jpeg"\), toBlob\(canvas, "image\/png"\)\]\)/);
  assert.match(receipt, /new ClipboardItem\(\{ "image\/png": images\.png \}\)/);
  // html2canvas cannot parse the theme's lab()/oklch() colours.
  assert.match(receipt, /onclone: \(clonedDoc\) => \{/);
  assert.match(receipt, /"--border": "#e5e5e5"/);
});
