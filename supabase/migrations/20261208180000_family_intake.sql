-- Family intake: what the household shares (reels, links, recipes, trip ideas,
-- a child's moment, a parent's insight) gets one home each, and everything
-- saved becomes findable by recall. That last part is what makes it compound:
-- the next time a sleep reel or a beach idea comes in, the earlier one is found.
--
--   shared_sources   one row per link a family shared: caption, transcript, how
--                    it was read (caption / oriane / whisper / page), credits
--                    spent. Unique per family + url, so a re-share is a repeat,
--                    not a duplicate, and a transcript is never paid for twice.
--   ideas            things to try that aren't booked yet: trips, activities,
--                    places, gifts, purchases, parenting approaches. An idea
--                    can become a booked event (planned_event_id).
--   recipes          + source_id, written_by: a recipe saved from a reel keeps
--                    the reel.
--   kid_milestones   + kind (milestone | moment | insight), recorded_by,
--                    written_by, source_id: everyday moments and what a parent
--                    noticed live next to milestones.
--   evidence_cards   + source_id: a checked tip remembers the reel it came from.
--   captures         + kind, source_url, status, answer: the app's inbox becomes
--                    a queue. Yenny shares into the app; the app or Claude
--                    (on Fernando's account) answers into the same row.
--   v_family_memory  + sources, ideas, recipes, moments, evidence, so recall
--                    finds all of it.

-- ── shared_sources ──────────────────────────────────────────────────────────
create table public.shared_sources (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  url text not null check (url ~ '^https?://' and length(url) <= 2000),
  platform text not null default 'web' check (platform in ('instagram', 'tiktok', 'youtube', 'web', 'other')),
  title text check (title is null or length(title) <= 300),
  author text check (author is null or length(author) <= 200),
  caption text check (caption is null or length(caption) <= 10000),
  transcript text check (transcript is null or length(transcript) <= 100000),
  extraction_path text check (extraction_path in ('caption', 'oriane', 'whisper', 'page', 'told')),
  language text check (language is null or length(language) <= 10),
  duration_s integer check (duration_s is null or duration_s between 0 and 86400),
  credits_spent integer not null default 0 check (credits_spent >= 0),
  weak_points text check (weak_points is null or length(weak_points) <= 4000),
  shared_by_user_id uuid references public.users(id) on delete set null default auth.uid(),
  shared_at timestamptz not null default now(),
  written_by text not null default 'app' check (written_by in ('app', 'claude_chat', 'claude_code')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shared_sources_unique_url unique (family_id, url)
);
create index shared_sources_family_time on public.shared_sources (family_id, shared_at desc);

alter table public.shared_sources enable row level security;
create policy shared_sources_read on public.shared_sources for select using (public.fn_user_in_family(family_id));
create policy shared_sources_insert on public.shared_sources for insert with check (public.fn_user_in_family(family_id));
-- A transcript can arrive after the caption (the computer was off), so rows can be filled in later.
create policy shared_sources_update on public.shared_sources for update
  using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));

-- ── ideas ───────────────────────────────────────────────────────────────────
create table public.ideas (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  kind text not null check (kind in ('trip', 'activity', 'place', 'gift', 'purchase', 'parenting', 'home', 'other')),
  title text not null check (length(title) between 1 and 200),
  summary text check (summary is null or length(summary) <= 4000),
  details jsonb not null default '{}'::jsonb,
  kid_id uuid references public.kids(id) on delete set null,
  source_id uuid references public.shared_sources(id) on delete set null,
  tags text[] not null default '{}',
  status text not null default 'saved' check (status in ('saved', 'planned', 'done', 'dropped')),
  planned_event_id uuid references public.family_events(id) on delete set null,
  created_by_user_id uuid references public.users(id) on delete set null default auth.uid(),
  written_by text not null default 'app' check (written_by in ('app', 'claude_chat', 'claude_code')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ideas_family_kind on public.ideas (family_id, kind, status);

alter table public.ideas enable row level security;
create policy ideas_read on public.ideas for select using (public.fn_user_in_family(family_id));
create policy ideas_insert on public.ideas for insert with check (public.fn_user_in_family(family_id));
create policy ideas_update on public.ideas for update
  using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));
create policy ideas_delete on public.ideas for delete using (public.fn_user_in_family(family_id));

-- ── existing tables gain a source and an author ─────────────────────────────
alter table public.recipes
  add column source_id uuid references public.shared_sources(id) on delete set null,
  add column written_by text not null default 'app' check (written_by in ('app', 'claude_chat', 'claude_code'));

alter table public.kid_milestones
  add column kind text not null default 'milestone' check (kind in ('milestone', 'moment', 'insight')),
  add column recorded_by_user_id uuid references public.users(id) on delete set null default auth.uid(),
  add column written_by text not null default 'app' check (written_by in ('app', 'claude_chat', 'claude_code')),
  add column source_id uuid references public.shared_sources(id) on delete set null;

alter table public.evidence_cards
  add column source_id uuid references public.shared_sources(id) on delete set null;

alter table public.captures
  add column kind text not null default 'note' check (kind in ('note', 'link', 'question')),
  add column source_url text check (source_url is null or (source_url ~ '^https?://' and length(source_url) <= 2000)),
  add column status text not null default 'new' check (status in ('new', 'working', 'answered', 'failed')),
  add column answer text check (answer is null or length(answer) <= 8000),
  add column answered_at timestamptz,
  add column answered_by text check (answered_by is null or answered_by in ('app', 'claude_chat', 'claude_code')),
  -- An answered or failed item carries its answer (or the reason it failed) for whoever asked.
  add constraint captures_answer_consistent check ((status in ('answered', 'failed')) = (answer is not null and answered_at is not null));
create index captures_queue on public.captures (family_id, status, created_at) where status in ('new', 'working');

-- ── recall finds everything ─────────────────────────────────────────────────
create or replace view public.v_family_memory with (security_invoker = true) as
 select 'fact'::text as kind, f.family_id, f.subject_label as subject,
        (f.fact_key || ': ') || coalesce(f.fact_value, '(json)') as statement,
        f.note as detail, f.observed_at as as_of, false as needs_attention,
        'memory_facts'::text as source_table, f.id as source_id
   from public.v_memory_facts_current f
union all
 select 'decision', d.family_id, coalesce(u.full_name, 'household'), d.decision, d.context, d.decided_at,
        coalesce(d.overdue, false) or d.decided_at < (now() - interval '60 days'),
        'memory_decisions', d.id
   from public.v_memory_decisions_open d
   left join public.users u on u.id = d.decided_by_user_id
union all
 select 'correction', c.family_id, coalesce(c.subject_label, 'assistant'),
        ('Not: ' || c.what_was_said || ' - actually: ') || c.what_is_true,
        c.generator_pattern, c.occurred_at, false, 'memory_corrections', c.id
   from public.memory_corrections c
union all
 select 'lexicon', l.family_id, l.term, (l.term || ' = ') || l.means,
        coalesce(l.never_assume, l.scope), l.last_confirmed_at, l.needs_reconfirm,
        'memory_lexicon', l.id
   from public.v_memory_lexicon_current l
union all
 select 'idea', i.family_id, i.kind || coalesce(' · ' || k.name, ''), i.title,
        concat_ws(' | ', i.summary, nullif(array_to_string(i.tags, ', '), ''), 'status: ' || i.status, s.url),
        i.created_at, false, 'ideas', i.id
   from public.ideas i
   left join public.kids k on k.id = i.kid_id
   left join public.shared_sources s on s.id = i.source_id
  where i.status <> 'dropped'
union all
 select 'recipe', r.family_id, coalesce(r.cuisine, 'recipe'), r.title,
        concat_ws(' | ', r.description, nullif(array_to_string(r.tags, ', '), ''), r.source_url),
        r.created_at, false, 'recipes', r.id
   from public.recipes r
union all
 select 'moment', m.family_id, coalesce(k.name, 'kid') || ' · ' || m.kind, coalesce(m.notes, m.milestone_type),
        m.milestone_type, m.logged_at, false, 'kid_milestones', m.id
   from public.kid_milestones m
   left join public.kids k on k.id = m.kid_id
union all
 select 'evidence', e.family_id, coalesce(k.name, 'family'), e.question, e.answer, e.created_at, false,
        'evidence_cards', e.id
   from public.evidence_cards e
   left join public.kids k on k.id = e.kid_id
union all
 select 'source', s.family_id, s.platform || coalesce(' · ' || s.author, ''), coalesce(s.title, s.url),
        concat_ws(' | ', left(s.caption, 300), left(s.transcript, 500), s.url),
        s.shared_at, false, 'shared_sources', s.id
   from public.shared_sources s;
