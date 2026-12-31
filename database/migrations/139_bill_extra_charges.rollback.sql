-- Rollback for 139. Refuses while any bill has extra charges, because its
-- grand total includes them. Put the previous app version live first.
-- bill_charge_history is kept.

begin;

do $$ begin
  if exists (select 1 from public.bill_charges) then
    raise exception 'Some bills have extra charges. Remove those first; nothing was changed.';
  end if;
end $$;

drop function if exists public.save_bill_charges(bigint, jsonb);
drop table if exists public.bill_charges;

notify pgrst, 'reload schema';

commit;
