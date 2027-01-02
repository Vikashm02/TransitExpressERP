-- 142: Fill bill_numbers on older credit notes from their own Remarks.
--
-- Staff typed "... BILL 101, 102" in Remarks. A note is filled only when it has
-- no bill number yet and EVERY number in its remarks is a bill of the same
-- party; anything unclear is left empty. Only bill_numbers is set: dates,
-- amounts, remarks, numbers and balances stay as they are.
-- Apply after 141. Safe to run again.

begin;

with typed as (
  select c.id, c.billing_party_id,
    regexp_split_to_array((regexp_match(c.remarks, '\mBILL\s+([0-9]+(?:\s*,\s*[0-9]+)*)'))[1], '\s*,\s*') as numbers
  from public.credit_notes c
  where c.bill_numbers = '{}' and c.remarks !~* '\mSAB\s+BILL\M'
)
update public.credit_notes c set bill_numbers = t.numbers
from typed t
where c.id = t.id and t.numbers is not null
  and not exists (
    select 1 from unnest(t.numbers) n
    where not exists (select 1 from public.bills b where b.bill_number = n and b.billing_party_id = t.billing_party_id)
  );

commit;
