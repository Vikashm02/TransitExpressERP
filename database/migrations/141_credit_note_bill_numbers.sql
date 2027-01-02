-- 141: The bill numbers a credit note (payment) is for.
--
-- credit_notes.bill_numbers: none, one or many bill numbers. Kept as text on
-- the note itself, so the ledger shows them to staff who cannot open Billing,
-- and no amount, balance or bill is ever changed by it.
-- import_upload() saves the new optional column of the Excel file.
--
-- Adds one column (empty for every existing note) and replaces one function.
-- Apply BEFORE releasing the matching app version.

begin;

set local lock_timeout = '5s';

alter table public.credit_notes
  add column bill_numbers text[] not null default '{}'
  constraint credit_notes_bill_numbers_check check (cardinality(bill_numbers) <= 200 and array_position(bill_numbers, null) is null);

CREATE OR REPLACE FUNCTION public.import_upload(p_module text, p_file_name text, p_rows jsonb, p_invoice_running integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '110s'
AS $function$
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
      -- Same numbering as the Create screens: {Short Code}-CN-{count + 1},
      -- or one above the highest number in use (a deleted note lowers the count).
      if p_module = 'credit_notes' then
        select p.prefix || lpad(x.n::text, greatest(3, length(x.n::text)), '0') into v_number
          from (select upper(trim(v_party.short_code)) || '-CN-' as prefix) p
          cross join lateral (select greatest(
            (select count(*) from public.credit_notes where billing_party_id = v_party.id),
            (select coalesce(max(substr(credit_note_number, length(p.prefix) + 1)::bigint), 0) from public.credit_notes
              where starts_with(credit_note_number, p.prefix) and substr(credit_note_number, length(p.prefix) + 1) ~ '^[0-9]{1,9}$')
          ) + 1 as n) x;
        insert into public.credit_notes (credit_note_number, note_date, billing_party_id, amount, deduction, net_amount, gst_percentage, gst_amount, remarks, bill_numbers)
          values (v_number, (v_row ->> 'note_date')::date, v_party.id, (v_row ->> 'amount')::numeric, (v_row ->> 'deduction')::numeric,
            (v_row ->> 'amount')::numeric, (v_row ->> 'gst_percentage')::numeric, (v_row ->> 'gst_amount')::numeric, coalesce(v_row ->> 'remarks', ''),
            array(select jsonb_array_elements_text(coalesce(v_row -> 'bill_numbers', '[]'::jsonb))))
          returning id into v_id;
      else
        select p.prefix || lpad(x.n::text, greatest(3, length(x.n::text)), '0') into v_number
          from (select upper(trim(v_party.short_code)) || '-DN-' as prefix) p
          cross join lateral (select greatest(
            (select count(*) from public.debit_notes where billing_party_id = v_party.id),
            (select coalesce(max(substr(debit_note_number, length(p.prefix) + 1)::bigint), 0) from public.debit_notes
              where starts_with(debit_note_number, p.prefix) and substr(debit_note_number, length(p.prefix) + 1) ~ '^[0-9]{1,9}$')
          ) + 1 as n) x;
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
$function$;

notify pgrst, 'reload schema';

commit;
