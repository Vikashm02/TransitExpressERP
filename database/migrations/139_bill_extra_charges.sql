-- 139: Extra charges on a bill (detention, loading expense, ...).
--
-- bill_charges: an amount and a description, for one LR of the bill or for the
-- whole bill. save_bill_charges() replaces a bill's charges and sets
-- grand_total = total_freight + charges in one step, so the bill, ledger and
-- outstanding always agree. Freight, weight, rate and LRs are never touched.
-- Every save is kept in bill_charge_history.
--
-- Adds two tables and one function. Changes no existing row.

begin;

create table public.bill_charges (
  id bigint generated always as identity primary key,
  bill_id bigint not null references public.bills(id) on delete cascade,
  lr_id uuid references public.lrs(id),
  description text not null check (length(trim(description)) between 1 and 200),
  amount numeric not null check (amount > 0),
  created_at timestamptz not null default now()
);
create index bill_charges_bill_idx on public.bill_charges (bill_id);

create table public.bill_charge_history (
  id bigint generated always as identity primary key,
  bill_id bigint not null,
  bill_number text not null,
  before_charges jsonb not null,
  after_charges jsonb not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

alter table public.bill_charges enable row level security;
alter table public.bill_charge_history enable row level security;
revoke all on public.bill_charges, public.bill_charge_history from public, anon, authenticated;
grant select on public.bill_charges, public.bill_charge_history to authenticated;
create policy bill_charges_select on public.bill_charges for select to authenticated using (public.has_permission('billing', 'view'));
create policy bill_charge_history_select on public.bill_charge_history for select to authenticated using (public.is_admin());

create function public.save_bill_charges(p_bill_id bigint, p_charges jsonb)
returns numeric language plpgsql security definer set search_path = '' as $$
declare v_bill public.bills; v_item jsonb; v_before jsonb; v_after jsonb; v_has_lines boolean; v_lr uuid; v_amount numeric; v_total numeric;
begin
  if auth.uid() is null then raise exception 'Please sign in again.'; end if;
  select * into v_bill from public.bills where id = p_bill_id for update;
  if not found then raise exception 'This bill was not found. Nothing was saved.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('lr_id', c.lr_id, 'description', c.description, 'amount', c.amount) order by c.id), '[]'::jsonb)
    into v_before from public.bill_charges c where c.bill_id = p_bill_id;
  select exists (select 1 from public.bill_lrs where bill_id = p_bill_id) into v_has_lines;

  -- Same rule as editing a bill; someone who may only create bills can add
  -- charges while the bill is being made (it has no LR lines yet).
  if not (public.has_permission('billing', 'edit') and public.staff_within_48h_edit_window(v_bill.created_at))
      and not (public.has_permission('billing', 'create_view') and not v_has_lines and v_bill.created_at > now() - interval '15 minutes') then
    raise exception 'You do not have permission to change this bill, or its edit time is over. Nothing was saved.';
  end if;
  if p_charges is null or jsonb_typeof(p_charges) <> 'array' or jsonb_array_length(p_charges) > 200 then
    raise exception 'The charges could not be read. Nothing was saved.';
  end if;

  delete from public.bill_charges where bill_id = p_bill_id;
  for v_item in select value from jsonb_array_elements(p_charges) loop
    v_lr := nullif(v_item ->> 'lr_id', '')::uuid;
    v_amount := round((v_item ->> 'amount')::numeric, 2);
    if v_amount is null or v_amount <= 0 then raise exception 'Every charge needs an amount above 0. Nothing was saved.'; end if;
    if coalesce(trim(v_item ->> 'description'), '') = '' then raise exception 'Every charge needs a description. Nothing was saved.'; end if;
    if v_lr is not null and v_has_lines and not exists (select 1 from public.bill_lrs where bill_id = p_bill_id and lr_id = v_lr) then
      raise exception 'A charge is for an LR that is not on this bill. Nothing was saved.';
    end if;
    insert into public.bill_charges (bill_id, lr_id, description, amount)
      values (p_bill_id, v_lr, left(trim(v_item ->> 'description'), 200), v_amount);
  end loop;

  select coalesce(sum(amount), 0) into v_total from public.bill_charges where bill_id = p_bill_id;
  update public.bills set grand_total = total_freight + v_total where id = p_bill_id;

  select coalesce(jsonb_agg(jsonb_build_object('lr_id', c.lr_id, 'description', c.description, 'amount', c.amount) order by c.id), '[]'::jsonb)
    into v_after from public.bill_charges c where c.bill_id = p_bill_id;
  if v_before is distinct from v_after then
    insert into public.bill_charge_history (bill_id, bill_number, before_charges, after_charges, changed_by)
      values (p_bill_id, v_bill.bill_number, v_before, v_after, auth.uid());
  end if;
  return v_bill.total_freight + v_total;
end;
$$;

revoke all on function public.save_bill_charges(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.save_bill_charges(bigint, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
