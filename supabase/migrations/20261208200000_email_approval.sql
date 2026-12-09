-- No email leaves without a person's explicit yes (Fernando, 2026-12-08:
-- "introduce friction before you send out any emails, there needs to be an
-- explicit approval. both in the app but within claude.ai as well").
--
-- email_drafts holds what Claude proposes to send. The only way from 'draft'
-- to 'approved' is fn_approve_email_draft, and that function refuses any
-- request that comes through the Claude connector (the worker stamps every
-- request with x-family-client: connector). So Claude can draft and, once a
-- person has approved in the app, send and record it — but never approve.
-- What was approved is frozen: the recipients, subject and body cannot change
-- after approval, so what is sent is what the person read.
--
-- Limit, stated plainly: the Supabase MCP connection runs as postgres with RLS
-- off and could bypass this. Daily work never uses it; that boundary is a rule
-- Claude follows, not a control that binds it.

create table public.email_drafts (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  to_addresses text[] not null check (cardinality(to_addresses) between 1 and 10),
  cc_addresses text[] not null default '{}' check (cardinality(cc_addresses) <= 10),
  subject text not null check (length(subject) between 1 and 300),
  body text not null check (length(body) between 1 and 20000),
  why text check (why is null or length(why) <= 1000),
  send_from text not null default 'fernando' check (send_from in ('fernando', 'yenny')),
  reply_to_thread text check (reply_to_thread is null or length(reply_to_thread) <= 200),
  capture_id uuid references public.captures(id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'approved', 'sent', 'discarded')),
  requested_by_user_id uuid references public.users(id) on delete set null default auth.uid(),
  written_by text not null default 'app' check (written_by in ('app', 'claude_chat', 'claude_code')),
  approved_by_user_id uuid references public.users(id) on delete set null,
  approved_at timestamptz,
  sent_at timestamptz,
  gmail_message_id text check (gmail_message_id is null or length(gmail_message_id) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint email_drafts_approval_shape check (
    (status = 'draft' and approved_at is null and sent_at is null)
    or (status = 'approved' and approved_at is not null and approved_by_user_id is not null and sent_at is null)
    or (status = 'sent' and approved_at is not null and approved_by_user_id is not null and sent_at is not null and gmail_message_id is not null)
    or (status = 'discarded' and sent_at is null)
  ),
  constraint email_drafts_addresses check (
    array_to_string(to_addresses || cc_addresses, ',') ~ '^[^@\s,]+@[^@\s,]+\.[^@\s,]+(,[^@\s,]+@[^@\s,]+\.[^@\s,]+)*$'
  )
);
create index email_drafts_family_status on public.email_drafts (family_id, status, created_at);

alter table public.email_drafts enable row level security;
create policy email_drafts_read on public.email_drafts for select using (public.fn_user_in_family(family_id));
create policy email_drafts_insert on public.email_drafts for insert with check (public.fn_user_in_family(family_id));
create policy email_drafts_update on public.email_drafts for update
  using (public.fn_user_in_family(family_id)) with check (public.fn_user_in_family(family_id));

/** True when the current API request came through the Claude connector. */
create or replace function public.fn_request_is_connector() returns boolean
language sql stable set search_path = public, pg_temp as $$
  select coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-family-client', '') = 'connector'
$$;

create or replace function public.fn_email_drafts_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.approved_at is not null or new.approved_by_user_id is not null or new.sent_at is not null then
      raise exception 'a new email starts as a draft' using errcode = 'P0E01';
    end if;
    return new;
  end if;

  new.updated_at := now();
  if old.status in ('sent', 'discarded') then
    raise exception 'this email is %, it can''t change', old.status using errcode = 'P0E02';
  end if;
  if old.status <> 'draft' and (new.to_addresses, new.cc_addresses, new.subject, new.body, new.send_from, new.reply_to_thread)
       is distinct from (old.to_addresses, old.cc_addresses, old.subject, old.body, old.send_from, old.reply_to_thread) then
    raise exception 'an approved email can''t be edited; discard it and draft again' using errcode = 'P0E03';
  end if;
  if new.status = 'approved' and old.status = 'draft' and coalesce(current_setting('app.email_approving', true), '') <> 'on' then
    raise exception 'only a person can approve an email, in the app' using errcode = 'P0E04';
  end if;
  if new.approved_by_user_id is distinct from old.approved_by_user_id and coalesce(current_setting('app.email_approving', true), '') <> 'on' then
    raise exception 'only a person can approve an email, in the app' using errcode = 'P0E04';
  end if;
  if new.status = 'sent' and old.status <> 'approved' then
    raise exception 'an email can be sent only after it is approved' using errcode = 'P0E05';
  end if;
  return new;
end $$;

create trigger email_drafts_guard before insert or update on public.email_drafts
  for each row execute function public.fn_email_drafts_guard();

/**
 * A person's explicit yes. Refused when the request comes through the Claude
 * connector. Approves exactly the version the person saw (p_seen_updated_at),
 * so an edit made after they opened it can't ride along.
 */
create or replace function public.fn_approve_email_draft(p_id uuid, p_seen_updated_at timestamptz)
returns timestamptz
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  v_at timestamptz;
begin
  if public.fn_request_is_connector() then
    raise exception 'Claude can''t approve an email; a person approves it in the app' using errcode = 'P0E04';
  end if;
  if auth.uid() is null then
    raise exception 'sign in to approve' using errcode = '42501';
  end if;
  perform set_config('app.email_approving', 'on', true);
  update public.email_drafts
     set status = 'approved', approved_by_user_id = auth.uid(), approved_at = now()
   where id = p_id and status = 'draft' and updated_at = p_seen_updated_at
  returning approved_at into v_at;
  perform set_config('app.email_approving', 'off', true);
  if v_at is null then
    raise exception 'that draft changed or is no longer waiting; reopen it' using errcode = 'P0E06';
  end if;
  return v_at;
end $$;

revoke all on function public.fn_approve_email_draft(uuid, timestamptz) from public, anon;
grant execute on function public.fn_approve_email_draft(uuid, timestamptz) to authenticated;
