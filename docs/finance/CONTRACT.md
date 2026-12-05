# Finance module: build contract

Shared contract for the three parallel tracks (schema, Teller server, UI). Every
track builds against exactly these names. If a track needs a change here, it says
so in its report instead of improvising.

## Purpose

A household finance module, not just a bank feed. It has to answer, in one place
that both Fernando and Yenny see: what came in and went out, are we within budget,
what is due soon and can we cover it, and is total debt falling. Data arrives three
ways: Teller (daily, automatic), CSV import (Rocket Money exports and bank
statements, for history and for any account Teller cannot reach), and manual entry
(debts with no feed, such as personal loans).

The goal it serves is getting out of debt. Every screen should make the debt total
and its direction obvious.

Teller feeds every household checking and card account into Supabase daily; the
app groups spending into the household's budget groups and runs the monthly checks:

- account coverage: every active account has a transaction or a successful sync
  in the last 10 days, otherwise it is flagged (a silent dead feed is the failure
  this exists to catch)
- pension pass-through: every incoming international wire on Yenny's account
  (description contains `BANCOLOMBIA`) is matched by an outgoing transfer of the
  same amount within 5 days; unmatched items are flagged
- budget vs actual by group per month (limits may be null: "no limit set")
- interest and late fees per month, on their own line
- BankForge spending paid from household accounts, on its own line, outside the
  household budget
- bills due in the next 14 days vs projected checking cash (catches missed payments
  before they happen)
- debt: total balance this month vs last month (must fall), interest paid, late fees
  (target $0), and payoff order by APR (highest first)

## Hard rules

- Sandbox only in this build. Nothing is applied to production. The migration
  ships unapplied in the PR. No push to `main`.
- Read-only bank access: Teller `accounts`, `transactions`, `balances` only.
  Never call payment, identity or verify endpoints.
- Access tokens live only in Supabase Vault. Never in a table column, a log line,
  a Sentry event, a client bundle or an error message.
- Money is integer cents (`bigint`). Sign convention everywhere in our schema:
  **positive = money out of the household, negative = money in.** Normalize
  Teller's sign per account type in one tested function.
- Every table is `family_id`-scoped with RLS using `fn_user_in_family(family_id)`.
- Functions: `security definer` only where required, always
  `set search_path = public, pg_temp`, `revoke all ... from public`, explicit grants.

## Schema (migration `supabase/migrations/20261205060000_finance_teller.sql`)

Add version `20261205060000` / name `finance_teller` to `supabase/migrations/ledger.json`.

```
fin_enrollments
  id uuid pk default gen_random_uuid()
  family_id uuid not null -> families(id) on delete cascade
  linked_by_user_id uuid -> users(id) on delete set null
  owner_label text not null            -- 'Fernando' | 'Yenny' (whose accounts)
  provider text not null default 'teller'
  provider_enrollment_id text not null
  institution_name text
  vault_secret_id uuid not null        -- vault.secrets id holding the access token
  status text not null default 'active' check (status in ('active','disconnected','error'))
  last_synced_at timestamptz
  last_error text                      -- sanitized, never contains the token
  created_at timestamptz not null default now()
  unique (family_id, provider, provider_enrollment_id)

fin_accounts
  id uuid pk
  family_id uuid not null
  enrollment_id uuid not null -> fin_enrollments(id) on delete cascade
  provider_account_id text not null
  name text not null
  institution_name text
  type text not null check (type in ('depository','credit'))
  subtype text
  last_four text
  owner_label text not null
  status text not null default 'open'
  balance_cents bigint                  -- ledger/current balance, our sign: debt positive for credit
  balance_as_of timestamptz
  created_at timestamptz not null default now()
  unique (family_id, provider_account_id)

fin_groups
  family_id uuid not null
  key text not null                     -- e.g. 'housing'
  label text not null
  is_household boolean not null default true   -- false for 'bankforge'
  is_excluded boolean not null default false   -- true for 'not_spending', 'pass_through'
  monthly_limit_cents bigint            -- null = no limit set
  sort int not null default 100
  primary key (family_id, key)

  seed per family (function fn_fin_seed_groups(p_family_id)):
  housing "Housing & utilities", debt "Debt payments", interest_fees "Interest & fees",
  kids "Kids & childcare", groceries "Groceries", dining "Dining & drinks",
  shopping "Shopping & home", transport "Transport", subscriptions "Subscriptions & entertainment",
  health "Health", travel "Travel", one_off "One-offs", other "Other",
  bankforge "BankForge" (is_household false),
  not_spending "Not spending" (is_excluded), pass_through "Pension pass-through" (is_excluded)

fin_rules
  id uuid pk
  family_id uuid not null
  priority int not null default 100     -- lower runs first
  match_text text not null              -- case-insensitive substring of description
  owner_label text                      -- optional
  account_type text                     -- optional
  amount_cents bigint                   -- optional exact match (absolute value)
  group_key text not null
  note text
  created_at timestamptz not null default now()

fin_transactions
  id uuid pk
  family_id uuid not null
  account_id uuid not null -> fin_accounts(id) on delete cascade
  provider_txn_id text not null
  posted_on date not null
  amount_cents bigint not null          -- positive = out, negative = in
  description text not null
  counterparty text
  provider_category text
  status text not null check (status in ('posted','pending'))
  group_key text                         -- null = needs review
  group_source text check (group_source in ('rule','manual','default'))
  created_at timestamptz not null default now()
  updated_at timestamptz not null default now()
  unique (account_id, provider_txn_id)
```

fin_debts                               -- every card and loan, including ones with no feed
  id uuid pk
  family_id uuid not null
  name text not null                    -- 'Cap One-Venture', 'LendingClub', 'Hernan loan'
  kind text not null check (kind in ('credit_card','personal_loan','auto_loan','student_loan','family_loan','other'))
  owner_label text not null
  account_id uuid -> fin_accounts(id) on delete set null   -- linked feed, if any
  apr_bps int                           -- 2499 = 24.99%; null = unknown
  min_payment_cents bigint
  due_day int check (due_day between 1 and 31)
  credit_limit_cents bigint
  is_active boolean not null default true
  created_at timestamptz not null default now()

fin_debt_snapshots                      -- monthly snapshot; also written by sync for linked cards
  id uuid pk
  family_id uuid not null
  debt_id uuid not null -> fin_debts(id) on delete cascade
  as_of date not null
  balance_cents bigint not null
  source text not null check (source in ('manual','teller','import'))
  unique (debt_id, as_of, source)

fin_bills                               -- recurring obligations with a due date
  id uuid pk
  family_id uuid not null
  name text not null
  owner_label text not null
  amount_cents bigint                   -- expected; null = varies
  due_day int not null check (due_day between 1 and 31)
  autopay boolean not null default false
  pay_from_account_id uuid -> fin_accounts(id) on delete set null
  debt_id uuid -> fin_debts(id) on delete set null
  match_text text                       -- substring that identifies the payment in transactions
  is_active boolean not null default true

fin_import_batches                      -- one row per CSV import, for audit and undo
  id uuid pk
  family_id uuid not null
  imported_by_user_id uuid
  source text not null check (source in ('rocket_money','bofa_statement','other'))
  file_name text
  row_count int not null
  created_at timestamptz not null default now()

  fin_transactions gains: source text not null default 'teller' check (source in ('teller','import','manual')),
  import_batch_id uuid -> fin_import_batches(id) on delete cascade.
  Imported rows need an account: import creates or reuses an fin_accounts row with a
  synthetic provider_account_id 'import:<institution>:<account name>' and a synthetic
  enrollment-less parent (make fin_accounts.enrollment_id nullable for this).
  Dedupe imports by (account_id, posted_on, amount_cents, description) within a batch and
  against existing rows.

Views (all `security_invoker = true`):

- `v_fin_monthly_by_group(family_id, month date, group_key, label, is_household, spent_cents, limit_cents)`
  excludes `is_excluded` groups; month = date_trunc('month', posted_on)
- `v_fin_account_coverage(family_id, account_id, name, owner_label, institution_name, last_txn_on, last_synced_at, is_stale boolean)`
  is_stale = account open and greatest(last_txn_on, last_synced_at::date) < current_date - 10
- `v_fin_pass_through_unmatched(family_id, txn_id, posted_on, amount_cents, description, direction)`
  inbound BANCOLOMBIA wires with no outbound of equal absolute amount within 5 days after, and
  outbound transfers in group pass_through with no inbound match within 5 days before

- `v_fin_debt_summary(family_id, as_of_month, total_balance_cents, prev_total_balance_cents, change_cents, interest_cents, late_fee_cents)`
  latest snapshot per debt per month; interest/late fees from transactions in group interest_fees
  (late fee = description matches LATE FEE or PAST DUE)
- `v_fin_payoff_order(family_id, debt_id, name, apr_bps, balance_cents, min_payment_cents, rank)` highest APR first, unknown APR last
- `v_fin_bills_due(family_id, bill_id, name, owner_label, due_on date, amount_cents, autopay, paid boolean)`
  next occurrence of each active bill within 14 days; paid = a matching transaction (match_text)
  in the current cycle

RPCs:

- `fn_fin_store_enrollment(p_family_id uuid, p_owner_label text, p_provider_enrollment_id text, p_institution_name text, p_access_token text) returns uuid`
  security definer; requires `fn_user_in_family(p_family_id)`; stores the token with
  `vault.create_secret`, inserts or reactivates the enrollment. Grant to authenticated.
- `fn_fin_enrollment_token(p_enrollment_id uuid) returns text`
  security definer; grant to `service_role` ONLY. Used by the server sync.
- `fn_fin_apply_rules(p_family_id uuid) returns int`
  assigns group_key for rows where group_source is null or 'rule', first matching rule by priority;
  unmatched stay null. security invoker.
- `fn_fin_set_group(p_txn_id uuid, p_group_key text) returns void` manual override, invoker.

## Server (Next.js route handlers, Node runtime)

- `lib/finance/teller.ts`: Teller client. Base `https://api.teller.io`. Basic auth with the
  access token as username. mTLS client certificate from `TELLER_CERT_B64` / `TELLER_KEY_B64`
  (base64 PEM) when `TELLER_ENV` is `development` or `production`; none in `sandbox`.
  Verify every endpoint and field against Teller's official docs before relying on it.
- `lib/finance/normalize.ts`: Teller transaction -> our row (cents, sign, status). Pure, tested.
- `lib/finance/groups.ts`: rule matcher (pure mirror of fn_fin_apply_rules for tests and previews).
- `lib/finance/checks.ts`: pass-through matcher and coverage logic (pure, tested).
- `POST /api/finance/enroll`: authenticated; body from Teller Connect onSuccess
  `{ accessToken, enrollment: { id, institution: { name } }, ownerLabel }`; calls
  `fn_fin_store_enrollment`, then triggers a sync for that enrollment. Never echoes the token.
- `POST /api/finance/sync`: two callers. (a) authenticated member: syncs that family's
  enrollments. (b) pg_cron with `x-finance-sync-secret` matching Vault secret
  `finance_sync_secret` (checked through an RPC, same pattern as `fn_push_outbox`): syncs all.
  Uses the admin client only to call `fn_fin_enrollment_token` and to upsert rows, after the
  caller is verified. Upsert by (account_id, provider_txn_id). Then `fn_fin_apply_rules`.
  Records last_synced_at / sanitized last_error per enrollment. Idempotent.
- Env: `NEXT_PUBLIC_TELLER_APP_ID`, `NEXT_PUBLIC_TELLER_ENV`, `TELLER_ENV`, `TELLER_CERT_B64`,
  `TELLER_KEY_B64`. Missing config must produce a clear "Teller not configured" state, not a crash.

- `lib/finance/import.ts` + `POST /api/finance/import`: authenticated multipart CSV upload.
  Parsers: Rocket Money export (columns: Date, Original Date, Account Type, Account Name,
  Account Number, Institution Name, Name, Custom Name, Amount, Description, Category, Note,
  Ignored From, Tax Deductible, Transaction Tags; Amount positive = money out) and BofA checking
  statement (summary block, then `Date,Description,Amount,Running Bal.` from line 8; negative =
  money out). Skip Rocket Money rows whose `Ignored From` is set. Creates an import batch,
  upserts rows, runs fn_fin_apply_rules. Returns counts (added, duplicates skipped, needs review).

## Seed rules (migration seeds them for every existing family via fn_fin_seed_rules)

Derived from this household's actual 2026 data. Group keys from the list above.
- not_spending: CREDIT CRD EPAY, CITI CARD ONLINE, DISCOVER CAP ONE, CAPITAL ONE DES:MOBILE PMT,
  BANK OF AMERICA CREDIT CARD BILL PAYMENT, PAYMENT THANK YOU, AUTOPAY, PAYROLL, TRUIST PAY,
  ZELLE PAYMENT TO YENNY, ZELLE TO ZEVALLOS FERNANDO, ZELLE FROM FERNANDO ZEVALLOS,
  ZELLE PAYMENT FROM YENNY, FIDELITY, OVERDRAFT PROTECTION, WELLS FARGO REWARDS
- pass_through: BANCOLOMBIA (inbound wires); outbound ZELLE TO MARINO HERNAN and ZELLE TO LEYTON YOLANDA
  without 'LOAN REPAYMENT'. Rule priority: 'LOAN REPAYMENT' (debt) must run before the
  pass_through Zelle rules.
- debt: LOAN REPAYMENT, HAPPENBANK, LENDINGCLUB, SETOYOTA, DEPT EDUCATION, NELNET
- interest_fees: INTEREST CHARGE, INTEREST CHARGED, LATE FEE, PAST DUE FEE, OVERDRAFT ITEM FEE
- housing: BILT PAYMENT, ZELLE TO RENATO, FPL DIRECT, USAA INSURANCE, LEMONADE, ATT MONTHKY BILL, ATT MONTHLY BILL
- kids: BRGHTWHL, ROOTS MONTESSORI, CORDBLOOD, DOULA, IBCLC
- bankforge: SUPABASE, FLY.IO, FIRECRAWL, DATAFORSEO, OPENAI, ANTHROPIC, SCRAPEGRAPHAI, GITHUB,
  INNGEST, GODADDY, OBSIDIAN, VERCEL, LINKEDIN
- groceries: PUBLIX, WHOLEFDS, COSTCO WHSE, TRADER JOE, ALDI
- transport: COSTCO GAS, CHEVRON, SHELL, EXXON, CAR WASH, PARKING, SUNPASS
- dining: CHIPOTLE, STARBUCKS, SHAKE SHACK, TST*, SQ *, BURGER KING
- subscriptions: HULU, NETFLIX, SPOTIFY, ROCKET MONEY, APPLE.COM/BILL
- For Rocket Money imports only: when no rule matches, map the Rocket Money Category as a
  fallback (Groceries->groceries, Dining & Drinks->dining, Shopping/Shopping - Y/Shopping - F/
  Home & Garden/Gifts/Personal Care->shopping, Auto & Transport/Auto Insurance->transport,
  Subscriptions/Software & Tech/Entertainment & Rec.->subscriptions, Medical/Health & Wellness->health,
  Travel & Vacation->travel, Leo/Education/Family Care->kids, Bills & Utilities->housing,
  Loan Payment/Student Loan - F/Loan Repayment Da->debt, Fees->interest_fees, Business->bankforge,
  Move In/Taxes/Legal->one_off, Credit Card Payment/Internal Transfers/Income/Investment->not_spending)
  with group_source 'default'. Uncategorized stays null (needs review).

## UI (`app/(app)/finance`)

- Add `{ href: "/finance", label: "Money" }` to the Household group in `components/nav/MobileNav.tsx`
  (and the desktop nav if it lists routes).
- Page sections, mobile-first, same visual language as the rest of the app:
  1. Accounts: institution, name, last four, owner, last synced, red flag when `is_stale`.
     "Connect an account" button opens Teller Connect (loaded from Teller's CDN script),
     asks whose accounts these are (Fernando / Yenny), posts to `/api/finance/enroll`.
     "Sync now" posts to `/api/finance/sync`.
  2. This month: one row per household group, spent vs limit ("no limit set" when null),
     plus separate lines for Interest & fees and BankForge.
  3. Needs review: transactions with null group_key, each with a group picker (fn_fin_set_group).
  4. Checks: unmatched pension transfers; stale accounts.
  5. Debt (top of page, it is the goal): total debt now, change vs last month (green when
     falling, red when rising), interest and late fees this month, payoff order by APR.
     Add/edit debts (name, kind, owner, APR, minimum, due day, limit) and log a monthly
     balance snapshot per debt.
  6. Due soon: bills due in the next 14 days, paid/unpaid, autopay badge, and whether
     projected checking cash covers the unpaid ones. Add/edit bills.
  7. Import: upload a Rocket Money export or BofA statement CSV; show the counts returned.
- Empty and not-configured states are explicit sentences, never blank panels.
