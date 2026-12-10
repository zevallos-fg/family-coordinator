-- Rules match bank text whatever its spacing.
--
-- Banks pad descriptions with runs of spaces ("ZELLE TO  RENATO",
-- "CAPITAL ONE      DES:MOBILE PMT"), so rules like ZELLE TO RENATO -> rent and
-- the Capital One card-payment rule never matched feed rows; 219 landed in Needs
-- review on the first full sync. Runs of whitespace now count as one space on
-- both sides. Same function otherwise (security definer, membership checked first).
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
               and strpos(regexp_replace(upper(t.description), '\s+', ' ', 'g'), regexp_replace(upper(r.match_text), '\s+', ' ', 'g')) > 0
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
