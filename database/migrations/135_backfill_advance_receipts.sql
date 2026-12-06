-- 135: receipts for advances that were paid without one (one-time backfill).
--
-- Advances whose date was filled before the payment register existed
-- (Pay advances before migration 131) or typed straight into the Financials
-- form have no ADV receipt, so they do not appear in Payment history and
-- cannot be shared or mailed. This creates the missing receipts:
--
-- * one receipt per beneficiary per payment date (the advance's date), the
--   same grouping as Pay advances; numbered from the normal ADV series
--   (next_financial_receipt_no), oldest date first, then beneficiary;
-- * one line per advance with its own amount; total = amount paid = the sum;
--   no credit;
-- * only advances with an amount and a date and no receipt line yet, so it
--   is safe to run again (it then creates nothing).
--
-- Only financial_payments, financial_payment_lines and the ADV counter are
-- written. Financials entries, LRs and amounts are NOT changed.
-- The new receipts show "Not sent" for mail until they are opened.
-- Rollback (only these receipts): delete their lines and payments by the
-- receipt numbers reported when this ran, and set the ADV counter back.

begin;

do $backfill$
declare
  g record;
  ln record;
  v_receipt text;
  v_payment_id bigint;
  v_total numeric;
begin
  for g in
    with adv as (
      select e.id, 1 as slot, e.driver_advance as amount, e.driver_advance_1_date as paid_on,
             coalesce(trim(e.beneficiary_name), '') as beneficiary
        from public.lorry_expenses e
       where e.driver_advance_1_date is not null and coalesce(e.driver_advance, 0) > 0
      union all
      select e.id, 2, e.driver_advance_2, e.driver_advance_2_date, coalesce(trim(e.beneficiary_name), '')
        from public.lorry_expenses e
       where e.driver_advance_2_date is not null and coalesce(e.driver_advance_2, 0) > 0
    )
    select a.paid_on, upper(a.beneficiary) as bkey, min(a.beneficiary) as beneficiary
      from adv a
     where not exists (select 1 from public.financial_payment_lines pl
                        where pl.lorry_expense_id = a.id and pl.line_kind = 'advance' || a.slot)
     group by a.paid_on, upper(a.beneficiary)
     order by a.paid_on, (upper(a.beneficiary) = ''), upper(a.beneficiary)
  loop
    v_receipt := public.next_financial_receipt_no('advance');
    insert into public.financial_payments (kind, receipt_no, beneficiary, payment_date, total_due, credit_used, amount_paid)
      values ('advance', v_receipt, g.beneficiary, g.paid_on, 0, 0, 0)
      returning id into v_payment_id;
    v_total := 0;

    for ln in
      with adv as (
        select e.id, e.lr_id, 1 as slot, e.driver_advance as amount, e.driver_advance_1_date as paid_on,
               coalesce(trim(e.beneficiary_name), '') as beneficiary
          from public.lorry_expenses e
         where e.driver_advance_1_date is not null and coalesce(e.driver_advance, 0) > 0
        union all
        select e.id, e.lr_id, 2, e.driver_advance_2, e.driver_advance_2_date, coalesce(trim(e.beneficiary_name), '')
          from public.lorry_expenses e
         where e.driver_advance_2_date is not null and coalesce(e.driver_advance_2, 0) > 0
      )
      select adv.*, l.lr_number, l.vehicle_number
        from adv left join public.lrs l on l.id = adv.lr_id
       where adv.paid_on = g.paid_on and upper(adv.beneficiary) = g.bkey
         and not exists (select 1 from public.financial_payment_lines pl
                          where pl.lorry_expense_id = adv.id and pl.line_kind = 'advance' || adv.slot)
       order by l.lr_number, adv.slot
    loop
      insert into public.financial_payment_lines (payment_id, lorry_expense_id, lr_id, lr_number, vehicle_number, line_kind, amount)
        values (v_payment_id, ln.id, ln.lr_id, ln.lr_number, ln.vehicle_number, 'advance' || ln.slot, ln.amount);
      v_total := v_total + ln.amount;
    end loop;

    update public.financial_payments set total_due = v_total, amount_paid = v_total where id = v_payment_id;
    raise notice 'Created % for "%" on %: %', v_receipt, g.beneficiary, g.paid_on, v_total;
  end loop;
end
$backfill$;

commit;
