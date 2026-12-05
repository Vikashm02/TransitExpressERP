-- 132: manual DC number on Delivery Challans.
--
-- Typed by staff in DC entry (optional). The DC print shows "DC NO" with the
-- number only when it is filled; when empty, nothing (not even the label)
-- is printed.
--
-- Adds one nullable column. No existing row is changed (all stay NULL).
-- Not part of the LR -> DC sync (migration 106 updates only its own listed
-- columns), so an LR edit never touches it.
-- Rollback: alter table public.delivery_challans drop column if exists dc_number;

begin;

alter table public.delivery_challans add column if not exists dc_number text;

comment on column public.delivery_challans.dc_number is
  'Manual DC number typed in DC entry; printed on the DC only when filled.';

commit;
