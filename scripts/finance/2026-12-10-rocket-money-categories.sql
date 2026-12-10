-- Budget groups become the Rocket Money categories the family already uses.
-- Data change for one family (7d0c3888-...), not a schema migration. Run once,
-- in one transaction, after migration 20261210040000 (the seed guard).
--
-- 1. Existing group keys are relabelled to their Rocket Money name (keys stay,
--    so rules and history keep pointing at them); the other categories are added.
-- 2. Each old group's monthly limit is split across the categories its 2026
--    spending actually went to, in proportion. Shares that fell into
--    non-spending or one-time categories go back to the rest, so the budget
--    total stays what was approved.
-- 3. Imported history takes its Rocket Money category ('manual', so rules never
--    override it). Pension pass-through rows stay as they are, and rows Rocket
--    Money left as Uncategorized / Internal Transfers / Cash & Checks keep the
--    category the rules found, when they found one.
-- 4. Rules that file spending or loan payments follow their merchants: each points at the
--    category most of its matched history now has. HAPPY TIMES -> Shopping - F.

\set fam '7d0c3888-16c8-4144-b088-428f38a7e93a'

create temp table rm_map(rm text primary key, key text not null) on commit drop;
insert into rm_map values
 ('Dining & Drinks','dining'),('Shopping','shopping'),('Shopping - Y','shopping_y'),('Shopping - F','shopping_f'),
 ('Home & Garden','home_garden'),('Gifts','gifts'),('Personal Care','personal_care'),('Groceries','groceries'),
 ('Auto & Transport','transport'),('Auto Insurance','auto_insurance'),('Fees','interest_fees'),('Subscriptions','subscriptions'),
 ('Entertainment & Rec.','entertainment'),('Software & Tech','software'),('Bills & Utilities','housing'),('Business','bankforge'),
 ('Leo','kids'),('Education','education'),('Family Care','family_care'),('Loan Payment','debt'),('Student Loan - F','student_loan_f'),
 ('Loan Repayment Da','loan_repayment_da'),('Travel & Vacation','travel'),('Medical','health'),('Health & Wellness','health_wellness'),
 ('Move In','one_off'),('Taxes','taxes'),('Legal','legal'),('Charitable Donations','charity'),('Cash & Checks','cash_checks'),
 ('Uncategorized','other'),('Credit Card Payment','card_payment'),('Internal Transfers','not_spending'),('Income','income'),('Investment','investment');

-- key, label, household, excluded, sort
create temp table rm_groups(key text primary key, label text, is_household boolean, is_excluded boolean, sort int) on commit drop;
insert into rm_groups values
 ('housing','Bills & Utilities',true,false,10),('debt','Loan Payment',true,false,20),('student_loan_f','Student Loan - F',true,false,22),
 ('loan_repayment_da','Loan Repayment Da',true,false,24),('interest_fees','Fees',true,false,30),('kids','Leo',true,false,40),
 ('education','Education',true,false,42),('family_care','Family Care',true,false,44),('groceries','Groceries',true,false,50),
 ('dining','Dining & Drinks',true,false,60),('shopping','Shopping',true,false,70),('shopping_y','Shopping - Y',true,false,72),
 ('shopping_f','Shopping - F',true,false,74),('home_garden','Home & Garden',true,false,76),('gifts','Gifts',true,false,78),
 ('personal_care','Personal Care',true,false,79),('transport','Auto & Transport',true,false,80),('auto_insurance','Auto Insurance',true,false,82),
 ('subscriptions','Subscriptions',true,false,90),('entertainment','Entertainment & Rec.',true,false,92),('software','Software & Tech',true,false,94),
 ('health','Medical',true,false,100),('health_wellness','Health & Wellness',true,false,102),('travel','Travel & Vacation',true,false,110),
 ('one_off','Move In',true,false,120),('taxes','Taxes',true,false,122),('legal','Legal',true,false,124),('charity','Charitable Donations',true,false,126),
 ('cash_checks','Cash & Checks',true,false,128),('other','Uncategorized',true,false,130),('bankforge','Business',false,false,140),
 ('card_payment','Credit Card Payment',true,true,150),('not_spending','Internal Transfers',true,true,151),('income','Income',true,true,152),
 ('investment','Investment',true,true,153),('pass_through','Pension pass-through',true,true,160);

-- Categories that take no share of an old limit: not spending, or one-time.
create temp table rm_no_share(key text primary key) on commit drop;
insert into rm_no_share values ('card_payment'),('not_spending'),('income'),('investment'),('pass_through'),('one_off'),('taxes'),('legal'),('travel');

-- Where each imported row goes.
create temp table rm_target on commit drop as
select t.id, t.group_key as old_key, t.amount_cents, t.posted_on,
  case when t.group_key = 'pass_through' then 'pass_through'
       when t.provider_category in ('Uncategorized','Internal Transfers','Cash & Checks')
            and t.group_key is not null and t.group_key not in ('not_spending','other') then t.group_key
       else coalesce(m.key, t.group_key) end as new_key
  from fin_transactions t left join rm_map m on m.rm = t.provider_category
 where t.family_id = :'fam' and t.source = 'import';

-- Limits, from the approved ones, before anything moves.
create temp table rm_limits on commit drop as
with s as (
  select old_key g, new_key k, sum(amount_cents) amt
    from rm_target
   where posted_on >= '2026-01-01' and amount_cents > 0 and old_key is not null
     and new_key not in (select key from rm_no_share)
   group by 1, 2
), sh as (
  select g, k, amt::numeric / sum(amt) over (partition by g) share from s
), old as (
  select key g, monthly_limit_cents l from fin_groups where family_id = :'fam' and coalesce(monthly_limit_cents, 0) > 0
)
select k as key, round(sum(sh.share * old.l))::int as limit_cents
  from sh join old using (g) group by k
union all
-- An old limit whose group had no spending to follow stays on its own key.
select old.g, old.l from old where not exists (select 1 from sh where sh.g = old.g);

-- 1. Groups
insert into fin_groups (family_id, key, label, is_household, is_excluded, sort, monthly_limit_cents)
select :'fam', g.key, g.label, g.is_household, g.is_excluded, g.sort, null
  from rm_groups g
 where not exists (select 1 from fin_groups x where x.family_id = :'fam' and x.key = g.key);
update fin_groups f
   set label = g.label, is_household = g.is_household, is_excluded = g.is_excluded, sort = g.sort
  from rm_groups g where f.family_id = :'fam' and f.key = g.key;

-- 2. Limits: spending categories get their share (0 when none); excluded ones none.
update fin_groups f
   set monthly_limit_cents = case when f.is_excluded or f.key = 'bankforge' then null
                                  else coalesce((select sum(l.limit_cents) from rm_limits l where l.key = f.key), 0) end
 where f.family_id = :'fam';

-- 3. History
update fin_transactions t
   set group_key = r.new_key, group_source = 'manual'
  from rm_target r
 where t.id = r.id and (t.group_key is distinct from r.new_key or t.group_source is distinct from 'manual');

-- 4. Spending and loan-payment rules follow their merchants' new category.
with hits as (
  select r.id rule_id, t.group_key k, count(*) n,
         row_number() over (partition by r.id order by count(*) desc, t.group_key) rn
    from fin_rules r
    join fin_transactions t on t.family_id = r.family_id and t.source = 'import'
                           and strpos(upper(t.description), upper(r.match_text)) > 0
   where r.family_id = :'fam' and r.priority >= 40
     and r.group_key not in ('bankforge', 'pass_through', 'not_spending')
   group by 1, 2
)
update fin_rules r set group_key = h.k
  from hits h
 where h.rule_id = r.id and h.rn = 1 and r.group_key <> h.k
   and h.k not in (select key from rm_no_share);

insert into fin_rules (family_id, priority, match_text, group_key, note)
select :'fam', 100, 'HAPPY TIMES', 'shopping_f', 'Fernando, 2026-12-09'
 where not exists (select 1 from fin_rules where family_id = :'fam' and upper(match_text) = 'HAPPY TIMES');

-- Feed rows follow the rules.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select public.fn_fin_apply_rules(:'fam');
