-- Finance: one place to see what came in, what went out, what is due, and
-- whether the debt is falling.
--
-- Spec: docs/finance/CONTRACT.md. Data arrives three ways: Teller (daily sync),
-- CSV import (Rocket Money exports, bank statements), and manual entry (debts
-- with no feed). Every table is family-scoped by RLS like the rest of the app.
--
-- Money is integer cents. Sign convention for every FLOW in this schema:
-- positive = money out of the household, negative = money in. Balances are
-- stocks, not flows: a depository balance is cash held (positive), a credit
-- balance or debt snapshot is the amount owed (positive).
--
-- Secrets are NOT in this file. Teller access tokens go into Supabase Vault
-- through fn_fin_store_enrollment and are read back only by service_role.
-- The cron secret lives in Vault as finance_sync_secret, inserted out of band.
--
-- Cross-table references carry family_id in the foreign key (id, family_id),
-- so a row can never point at another family's account, debt or batch even
-- though members may write directly under RLS.

-- ── 1. Enrollments: one per Teller connection ───────────────────────────────
-- Holds a pointer to the token, never the token. Members can see that an
-- enrollment exists and when it last synced; only the definer functions and
-- service_role write here, so there are no client write policies.
create table if not exists public.fin_enrollments (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  linked_by_user_id uuid references public.users(id) on delete set null,
  owner_label text not null check (length(trim(owner_label)) > 0),
  provider text not null default 'teller',
  provider_enrollment_id text not null,
  institution_name text,
  vault_secret_id uuid not null,
  status text not null default 'active' check (status in ('active', 'disconnected', 'error')),
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (family_id, provider, provider_enrollment_id),
  unique (id, family_id)
);
comment on column public.fin_enrollments.vault_secret_id is
  'vault.secrets id holding the access token. The token itself is never stored in a table.';
comment on column public.fin_enrollments.last_error is
  'Sanitized by the sync before writing. Must never contain the token.';
alter table public.fin_enrollments enable row level security;
create policy fin_enrollments_family_read on public.fin_enrollments
  for select using (public.fn_user_in_family(family_id));

-- ── 2. Accounts ──────────────────────────────────────────────────────────────
-- enrollment_id is nullable: CSV imports create accounts Teller never saw,
-- keyed 'import:<institution>:<account name>'.
create table if not exists public.fin_accounts (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  enrollment_id uuid,
  provider_account_id text not null,
  name text not null,
  institution_name text,
  type text not null check (type in ('depository', 'credit')),
  subtype text,
  last_four text,
  owner_label text not null check (length(trim(owner_label)) > 0),
  status text not null default 'open',
  balance_cents bigint,
  balance_as_of timestamptz,
  created_at timestamptz not null default now(),
  unique (family_id, provider_account_id),
  unique (id, family_id),
  foreign key (enrollment_id, family_id)
    references public.fin_enrollments (id, family_id) on delete cascade
);
comment on column public.fin_accounts.balance_cents is
  'Ledger/current balance in cents. depository: cash held (positive). credit: amount owed (positive).';
create index if not exists fin_accounts_enrollment on public.fin_accounts (enrollment_id);
alter table public.fin_accounts enable row level security;
create policy fin_accounts_family_read on public.fin_accounts
  for select using (public.fn_user_in_family(family_id));
create policy fin_accounts_family_insert on public.fin_accounts
  for insert with check (public.fn_user_in_family(family_id));
create policy fin_accounts_family_update on public.fin_accounts
  for update using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));
create policy fin_accounts_family_delete on public.fin_accounts
  for delete using (public.fn_user_in_family(family_id));

-- ── 3. Budget groups ─────────────────────────────────────────────────────────
-- The household's own buckets, not Teller's categories. is_household = false
-- keeps BankForge spending visible but outside the household budget;
-- is_excluded drops card payments, internal transfers and the pension
-- pass-through from spending altogether.
create table if not exists public.fin_groups (
  family_id uuid not null references public.families(id) on delete cascade,
  key text not null check (key ~ '^[a-z][a-z0-9_]*$'),
  label text not null,
  is_household boolean not null default true,
  is_excluded boolean not null default false,
  monthly_limit_cents bigint check (monthly_limit_cents is null or monthly_limit_cents >= 0),
  sort int not null default 100,
  primary key (family_id, key)
);
comment on column public.fin_groups.monthly_limit_cents is 'null = no limit set.';
alter table public.fin_groups enable row level security;
create policy fin_groups_family_read on public.fin_groups
  for select using (public.fn_user_in_family(family_id));
create policy fin_groups_family_insert on public.fin_groups
  for insert with check (public.fn_user_in_family(family_id));
create policy fin_groups_family_update on public.fin_groups
  for update using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));
create policy fin_groups_family_delete on public.fin_groups
  for delete using (public.fn_user_in_family(family_id));

-- ── 4. Rules: description substring -> group ─────────────────────────────────
-- Lower priority runs first; the first match wins (see fn_fin_apply_rules for
-- the exact tie-break, mirrored in lib/finance/groups.ts). An empty
-- match_text would match everything, so it is refused.
create table if not exists public.fin_rules (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  priority int not null default 100,
  match_text text not null check (length(trim(match_text)) > 0),
  owner_label text,
  account_type text check (account_type is null or account_type in ('depository', 'credit')),
  amount_cents bigint check (amount_cents is null or amount_cents >= 0),
  group_key text not null,
  note text,
  created_at timestamptz not null default now(),
  foreign key (family_id, group_key)
    references public.fin_groups (family_id, key) on update cascade
);
create index if not exists fin_rules_family_priority on public.fin_rules (family_id, priority);
alter table public.fin_rules enable row level security;
create policy fin_rules_family_read on public.fin_rules
  for select using (public.fn_user_in_family(family_id));
create policy fin_rules_family_insert on public.fin_rules
  for insert with check (public.fn_user_in_family(family_id));
create policy fin_rules_family_update on public.fin_rules
  for update using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));
create policy fin_rules_family_delete on public.fin_rules
  for delete using (public.fn_user_in_family(family_id));

-- ── 5. Import batches: one per CSV upload ───────────────────────────────────
-- Deleting a batch deletes its rows: that is the undo.
create table if not exists public.fin_import_batches (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  imported_by_user_id uuid references public.users(id) on delete set null,
  source text not null check (source in ('rocket_money', 'bofa_statement', 'other')),
  file_name text,
  row_count int not null check (row_count >= 0),
  created_at timestamptz not null default now(),
  unique (id, family_id)
);
alter table public.fin_import_batches enable row level security;
create policy fin_import_batches_family_read on public.fin_import_batches
  for select using (public.fn_user_in_family(family_id));
create policy fin_import_batches_family_insert on public.fin_import_batches
  for insert with check (public.fn_user_in_family(family_id));
create policy fin_import_batches_family_update on public.fin_import_batches
  for update using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));
create policy fin_import_batches_family_delete on public.fin_import_batches
  for delete using (public.fn_user_in_family(family_id));

-- ── 6. Transactions ──────────────────────────────────────────────────────────
-- group_key null = needs review. group_source says who decided: a rule, a
-- person ('manual', never overwritten by rules), or the Rocket Money category
-- fallback ('default', replaced as soon as a rule matches).
-- Imports and manual rows need a synthetic provider_txn_id; the unique key
-- (account_id, provider_txn_id) is what makes every upsert idempotent.
create table if not exists public.fin_transactions (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  account_id uuid not null,
  provider_txn_id text not null,
  posted_on date not null,
  amount_cents bigint not null,
  description text not null,
  counterparty text,
  provider_category text,
  status text not null check (status in ('posted', 'pending')),
  group_key text,
  group_source text check (group_source in ('rule', 'manual', 'default')),
  source text not null default 'teller' check (source in ('teller', 'import', 'manual')),
  import_batch_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, provider_txn_id),
  foreign key (account_id, family_id)
    references public.fin_accounts (id, family_id) on delete cascade,
  foreign key (import_batch_id, family_id)
    references public.fin_import_batches (id, family_id) on delete cascade,
  foreign key (family_id, group_key)
    references public.fin_groups (family_id, key) on update cascade
);
comment on column public.fin_transactions.amount_cents is
  'Cents. Positive = money out of the household, negative = money in.';
create index if not exists fin_transactions_family_posted on public.fin_transactions (family_id, posted_on);
create index if not exists fin_transactions_account_posted on public.fin_transactions (account_id, posted_on);
create index if not exists fin_transactions_import_batch on public.fin_transactions (import_batch_id)
  where import_batch_id is not null;
create or replace trigger trg_fin_transactions_updated_at
  before update on public.fin_transactions
  for each row execute function public.fn_set_updated_at();
alter table public.fin_transactions enable row level security;
create policy fin_transactions_family_read on public.fin_transactions
  for select using (public.fn_user_in_family(family_id));
create policy fin_transactions_family_insert on public.fin_transactions
  for insert with check (public.fn_user_in_family(family_id));
create policy fin_transactions_family_update on public.fin_transactions
  for update using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));
create policy fin_transactions_family_delete on public.fin_transactions
  for delete using (public.fn_user_in_family(family_id));

-- ── 7. Debts, including the ones no bank feed can see ───────────────────────
create table if not exists public.fin_debts (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  kind text not null check (kind in ('credit_card', 'personal_loan', 'auto_loan', 'student_loan', 'family_loan', 'other')),
  owner_label text not null check (length(trim(owner_label)) > 0),
  account_id uuid,
  apr_bps int check (apr_bps is null or apr_bps between 0 and 100000),
  min_payment_cents bigint check (min_payment_cents is null or min_payment_cents >= 0),
  due_day int check (due_day between 1 and 31),
  credit_limit_cents bigint check (credit_limit_cents is null or credit_limit_cents >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, family_id),
  foreign key (account_id, family_id)
    references public.fin_accounts (id, family_id) on delete set null (account_id)
);
comment on column public.fin_debts.apr_bps is 'Basis points: 2499 = 24.99%. null = unknown (ranked last in payoff order).';
create index if not exists fin_debts_family on public.fin_debts (family_id);
create index if not exists fin_debts_account on public.fin_debts (account_id) where account_id is not null;
alter table public.fin_debts enable row level security;
create policy fin_debts_family_read on public.fin_debts
  for select using (public.fn_user_in_family(family_id));
create policy fin_debts_family_insert on public.fin_debts
  for insert with check (public.fn_user_in_family(family_id));
create policy fin_debts_family_update on public.fin_debts
  for update using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));
create policy fin_debts_family_delete on public.fin_debts
  for delete using (public.fn_user_in_family(family_id));

-- Balance owed on a date. Typed monthly by hand, or written by the sync for a
-- card with a linked feed; one row per debt, date and source.
create table if not exists public.fin_debt_snapshots (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  debt_id uuid not null,
  as_of date not null,
  balance_cents bigint not null,
  source text not null check (source in ('manual', 'teller', 'import')),
  unique (debt_id, as_of, source),
  foreign key (debt_id, family_id)
    references public.fin_debts (id, family_id) on delete cascade
);
alter table public.fin_debt_snapshots enable row level security;
create policy fin_debt_snapshots_family_read on public.fin_debt_snapshots
  for select using (public.fn_user_in_family(family_id));
create policy fin_debt_snapshots_family_insert on public.fin_debt_snapshots
  for insert with check (public.fn_user_in_family(family_id));
create policy fin_debt_snapshots_family_update on public.fin_debt_snapshots
  for update using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));
create policy fin_debt_snapshots_family_delete on public.fin_debt_snapshots
  for delete using (public.fn_user_in_family(family_id));

-- ── 8. Bills: recurring obligations with a due day ──────────────────────────
create table if not exists public.fin_bills (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  owner_label text not null check (length(trim(owner_label)) > 0),
  amount_cents bigint check (amount_cents is null or amount_cents >= 0),
  due_day int not null check (due_day between 1 and 31),
  autopay boolean not null default false,
  pay_from_account_id uuid,
  debt_id uuid,
  match_text text,
  is_active boolean not null default true,
  foreign key (pay_from_account_id, family_id)
    references public.fin_accounts (id, family_id) on delete set null (pay_from_account_id),
  foreign key (debt_id, family_id)
    references public.fin_debts (id, family_id) on delete set null (debt_id)
);
comment on column public.fin_bills.amount_cents is 'Expected amount. null = varies.';
create index if not exists fin_bills_family on public.fin_bills (family_id);
alter table public.fin_bills enable row level security;
create policy fin_bills_family_read on public.fin_bills
  for select using (public.fn_user_in_family(family_id));
create policy fin_bills_family_insert on public.fin_bills
  for insert with check (public.fn_user_in_family(family_id));
create policy fin_bills_family_update on public.fin_bills
  for update using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));
create policy fin_bills_family_delete on public.fin_bills
  for delete using (public.fn_user_in_family(family_id));

-- ── 9. Table privileges ──────────────────────────────────────────────────────
-- Supabase's default privileges grant ALL on new tables to anon and
-- authenticated. Start from nothing and grant only what RLS is meant to judge.
revoke all on public.fin_enrollments, public.fin_accounts, public.fin_groups, public.fin_rules,
  public.fin_import_batches, public.fin_transactions, public.fin_debts, public.fin_debt_snapshots,
  public.fin_bills
  from public, anon, authenticated;
grant select on public.fin_enrollments to authenticated;
grant select, insert, update, delete on public.fin_accounts, public.fin_groups, public.fin_rules,
  public.fin_import_batches, public.fin_transactions, public.fin_debts, public.fin_debt_snapshots,
  public.fin_bills
  to authenticated;
grant all on public.fin_enrollments, public.fin_accounts, public.fin_groups, public.fin_rules,
  public.fin_import_batches, public.fin_transactions, public.fin_debts, public.fin_debt_snapshots,
  public.fin_bills
  to service_role;

-- ── 10. Date helper ──────────────────────────────────────────────────────────
-- A bill due on the 31st falls on the last day of shorter months.
create or replace function public.fn_fin_occurrence(p_month date, p_due_day int)
returns date
language sql
immutable
security invoker
set search_path = public, pg_temp
as $$
  select (date_trunc('month', p_month::timestamp)::date
          + (least(p_due_day,
                   extract(day from date_trunc('month', p_month::timestamp)
                                    + interval '1 month' - interval '1 day')::int) - 1));
$$;
revoke all on function public.fn_fin_occurrence(date, int) from public, anon, authenticated;
grant execute on function public.fn_fin_occurrence(date, int) to authenticated, service_role;

-- ── 11. Views ────────────────────────────────────────────────────────────────
-- All security_invoker: RLS decides what a caller sees, exactly as for a
-- table. "Today" is the family's day (families.timezone), not UTC's.

-- Spent vs limit per group per month, one row per non-excluded group for every
-- month from the first transaction to now, so an untouched group shows 0.
-- `sort` is extra to the contract: it is the order the UI should list groups.
create or replace view public.v_fin_monthly_by_group with (security_invoker = true) as
with spend as (
  select t.family_id, date_trunc('month', t.posted_on::timestamp)::date as month, t.group_key,
         sum(t.amount_cents)::bigint as spent_cents
    from public.fin_transactions t
   where t.group_key is not null
   group by 1, 2, 3
),
fam as (
  select g.family_id,
         date_trunc('month', (now() at time zone coalesce(f.timezone, 'America/New_York'))::date::timestamp)::date as cur,
         (select min(s.month) from spend s where s.family_id = g.family_id) as first_month,
         (select max(s.month) from spend s where s.family_id = g.family_id) as last_month
    from (select distinct family_id from public.fin_groups) g
    left join public.families f on f.id = g.family_id
),
months as (
  select fam.family_id, gs::date as month
    from fam
   cross join lateral generate_series(least(coalesce(fam.first_month, fam.cur), fam.cur),
                                      greatest(coalesce(fam.last_month, fam.cur), fam.cur),
                                      interval '1 month') gs
)
select m.family_id, m.month, g.key as group_key, g.label, g.is_household,
       coalesce(s.spent_cents, 0)::bigint as spent_cents,
       g.monthly_limit_cents as limit_cents,
       g.sort
  from months m
  join public.fin_groups g on g.family_id = m.family_id and not g.is_excluded
  left join spend s on s.family_id = m.family_id and s.month = m.month and s.group_key = g.key;

-- A silent dead feed is the failure this exists to catch: an open account with
-- neither a transaction nor a successful sync in 10 days is stale. An account
-- with neither, ever, is stale too. Import-only accounts (no enrollment) are
-- never stale: nothing is supposed to refresh them.
create or replace view public.v_fin_account_coverage with (security_invoker = true) as
select a.family_id, a.id as account_id, a.name, a.owner_label, a.institution_name,
       l.last_txn_on, e.last_synced_at,
       (a.status = 'open'
        and a.enrollment_id is not null
        and coalesce(greatest(l.last_txn_on, (e.last_synced_at at time zone z.tz)::date), '-infinity'::date)
            < (now() at time zone z.tz)::date - 10) as is_stale
  from public.fin_accounts a
  left join public.fin_enrollments e on e.id = a.enrollment_id
  left join lateral (select max(t.posted_on) as last_txn_on
                       from public.fin_transactions t where t.account_id = a.id) l on true
  cross join lateral (select coalesce((select f.timezone from public.families f where f.id = a.family_id),
                                      'America/New_York') as tz) z;

-- Pension pass-through: every inbound BANCOLOMBIA wire should leave again, same
-- amount, within 5 days; every outbound pass-through should have a wire within
-- the 5 days before it. Rows here are the ones that do not. A wire posted in
-- the last 5 days appears until its transfer lands (posted_on tells the UI).
create or replace view public.v_fin_pass_through_unmatched with (security_invoker = true) as
select i.family_id, i.id as txn_id, i.posted_on, i.amount_cents, i.description, 'inbound'::text as direction
  from public.fin_transactions i
 where i.amount_cents < 0
   and strpos(upper(i.description), 'BANCOLOMBIA') > 0
   and not exists (select 1 from public.fin_transactions o
                    where o.family_id = i.family_id
                      and o.amount_cents = -i.amount_cents
                      and o.posted_on between i.posted_on and i.posted_on + 5)
union all
select o.family_id, o.id, o.posted_on, o.amount_cents, o.description, 'outbound'
  from public.fin_transactions o
 where o.group_key = 'pass_through'
   and o.amount_cents > 0
   and not exists (select 1 from public.fin_transactions i
                    where i.family_id = o.family_id
                      and i.amount_cents = -o.amount_cents
                      and strpos(upper(i.description), 'BANCOLOMBIA') > 0
                      and i.posted_on between o.posted_on - 5 and o.posted_on);

-- Is the debt falling? Each debt's balance in a month is its latest snapshot
-- in or before that month (carried forward, so a loan logged in November is
-- not "paid off" in December just because nobody typed it again). An inactive
-- debt stops counting after its last snapshot month. Same-day snapshots prefer
-- manual, then teller, then import. Total is null for a month in which no debt
-- has a snapshot yet: unknown is not zero.
create or replace view public.v_fin_debt_summary with (security_invoker = true) as
with snaps as (
  select s.family_id, s.debt_id, date_trunc('month', s.as_of::timestamp)::date as month, s.balance_cents,
         row_number() over (partition by s.debt_id, date_trunc('month', s.as_of::timestamp)
                            order by s.as_of desc,
                                     case s.source when 'manual' then 0 when 'teller' then 1 else 2 end,
                                     s.id) as rn
    from public.fin_debt_snapshots s
),
monthly as (
  select family_id, debt_id, month, balance_cents from snaps where rn = 1
),
fees as (
  select t.family_id, date_trunc('month', t.posted_on::timestamp)::date as month,
         coalesce(sum(t.amount_cents) filter (where t.description !~* '(LATE FEE|PAST DUE)'), 0)::bigint as interest_cents,
         coalesce(sum(t.amount_cents) filter (where t.description ~* '(LATE FEE|PAST DUE)'), 0)::bigint as late_fee_cents
    from public.fin_transactions t
   where t.group_key = 'interest_fees'
   group by 1, 2
),
bounds as (
  select x.family_id, min(x.month) as first_month, max(x.month) as last_month
    from (select family_id, month from monthly union all select family_id, month from fees) x
   group by x.family_id
),
months as (
  select b.family_id, gs::date as month
    from bounds b
    cross join lateral (
      select date_trunc('month', (now() at time zone coalesce(
               (select f.timezone from public.families f where f.id = b.family_id), 'America/New_York'))::date::timestamp)::date as cur
    ) c
    cross join lateral generate_series(least(b.first_month, c.cur), greatest(b.last_month, c.cur), interval '1 month') gs
),
debt_month as (
  select m.family_id, m.month, d.is_active,
         (select mo.balance_cents from monthly mo
           where mo.debt_id = d.id and mo.month <= m.month
           order by mo.month desc limit 1) as balance_cents,
         (select max(mo.month) from monthly mo where mo.debt_id = d.id) as last_snapshot_month
    from months m
    join public.fin_debts d on d.family_id = m.family_id
),
totals as (
  select m.family_id, m.month,
         (select sum(dm.balance_cents)::bigint from debt_month dm
           where dm.family_id = m.family_id and dm.month = m.month
             and dm.balance_cents is not null
             and (dm.is_active or dm.month <= dm.last_snapshot_month)) as total_balance_cents
    from months m
)
select t.family_id, t.month as as_of_month, t.total_balance_cents,
       lag(t.total_balance_cents) over (partition by t.family_id order by t.month) as prev_total_balance_cents,
       t.total_balance_cents - lag(t.total_balance_cents) over (partition by t.family_id order by t.month) as change_cents,
       coalesce(f.interest_cents, 0)::bigint as interest_cents,
       coalesce(f.late_fee_cents, 0)::bigint as late_fee_cents
  from totals t
  left join fees f on f.family_id = t.family_id and f.month = t.month;

-- Avalanche order: highest APR first, unknown APR last; ties go to the smaller
-- balance (a quicker win). Paid-off debts (latest balance <= 0) drop out; a
-- debt with no snapshot yet stays in, with a null balance.
create or replace view public.v_fin_payoff_order with (security_invoker = true) as
select d.family_id, d.id as debt_id, d.name, d.apr_bps, b.balance_cents, d.min_payment_cents,
       row_number() over (partition by d.family_id
                          order by d.apr_bps desc nulls last, b.balance_cents asc nulls last, d.name, d.id) as rank
  from public.fin_debts d
  left join lateral (
    select s.balance_cents from public.fin_debt_snapshots s
     where s.debt_id = d.id
     order by s.as_of desc, case s.source when 'manual' then 0 when 'teller' then 1 else 2 end, s.id
     limit 1
  ) b on true
 where d.is_active
   and (b.balance_cents is null or b.balance_cents > 0);

-- Bills to look at now: every occurrence due in the next 14 days, plus any
-- occurrence from the last 10 days that is still unpaid (a missed bill stays on
-- the list as overdue instead of vanishing the day after it was due). A bill is
-- paid when an outgoing transaction containing match_text posts between 20 days
-- before and 10 days after its due date, so an autopay that lands a day or two
-- late still counts for the right month. paid is null when the bill has no
-- match_text: unknown, not unpaid.
create or replace view public.v_fin_bills_due with (security_invoker = true) as
select b.family_id, b.id as bill_id, b.name, b.owner_label, c.due_on, b.amount_cents, b.autopay,
       p.paid,
       (c.due_on < z.today and p.paid is distinct from true) as is_overdue
  from public.fin_bills b
  cross join lateral (
    select (now() at time zone coalesce((select f.timezone from public.families f where f.id = b.family_id),
                                        'America/New_York'))::date as today
  ) z
  cross join lateral (
    select distinct public.fn_fin_occurrence((z.today::timestamp + make_interval(months => k))::date, b.due_day) as due_on
      from generate_series(-1, 1) as k
  ) c
  cross join lateral (
    select case when nullif(trim(b.match_text), '') is null then null
                else exists (select 1 from public.fin_transactions t
                              where t.family_id = b.family_id
                                and t.amount_cents > 0
                                and strpos(upper(t.description), upper(trim(b.match_text))) > 0
                                and t.posted_on >  c.due_on - 20
                                and t.posted_on <= c.due_on + 10)
           end as paid
  ) p
 where b.is_active
   and (   (c.due_on >= z.today and c.due_on <= z.today + 14)
        or (c.due_on <  z.today and c.due_on >= z.today - 10 and p.paid is distinct from true));

revoke all on public.v_fin_monthly_by_group, public.v_fin_account_coverage, public.v_fin_pass_through_unmatched,
  public.v_fin_debt_summary, public.v_fin_payoff_order, public.v_fin_bills_due
  from public, anon, authenticated;
grant select on public.v_fin_monthly_by_group, public.v_fin_account_coverage, public.v_fin_pass_through_unmatched,
  public.v_fin_debt_summary, public.v_fin_payoff_order, public.v_fin_bills_due
  to authenticated, service_role;

-- ── 12. Enrollment token: in through Vault, out only to the server ──────────
-- Called by the app right after Teller Connect succeeds, as the signed-in
-- member. Re-linking the same enrollment rotates the stored token in place and
-- reactivates it. The token is never written to a table or put in an error.
create or replace function public.fn_fin_store_enrollment(
  p_family_id uuid,
  p_owner_label text,
  p_provider_enrollment_id text,
  p_institution_name text,
  p_access_token text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_secret uuid;
  v_user uuid;
begin
  if not public.fn_user_in_family(p_family_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if nullif(trim(p_owner_label), '') is null then
    raise exception 'owner_label is required' using errcode = '22023';
  end if;
  if nullif(trim(p_provider_enrollment_id), '') is null then
    raise exception 'provider_enrollment_id is required' using errcode = '22023';
  end if;
  if nullif(trim(p_access_token), '') is null then
    raise exception 'access token is required' using errcode = '22023';
  end if;

  -- Two taps on "connect" must not mint two secrets for one enrollment.
  perform pg_advisory_xact_lock(hashtext('fin_enrollment:' || p_family_id::text || ':' || p_provider_enrollment_id));

  select u.id into v_user from public.users u where u.id = auth.uid();

  select e.id, e.vault_secret_id into v_id, v_secret
    from public.fin_enrollments e
   where e.family_id = p_family_id and e.provider = 'teller'
     and e.provider_enrollment_id = p_provider_enrollment_id;

  if v_id is null then
    v_id := gen_random_uuid();
    v_secret := vault.create_secret(p_access_token, 'finance_teller_enrollment_' || v_id::text,
                                    'Teller access token for fin_enrollments ' || v_id::text);
    insert into public.fin_enrollments (id, family_id, linked_by_user_id, owner_label, provider,
                                        provider_enrollment_id, institution_name, vault_secret_id)
    values (v_id, p_family_id, v_user, trim(p_owner_label), 'teller',
            p_provider_enrollment_id, p_institution_name, v_secret);
  else
    if exists (select 1 from vault.secrets s where s.id = v_secret) then
      perform vault.update_secret(v_secret, p_access_token);
    else
      v_secret := vault.create_secret(p_access_token, 'finance_teller_enrollment_' || v_id::text,
                                      'Teller access token for fin_enrollments ' || v_id::text);
    end if;
    update public.fin_enrollments
       set vault_secret_id = v_secret,
           owner_label = trim(p_owner_label),
           institution_name = coalesce(nullif(trim(p_institution_name), ''), institution_name),
           linked_by_user_id = coalesce(v_user, linked_by_user_id),
           status = 'active',
           last_error = null
     where id = v_id;
  end if;

  return v_id;
end;
$$;
revoke all on function public.fn_fin_store_enrollment(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.fn_fin_store_enrollment(uuid, text, text, text, text) to authenticated;

-- The sync reads the token here, with the admin client, after it has verified
-- its caller. Nobody else can execute this.
create or replace function public.fn_fin_enrollment_token(p_enrollment_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text;
begin
  select s.decrypted_secret into v_token
    from public.fin_enrollments e
    join vault.decrypted_secrets s on s.id = e.vault_secret_id
   where e.id = p_enrollment_id;
  if v_token is null then
    raise exception 'enrollment token not found' using errcode = 'P0002';
  end if;
  return v_token;
end;
$$;
revoke all on function public.fn_fin_enrollment_token(uuid) from public, anon, authenticated;
grant execute on function public.fn_fin_enrollment_token(uuid) to service_role;

-- pg_cron calls /api/finance/sync with x-finance-sync-secret. The route holds
-- no copy of the secret; it asks this function, which compares against Vault
-- (the fn_push_outbox pattern). Granted to anon because the route checks
-- before it is allowed anything stronger. No secret configured = false.
create or replace function public.fn_fin_check_sync_secret(p_secret text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ok boolean;
begin
  -- Anyone holding the public anon key can call this, so it must not work as a
  -- guessing oracle for a short secret: the Vault secret is 32+ characters.
  if p_secret is null or length(p_secret) < 32 then
    return false;
  end if;
  select exists (select 1 from vault.decrypted_secrets
                  where name = 'finance_sync_secret' and decrypted_secret = p_secret)
    into v_ok;
  return coalesce(v_ok, false);
end;
$$;
revoke all on function public.fn_fin_check_sync_secret(text) from public, anon, authenticated;
grant execute on function public.fn_fin_check_sync_secret(text) to anon, authenticated, service_role;

-- ── 13. Grouping ─────────────────────────────────────────────────────────────
-- First matching rule wins, ordered by priority, then the longer match_text,
-- then match_text, then id. A rule matches when its match_text is a
-- case-insensitive substring of the description and every optional field
-- (owner_label exact, account_type, absolute amount) agrees.
-- Rows decided by a person ('manual') are never touched. A 'rule' row whose
-- rule no longer matches goes back to needs-review; a 'default' row keeps its
-- fallback group until a rule matches. Returns the number of rows changed.
-- SECURITY INVOKER: RLS limits it to the caller's own family.
create or replace function public.fn_fin_apply_rules(p_family_id uuid)
returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  with pick as (
    select t.id, t.group_key, t.group_source,
           (select r.group_key
              from public.fin_rules r
             where r.family_id = t.family_id
               and strpos(upper(t.description), upper(r.match_text)) > 0
               and (r.owner_label is null or r.owner_label = a.owner_label)
               and (r.account_type is null or r.account_type = a.type)
               and (r.amount_cents is null or r.amount_cents = abs(t.amount_cents))
             order by r.priority, length(r.match_text) desc, r.match_text, r.id
             limit 1) as rule_key
      from public.fin_transactions t
      join public.fin_accounts a on a.id = t.account_id
     where t.family_id = p_family_id
       and (t.group_source is null or t.group_source in ('rule', 'default'))
  ),
  target as (
    select p.id,
           case when p.rule_key is not null then p.rule_key
                when p.group_source = 'default' then p.group_key end as new_key,
           case when p.rule_key is not null then 'rule'
                when p.group_source = 'default' then 'default' end as new_source
      from pick p
  )
  update public.fin_transactions t
     set group_key = x.new_key, group_source = x.new_source
    from target x
   where t.id = x.id
     and (t.group_key is distinct from x.new_key or t.group_source is distinct from x.new_source);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.fn_fin_apply_rules(uuid) from public, anon, authenticated;
grant execute on function public.fn_fin_apply_rules(uuid) to authenticated, service_role;

-- A person's choice. null clears it back to needs-review (and lets rules
-- decide again on the next run).
create or replace function public.fn_fin_set_group(p_txn_id uuid, p_group_key text)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  update public.fin_transactions
     set group_key = p_group_key,
         group_source = case when p_group_key is null then null else 'manual' end
   where id = p_txn_id;
  if not found then
    raise exception 'transaction not found or not visible' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.fn_fin_set_group(uuid, text) from public, anon, authenticated;
grant execute on function public.fn_fin_set_group(uuid, text) to authenticated, service_role;

-- ── 14. Seeds ────────────────────────────────────────────────────────────────
-- Idempotent, and SECURITY INVOKER so a member can seed only their own family
-- (RLS on insert). Families created after this migration need the app to call
-- them once; there is deliberately no trigger on families.
create or replace function public.fn_fin_seed_groups(p_family_id uuid)
returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  insert into public.fin_groups (family_id, key, label, is_household, is_excluded, sort)
  select p_family_id, g.key, g.label, g.is_household, g.is_excluded, g.sort
    from (values
      ('housing',       'Housing & utilities',           true,  false,  10),
      ('debt',          'Debt payments',                 true,  false,  20),
      ('interest_fees', 'Interest & fees',               true,  false,  30),
      ('kids',          'Kids & childcare',              true,  false,  40),
      ('groceries',     'Groceries',                     true,  false,  50),
      ('dining',        'Dining & drinks',               true,  false,  60),
      ('shopping',      'Shopping & home',               true,  false,  70),
      ('transport',     'Transport',                     true,  false,  80),
      ('subscriptions', 'Subscriptions & entertainment', true,  false,  90),
      ('health',        'Health',                        true,  false, 100),
      ('travel',        'Travel',                        true,  false, 110),
      ('one_off',       'One-offs',                      true,  false, 120),
      ('other',         'Other',                         true,  false, 130),
      ('bankforge',     'BankForge',                     false, false, 140),
      ('not_spending',  'Not spending',                  true,  true,  150),
      ('pass_through',  'Pension pass-through',          true,  true,  160)
    ) as g(key, label, is_household, is_excluded, sort)
  on conflict (family_id, key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.fn_fin_seed_groups(uuid) from public, anon, authenticated;
grant execute on function public.fn_fin_seed_groups(uuid) to authenticated, service_role;

-- Derived from this household's own 2026 statements. Priority layers, lowest
-- first:
--   10  LOAN REPAYMENT: a Zelle to family marked as a loan repayment is debt,
--       and must beat the pass-through Zelle rules below.
--   20  interest and fees, so no merchant rule swallows a fee line.
--   30  pension pass-through (the BANCOLOMBIA wire in, the Zelles out).
--   40  lenders.
--   50  card payments, payroll and transfers between our own accounts.
--  100  merchants.
--  (no bare AUTOPAY rule: an unknown "<biller> AUTOPAY" goes to Needs review
--   instead of silently leaving spending.)
-- 'CREDIT CRD DES:EPAY' is added beside the contract's 'CREDIT CRD EPAY'
-- because Bank of America writes it as 'CHASE CREDIT CRD DES:EPAY ID:...'.
-- Skips any (match_text, group_key) the family already has.
create or replace function public.fn_fin_seed_rules(p_family_id uuid)
returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  perform public.fn_fin_seed_groups(p_family_id);

  insert into public.fin_rules (family_id, priority, match_text, group_key, note)
  select p_family_id, r.priority, r.match_text, r.group_key, 'seed'
    from (values
      (10,  'LOAN REPAYMENT',                           'debt'),
      (20,  'INTEREST CHARGE',                          'interest_fees'),
      (20,  'INTEREST CHARGED',                         'interest_fees'),
      (20,  'LATE FEE',                                 'interest_fees'),
      (20,  'PAST DUE FEE',                             'interest_fees'),
      (20,  'OVERDRAFT ITEM FEE',                       'interest_fees'),
      (30,  'BANCOLOMBIA',                              'pass_through'),
      (30,  'ZELLE TO MARINO HERNAN',                   'pass_through'),
      (30,  'ZELLE TO LEYTON YOLANDA',                  'pass_through'),
      (40,  'HAPPENBANK',                               'debt'),
      (40,  'LENDINGCLUB',                              'debt'),
      (40,  'SETOYOTA',                                 'debt'),
      (40,  'DEPT EDUCATION',                           'debt'),
      (40,  'NELNET',                                   'debt'),
      (50,  'CREDIT CRD EPAY',                          'not_spending'),
      (50,  'CREDIT CRD DES:EPAY',                      'not_spending'),
      (50,  'CITI CARD ONLINE',                         'not_spending'),
      (50,  'DISCOVER CAP ONE',                         'not_spending'),
      (50,  'CAPITAL ONE DES:MOBILE PMT',               'not_spending'),
      (50,  'BANK OF AMERICA CREDIT CARD BILL PAYMENT', 'not_spending'),
      (50,  'PAYMENT THANK YOU',                        'not_spending'),
      (50,  'PAYROLL',                                  'not_spending'),
      (50,  'TRUIST PAY',                               'not_spending'),
      (50,  'ZELLE PAYMENT TO YENNY',                   'not_spending'),
      (50,  'ZELLE TO ZEVALLOS FERNANDO',               'not_spending'),
      (50,  'ZELLE FROM FERNANDO ZEVALLOS',             'not_spending'),
      (50,  'ZELLE PAYMENT FROM YENNY',                 'not_spending'),
      (50,  'FIDELITY',                                 'not_spending'),
      (50,  'OVERDRAFT PROTECTION',                     'not_spending'),
      (50,  'WELLS FARGO REWARDS',                      'not_spending'),
      (100, 'BILT PAYMENT',                             'housing'),
      (100, 'ZELLE TO RENATO',                          'housing'),
      (100, 'FPL DIRECT',                               'housing'),
      (100, 'USAA INSURANCE',                           'housing'),
      (100, 'LEMONADE',                                 'housing'),
      (100, 'ATT MONTHKY BILL',                         'housing'),
      (100, 'ATT MONTHLY BILL',                         'housing'),
      (100, 'BRGHTWHL',                                 'kids'),
      (100, 'ROOTS MONTESSORI',                         'kids'),
      (100, 'CORDBLOOD',                                'kids'),
      (100, 'DOULA',                                    'kids'),
      (100, 'IBCLC',                                    'kids'),
      (100, 'SUPABASE',                                 'bankforge'),
      (100, 'FLY.IO',                                   'bankforge'),
      (100, 'FIRECRAWL',                                'bankforge'),
      (100, 'DATAFORSEO',                               'bankforge'),
      (100, 'OPENAI',                                   'bankforge'),
      (100, 'ANTHROPIC',                                'bankforge'),
      (100, 'SCRAPEGRAPHAI',                            'bankforge'),
      (100, 'GITHUB',                                   'bankforge'),
      (100, 'INNGEST',                                  'bankforge'),
      (100, 'GODADDY',                                  'bankforge'),
      (100, 'OBSIDIAN',                                 'bankforge'),
      (100, 'VERCEL',                                   'bankforge'),
      (100, 'LINKEDIN',                                 'bankforge'),
      (100, 'PUBLIX',                                   'groceries'),
      (100, 'WHOLEFDS',                                 'groceries'),
      (100, 'COSTCO WHSE',                              'groceries'),
      (100, 'TRADER JOE',                               'groceries'),
      (100, 'ALDI',                                     'groceries'),
      (100, 'COSTCO GAS',                               'transport'),
      (100, 'CHEVRON',                                  'transport'),
      (100, 'SHELL',                                    'transport'),
      (100, 'EXXON',                                    'transport'),
      (100, 'CAR WASH',                                 'transport'),
      (100, 'PARKING',                                  'transport'),
      (100, 'SUNPASS',                                  'transport'),
      (100, 'CHIPOTLE',                                 'dining'),
      (100, 'STARBUCKS',                                'dining'),
      (100, 'SHAKE SHACK',                              'dining'),
      (100, 'TST*',                                     'dining'),
      (100, 'SQ *',                                     'dining'),
      (100, 'BURGER KING',                              'dining'),
      (100, 'HULU',                                     'subscriptions'),
      (100, 'NETFLIX',                                  'subscriptions'),
      (100, 'SPOTIFY',                                  'subscriptions'),
      (100, 'ROCKET MONEY',                             'subscriptions'),
      (100, 'APPLE.COM/BILL',                           'subscriptions')
    ) as r(priority, match_text, group_key)
   where not exists (select 1 from public.fin_rules x
                      where x.family_id = p_family_id
                        and upper(x.match_text) = upper(r.match_text)
                        and x.group_key = r.group_key);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.fn_fin_seed_rules(uuid) from public, anon, authenticated;
grant execute on function public.fn_fin_seed_rules(uuid) to authenticated, service_role;

-- ── 15. Seed every family that exists today ─────────────────────────────────
do $$
declare
  f record;
begin
  for f in select id from public.families loop
    perform public.fn_fin_seed_groups(f.id);
    perform public.fn_fin_seed_rules(f.id);
  end loop;
end
$$;
