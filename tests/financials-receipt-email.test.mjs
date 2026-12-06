import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("edge function: signed-in user, payment read with the user's token, details built on the server", () => {
  const fn = read("supabase/functions/email-payment-receipt/index.ts");
  assert.match(fn, /const DEFAULT_TO = "haridwar@transjitexpress\.com";/);
  assert.match(fn, /Deno\.env\.get\("PAYMENT_RECEIPT_EMAIL_TO"\) \?\? DEFAULT_TO/);
  assert.match(fn, /createClient\(supabaseUrl, anonKey, \{\s*global: \{ headers: \{ Authorization: `Bearer \$\{bearer\}` \} \}/);
  // The payment is READ with the caller's token. The server key is used only
  // after a successful send, to record the mail status (two columns).
  assert.match(fn, /await db\s*\.from\("financial_payments"\)\s*\.select\(/);
  assert.equal((fn.match(/\.update\(/g) || []).length, 1);
  assert.match(fn, /\.update\(\{ receipt_emailed_at: emailedAt, receipt_emailed_to: to\.join\(", "\) \}\)\s*\.eq\("id", payment\.id\)/);
  assert.ok(fn.indexOf("SERVICE_ROLE_KEY") > fn.indexOf("if (!res.ok)"), "server key only after the send succeeded");
  assert.doesNotMatch(fn, /\.(insert|upsert|delete|rpc)\(/);
  // Only a JPEG picture from the browser, max 8 MB.
  assert.match(fn, /image\[0\] !== 0xff \|\| image\[1\] !== 0xd8/);
  assert.match(fn, /attachments: \[\{ filename: `\$\{payment\.receipt_no\}\.jpg`/);
  assert.match(read("supabase/config.toml"), /\[functions\.email-payment-receipt\]\nverify_jwt = false/);
});

test("receipt window: mails automatically (after paying, after a slip, or never mailed); no Email button; Retry only on failure", () => {
  const dlg = read("components/lorryExpense/PaymentReceiptShareDialog.tsx");
  assert.match(dlg, /const shouldAutoEmail = autoEmail \|\| !receipt\?\.emailedAt;/);
  assert.match(dlg, /if \(shouldAutoEmail && !autoEmailedRef\.current\) \{\s*autoEmailedRef\.current = true;\s*sendEmail\(jpg\);/);
  assert.doesNotMatch(dlg, /"Email again"|>Email</);
  assert.match(dlg, /\{email\.state === "failed" && images \? \(\s*<Button[^>]*onClick=\{\(\) => sendEmail\(images\.jpg\)\}/);
  // Cannot be closed while the mail is still pending.
  assert.match(dlg, /if \(!open && mailPending\) \{/);
  const page = read("components/lorryExpense/LorryExpenseListPage.tsx");
  assert.match(page, /setReceiptAutoEmail\(true\);\s*setReceipt\(saved\);/);
  assert.match(page, /onShareReceipt=\{\(r, autoEmail\) => \{ setReceiptAutoEmail\(Boolean\(autoEmail\)\); setReceipt\(r\); \}\}/);
  assert.match(page, /key=\{receipt\?\.receiptNo \?\? "none"\}/);
  const hist = read("components/lorryExpense/PaymentHistoryList.tsx");
  assert.match(hist, /if \(updated\) onShare\(\{ \.\.\.updated, bankSlipPath: path \}, true\);/);
  assert.match(hist, /r\.emailedAt\s*\? <span/);
});

test("migration 134 adds only the two mail status columns", () => {
  const sql = read("database/migrations/134_payment_receipt_email_status.sql");
  assert.match(sql, /add column if not exists receipt_emailed_at timestamptz,\s*add column if not exists receipt_emailed_to text;/);
  assert.doesNotMatch(sql.split("begin;")[1], /\b(update|delete|insert|drop|grant)\b/i);
});

