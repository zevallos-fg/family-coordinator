-- The family's cash-flow Google Sheet, read into the app so the Cash flow page
-- can run on it and check it against the bank feed.
--
-- A scheduled Claude task reads the sheet (Google Sheets connector) and inserts
-- one row per read: the raw cell text of the label columns and of a window of
-- week columns, plus which week subtotals are marked reconciled (purple). The
-- app parses and reconciles; nothing here interprets the sheet. Append-only:
-- the newest row is the one in use, older rows are the history of the plan.

create table if not exists public.fin_sheet_snapshots (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  sheet_id text not null check (length(trim(sheet_id)) > 0),
  tab text not null check (length(trim(tab)) > 0),
  -- {"labels": A1:C46 values, "first_column": "DR", "values": window rows 1-46,
  --  "reconciled_fz": [bool per week column], "reconciled_ym": [bool per week column]}
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  taken_at timestamptz not null default now(),
  written_by text not null default 'claude_sheet_sync'
);

create index if not exists fin_sheet_snapshots_latest on public.fin_sheet_snapshots (family_id, taken_at desc);

alter table public.fin_sheet_snapshots enable row level security;

create policy fin_sheet_snapshots_family_read on public.fin_sheet_snapshots
  for select using (public.fn_user_in_family(family_id));
create policy fin_sheet_snapshots_family_insert on public.fin_sheet_snapshots
  for insert with check (public.fn_user_in_family(family_id));

-- Append-only: no update or delete policy, and no grant for them.
grant select, insert on public.fin_sheet_snapshots to authenticated;
