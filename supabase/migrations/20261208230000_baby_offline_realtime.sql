-- Baby lane: saves that survive no signal, and live updates between phones.
-- Fernando approved in chat on 2026-12-08 ("Approved, tackle all 3").
--
-- 1. client_ref: the phone names each new log with its own id before sending
--    it. A save whose answer was lost (the tap reached the database, the reply
--    never reached the phone) is retried with the same name, and the database
--    returns the row it already has instead of writing a second one. Without
--    this, "send it again when the signal is back" would double-log feeds.
--
-- 2. fn_baby_log and fn_baby_toggle take that name (p_client_ref, optional, so
--    every existing caller keeps working unchanged). They are dropped and
--    recreated rather than overloaded: an overload with one more defaulted
--    argument makes PostgREST unable to choose between the two for a call that
--    omits it. Grants are restored exactly as they were (authenticated,
--    service_role; nothing to anon or PUBLIC).
--
-- 3. baby_events joins the supabase_realtime publication, so a log on one phone
--    reaches the other without a refresh. Realtime applies the table's RLS
--    read policy (baby_events_read) to each subscriber, so a phone only hears
--    about its own family's rows.

alter table public.baby_events add column if not exists client_ref uuid;

create unique index if not exists baby_events_client_ref_uq
  on public.baby_events (family_id, client_ref)
  where client_ref is not null;

drop function if exists public.fn_baby_log(uuid, text, uuid, jsonb, timestamptz, text);

create function public.fn_baby_log(
  p_family_id uuid,
  p_event_type text,
  p_kid_id uuid default null,
  p_payload jsonb default '{}'::jsonb,
  p_at timestamptz default now(),
  p_note text default null,
  p_client_ref uuid default null
)
returns uuid
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into public.baby_events (family_id, kid_id, event_type, started_at, payload,
                                  note, logged_by_user_id, written_by, client_ref)
  values (p_family_id, p_kid_id, p_event_type, p_at, coalesce(p_payload, '{}'::jsonb),
          p_note, auth.uid(), 'app', p_client_ref)
  on conflict (family_id, client_ref) where client_ref is not null do nothing
  returning id into v_id;

  -- Already saved under this name: a retry. Return the row that exists.
  if v_id is null then
    select e.id into v_id
      from public.baby_events e
     where e.family_id = p_family_id and e.client_ref = p_client_ref;
  end if;
  return v_id;
end $$;

revoke all on function public.fn_baby_log(uuid, text, uuid, jsonb, timestamptz, text, uuid) from public, anon;
grant execute on function public.fn_baby_log(uuid, text, uuid, jsonb, timestamptz, text, uuid) to authenticated, service_role;

drop function if exists public.fn_baby_toggle(uuid, text, uuid, jsonb, timestamptz);

create function public.fn_baby_toggle(
  p_family_id uuid,
  p_event_type text,
  p_kid_id uuid default null,
  p_payload jsonb default '{}'::jsonb,
  p_at timestamptz default now(),
  p_client_ref uuid default null
)
returns table(id uuid, event_type text, started_at timestamptz, ended_at timestamptz, state text)
language plpgsql
set search_path = public, pg_temp
as $$
declare open_id uuid;
begin
  -- A retry of a start that already landed: report it as started, change nothing.
  if p_client_ref is not null then
    select e.id into open_id
      from public.baby_events e
     where e.family_id = p_family_id and e.client_ref = p_client_ref;
    if open_id is not null then
      return query select e.id, e.event_type, e.started_at, e.ended_at, 'started'::text
                     from public.baby_events e where e.id = open_id;
      return;
    end if;
  end if;

  -- ONE TAP. If a timer of this type is running, stop it; otherwise start one.
  -- No form, no modal, no decision. This is the whole one-touch principle.
  select e.id into open_id
    from public.baby_events e
   where e.family_id = p_family_id and e.event_type = p_event_type
     and (p_kid_id is null or e.kid_id = p_kid_id)
     and e.ended_at is null
   order by e.started_at desc limit 1;

  if open_id is not null then
    update public.baby_events e set ended_at = p_at where e.id = open_id;
    return query select e.id, e.event_type, e.started_at, e.ended_at, 'stopped'::text
                   from public.baby_events e where e.id = open_id;
  else
    insert into public.baby_events (family_id, kid_id, event_type, started_at, payload,
                                    logged_by_user_id, written_by, client_ref)
    values (p_family_id, p_kid_id, p_event_type, p_at, coalesce(p_payload, '{}'::jsonb),
            auth.uid(), 'app', p_client_ref)
    returning baby_events.id into open_id;
    return query select e.id, e.event_type, e.started_at, e.ended_at, 'started'::text
                   from public.baby_events e where e.id = open_id;
  end if;
end $$;

revoke all on function public.fn_baby_toggle(uuid, text, uuid, jsonb, timestamptz, uuid) from public, anon;
grant execute on function public.fn_baby_toggle(uuid, text, uuid, jsonb, timestamptz, uuid) to authenticated, service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'baby_events'
  ) then
    alter publication supabase_realtime add table public.baby_events;
  end if;
end $$;
