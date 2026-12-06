-- 133: bank paid slip on Financials payments (Pay advances / Pay balance).
--
-- Staff attach the bank's payment slip (photo, screenshot or PDF) to a saved
-- payment, while paying or later from Payment history. The receipt JPG then
-- shows the slip below the receipt.
--
-- * Private storage bucket "payment-slips" (bank slips carry account
--   details): only users with Financials view permission can open files;
--   users who can record payments (Financials create or edit) can upload.
--   No update or delete policy: files are never overwritten or removed.
--   Files are stored under <receipt no>/..., e.g. ADV-0002/1733470000.jpg.
-- * financial_payments gets bank_slip_path / _uploaded_at / _uploaded_by
--   (all NULL for existing payments). They are set only through
--   set_payment_bank_slip(), which checks the permission, that the file is
--   in that receipt's folder and that it was really uploaded. Attaching a
--   new slip replaces the link; the earlier file stays in storage.
-- Nothing else on Financials, LRs or payments changes.
-- Rollback: database/migrations/133_payment_bank_slips.rollback.sql

begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-slips', 'payment-slips', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

drop policy if exists payment_slips_select on storage.objects;
create policy payment_slips_select on storage.objects for select to authenticated
  using (bucket_id = 'payment-slips' and public.has_permission('lorry_expenses', 'view'));

drop policy if exists payment_slips_insert on storage.objects;
create policy payment_slips_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'payment-slips'
    and (public.has_permission('lorry_expenses', 'create_view') or public.has_permission('lorry_expenses', 'edit'))
  );

alter table public.financial_payments
  add column if not exists bank_slip_path text,
  add column if not exists bank_slip_uploaded_at timestamptz,
  add column if not exists bank_slip_uploaded_by uuid;

create or replace function public.set_payment_bank_slip(p_receipt_no text, p_path text)
returns jsonb
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_id bigint;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not (public.has_permission('lorry_expenses', 'create_view') or public.has_permission('lorry_expenses', 'edit')) then
    raise exception 'Not permitted to attach bank slips';
  end if;

  select id into v_id from public.financial_payments where receipt_no = p_receipt_no for update;
  if v_id is null then raise exception 'Payment % was not found.', p_receipt_no; end if;

  if p_path is null or p_path not like p_receipt_no || '/%' or p_path like '%..%' then
    raise exception 'The bank slip file does not belong to payment %.', p_receipt_no;
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'payment-slips' and name = p_path) then
    raise exception 'The bank slip was not uploaded. Try again.';
  end if;

  update public.financial_payments
    set bank_slip_path = p_path, bank_slip_uploaded_at = now(), bank_slip_uploaded_by = auth.uid()
    where id = v_id;

  return jsonb_build_object('receiptNo', p_receipt_no, 'bankSlipPath', p_path);
end;
$$;

revoke all on function public.set_payment_bank_slip(text, text) from public, anon;
grant execute on function public.set_payment_bank_slip(text, text) to authenticated;

commit;
