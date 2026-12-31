-- 138: Excel uploads are saved in one step, remembered, and can be undone.
--
-- upload_batches: one row per upload. upload_batch_items: every record that
-- upload added (full copy) or changed on an LR (old and new values).
-- import_upload() saves the whole file and this list in one transaction: all or
-- nothing. undo_upload() (Creator only) reverses only what is on the list, and
-- refuses, changing nothing, if any of it was edited, billed or paid since.
--
-- Adds two tables and functions. Changes no existing row, table or function.
-- Uploads made before this have no list and cannot be undone here.

begin;

create table public.upload_batches (
  id bigint generated always as identity primary key,
  module text not null check (module in ('lr', 'pod', 'financials', 'billing', 'credit_notes', 'debit_notes')),
  file_name text not null default '',
  row_count integer not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  invoice_number_before integer,
  invoice_number_after integer,
  undone_by uuid,
  undone_at timestamptz
);

create table public.upload_batch_items (
  id bigint generated always as identity primary key,
  batch_id bigint not null references public.upload_batches(id),
  entity text not null check (entity in ('lrs', 'pods', 'lorry_expenses', 'bills', 'credit_notes', 'debit_notes')),
  record_id text not null,
  label text not null,
  action text not null check (action in ('insert', 'update')),
  before_values jsonb,
  after_values jsonb not null
);
create index upload_batch_items_batch_idx on public.upload_batch_items (batch_id);

alter table public.upload_batches enable row level security;
alter table public.upload_batch_items enable row level security;
revoke all on public.upload_batches, public.upload_batch_items from public, anon, authenticated;
grant select on public.upload_batches to authenticated;
create policy upload_batches_admin_read on public.upload_batches for select to authenticated using (public.is_admin());

-- The record as it is now, without the "last edited" stamps. Null when gone.
create function public.upload_record_state(p_entity text, p_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  case p_entity
    when 'lrs' then select to_jsonb(t) into v from public.lrs t where t.id = p_id::uuid;
    when 'pods' then select to_jsonb(t) into v from public.pods t where t.id = p_id::bigint;
    when 'lorry_expenses' then select to_jsonb(t) into v from public.lorry_expenses t where t.id = p_id::bigint;
    when 'bills' then
      select to_jsonb(t) || jsonb_build_object('lines',
          (select coalesce(jsonb_agg(to_jsonb(b) order by b.id), '[]'::jsonb) from public.bill_lrs b where b.bill_id = t.id))
        into v from public.bills t where t.id = p_id::bigint;
    when 'credit_notes' then select to_jsonb(t) into v from public.credit_notes t where t.id = p_id::bigint;
    when 'debit_notes' then select to_jsonb(t) into v from public.debit_notes t where t.id = p_id::bigint;
  end case;
  return v - 'updated_at' - 'updated_by';
end;
$$;

create function public.upload_lr_values(p_lr public.lrs, p_with_rates boolean)
returns jsonb language sql immutable set search_path = '' as $$
  select case when p_with_rates then jsonb_build_object(
    'bill_rate', p_lr.bill_rate, 'bill_rate_type', p_lr.bill_rate_type, 'guaranteed_weight', p_lr.guaranteed_weight,
    'lorry_hire_rate', p_lr.lorry_hire_rate, 'lorry_hire_type', p_lr.lorry_hire_type,
    'lorry_hire_guaranteed_weight', p_lr.lorry_hire_guaranteed_weight,
    'bill_amount', p_lr.bill_amount, 'lorry_hire_amount', p_lr.lorry_hire_amount, 'profit_amount', p_lr.profit_amount)
  else jsonb_build_object('status', p_lr.status) end;
$$;

create function public.import_upload(p_module text, p_file_name text, p_rows jsonb, p_invoice_running integer default null)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '110s' as $$
declare
  v_batch bigint; v_count integer; v_row jsonb; v_x jsonb; v_line jsonb; v_res jsonb;
  v_lr public.lrs; v_after public.lrs; v_id bigint; v_company public.company_settings;
  v_party public.billing_parties; v_number text;
begin
  if auth.uid() is null then raise exception 'Please sign in again.'; end if;
  if p_module is null or p_module not in ('lr', 'pod', 'financials', 'billing', 'credit_notes', 'debit_notes') then
    raise exception 'Unknown upload type.';
  end if;
  if not (public.has_permission(case p_module when 'financials' then 'lorry_expenses' else p_module end, 'create_view')
      or (p_module = 'lr' and public.has_permission('lr', 'edit'))) then
    raise exception 'You do not have permission to upload this. Nothing was saved.';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'The file has no rows to import.';
  end if;
  v_count := jsonb_array_length(p_rows);
  if v_count > 500 then raise exception 'One file can have at most 500 rows (this one has %). Please split it. Nothing was saved.', v_count; end if;

  -- One upload must not send hundreds of LR alerts to staff.
  perform set_config('app.suppress_lr_updated_notifications', 'on', true);

  insert into public.upload_batches (module, file_name, row_count, created_by)
    values (p_module, left(coalesce(p_file_name, ''), 200), v_count, auth.uid()) returning id into v_batch;

  if p_module = 'lr' then
    v_res := public.create_historical_lr_bulk(p_rows);
    insert into public.upload_batch_items (batch_id, entity, record_id, label, action, after_values)
      select v_batch, 'lrs', l.id::text, l.lr_number, 'insert', public.upload_record_state('lrs', l.id::text)
      from public.lrs l where l.id in (select value::uuid from jsonb_array_elements_text(v_res -> 'ids'));

  elsif p_module = 'pod' then
    for v_row in select value from jsonb_array_elements(p_rows) loop
      select * into v_lr from public.lrs where lr_number = v_row ->> 'lr_number' and entry_status = 'final' for update;
      if not found then raise exception 'LR % was not found. Nothing was saved.', v_row ->> 'lr_number'; end if;
      if exists (select 1 from public.pods where lr_number = v_lr.lr_number) then
        raise exception 'LR % already has a POD. Nothing was saved.', v_lr.lr_number;
      end if;
      if coalesce((v_row ->> 'unloading_weight')::numeric, 0) <= 0 then
        raise exception 'LR %: unloading weight is required. Nothing was saved.', v_lr.lr_number;
      end if;
      insert into public.pods (lr_number, pod_date, unloading_weight, unloading_date)
        values (v_lr.lr_number, nullif(v_row ->> 'pod_date', '')::date, (v_row ->> 'unloading_weight')::numeric,
          nullif(v_row ->> 'unloading_date', '')::date)
        returning id into v_id;
      insert into public.upload_batch_items (batch_id, entity, record_id, label, action, after_values)
        values (v_batch, 'pods', v_id::text, v_lr.lr_number, 'insert', public.upload_record_state('pods', v_id::text));
      if v_lr.status is distinct from 'Delivered' and v_lr.status is distinct from 'Billed' then
        update public.lrs set status = 'Delivered' where id = v_lr.id returning * into v_after;
        insert into public.upload_batch_items (batch_id, entity, record_id, label, action, before_values, after_values)
          values (v_batch, 'lrs', v_lr.id::text, v_lr.lr_number, 'update',
            public.upload_lr_values(v_lr, false), public.upload_lr_values(v_after, false));
      end if;
    end loop;

  elsif p_module = 'financials' then
    for v_row in select value from jsonb_array_elements(p_rows) loop
      v_x := v_row -> 'expense';
      select * into v_lr from public.lrs where id = (v_x ->> 'lr_id')::uuid for update;
      if not found then raise exception 'An LR in this file was not found. Nothing was saved.'; end if;
      if exists (select 1 from public.lorry_expenses where lr_id = v_lr.id) then
        raise exception 'LR % already has a Financials record. Nothing was saved.', v_lr.lr_number;
      end if;
      if coalesce((v_row ->> 'bill_rate')::numeric, 0) <= 0 then
        raise exception 'LR %: Bill Rate is required. Nothing was saved.', v_lr.lr_number;
      end if;
      if coalesce(v_lr.bill_rate, 0) > 0
          and (v_lr.bill_rate, v_lr.bill_rate_type) is distinct from ((v_row ->> 'bill_rate')::numeric, v_row ->> 'bill_rate_type') then
        raise exception 'LR % already has a different Bill Rate saved. Nothing was saved.', v_lr.lr_number;
      end if;
      if coalesce(v_lr.lorry_hire_rate, 0) > 0
          and (v_lr.lorry_hire_rate, v_lr.lorry_hire_type) is distinct from ((v_row ->> 'lorry_hire_rate')::numeric, v_row ->> 'lorry_hire_type') then
        raise exception 'LR % already has a different Lorry Hire saved. Nothing was saved.', v_lr.lr_number;
      end if;
      v_after := public.update_lr_financials(v_lr.id, (v_row ->> 'bill_rate')::numeric, v_row ->> 'bill_rate_type',
        (v_row ->> 'guaranteed_weight')::numeric, (v_row ->> 'lorry_hire_rate')::numeric, v_row ->> 'lorry_hire_type',
        (v_row ->> 'lorry_hire_guaranteed_weight')::numeric);
      insert into public.upload_batch_items (batch_id, entity, record_id, label, action, before_values, after_values)
        values (v_batch, 'lrs', v_lr.id::text, v_lr.lr_number, 'update',
          public.upload_lr_values(v_lr, true), public.upload_lr_values(v_after, true));
      insert into public.lorry_expenses (lr_id, driver_advance, driver_advance_1_date, driver_advance_2, driver_advance_2_date,
          diesel_advance, loading_charges, unloading_charges, detention_charges, hamali, commission, other_expense, broker_name,
          beneficiary_name, st_chalan, tds_percentage, other_deduction, final_amount_paid, balance_paid_on, remarks,
          expense_status, entry_status, advance_hire_type)
        select v_lr.id, coalesce(e.driver_advance, 0), e.driver_advance_1_date, coalesce(e.driver_advance_2, 0), e.driver_advance_2_date,
          coalesce(e.diesel_advance, 0), coalesce(e.loading_charges, 0), coalesce(e.unloading_charges, 0),
          coalesce(e.detention_charges, 0), coalesce(e.hamali, 0), coalesce(e.commission, 0), coalesce(e.other_expense, 0),
          coalesce(e.broker_name, ''), coalesce(e.beneficiary_name, ''), coalesce(e.st_chalan, 0), coalesce(e.tds_percentage, 0),
          coalesce(e.other_deduction, 0), coalesce(e.final_amount_paid, 0), e.balance_paid_on, coalesce(e.remarks, ''),
          coalesce(e.expense_status, 'completed'), 'final', coalesce(e.advance_hire_type, 'Per Ton (Loading)')
        from jsonb_populate_record(null::public.lorry_expenses, v_x) e
        returning id into v_id;
      insert into public.upload_batch_items (batch_id, entity, record_id, label, action, after_values)
        values (v_batch, 'lorry_expenses', v_id::text, v_lr.lr_number, 'insert', public.upload_record_state('lorry_expenses', v_id::text));
    end loop;

  elsif p_module = 'billing' then
    select * into v_company from public.company_settings order by id limit 1 for update;
    for v_row in select value from jsonb_array_elements(p_rows) loop
      if coalesce(trim(v_row ->> 'bill_number'), '') = '' then raise exception 'A bill has no number. Nothing was saved.'; end if;
      if exists (select 1 from public.bills where bill_number = v_row ->> 'bill_number') then
        raise exception 'Bill % already exists. Nothing was saved.', v_row ->> 'bill_number';
      end if;
      if coalesce(jsonb_array_length(v_row -> 'lines'), 0) = 0 then
        raise exception 'Bill % has no LRs. Nothing was saved.', v_row ->> 'bill_number';
      end if;
      insert into public.bills (bill_number, bill_date, billing_party_id, po_number, total_weight, total_freight, grand_total)
        select v_row ->> 'bill_number', (v_row ->> 'bill_date')::date, (v_row ->> 'billing_party_id')::bigint,
          coalesce(v_row ->> 'po_number', ''), sum((l ->> 'weight')::numeric), sum((l ->> 'freight')::numeric), sum((l ->> 'freight')::numeric)
        from jsonb_array_elements(v_row -> 'lines') l
        returning id into v_id;
      for v_line in select value from jsonb_array_elements(v_row -> 'lines') loop
        select * into v_lr from public.lrs where id = (v_line ->> 'lr_id')::uuid for update;
        if not found then raise exception 'An LR on bill % was not found. Nothing was saved.', v_row ->> 'bill_number'; end if;
        if exists (select 1 from public.bill_lrs where lr_id = v_lr.id) then
          raise exception 'LR % is already billed. Nothing was saved.', v_lr.lr_number;
        end if;
        insert into public.bill_lrs (bill_id, lr_id, weight, rate, freight)
          values (v_id, v_lr.id, (v_line ->> 'weight')::numeric, (v_line ->> 'rate')::numeric, (v_line ->> 'freight')::numeric);
        if v_lr.status is distinct from 'Billed' then
          update public.lrs set status = 'Billed' where id = v_lr.id returning * into v_after;
          insert into public.upload_batch_items (batch_id, entity, record_id, label, action, before_values, after_values)
            values (v_batch, 'lrs', v_lr.id::text, v_lr.lr_number, 'update',
              public.upload_lr_values(v_lr, false), public.upload_lr_values(v_after, false));
        end if;
      end loop;
      insert into public.upload_batch_items (batch_id, entity, record_id, label, action, after_values)
        values (v_batch, 'bills', v_id::text, v_row ->> 'bill_number', 'insert', public.upload_record_state('bills', v_id::text));
    end loop;
    -- Never goes down here; only this one column is written.
    if p_invoice_running > coalesce(v_company.invoice_running_number, 0) then
      update public.company_settings set invoice_running_number = p_invoice_running where id = v_company.id;
      update public.upload_batches set invoice_number_before = coalesce(v_company.invoice_running_number, 0),
        invoice_number_after = p_invoice_running where id = v_batch;
    end if;

  else -- credit_notes, debit_notes
    for v_row in select value from jsonb_array_elements(p_rows) loop
      select * into v_party from public.billing_parties where id = (v_row ->> 'billing_party_id')::bigint for update;
      if not found then raise exception 'A Billing Party in this file was not found. Nothing was saved.'; end if;
      if coalesce(trim(v_party.short_code), '') = '' then
        raise exception 'Set a Short Code for "%" in Billing Party Master first. Nothing was saved.', v_party.name;
      end if;
      -- Same numbering as the Create screens: {Short Code}-CN-{count + 1}.
      if p_module = 'credit_notes' then
        select upper(trim(v_party.short_code)) || '-CN-' || lpad((count(*) + 1)::text, greatest(3, length((count(*) + 1)::text)), '0')
          into v_number from public.credit_notes where billing_party_id = v_party.id;
        insert into public.credit_notes (credit_note_number, note_date, billing_party_id, amount, deduction, net_amount, gst_percentage, gst_amount, remarks)
          values (v_number, (v_row ->> 'note_date')::date, v_party.id, (v_row ->> 'amount')::numeric, (v_row ->> 'deduction')::numeric,
            (v_row ->> 'amount')::numeric, (v_row ->> 'gst_percentage')::numeric, (v_row ->> 'gst_amount')::numeric, coalesce(v_row ->> 'remarks', ''))
          returning id into v_id;
      else
        select upper(trim(v_party.short_code)) || '-DN-' || lpad((count(*) + 1)::text, greatest(3, length((count(*) + 1)::text)), '0')
          into v_number from public.debit_notes where billing_party_id = v_party.id;
        insert into public.debit_notes (debit_note_number, note_date, billing_party_id, amount, gst_percentage, gst_amount, total_amount, remarks)
          values (v_number, (v_row ->> 'note_date')::date, v_party.id, (v_row ->> 'amount')::numeric, (v_row ->> 'gst_percentage')::numeric,
            (v_row ->> 'gst_amount')::numeric, (v_row ->> 'amount')::numeric + (v_row ->> 'gst_amount')::numeric, coalesce(v_row ->> 'remarks', ''))
          returning id into v_id;
      end if;
      insert into public.upload_batch_items (batch_id, entity, record_id, label, action, after_values)
        values (v_batch, p_module, v_id::text, v_number, 'insert', public.upload_record_state(p_module, v_id::text));
    end loop;
  end if;

  -- Every row must be on the list, or the upload could not be undone fully.
  if (select count(*) from public.upload_batch_items where batch_id = v_batch and action = 'insert') <> v_count then
    raise exception 'The upload could not be recorded completely. Nothing was saved.';
  end if;
  return jsonb_build_object('batchId', v_batch, 'count', v_count);
end;
$$;

-- Why an upload cannot be undone right now. No rows = it can.
create function public.upload_undo_blockers(p_batch bigint)
returns table (label text, reason text) language sql stable security definer set search_path = '' as $$
  with item as (
    select i.*, public.upload_record_state(i.entity, i.record_id) as now_values
    from public.upload_batch_items i where i.batch_id = p_batch
  ), live as (select * from item where now_values is not null)
  select l.label, 'is on bill ' || b.bill_number
    from live l join public.lrs r on l.entity in ('lrs', 'pods', 'lorry_expenses') and r.lr_number = l.label
    join public.bill_lrs bl on bl.lr_id = r.id join public.bills b on b.id = bl.bill_id
    where not exists (select 1 from live x where x.entity = 'bills' and x.record_id = b.id::text)
  union
  select l.label, 'has a POD' from live l join public.pods p on p.lr_number = l.label where l.entity = 'lrs' and l.action = 'insert'
  union
  select l.label, 'has Financials' from live l join public.lorry_expenses e on e.lr_id::text = l.record_id where l.entity = 'lrs' and l.action = 'insert'
  union
  select l.label, 'has a Delivery Challan' from live l join public.delivery_challans d on d.lr_number = l.label where l.entity = 'lrs' and l.action = 'insert'
  union
  select l.label, 'has an ASN' from live l join public.asn_creations a on a.lr_number = l.label where l.entity = 'lrs' and l.action = 'insert'
  union
  select l.label, 'was paid with a receipt' from live l join public.financial_payment_lines f on f.lorry_expense_id::text = l.record_id where l.entity = 'lorry_expenses'
  union
  select l.label, 'a newer credit note exists for this party' from live l join public.credit_notes c on l.entity = 'credit_notes'
    and c.billing_party_id = (l.after_values ->> 'billing_party_id')::bigint and c.id > l.record_id::bigint
    where not exists (select 1 from live x where x.entity = 'credit_notes' and x.record_id = c.id::text)
  union
  select l.label, 'a newer debit note exists for this party' from live l join public.debit_notes c on l.entity = 'debit_notes'
    and c.billing_party_id = (l.after_values ->> 'billing_party_id')::bigint and c.id > l.record_id::bigint
    where not exists (select 1 from live x where x.entity = 'debit_notes' and x.record_id = c.id::text)
  union
  select l.label, 'was changed after the upload' from live l
    where (not (l.now_values @> l.after_values)
        or jsonb_array_length(coalesce(l.now_values -> 'lines', '[]'::jsonb)) <> jsonb_array_length(coalesce(l.after_values -> 'lines', '[]'::jsonb)))
      -- A later upload also changes the LR's status or rates; the reasons above name it.
      and not (l.entity = 'lrs' and l.action = 'insert' and (
        exists (select 1 from public.pods p where p.lr_number = l.label)
        or exists (select 1 from public.lorry_expenses e where e.lr_id::text = l.record_id)
        or exists (select 1 from public.bill_lrs b where b.lr_id::text = l.record_id)))
      and not (l.entity = 'lrs' and l.action = 'update' and exists (
        select 1 from public.bill_lrs b where b.lr_id::text = l.record_id
          and not exists (select 1 from live x where x.entity = 'bills' and x.record_id = b.bill_id::text)))
  order by 1, 2;
$$;

create function public.preview_upload_undo(p_batch bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_creator(), false) then raise exception 'Only the owner (Creator) can undo an upload.'; end if;
  return jsonb_build_object('blockers', (
    select coalesce(jsonb_agg(jsonb_build_object('label', b.label, 'reason', b.reason)), '[]'::jsonb) from public.upload_undo_blockers(p_batch) b));
end;
$$;

create function public.undo_upload(p_batch bigint)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '110s' set lock_timeout = '8s' as $$
declare v_batch public.upload_batches; v_blocked integer; v_first text; v_removed integer := 0; v_restored integer := 0; v_n integer;
begin
  if not coalesce(public.is_creator(), false) then raise exception 'Only the owner (Creator) can undo an upload.'; end if;
  select * into v_batch from public.upload_batches where id = p_batch for update;
  if not found then raise exception 'This upload was not found.'; end if;
  if v_batch.undone_at is not null then raise exception 'This upload was already undone.'; end if;

  -- Nobody can bill, pay or edit these records between the check and the undo.
  lock table public.lrs, public.pods, public.lorry_expenses, public.bills, public.bill_lrs, public.credit_notes, public.debit_notes,
    public.delivery_challans, public.asn_creations, public.financial_payment_lines in share row exclusive mode;

  select count(*), string_agg(b.label || ' ' || b.reason, '; ') filter (where b.n <= 5) into v_blocked, v_first
    from (select x.*, row_number() over () as n from public.upload_undo_blockers(p_batch) x) b;
  if v_blocked > 0 then
    raise exception 'This upload cannot be undone yet: %. Nothing was changed.', v_first || case when v_blocked > 5 then '; and ' || (v_blocked - 5) || ' more' else '' end;
  end if;

  perform set_config('app.suppress_lr_updated_notifications', 'on', true);
  perform set_config('app.system_snapshot_refresh', 'on', true);

  delete from public.bills t using public.upload_batch_items i where i.batch_id = p_batch and i.entity = 'bills' and i.action = 'insert' and t.id::text = i.record_id;
  get diagnostics v_n = row_count; v_removed := v_removed + v_n;
  delete from public.credit_notes t using public.upload_batch_items i where i.batch_id = p_batch and i.entity = 'credit_notes' and i.action = 'insert' and t.id::text = i.record_id;
  get diagnostics v_n = row_count; v_removed := v_removed + v_n;
  delete from public.debit_notes t using public.upload_batch_items i where i.batch_id = p_batch and i.entity = 'debit_notes' and i.action = 'insert' and t.id::text = i.record_id;
  get diagnostics v_n = row_count; v_removed := v_removed + v_n;
  delete from public.lorry_expenses t using public.upload_batch_items i where i.batch_id = p_batch and i.entity = 'lorry_expenses' and i.action = 'insert' and t.id::text = i.record_id;
  get diagnostics v_n = row_count; v_removed := v_removed + v_n;
  delete from public.pods t using public.upload_batch_items i where i.batch_id = p_batch and i.entity = 'pods' and i.action = 'insert' and t.id::text = i.record_id;
  get diagnostics v_n = row_count; v_removed := v_removed + v_n;

  if v_batch.module = 'financials' then
    update public.lrs l set bill_rate = b.bill_rate, bill_rate_type = b.bill_rate_type, guaranteed_weight = b.guaranteed_weight,
        lorry_hire_rate = b.lorry_hire_rate, lorry_hire_type = b.lorry_hire_type, lorry_hire_guaranteed_weight = b.lorry_hire_guaranteed_weight,
        bill_amount = b.bill_amount, lorry_hire_amount = b.lorry_hire_amount, profit_amount = b.profit_amount
      from public.upload_batch_items i, jsonb_populate_record(null::public.lrs, i.before_values) b
      where i.batch_id = p_batch and i.entity = 'lrs' and i.action = 'update' and l.id::text = i.record_id;
  else
    update public.lrs l set status = i.before_values ->> 'status'
      from public.upload_batch_items i
      where i.batch_id = p_batch and i.entity = 'lrs' and i.action = 'update' and l.id::text = i.record_id;
  end if;
  get diagnostics v_restored = row_count;

  delete from public.lrs t using public.upload_batch_items i where i.batch_id = p_batch and i.entity = 'lrs' and i.action = 'insert' and t.id::text = i.record_id;
  get diagnostics v_n = row_count; v_removed := v_removed + v_n;

  if v_removed > v_batch.row_count then raise exception 'Undo stopped: it would remove more than the upload added. Nothing was changed.'; end if;

  -- The bill number goes back only if no bill has a number above the old one.
  if v_batch.invoice_number_after is not null then
    update public.company_settings c set invoice_running_number = v_batch.invoice_number_before
      where c.invoice_running_number = v_batch.invoice_number_after
        and not exists (select 1 from public.bills b
          where coalesce(nullif(substring(b.bill_number from '([0-9]{1,9})$'), '')::bigint, 0) > v_batch.invoice_number_before);
  end if;

  update public.upload_batches set undone_by = auth.uid(), undone_at = now() where id = p_batch;
  return jsonb_build_object('removed', v_removed, 'restored', v_restored);
end;
$$;

revoke all on function public.upload_record_state(text, text), public.upload_lr_values(public.lrs, boolean),
  public.upload_undo_blockers(bigint), public.import_upload(text, text, jsonb, integer),
  public.preview_upload_undo(bigint), public.undo_upload(bigint) from public, anon, authenticated;
grant execute on function public.import_upload(text, text, jsonb, integer), public.preview_upload_undo(bigint),
  public.undo_upload(bigint) to authenticated;

notify pgrst, 'reload schema';

commit;
