-- Rollback for 136_bill_weight_basis. Deploy the previous app code first.
-- Loses only the loading/unloading label on bills; no weight or amount changes.
begin;
alter table public.bills drop column if exists weight_basis;
commit;
notify pgrst, 'reload schema';
