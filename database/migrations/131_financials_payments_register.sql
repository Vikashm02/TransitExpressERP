-- 131: Financials payment register — advance estimate, Pay balance, credit
-- carry-forward and numbered receipts (owner's design).
--
--  * lorry_expenses.advance_hire_type: the hire type used only to ESTIMATE
--    the advance (default Per Ton (Loading) on the LR's loading weight).
--    The real Hire Type stays on the LR and is used for the final balance.
--  * financial_payments / financial_payment_lines: every bulk payment is
--    recorded with a receipt number (ADV-0001 for advances, BAL-0001 for
--    balances), the beneficiary, payment date, the LRs and amounts, and any
--    credit used. Receipts are read-only for users who can view Financials;
--    they are written only by the two functions below.
--  * pay_pending_advances (replaces 130's): same rules (user's date, typed
--    amount must match, only advance dates filled, no 48-hour limit) plus
--    credit: amount paid + credit used = total of ticked advances.
--  * pay_lr_balances: pays the balance of LRs whose POD is created. Adds the
--    balance to Final Amount Paid and sets Balance Paid On (only when it is
--    still empty). Full balance only: amount paid + credit = ticked total.
--  * Credit = earlier overpayment for that beneficiary (shown and used in the
--    next payment). Nothing touches LRs; no existing row changes.
-- Rollback: 131_..._rollback.sql.

begin;

alter table public.lorry_expenses
  add column if not exists advance_hire_type text not null default 'Per Ton (Loading)';
alter table public.lorry_expenses drop constraint if exists lorry_expenses_advance_hire_type_check;
alter table public.lorry_expenses add constraint lorry_expenses_advance_hire_type_check
  check (advance_hire_type in ('Fixed', 'Per Ton (Loading)', 'Per Ton (Unloading)', 'Guaranteed Weight'));

create table if not exists public.financial_payments (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('advance', 'balance')),
  receipt_no text not null unique,
  beneficiary text not null default '',
  payment_date date not null,
  total_due numeric not null,
  credit_used numeric not null default 0 check (credit_used >= 0),
  amount_paid numeric not null check (amount_paid >= 0),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create table if not exists public.financial_payment_lines (
  id bigint generated always as identity primary key,
  payment_id bigint not null references public.financial_payments(id),
  lorry_expense_id bigint not null,
  lr_id uuid,
  lr_number text,
  vehicle_number text,
  line_kind text not null check (line_kind in ('advance1', 'advance2', 'balance')),
  amount numeric not null
);
create table if not exists public.financial_payment_counters (
  kind text primary key,
  last_no integer not null default 0
);
insert into public.financial_payment_counters (kind, last_no) values ('advance', 0), ('balance', 0)
  on conflict (kind) do nothing;

alter table public.financial_payments enable row level security;
alter table public.financial_payment_lines enable row level security;
alter table public.financial_payment_counters enable row level security;
revoke all on public.financial_payments, public.financial_payment_lines, public.financial_payment_counters from anon, authenticated;
grant select on public.financial_payments, public.financial_payment_lines to authenticated;
drop policy if exists financial_payments_select on public.financial_payments;
create policy financial_payments_select on public.financial_payments for select to authenticated
  using (public.has_permission('lorry_expenses', 'view'));
drop policy if exists financial_payment_lines_select on public.financial_payment_lines;
create policy financial_payment_lines_select on public.financial_payment_lines for select to authenticated
  using (public.has_permission('lorry_expenses', 'view'));

-- Next receipt number for a kind (ADV-0001 / BAL-0001), locked.
create or replace function public.next_financial_receipt_no(p_kind text)
returns text
language plpgsql security definer set search_path to 'public'
as $$
declare v_no integer;
begin
  update public.financial_payment_counters set last_no = last_no + 1 where kind = p_kind returning last_no into v_no;
  if v_no is null then raise exception 'Unknown payment kind'; end if;
  return (case p_kind when 'advance' then 'ADV-' else 'BAL-' end) || lpad(v_no::text, 4, '0');
end;
$$;
revoke all on function public.next_financial_receipt_no(text) from public, anon, authenticated;

drop function if exists public.pay_pending_advances(jsonb, date, numeric);

create or replace function public.pay_pending_advances(
  p_items jsonb, p_payment_date date, p_amount numeric,
  p_credit_used numeric default 0, p_beneficiary text default '')
returns jsonb
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_item jsonb; v_row public.lorry_expenses; v_lr public.lrs;
  v_slot int; v_expected numeric; v_total numeric := 0; v_count int := 0;
  v_credit numeric := coalesce(p_credit_used, 0);
  v_payment_id bigint; v_receipt text;
  v_lines jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not (public.has_permission('lorry_expenses', 'create_view') or public.has_permission('lorry_expenses', 'edit')) then
    raise exception 'Not permitted to record advance payments';
  end if;
  if p_payment_date is null then raise exception 'Choose the payment date.'; end if;
  if v_credit < 0 then raise exception 'Credit cannot be negative.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Tick at least one pending advance.';
  end if;

  v_receipt := public.next_financial_receipt_no('advance');
  insert into public.financial_payments (kind, receipt_no, beneficiary, payment_date, total_due, credit_used, amount_paid)
    values ('advance', v_receipt, coalesce(trim(p_beneficiary), ''), p_payment_date, 0, v_credit, coalesce(p_amount, 0))
    returning id into v_payment_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_slot := (v_item->>'slot')::int;
    v_expected := (v_item->>'amount')::numeric;
    if v_slot not in (1, 2) then raise exception 'Invalid advance.'; end if;

    select * into v_row from public.lorry_expenses where id = (v_item->>'expense_id')::bigint for update;
    if not found then raise exception 'A Financials entry was not found. Refresh and try again.'; end if;

    if v_slot = 1 then
      if v_row.driver_advance_1_date is not null or coalesce(v_row.driver_advance, 0) <> v_expected or coalesce(v_row.driver_advance, 0) <= 0 then
        raise exception 'An advance changed since this screen was loaded (Financials id %). Refresh and try again. Nothing was saved.', v_row.id;
      end if;
      update public.lorry_expenses set driver_advance_1_date = p_payment_date where id = v_row.id;
    else
      if v_row.driver_advance_2_date is not null or coalesce(v_row.driver_advance_2, 0) <> v_expected or coalesce(v_row.driver_advance_2, 0) <= 0 then
        raise exception 'An advance changed since this screen was loaded (Financials id %). Refresh and try again. Nothing was saved.', v_row.id;
      end if;
      update public.lorry_expenses set driver_advance_2_date = p_payment_date where id = v_row.id;
    end if;

    select * into v_lr from public.lrs where id = v_row.lr_id;
    insert into public.financial_payment_lines (payment_id, lorry_expense_id, lr_id, lr_number, vehicle_number, line_kind, amount)
      values (v_payment_id, v_row.id, v_row.lr_id, v_lr.lr_number, v_lr.vehicle_number, 'advance' || v_slot, v_expected);
    v_lines := v_lines || jsonb_build_object('lrNumber', v_lr.lr_number, 'vehicleNumber', v_lr.vehicle_number,
      'lrDate', v_lr.lr_date, 'route', coalesce(v_lr.from_station, '') || ' → ' || coalesce(v_lr.to_station, ''),
      'kind', 'Driver Advance ' || v_slot, 'amount', v_expected);
    v_total := v_total + v_expected;
    v_count := v_count + 1;
  end loop;

  if v_credit > v_total then raise exception 'Credit used (%) is more than the total (%).', v_credit, v_total; end if;
  if round(coalesce(p_amount, -1) + v_credit, 2) <> round(v_total, 2) then
    raise exception 'Amount paid (%) plus credit (%) does not match the total of the ticked advances (%). Correct the advance amounts first. Nothing was saved.', p_amount, v_credit, v_total;
  end if;
  update public.financial_payments set total_due = v_total where id = v_payment_id;

  return jsonb_build_object('receiptNo', v_receipt, 'kind', 'advance', 'advancesPaid', v_count, 'total', v_total,
    'creditUsed', v_credit, 'amountPaid', p_amount, 'paymentDate', p_payment_date,
    'beneficiary', coalesce(trim(p_beneficiary), ''), 'lines', v_lines);
end;
$$;

create or replace function public.pay_lr_balances(
  p_items jsonb, p_payment_date date, p_amount numeric,
  p_credit_used numeric default 0, p_beneficiary text default '')
returns jsonb
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_item jsonb; v_row public.lorry_expenses; v_lr public.lrs;
  v_amount numeric; v_total numeric := 0; v_count int := 0;
  v_credit numeric := coalesce(p_credit_used, 0);
  v_payment_id bigint; v_receipt text;
  v_lines jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not (public.has_permission('lorry_expenses', 'create_view') or public.has_permission('lorry_expenses', 'edit')) then
    raise exception 'Not permitted to record balance payments';
  end if;
  if p_payment_date is null then raise exception 'Choose the payment date.'; end if;
  if v_credit < 0 then raise exception 'Credit cannot be negative.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Tick at least one LR.';
  end if;

  v_receipt := public.next_financial_receipt_no('balance');
  insert into public.financial_payments (kind, receipt_no, beneficiary, payment_date, total_due, credit_used, amount_paid)
    values ('balance', v_receipt, coalesce(trim(p_beneficiary), ''), p_payment_date, 0, v_credit, coalesce(p_amount, 0))
    returning id into v_payment_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_amount := (v_item->>'amount')::numeric;
    if v_amount is null or v_amount <= 0 then raise exception 'Balance must be more than zero.'; end if;

    select * into v_row from public.lorry_expenses where id = (v_item->>'expense_id')::bigint for update;
    if not found then raise exception 'A Financials entry was not found. Refresh and try again.'; end if;
    select * into v_lr from public.lrs where id = v_row.lr_id;
    if not exists (select 1 from public.pods p where p.lr_number = v_lr.lr_number) then
      raise exception 'LR % has no POD yet; its balance can be paid only after the POD is created.', v_lr.lr_number;
    end if;
    if v_row.balance_paid_on is not null then
      raise exception 'LR %: balance already paid on %. Refresh and try again. Nothing was saved.', v_lr.lr_number, v_row.balance_paid_on;
    end if;

    update public.lorry_expenses
      set final_amount_paid = coalesce(final_amount_paid, 0) + v_amount, balance_paid_on = p_payment_date
      where id = v_row.id;
    insert into public.financial_payment_lines (payment_id, lorry_expense_id, lr_id, lr_number, vehicle_number, line_kind, amount)
      values (v_payment_id, v_row.id, v_row.lr_id, v_lr.lr_number, v_lr.vehicle_number, 'balance', v_amount);
    v_lines := v_lines || jsonb_build_object('lrNumber', v_lr.lr_number, 'vehicleNumber', v_lr.vehicle_number,
      'lrDate', v_lr.lr_date, 'route', coalesce(v_lr.from_station, '') || ' → ' || coalesce(v_lr.to_station, ''),
      'kind', 'Balance', 'amount', v_amount);
    v_total := v_total + v_amount;
    v_count := v_count + 1;
  end loop;

  if v_credit > v_total then raise exception 'Credit used (%) is more than the total (%).', v_credit, v_total; end if;
  if round(coalesce(p_amount, -1) + v_credit, 2) <> round(v_total, 2) then
    raise exception 'Amount paid (%) plus credit (%) does not match the total balance of the ticked LRs (%). Nothing was saved.', p_amount, v_credit, v_total;
  end if;
  update public.financial_payments set total_due = v_total where id = v_payment_id;

  return jsonb_build_object('receiptNo', v_receipt, 'kind', 'balance', 'lrsPaid', v_count, 'total', v_total,
    'creditUsed', v_credit, 'amountPaid', p_amount, 'paymentDate', p_payment_date,
    'beneficiary', coalesce(trim(p_beneficiary), ''), 'lines', v_lines);
end;
$$;

revoke all on function public.pay_pending_advances(jsonb, date, numeric, numeric, text) from public, anon;
revoke all on function public.pay_lr_balances(jsonb, date, numeric, numeric, text) from public, anon;
grant execute on function public.pay_pending_advances(jsonb, date, numeric, numeric, text) to authenticated;
grant execute on function public.pay_lr_balances(jsonb, date, numeric, numeric, text) to authenticated;

commit;
