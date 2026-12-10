-- Paychecks count as money in; an "Ignored" category for Search -> Ignore.
-- Data change for one family (7d0c3888-...), run once in one transaction.
--
-- The seed rules filed PAYROLL, TRUIST PAY and WELLS FARGO REWARDS as "not
-- spending", which the cash-flow card leaves out, so Money in read $0 for feed
-- rows. Rocket Money had them as Income; they now go to Income (excluded from
-- the budget, counted as money in). "Ignored" is excluded from the budget and
-- from cash flow.

begin;

insert into fin_groups (family_id, key, label, is_household, is_excluded, sort, monthly_limit_cents)
select '7d0c3888-16c8-4144-b088-428f38a7e93a', 'ignored', 'Ignored', true, true, 170, null
 where not exists (select 1 from fin_groups where family_id = '7d0c3888-16c8-4144-b088-428f38a7e93a' and key = 'ignored');

update fin_rules set group_key = 'income'
 where family_id = '7d0c3888-16c8-4144-b088-428f38a7e93a'
   and upper(match_text) in ('PAYROLL', 'TRUIST PAY', 'WELLS FARGO REWARDS')
   and group_key = 'not_spending';

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select public.fn_fin_apply_rules('7d0c3888-16c8-4144-b088-428f38a7e93a');

commit;
