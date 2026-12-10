-- fn_fin_apply_rules: check membership once, then run without per-row RLS.
--
-- As SECURITY INVOKER the function ran under RLS, so fin_user_in_family() was
-- evaluated for every transaction against every rule (about 1,950 x 78 rows).
-- On 2026-12-10 the first SimpleFIN sync hit the authenticated role's statement
-- timeout and its 10 new transactions were left ungrouped. The same query
-- without RLS runs in about 0.3 s.
--
-- Now SECURITY DEFINER with the family check done up front: a signed-in member
-- of the family, or the service role (the daily cron sync). Everything inside
-- is still filtered by p_family_id. The body is unchanged.
create or replace function public.fn_fin_apply_rules(p_family_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.fn_user_in_family(p_family_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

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
     and t.family_id = p_family_id
     and (t.group_key is distinct from x.new_key or t.group_source is distinct from x.new_source);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.fn_fin_apply_rules(uuid) from public, anon, authenticated;
grant execute on function public.fn_fin_apply_rules(uuid) to authenticated, service_role;
