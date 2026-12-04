-- 129: editing a PO in PO Master also updates the LRs made with it.
--
-- Owner's rule: when a PO's Billing Party, Consignee, Consignor or Material
-- is changed, every LR linked to that PO (purchase_order_id) gets the same
-- value, so LR and PO never disagree. (Before this, the LRs kept the old
-- value; such an LR could no longer be saved: "PO does not belong to the
-- selected billing party".)
--   * If any of the PO's LRs is already BILLED, that change is refused with a
--     clear message (bills are GST documents).
--   * The LR gets the master record's exact name (and the consignee's GST /
--     address; the consignor's link, GST and address when exactly one final
--     customer has that name). The LR's DC follows through the normal
--     LR -> DC copy.
--   * System update: no staff edit events, no "LR updated" alerts, no PO
--     auto-create / route change. Every changed value is logged in
--     po_lr_change_log (old and new), so it can be traced or reversed.
--   * Master renames (migration 119) already update POs and LRs together;
--     this rule steps aside during those system updates.
-- No existing data changes when this script runs.
-- Rollback: 129_..._rollback.sql.

begin;

create table if not exists public.po_lr_change_log (
  id bigint generated always as identity primary key,
  purchase_order_id bigint not null,
  lr_id uuid not null,
  lr_number text,
  field text not null,
  old_value text,
  new_value text,
  changed_at timestamptz not null default now(),
  changed_by uuid default auth.uid()
);
alter table public.po_lr_change_log enable row level security;
revoke all on public.po_lr_change_log from anon, authenticated;

-- Refuse a PO change that would alter LRs already on a bill.
create or replace function public.po_lr_sync_guard()
returns trigger
language plpgsql security definer set search_path to 'public'
as $$
declare v_billed text;
begin
  if coalesce(current_setting('app.system_snapshot_refresh', true), 'off') = 'on' then return new; end if;
  if new.billing_party_id is not distinct from old.billing_party_id
     and new.consignee_id is not distinct from old.consignee_id
     and upper(trim(coalesce(new.consignor, ''))) is not distinct from upper(trim(coalesce(old.consignor, '')))
     and new.material_id is not distinct from old.material_id then
    return new;
  end if;
  select string_agg(l.lr_number, ', ' order by l.lr_number) into v_billed
    from public.lrs l
    where l.purchase_order_id = new.id
      and exists (select 1 from public.bill_lrs bl where bl.lr_id = l.id);
  if v_billed is not null then
    raise exception 'PO % cannot change its Billing Party, Consignee, Consignor or Material: these LRs made with it are already billed: %. Bills are GST documents, so correct the bill first.',
      new.po_number, v_billed;
  end if;
  return new;
end;
$$;

-- Copy the PO's new Billing Party / Consignee / Consignor / Material onto its LRs.
create or replace function public.po_lr_sync()
returns trigger
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_lr public.lrs;
  v_bp_name text;
  v_cnee public.customers;
  v_cnor public.customers;
  v_cnor_count int;
  v_bp_changed boolean; v_cnee_changed boolean; v_cnor_changed boolean; v_mat_changed boolean;
  v_prev_refresh text; v_prev_suppress text;
begin
  if coalesce(current_setting('app.system_snapshot_refresh', true), 'off') = 'on' then return null; end if;

  v_bp_changed   := new.billing_party_id is distinct from old.billing_party_id;
  v_cnee_changed := new.consignee_id is distinct from old.consignee_id and new.consignee_id is not null;
  v_cnor_changed := upper(trim(coalesce(new.consignor, ''))) is distinct from upper(trim(coalesce(old.consignor, '')));
  v_mat_changed  := new.material_id is distinct from old.material_id and new.material_id is not null;
  if not (v_bp_changed or v_cnee_changed or v_cnor_changed or v_mat_changed) then return null; end if;

  select name into v_bp_name from public.billing_parties where id = new.billing_party_id;
  if v_cnee_changed then select * into v_cnee from public.customers where id = new.consignee_id; end if;
  if v_cnor_changed then
    select count(*) into v_cnor_count from public.customers
      where name = new.consignor and coalesce(entry_status, 'final') = 'final';
    if v_cnor_count = 1 then
      select * into v_cnor from public.customers
        where name = new.consignor and coalesce(entry_status, 'final') = 'final';
    end if;
  end if;

  v_prev_refresh  := coalesce(current_setting('app.system_snapshot_refresh', true), 'off');
  v_prev_suppress := coalesce(current_setting('app.suppress_lr_updated_notifications', true), 'off');
  perform set_config('app.system_snapshot_refresh', 'on', true);
  perform set_config('app.suppress_lr_updated_notifications', 'on', true);

  for v_lr in select * from public.lrs where purchase_order_id = new.id for update loop
    if v_bp_changed and (v_lr.billing_party_id is distinct from new.billing_party_id or v_lr.customer is distinct from v_bp_name) then
      insert into public.po_lr_change_log (purchase_order_id, lr_id, lr_number, field, old_value, new_value)
        values (new.id, v_lr.id, v_lr.lr_number, 'billing party', v_lr.customer, v_bp_name);
      update public.lrs set billing_party_id = new.billing_party_id, customer = v_bp_name where id = v_lr.id;
    end if;

    if v_cnee_changed and (v_lr.consignee_id is distinct from new.consignee_id or v_lr.consignee is distinct from v_cnee.name) then
      insert into public.po_lr_change_log (purchase_order_id, lr_id, lr_number, field, old_value, new_value)
        values (new.id, v_lr.id, v_lr.lr_number, 'consignee', v_lr.consignee, v_cnee.name);
      update public.lrs set consignee_id = v_cnee.id, consignee = v_cnee.name,
        consignee_gst = coalesce(v_cnee.gst, ''), consignee_address = coalesce(v_cnee.address, '')
        where id = v_lr.id;
    end if;

    if v_cnor_changed and v_lr.consignor is distinct from new.consignor then
      insert into public.po_lr_change_log (purchase_order_id, lr_id, lr_number, field, old_value, new_value)
        values (new.id, v_lr.id, v_lr.lr_number, 'consignor', v_lr.consignor, new.consignor);
      if v_cnor.id is not null then
        update public.lrs set consignor_id = v_cnor.id, consignor = v_cnor.name,
          consignor_gst = coalesce(v_cnor.gst, ''), consignor_address = coalesce(v_cnor.address, '')
          where id = v_lr.id;
      else
        update public.lrs set consignor_id = null, consignor = new.consignor where id = v_lr.id;
      end if;
    end if;

    if v_mat_changed and v_lr.material_id is distinct from new.material_id then
      insert into public.po_lr_change_log (purchase_order_id, lr_id, lr_number, field, old_value, new_value)
        values (new.id, v_lr.id, v_lr.lr_number, 'material', v_lr.material,
                (select material_name from public.materials where id = new.material_id));
      -- lr_validate_material_identity sets the LR material name from the master.
      update public.lrs set material_id = new.material_id where id = v_lr.id;
    end if;
  end loop;

  perform set_config('app.system_snapshot_refresh', v_prev_refresh, true);
  perform set_config('app.suppress_lr_updated_notifications', v_prev_suppress, true);
  return null;
end;
$$;

create trigger po_lr_sync_guard before update on public.purchase_orders
  for each row execute function public.po_lr_sync_guard();
create trigger po_lr_sync after update on public.purchase_orders
  for each row execute function public.po_lr_sync();

commit;
