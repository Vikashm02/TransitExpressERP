-- 130: bulk "Pay advances" in Financials.
--
-- A Driver Advance 1/2 amount without a date is a PLANNED advance (pending).
-- In the evening the Financials user pays one beneficiary at once, e.g.
-- 4 x 20,000 = 80,000, and records it here:
--   * the user picks the payment date (any date, never filled automatically)
--     and types the amount paid, which must equal the total of the ticked
--     pending advances, or nothing is saved;
--   * each ticked advance keeps its own amount; only its date is filled;
--   * an advance that is no longer pending (already dated, amount changed or
--     removed since the screen loaded) stops the whole payment;
--   * no 48-hour limit (owner's decision): any user with Financials create
--     or edit permission can record it. Nothing else on Financials or LRs
--     changes.
-- Rollback: drop function public.pay_pending_advances(jsonb, date, numeric);

begin;

create or replace function public.pay_pending_advances(p_items jsonb, p_payment_date date, p_amount numeric)
returns jsonb
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_item jsonb;
  v_row public.lorry_expenses;
  v_slot int;
  v_expected numeric;
  v_total numeric := 0;
  v_count int := 0;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not (public.has_permission('lorry_expenses', 'create_view') or public.has_permission('lorry_expenses', 'edit')) then
    raise exception 'Not permitted to record advance payments';
  end if;
  if p_payment_date is null then raise exception 'Choose the payment date.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Tick at least one pending advance.';
  end if;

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
    v_total := v_total + v_expected;
    v_count := v_count + 1;
  end loop;

  if round(coalesce(p_amount, -1), 2) <> round(v_total, 2) then
    raise exception 'Amount paid (%) does not match the total of the ticked advances (%). Correct the advance amounts first. Nothing was saved.', p_amount, v_total;
  end if;

  return jsonb_build_object('advancesPaid', v_count, 'total', v_total, 'paymentDate', p_payment_date);
end;
$$;

revoke all on function public.pay_pending_advances(jsonb, date, numeric) from public, anon;
grant execute on function public.pay_pending_advances(jsonb, date, numeric) to authenticated;

commit;
