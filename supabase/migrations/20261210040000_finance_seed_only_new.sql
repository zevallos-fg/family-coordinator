-- fn_fin_seed_rules seeds only a family that has no groups yet.
--
-- It runs on every import, enroll and first page load. Once a family has its
-- own categories (2026-12-10: the Rocket Money categories), re-seeding would put
-- back default rules pointing at the old groups. A family with any group is now
-- left alone; a new family is seeded exactly as before.
create or replace function public.fn_fin_seed_rules(p_family_id uuid)
returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  -- A family that already has groups has chosen its own categories (and may have
  -- renamed or re-pointed rules). Seeding again would bring the defaults back.
  if exists (select 1 from public.fin_groups where family_id = p_family_id) then
    return 0;
  end if;
  perform public.fn_fin_seed_groups(p_family_id);

  insert into public.fin_rules (family_id, priority, match_text, group_key, note)
  select p_family_id, r.priority, r.match_text, r.group_key, 'seed'
    from (values
      (10,  'LOAN REPAYMENT',                           'debt'),
      (20,  'INTEREST CHARGE',                          'interest_fees'),
      (20,  'INTEREST CHARGED',                         'interest_fees'),
      (20,  'LATE FEE',                                 'interest_fees'),
      (20,  'PAST DUE FEE',                             'interest_fees'),
      (20,  'OVERDRAFT ITEM FEE',                       'interest_fees'),
      (30,  'BANCOLOMBIA',                              'pass_through'),
      (30,  'ZELLE TO MARINO HERNAN',                   'pass_through'),
      (30,  'ZELLE TO LEYTON YOLANDA',                  'pass_through'),
      (40,  'HAPPENBANK',                               'debt'),
      (40,  'LENDINGCLUB',                              'debt'),
      (40,  'SETOYOTA',                                 'debt'),
      (40,  'DEPT EDUCATION',                           'debt'),
      (40,  'NELNET',                                   'debt'),
      (50,  'CREDIT CRD EPAY',                          'not_spending'),
      (50,  'CREDIT CRD DES:EPAY',                      'not_spending'),
      (50,  'CITI CARD ONLINE',                         'not_spending'),
      (50,  'DISCOVER CAP ONE',                         'not_spending'),
      (50,  'CAPITAL ONE DES:MOBILE PMT',               'not_spending'),
      (50,  'BANK OF AMERICA CREDIT CARD BILL PAYMENT', 'not_spending'),
      (50,  'PAYMENT THANK YOU',                        'not_spending'),
      (50,  'PAYROLL',                                  'not_spending'),
      (50,  'TRUIST PAY',                               'not_spending'),
      (50,  'ZELLE PAYMENT TO YENNY',                   'not_spending'),
      (50,  'ZELLE TO ZEVALLOS FERNANDO',               'not_spending'),
      (50,  'ZELLE FROM FERNANDO ZEVALLOS',             'not_spending'),
      (50,  'ZELLE PAYMENT FROM YENNY',                 'not_spending'),
      (50,  'FIDELITY',                                 'not_spending'),
      (50,  'OVERDRAFT PROTECTION',                     'not_spending'),
      (50,  'WELLS FARGO REWARDS',                      'not_spending'),
      (100, 'BILT PAYMENT',                             'housing'),
      (100, 'ZELLE TO RENATO',                          'housing'),
      (100, 'FPL DIRECT',                               'housing'),
      (100, 'USAA INSURANCE',                           'housing'),
      (100, 'LEMONADE',                                 'housing'),
      (100, 'ATT MONTHKY BILL',                         'housing'),
      (100, 'ATT MONTHLY BILL',                         'housing'),
      (100, 'BRGHTWHL',                                 'kids'),
      (100, 'ROOTS MONTESSORI',                         'kids'),
      (100, 'CORDBLOOD',                                'kids'),
      (100, 'DOULA',                                    'kids'),
      (100, 'IBCLC',                                    'kids'),
      (100, 'SUPABASE',                                 'bankforge'),
      (100, 'FLY.IO',                                   'bankforge'),
      (100, 'FIRECRAWL',                                'bankforge'),
      (100, 'DATAFORSEO',                               'bankforge'),
      (100, 'OPENAI',                                   'bankforge'),
      (100, 'ANTHROPIC',                                'bankforge'),
      (100, 'SCRAPEGRAPHAI',                            'bankforge'),
      (100, 'GITHUB',                                   'bankforge'),
      (100, 'INNGEST',                                  'bankforge'),
      (100, 'GODADDY',                                  'bankforge'),
      (100, 'OBSIDIAN',                                 'bankforge'),
      (100, 'VERCEL',                                   'bankforge'),
      (100, 'LINKEDIN',                                 'bankforge'),
      (100, 'PUBLIX',                                   'groceries'),
      (100, 'WHOLEFDS',                                 'groceries'),
      (100, 'COSTCO WHSE',                              'groceries'),
      (100, 'TRADER JOE',                               'groceries'),
      (100, 'ALDI',                                     'groceries'),
      (100, 'COSTCO GAS',                               'transport'),
      (100, 'CHEVRON',                                  'transport'),
      (100, 'SHELL',                                    'transport'),
      (100, 'EXXON',                                    'transport'),
      (100, 'CAR WASH',                                 'transport'),
      (100, 'PARKING',                                  'transport'),
      (100, 'SUNPASS',                                  'transport'),
      (100, 'CHIPOTLE',                                 'dining'),
      (100, 'STARBUCKS',                                'dining'),
      (100, 'SHAKE SHACK',                              'dining'),
      (100, 'TST*',                                     'dining'),
      (100, 'SQ *',                                     'dining'),
      (100, 'BURGER KING',                              'dining'),
      (100, 'HULU',                                     'subscriptions'),
      (100, 'NETFLIX',                                  'subscriptions'),
      (100, 'SPOTIFY',                                  'subscriptions'),
      (100, 'ROCKET MONEY',                             'subscriptions'),
      (100, 'APPLE.COM/BILL',                           'subscriptions')
    ) as r(priority, match_text, group_key)
   where not exists (select 1 from public.fin_rules x
                      where x.family_id = p_family_id
                        and upper(x.match_text) = upper(r.match_text)
                        and x.group_key = r.group_key);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.fn_fin_seed_rules(uuid) from public, anon, authenticated;
grant execute on function public.fn_fin_seed_rules(uuid) to authenticated, service_role;
