-- Rollback for 138. Put the previous app version live first: the new uploads
-- need import_upload(). The record of past uploads is kept on purpose, so the
-- two tables stay; no LR, POD, Financials, bill or note is touched.

begin;

drop function if exists public.undo_upload(bigint);
drop function if exists public.preview_upload_undo(bigint);
drop function if exists public.import_upload(text, text, jsonb, integer);
drop function if exists public.upload_undo_blockers(bigint);
drop function if exists public.upload_lr_values(public.lrs, boolean);
drop function if exists public.upload_record_state(text, text);

notify pgrst, 'reload schema';

commit;
