import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("edge function: signed-in user, payment read with the user's token, details built on the server", () => {
  const fn = read("supabase/functions/email-payment-receipt/index.ts");
  assert.match(fn, /const DEFAULT_TO = "haridwar@transjitexpress\.com";/);
  assert.match(fn, /Deno\.env\.get\("PAYMENT_RECEIPT_EMAIL_TO"\) \?\? DEFAULT_TO/);
  assert.match(fn, /createClient\(supabaseUrl, anonKey, \{\s*global: \{ headers: \{ Authorization: `Bearer \$\{bearer\}` \} \}/);
  assert.doesNotMatch(fn, /SERVICE_ROLE|service_role/);
  assert.match(fn, /\.from\("financial_payments"\)/);
  assert.doesNotMatch(fn, /\.(insert|update|upsert|delete|rpc)\(/);
  // Only a JPEG picture from the browser, max 8 MB.
  assert.match(fn, /image\[0\] !== 0xff \|\| image\[1\] !== 0xd8/);
  assert.match(fn, /attachments: \[\{ filename: `\$\{payment\.receipt_no\}\.jpg`/);
  assert.match(read("supabase/config.toml"), /\[functions\.email-payment-receipt\]\nverify_jwt = false/);
});

test("receipt window: emails automatically once after a payment; Email button otherwise", () => {
  const dlg = read("components/lorryExpense/PaymentReceiptShareDialog.tsx");
  assert.match(dlg, /if \(autoEmail && !autoEmailedRef\.current\) \{\s*autoEmailedRef\.current = true;\s*sendEmail\(jpg\);/);
  assert.match(dlg, /onClick=\{\(\) => images && sendEmail\(images\.jpg\)\}/);
  const page = read("components/lorryExpense/LorryExpenseListPage.tsx");
  assert.match(page, /setReceiptAutoEmail\(true\);\s*setReceipt\(saved\);/);
  assert.match(page, /onShareReceipt=\{\(r\) => \{ setReceiptAutoEmail\(false\); setReceipt\(r\); \}\}/);
  assert.match(page, /key=\{receipt\?\.receiptNo \?\? "none"\}/);
});
