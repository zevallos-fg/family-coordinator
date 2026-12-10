-- Purchases with return windows, and the family wiki (agent memory).
--
-- 1. fin_purchases: one row per item bought online (Amazon first), read from
--    order emails by a family member's Claude. Each carries the date its return
--    window closes, so money that could still come back is visible before the
--    window shuts. Optionally linked to the card transaction it was charged on.
--
-- 2. memory_pages: a small wiki the family's Claudes share. A page is one
--    subject (a goal, a habit, a routine, a person, a principle, a plan), in
--    Markdown, linking other pages with [[slug]]. Append-only: every change is
--    a new version, so history is kept and nothing is silently overwritten.
--    v_memory_pages_current is the latest version of each page;
--    v_memory_page_links is the link graph between current pages.

-- ── 1. Purchases ─────────────────────────────────────────────────────────────
create table public.fin_purchases (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  merchant text not null default 'Amazon' check (length(trim(merchant)) > 0),
  order_number text,
  item text not null check (length(trim(item)) > 0),
  amount_cents integer check (amount_cents is null or amount_cents >= 0),
  ordered_on date,
  delivered_on date,
  return_by date,
  return_by_estimated boolean not null default false,
  status text not null default 'open'
    check (status in ('open', 'returning', 'returned', 'refunded', 'kept')),
  group_key text,
  transaction_id uuid references public.fin_transactions(id) on delete set null,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- The same item from the same order is one row, however often the email is read.
create unique index fin_purchases_order_item
  on public.fin_purchases (family_id, coalesce(order_number, ''), lower(item));
create index fin_purchases_return_by on public.fin_purchases (family_id, return_by) where status in ('open', 'returning');

alter table public.fin_purchases enable row level security;
create policy fin_purchases_family_read on public.fin_purchases
  for select using (public.fn_user_in_family(family_id));
create policy fin_purchases_family_insert on public.fin_purchases
  for insert with check (public.fn_user_in_family(family_id));
create policy fin_purchases_family_update on public.fin_purchases
  for update using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));
grant select, insert, update on public.fin_purchases to authenticated;

-- ── 2. Wiki ──────────────────────────────────────────────────────────────────
create table public.memory_pages (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  title text not null check (length(trim(title)) > 0),
  kind text not null
    check (kind in ('goal', 'habit', 'routine', 'preference', 'person', 'principle', 'plan', 'topic')),
  status text not null default 'active' check (status in ('active', 'retired')),
  body text not null default '',
  links text[] not null default '{}',
  version integer not null check (version >= 1),
  change_note text,
  written_by text not null default 'claude_chat',
  author_user uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (family_id, slug, version)
);

alter table public.memory_pages enable row level security;
create policy memory_pages_family_read on public.memory_pages
  for select using (public.fn_user_in_family(family_id));
create policy memory_pages_family_insert on public.memory_pages
  for insert with check (public.fn_user_in_family(family_id));
-- Append-only: no update or delete policy, and no grant for them.
grant select, insert on public.memory_pages to authenticated;

create view public.v_memory_pages_current with (security_invoker = true) as
select distinct on (family_id, slug) *
  from public.memory_pages
 order by family_id, slug, version desc;

create view public.v_memory_page_links with (security_invoker = true) as
select p.family_id, p.slug as from_slug, l.to_slug
  from public.v_memory_pages_current p
 cross join lateral unnest(p.links) as l(to_slug)
 where p.status = 'active';

grant select on public.v_memory_pages_current, public.v_memory_page_links to authenticated;
