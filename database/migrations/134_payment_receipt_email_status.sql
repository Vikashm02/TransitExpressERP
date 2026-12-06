-- 134: receipt mail status on Financials payments.
--
-- Receipts are emailed automatically (edge function email-payment-receipt).
-- After the email service accepts a mail, the function records when and to
-- whom it went, so the receipt window and Payment history can show
-- "Mailed ... / Not mailed".
--
-- Two nullable columns; existing payments stay NULL (shown as "Not mailed").
-- Written only by the edge function (server key, these two columns only);
-- signed-in users still cannot update financial_payments.
-- Rollback: alter table public.financial_payments
--             drop column if exists receipt_emailed_at, drop column if exists receipt_emailed_to;

begin;

alter table public.financial_payments
  add column if not exists receipt_emailed_at timestamptz,
  add column if not exists receipt_emailed_to text;

commit;
