-- 129 ROLLBACK: stop PO edits from updating their LRs (back to the old
-- behaviour). LR values already changed by 129 stay as they are; their old
-- values remain in po_lr_change_log (kept, never dropped).

begin;

drop trigger if exists po_lr_sync on public.purchase_orders;
drop trigger if exists po_lr_sync_guard on public.purchase_orders;
drop function if exists public.po_lr_sync();
drop function if exists public.po_lr_sync_guard();

commit;
