-- Family calendar: the parents' outside calendars next to the family's plan.
--
-- schedule_blocks holds time from outside calendars:
--   work_photo  read from a photo of a parent's work calendar. BUSY ONLY: the
--               table refuses a title or calendar name for these rows, so a
--               meeting's name can never land in the family app. kind says
--               whether it's an ordinary meeting ('busy') or time the parent
--               already blocked for family ('family_hold').
--   google      events Claude read from their Google calendars through their
--               own calendar connector (titles kept: these are family calendars).
--   manual      typed in.
-- schedule_imports records which days each import covered, so "nothing on the
-- work calendar" is only claimed for days that were actually read.
-- fn_replace_schedule_blocks swaps one person's blocks for a range in one
-- transaction, so re-reading a week never duplicates it.

create table public.schedule_blocks (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  person_user_id uuid references public.users(id),
  source text not null check (source in ('work_photo', 'google', 'manual')),
  kind text not null default 'busy' check (kind in ('busy', 'family_hold', 'event')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  all_day boolean not null default false,
  label text check (label is null or length(label) <= 200),
  calendar text check (calendar is null or length(calendar) <= 100),
  external_id text check (external_id is null or length(external_id) <= 300),
  written_by text not null default 'app' check (written_by in ('app', 'claude_chat', 'claude_code')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  constraint schedule_blocks_span check (ends_at > starts_at and ends_at - starts_at <= interval '14 days'),
  constraint schedule_blocks_work_busy_only check (source <> 'work_photo' or (label is null and calendar is null)),
  constraint schedule_blocks_work_has_person check (source <> 'work_photo' or person_user_id is not null)
);
create unique index schedule_blocks_external on public.schedule_blocks (family_id, source, external_id) where external_id is not null;
create index schedule_blocks_family_time on public.schedule_blocks (family_id, starts_at);

alter table public.schedule_blocks enable row level security;
create policy schedule_blocks_read on public.schedule_blocks for select using (public.fn_user_in_family(family_id));
create policy schedule_blocks_insert on public.schedule_blocks for insert with check (public.fn_user_in_family(family_id));
create policy schedule_blocks_update on public.schedule_blocks for update
  using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));
create policy schedule_blocks_delete on public.schedule_blocks for delete using (public.fn_user_in_family(family_id));

create table public.schedule_imports (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  person_user_id uuid references public.users(id),
  source text not null check (source in ('work_photo', 'google', 'manual')),
  range_from timestamptz not null,
  range_to timestamptz not null,
  blocks integer not null default 0,
  imported_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  constraint schedule_imports_range check (range_to > range_from and range_to - range_from <= interval '62 days')
);
create index schedule_imports_family on public.schedule_imports (family_id, range_from);
alter table public.schedule_imports enable row level security;
create policy schedule_imports_read on public.schedule_imports for select using (public.fn_user_in_family(family_id));
create policy schedule_imports_insert on public.schedule_imports for insert with check (public.fn_user_in_family(family_id));

-- An end time for booked events (a 15-minute conference isn't an hour).
alter table public.family_events add column if not exists ends_at timestamptz;
alter table public.family_events add constraint family_events_end_after_start check (ends_at is null or ends_at > starts_at);

create or replace function public.fn_replace_schedule_blocks(
  p_family_id uuid,
  p_person uuid,
  p_source text,
  p_from timestamptz,
  p_to timestamptz,
  p_blocks jsonb,
  p_written_by text default 'app'
) returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  n integer;
begin
  if not public.fn_user_in_family(p_family_id) then
    raise exception 'not a member of this family' using errcode = '42501';
  end if;
  if p_to <= p_from or p_to - p_from > interval '62 days' then
    raise exception 'range must be positive and at most 62 days' using errcode = '22023';
  end if;
  if jsonb_typeof(p_blocks) <> 'array' then
    raise exception 'blocks must be an array' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_blocks) b
     where (b ->> 'starts_at')::timestamptz < p_from or (b ->> 'starts_at')::timestamptz >= p_to
  ) then
    raise exception 'every block must start inside the range being replaced' using errcode = '22023';
  end if;

  delete from public.schedule_blocks s
   where s.family_id = p_family_id
     and s.source = p_source
     and s.person_user_id is not distinct from p_person
     and s.starts_at >= p_from and s.starts_at < p_to;

  insert into public.schedule_blocks
    (family_id, person_user_id, source, kind, starts_at, ends_at, all_day, label, calendar, external_id, written_by)
  select p_family_id, p_person, p_source,
         coalesce(b.kind, 'busy'), b.starts_at, b.ends_at, coalesce(b.all_day, false),
         case when p_source = 'work_photo' then null else b.label end,
         case when p_source = 'work_photo' then null else b.calendar end,
         b.external_id, p_written_by
    from jsonb_to_recordset(p_blocks) as b(
      starts_at timestamptz, ends_at timestamptz, kind text, all_day boolean,
      label text, calendar text, external_id text);
  get diagnostics n = row_count;

  insert into public.schedule_imports (family_id, person_user_id, source, range_from, range_to, blocks)
  values (p_family_id, p_person, p_source, p_from, p_to, n);
  return n;
end;
$$;
