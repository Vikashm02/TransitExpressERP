-- 143: Add more LRs to an existing bill (Edit Bill).
--
-- add_lrs_to_bill() saves the new LR lines, the bill's new totals, its date,
-- PO number and (when given) extra charges in one step: all of it or nothing.
-- It only ever ADDS lines. The LRs already on the bill, their weights, rates
-- and freight, and the bill number and party are never changed or removed.
-- Every use is kept in bill_lr_history.
--
-- Adds one table and one function. Changes no existing row.

begin;

create table public.bill_lr_history (
  id bigint generated always as identity primary key,
  bill_id bigint not null,
  bill_number text not null,
  added_lrs jsonb not null,
  before_totals jsonb not null,
  after_totals jsonb not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
alter table public.bill_lr_history enable row level security;
revoke all on public.bill_lr_history from public, anon, authenticated;
grant select on public.bill_lr_history to authenticated;
create policy bill_lr_history_select on public.bill_lr_history for select to authenticated using (public.is_admin());

-- p_lines: [{lr_id, weight, rate, freight, guaranteed}]
-- p_charges: the bill's full list of extra charges, or null to keep them as they are.
create function public.add_lrs_to_bill(p_bill_id bigint, p_bill_date date, p_po_number text, p_lines jsonb, p_charges jsonb default null)
returns numeric language plpgsql security definer set search_path = '' as $$
declare
  v_bill public.bills; v_after public.bills; v_lr public.lrs; v_item jsonb; v_party text; v_other text;
  v_weight numeric; v_rate numeric; v_freight numeric; v_add_weight numeric := 0; v_add_freight numeric := 0;
  v_guaranteed boolean := false; v_added jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'Please sign in again.'; end if;
  select * into v_bill from public.bills where id = p_bill_id for update;
  if not found then raise exception 'This bill was not found. Nothing was saved.'; end if;
  if not (public.has_permission('billing', 'edit') and public.staff_within_48h_edit_window(v_bill.created_at)) then
    raise exception 'You do not have permission to change this bill, or its edit time is over. Nothing was saved.';
  end if;
  if p_bill_date is null then raise exception 'Bill date is required. Nothing was saved.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 500 then
    raise exception 'The LRs to add could not be read. Nothing was saved.';
  end if;
  select upper(trim(name)) into v_party from public.billing_parties where id = v_bill.billing_party_id;

  for v_item in select value from jsonb_array_elements(p_lines) order by value ->> 'lr_id' loop
    select * into v_lr from public.lrs where id = (v_item ->> 'lr_id')::uuid for update;
    if not found or coalesce(v_lr.entry_status, 'final') <> 'final' then
      raise exception 'An LR was not found or is still a draft. Nothing was saved.';
    end if;
    select b.bill_number into v_other from public.bill_lrs l join public.bills b on b.id = l.bill_id where l.lr_id = v_lr.id;
    if found then raise exception '% is already on bill %. Nothing was saved.', v_lr.lr_number, v_other; end if;
    -- Same party rule as the list on screen: older LRs have only the name.
    if (case when v_lr.billing_party_id is not null then v_lr.billing_party_id = v_bill.billing_party_id
             else upper(trim(v_lr.customer)) = v_party end) is not true then
      raise exception '% belongs to another billing party. Nothing was saved.', v_lr.lr_number;
    end if;

    v_weight := (v_item ->> 'weight')::numeric;
    v_rate := (v_item ->> 'rate')::numeric;
    v_freight := (v_item ->> 'freight')::numeric;
    if coalesce(v_weight, -1) < 0 or coalesce(v_rate, 0) <= 0 or coalesce(v_freight, 0) <= 0
        or (abs(v_freight - v_rate) > 0.01 and abs(v_freight - v_weight * v_rate) > 0.01) then
      raise exception 'The weight, rate and freight of % do not match. Nothing was saved.', v_lr.lr_number;
    end if;

    insert into public.bill_lrs (bill_id, lr_id, weight, rate, freight) values (p_bill_id, v_lr.id, v_weight, v_rate, v_freight);
    v_add_weight := v_add_weight + v_weight;
    v_add_freight := v_add_freight + v_freight;
    v_guaranteed := v_guaranteed or coalesce((v_item ->> 'guaranteed')::boolean, false);
    v_added := v_added || jsonb_build_object('lr_id', v_lr.id, 'lr_number', v_lr.lr_number, 'weight', v_weight, 'rate', v_rate, 'freight', v_freight);

    -- Same as Create Bill: only the status changes, and a problem on an old LR
    -- never stops the bill.
    if v_lr.status is distinct from 'Billed' then
      begin
        update public.lrs set status = 'Billed' where id = v_lr.id;
      exception when others then
        raise warning '% could not be marked Billed: %', v_lr.lr_number, sqlerrm;
      end;
    end if;
  end loop;

  update public.bills set
    bill_date = p_bill_date,
    po_number = coalesce(p_po_number, ''),
    total_weight = total_weight + v_add_weight,
    total_freight = total_freight + v_add_freight,
    grand_total = grand_total + v_add_freight,
    -- A guaranteed weight is neither loading nor unloading (as in Create Bill).
    weight_basis = case when v_guaranteed then null else weight_basis end
  where id = p_bill_id;

  -- Last, so a charge can be for an LR added just now.
  if p_charges is not null then perform public.save_bill_charges(p_bill_id, p_charges); end if;

  select * into v_after from public.bills where id = p_bill_id;
  insert into public.bill_lr_history (bill_id, bill_number, added_lrs, before_totals, after_totals, changed_by)
  values (p_bill_id, v_bill.bill_number, v_added,
    jsonb_build_object('weight', v_bill.total_weight, 'freight', v_bill.total_freight, 'grand_total', v_bill.grand_total),
    jsonb_build_object('weight', v_after.total_weight, 'freight', v_after.total_freight, 'grand_total', v_after.grand_total),
    auth.uid());
  return v_after.grand_total;
end;
$$;

revoke all on function public.add_lrs_to_bill(bigint, date, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.add_lrs_to_bill(bigint, date, text, jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
