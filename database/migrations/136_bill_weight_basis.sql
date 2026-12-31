-- Migration: 136_bill_weight_basis
-- Remembers, per bill, whether its weights are loading or unloading weights,
-- so the printed bill can say so. Additive only: existing bills stay NULL and
-- keep printing the plain "WEIGHT" heading. Apply BEFORE deploying the app code.
begin;

alter table public.bills
  add column if not exists weight_basis text
  constraint bills_weight_basis_check check (weight_basis in ('loading', 'unloading'));

comment on column public.bills.weight_basis is
  'Weight the bill was made on: loading or unloading. NULL = not recorded (older bills, uploads, guaranteed weight).';

commit;

notify pgrst, 'reload schema';
