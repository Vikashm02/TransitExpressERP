-- Rollback for 137. Fails, changing nothing, while any POD has an empty date.
-- Do not fill dates in just to make this pass.

begin;

set local lock_timeout = '5s';

alter table public.pods
  alter column pod_date set not null,
  alter column unloading_date set not null;

commit;
