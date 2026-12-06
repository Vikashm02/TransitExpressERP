import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("Pay advances / Pay balance: Payment history next to Cancel, each receipt can be shared again", () => {
  const dialog = read("components/lorryExpense/PayAdvancesDialog.tsx");
  assert.match(dialog, /setShowHistory\(\(v\) => !v\)/);
  assert.match(dialog, /"Payment history"/);
  assert.match(dialog, /<PaymentHistoryList\s+key=\{historyRefreshKey\}\s+kind=\{mode\}/);
  // Pay button only on the pay view.
  assert.match(dialog, /\{beneficiary && !showHistory \? \(/);
  const page = read("components/lorryExpense/LorryExpenseListPage.tsx");
  assert.match(page, /onShareReceipt=\{\(r, autoEmail\) => \{ setReceiptAutoEmail\(Boolean\(autoEmail\)\); setReceipt\(r\); \}\}/);
  const list = read("components/lorryExpense/PaymentHistoryList.tsx");
  assert.match(list, /onClick=\{\(\) => onShare\(r\)\}/);
});

test("payment history is read-only, from the payment register", () => {
  const svc = read("components/services/lorryExpense.service.ts");
  const fn = svc.slice(svc.indexOf("export async function getPaymentHistory"), svc.indexOf("/** Credit already used per beneficiary"));
  assert.match(fn, /\.from\("financial_payments"\)\s*\.select\(/);
  assert.match(fn, /\.eq\("kind", kind\)/);
  assert.doesNotMatch(fn, /\.(insert|update|upsert|delete|rpc)\(/);
});

test("Add Financials LR search hides LRs that already have Financials", () => {
  const ac = read("components/lorryExpense/FinancialsLrAutocomplete.tsx");
  assert.match(ac, /Promise\.all\(\[getLRs\(\), getLrIdsWithFinancials\(\)\]\)/);
  assert.match(ac, /!usedLrIds\.has\(String\(lr\.id\)\) && matchesFinancialsLrQuery\(lr, q\)/);
  assert.match(ac, /already\{" "\}/);
  const svc = read("components/services/lorryExpense.service.ts");
  assert.match(svc, /export async function getLrIdsWithFinancials\(\): Promise<Set<string>>/);
});

test("receipt share sends searchable details (one line per LR) as the WhatsApp caption", () => {
  const dlg = read("components/lorryExpense/PaymentReceiptShareDialog.tsx");
  assert.match(dlg, /lines\.push\(`\$\{l\.lrNumber\} \| \$\{l\.vehicleNumber \|\| "-"\} \| \$\{l\.kind\} \| \$\{money\(l\.amount\)\}`\)/);
  assert.match(dlg, /shareImageNatively\(file, \{ title, text \}\)/);
  assert.match(dlg, /nav\.share\(\{ files: \[file\], title, text \}\)/);
  assert.match(dlg, /\.writeText\(receiptCaption\(receipt\)\)/);
});

test("computers: WhatsApp button copies the picture and opens WhatsApp with the details typed", () => {
  const dlg = read("components/lorryExpense/PaymentReceiptShareDialog.tsx");
  assert.match(dlg, /`whatsapp:\/\/send\?text=\$\{encodeURIComponent\(receiptCaption\(receipt\)\)\}`/);
  // Picture copied first, WhatsApp opened only after the copy worked.
  assert.match(dlg, /\.write\(\[new ClipboardItem\(\{ "image\/png": images\.png \}\)\]\)\s*\.then\(\(\) => \{\s*setWhatsAppHint\([\s\S]*?link\.click\(\);/);
  assert.match(dlg, /\{isComputer \? \(/);
});

test("receipt slip shows each LR's lorry hire rate (read from the LR)", () => {
  const svc = read("components/services/lorryExpense.service.ts");
  assert.match(svc, /export function formatHireRate\(type: unknown, rate: unknown\): string/);
  assert.match(svc, /\.from\("lrs"\)\.select\("lr_number, lorry_hire_type, lorry_hire_rate"\)/);
  assert.equal((svc.match(/return withHireRates\(toReceipt\(data\)\);/g) || []).length, 2);
  assert.match(svc, /hireRate: formatHireRate\(lr\.lorry_hire_type, lr\.lorry_hire_rate\)/);
  const dlg = read("components/lorryExpense/PaymentReceiptShareDialog.tsx");
  assert.match(dlg, /"Route", "Hire rate", isBalance \? "For" : "Advance", "Amount"/);
  assert.match(dlg, /\{l\.hireRate \|\| "—"\}/);
});
