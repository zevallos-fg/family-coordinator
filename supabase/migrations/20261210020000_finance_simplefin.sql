-- Finance: SimpleFIN Bridge replaces Teller as the bank feed.
--
-- Teller withdrew its API in 2026, so the feed is now one SimpleFIN Bridge
-- connection per family. The access URL (it carries the credential) lives in
-- Vault exactly as the Teller token would have; fin_enrollments only holds its
-- Vault id. Rows written by the feed are tagged source = 'simplefin'.

alter table public.fin_transactions drop constraint if exists fin_transactions_source_check;
alter table public.fin_transactions
  add constraint fin_transactions_source_check check (source in ('teller', 'simplefin', 'import', 'manual'));

alter table public.fin_debt_snapshots drop constraint if exists fin_debt_snapshots_source_check;
alter table public.fin_debt_snapshots
  add constraint fin_debt_snapshots_source_check check (source in ('manual', 'teller', 'simplefin', 'import'));

-- Store (or replace) the family's SimpleFIN access URL. One bridge per family:
-- connecting again with a new setup token replaces the stored URL in place.
create or replace function public.fn_fin_store_simplefin(p_family_id uuid, p_access_url text)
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
  if p_access_url is null or p_access_url !~ '^https://[^/@[:space:]]+:[^/@[:space:]]+@([a-z0-9-]+\.)*simplefin\.org(/|$)' then
    raise exception 'not a SimpleFIN access URL' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('fin_enrollment:' || p_family_id::text || ':simplefin'));
  select u.id into v_user from public.users u where u.id = auth.uid();

  select e.id, e.vault_secret_id into v_id, v_secret
    from public.fin_enrollments e
   where e.family_id = p_family_id and e.provider = 'simplefin' and e.provider_enrollment_id = 'bridge';

  if v_id is null then
    v_id := gen_random_uuid();
    v_secret := vault.create_secret(p_access_url, 'finance_simplefin_' || v_id::text,
                                    'SimpleFIN access URL for fin_enrollments ' || v_id::text);
    insert into public.fin_enrollments (id, family_id, linked_by_user_id, owner_label, provider,
                                        provider_enrollment_id, institution_name, vault_secret_id)
    values (v_id, p_family_id, v_user, 'Household', 'simplefin', 'bridge', 'SimpleFIN Bridge', v_secret);
  else
    if exists (select 1 from vault.secrets s where s.id = v_secret) then
      perform vault.update_secret(v_secret, p_access_url);
    else
      v_secret := vault.create_secret(p_access_url, 'finance_simplefin_' || v_id::text,
                                      'SimpleFIN access URL for fin_enrollments ' || v_id::text);
    end if;
    update public.fin_enrollments
       set vault_secret_id = v_secret,
           linked_by_user_id = coalesce(v_user, linked_by_user_id),
           status = 'active',
           last_error = null
     where id = v_id;
  end if;
  return v_id;
end;
$$;

revoke all on function public.fn_fin_store_simplefin(uuid, text) from public, anon, authenticated;
grant execute on function public.fn_fin_store_simplefin(uuid, text) to authenticated;
