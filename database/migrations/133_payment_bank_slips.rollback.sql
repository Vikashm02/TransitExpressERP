-- 133 ROLLBACK: stop attaching / viewing bank slips.
-- The bucket, its files and the bank_slip_* columns are KEPT (never dropped)
-- so uploaded slips are not lost.

begin;

drop function if exists public.set_payment_bank_slip(text, text);
drop policy if exists payment_slips_insert on storage.objects;
drop policy if exists payment_slips_select on storage.objects;

commit;
