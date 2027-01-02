-- Rollback for 143. Put the previous app version live first. Bills keep the
-- LRs already added, and bill_lr_history is kept.

begin;
drop function if exists public.add_lrs_to_bill(bigint, date, text, jsonb, jsonb);
notify pgrst, 'reload schema';
commit;
