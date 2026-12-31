-- 137: POD Date and Unloading Date may be empty.
--
-- Old PODs are being uploaded and some have no dates. Changes no row and no
-- other rule. The POD screen still asks for both dates.
-- Apply before the code that uploads PODs without dates goes live.

begin;

set local lock_timeout = '5s';

alter table public.pods
  alter column pod_date drop not null,
  alter column unloading_date drop not null;

commit;
