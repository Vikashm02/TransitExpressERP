import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("migration 133: private bucket, Financials-only access, no update/delete, linked through a checked RPC", () => {
  const sql = read("database/migrations/133_payment_bank_slips.sql");
  assert.match(sql, /values \('payment-slips', 'payment-slips', false, 10485760,/);
  assert.match(sql, /for select to authenticated\s+using \(bucket_id = 'payment-slips' and public\.has_permission\('lorry_expenses', 'view'\)\)/);
  assert.match(sql, /for insert to authenticated\s+with check \(\s+bucket_id = 'payment-slips'/);
  assert.doesNotMatch(sql, /for (update|delete) to/);
  assert.match(sql, /p_path not like p_receipt_no \|\| '\/%'/);
  assert.match(sql, /not exists \(select 1 from storage\.objects where bucket_id = 'payment-slips' and name = p_path\)/);
  // Changes only the bank slip columns of that payment.
  assert.match(sql, /update public\.financial_payments\s+set bank_slip_path = p_path, bank_slip_uploaded_at = now\(\), bank_slip_uploaded_by = auth\.uid\(\)\s+where id = v_id;/);
  assert.doesNotMatch(sql.split("begin;")[1], /\b(delete|drop table|drop column|truncate)\b/i);
});

test("upload while paying and later; slip is joined below the receipt in the same JPG", () => {
  const svc = read("components/services/lorryExpense.service.ts");
  assert.match(svc, /\.upload\(path, file, \{ contentType: file\.type, upsert: false \}\)/);
  assert.match(svc, /\.rpc\("set_payment_bank_slip", \{ p_receipt_no: receiptNo, p_path: path \}\)/);
  const pay = read("components/lorryExpense/PayAdvancesDialog.tsx");
  assert.match(pay, /saved = \{ \.\.\.receipt, bankSlipPath: await uploadPaymentBankSlip\(receipt\.receiptNo, bankSlip\) \};/);
  assert.match(read("components/lorryExpense/PaymentHistoryList.tsx"), /const path = await uploadPaymentBankSlip\(receiptNo, file\);/);
  const dlg = read("components/lorryExpense/PaymentReceiptShareDialog.tsx");
  // The picture waits for the slip, and the captured card includes it.
  assert.match(dlg, /if \(!receipt \|\| !mounted \|\| !companyLoaded \|\| slip\.status === "pending"\) return;/);
  assert.match(dlg, /<div ref=\{captureRef\}><ReceiptCard receipt=\{receipt\} company=\{company\} slipUrl=\{slip\.url \|\| undefined\} \/><\/div>/);
  assert.match(read("lib/bankSlipImage.ts"), /const page = await document\.getPage\(1\);/);
});

test("migration 135 backfills only missing advance receipts and never touches Financials or LRs", () => {
  const sql = read("database/migrations/135_backfill_advance_receipts.sql");
  const body = sql.split("begin;")[1];
  assert.match(body, /public\.next_financial_receipt_no\('advance'\)/);
  assert.match(body, /not exists \(select 1 from public\.financial_payment_lines pl\s+where pl\.lorry_expense_id = a\.id and pl\.line_kind = 'advance' \|\| a\.slot\)/);
  assert.doesNotMatch(body, /update public\.(lorry_expenses|lrs)|delete from|insert into public\.(lorry_expenses|lrs)/i);
  assert.match(body, /update public\.financial_payments set total_due = v_total, amount_paid = v_total where id = v_payment_id;/);
});
