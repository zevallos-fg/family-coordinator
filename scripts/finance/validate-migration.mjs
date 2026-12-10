#!/usr/bin/env node
/**
 * Does the finance migration actually run, and does it do what the contract
 * says? Offline, in an in-process Postgres (PGlite). Never touches a real
 * database.
 *
 *   1. Stubs what Supabase provides and the migrations reference: the anon /
 *      authenticated / service_role roles, auth.uid(), storage, Vault
 *      (plaintext here), pg_cron and pg_net.
 *   2. Replays every migration before the finance one, in order, so the
 *      finance migration lands on the real baseline, not on a mock of it.
 *   3. Creates a family BEFORE the finance migration, applies it, and checks
 *      the migration seeded that family.
 *   4. Smoke-tests as the real roles (RLS on): grouping rules, every view,
 *      the Vault token path, the sync-secret check and the privilege edges.
 *
 * PGlite is not a dependency of the app. Install it somewhere scratch:
 *   mkdir -p /tmp/pgl && cd /tmp/pgl && npm init -y && npm i @electric-sql/pglite
 *   PGLITE_DIR=/tmp/pgl node scripts/finance/validate-migration.mjs
 *
 * Two substitutions are made to the replayed SQL, and only these: the
 * `create extension pg_cron` and `create extension pg_net` lines are dropped,
 * because PGlite has neither; the stub schemas stand in for them.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MIGRATIONS = join(ROOT, "supabase", "migrations");
const FINANCE = "20261209170000_finance.sql";

async function loadPglite() {
  const dir = process.env.PGLITE_DIR;
  if (dir) {
    const base = join(dir, "node_modules", "@electric-sql", "pglite", "dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    const { pg_trgm } = await import(pathToFileURL(join(base, "contrib", "pg_trgm.js")).href);
    return { PGlite, pg_trgm };
  }
  try {
    const { PGlite } = await import("@electric-sql/pglite");
    const { pg_trgm } = await import("@electric-sql/pglite/contrib/pg_trgm");
    return { PGlite, pg_trgm };
  } catch {
    console.error("PGlite not found. Set PGLITE_DIR to a folder where @electric-sql/pglite is installed.");
    process.exit(2);
  }
}

const STUBS = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists extensions;
create schema if not exists auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
create schema if not exists storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
-- Supabase ships this publication; later migrations add tables to it.
create publication supabase_realtime;
create schema if not exists vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text,
  secret text not null, created_at timestamptz not null default now());
create view vault.decrypted_secrets as
  select id, name, description, secret, secret as decrypted_secret, created_at from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '')
  returns uuid language sql as
  $$ insert into vault.secrets (secret, name, description) values (new_secret, new_name, new_description) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null,
  new_description text default null) returns void language sql as
  $$ update vault.secrets set secret = coalesce(new_secret, secret), name = coalesce(new_name, name),
       description = coalesce(new_description, description) where id = secret_id $$;
revoke all on schema vault from public;
create schema if not exists cron;
create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as
  $$ insert into cron.job (jobname, schedule, command) values (job_name, schedule, command) returning jobid $$;
create function cron.unschedule(job_id bigint) returns boolean language sql as
  $$ delete from cron.job where jobid = job_id returning true $$;
create schema if not exists net;
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
  headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ select 1::bigint $$;
`;

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) {
    passed += 1;
    console.log(`  ok    ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL  ${name}${detail === undefined ? "" : `  -> ${JSON.stringify(detail)}`}`);
  }
}

const { PGlite, pg_trgm } = await loadPglite();
const db = new PGlite({ extensions: { pg_trgm } });

async function q(sql, params = []) {
  return (await db.query(sql, params)).rows;
}
async function one(sql, params = []) {
  return (await q(sql, params))[0];
}
async function as(role, uid, fn) {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? ""]);
  await q("select set_config('request.jwt.claim.role', $1, false)", [role]);
  await db.exec(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
    await q("select set_config('request.jwt.claim.sub', '', false)");
  }
}
async function rejects(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e.message;
  }
}

// ── Replay ───────────────────────────────────────────────────────────────────
console.log("Replaying migrations into PGlite");
await db.exec(STUBS);
const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
if (!files.includes(FINANCE)) {
  console.error(`missing ${FINANCE}`);
  process.exit(1);
}
const FAM_A = "aaaaaaaa-0000-0000-0000-000000000001";
const FAM_B = "bbbbbbbb-0000-0000-0000-000000000002";
const FERNANDO = "11111111-0000-0000-0000-000000000001";
const YENNY = "22222222-0000-0000-0000-000000000002";
const OUTSIDER = "33333333-0000-0000-0000-000000000003";

for (const f of files) {
  if (f === FINANCE) {
    // A family that exists before the migration: the migration must seed it.
    await db.exec(`
      reset role;
      select pg_catalog.set_config('search_path', 'public', false);
      insert into auth.users (id) values ('${FERNANDO}'), ('${YENNY}'), ('${OUTSIDER}');
      insert into public.users (id, email) values ('${FERNANDO}', 'f@example.test'),
        ('${YENNY}', 'y@example.test'), ('${OUTSIDER}', 'o@example.test');
      insert into public.families (id, name) values ('${FAM_A}', 'Family A'), ('${FAM_B}', 'Family B');
      insert into public.family_members (family_id, user_id, role) values
        ('${FAM_A}', '${FERNANDO}', 'owner'), ('${FAM_A}', '${YENNY}', 'partner'), ('${FAM_B}', '${OUTSIDER}', 'owner');
    `);
  }
  let sql = readFileSync(join(MIGRATIONS, f), "utf8");
  sql = sql
    .replace(/create extension if not exists pg_cron with schema pg_catalog;/i, "-- [validator] pg_cron stubbed")
    .replace(/create extension if not exists pg_net with schema extensions;/i, "-- [validator] pg_net stubbed");
  try {
    await db.exec(sql);
    console.log(`  applied ${f}`);
  } catch (e) {
    console.error(`  FAILED  ${f}: ${e.message}`);
    process.exit(1);
  }
}
// The baseline (a pg_dump) sets row_security = off for its own session, which
// makes RLS raise instead of filter. A Supabase connection runs with it on.
await db.exec("reset role; set row_security = on; select pg_catalog.set_config('search_path', 'public', false);");

// ── Shape ────────────────────────────────────────────────────────────────────
console.log("\nShape and privileges");
const TABLES = ["fin_enrollments", "fin_accounts", "fin_groups", "fin_rules", "fin_import_batches",
  "fin_transactions", "fin_debts", "fin_debt_snapshots", "fin_bills"];
const VIEWS = ["v_fin_monthly_by_group", "v_fin_account_coverage", "v_fin_pass_through_unmatched",
  "v_fin_debt_summary", "v_fin_payoff_order", "v_fin_bills_due"];

const rls = await q(`select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace
                     and relname = any($1)`, [TABLES]);
check("all 9 fin_ tables exist", rls.length === 9, rls.map((r) => r.relname));
check("RLS enabled on every fin_ table", rls.every((r) => r.relrowsecurity), rls.filter((r) => !r.relrowsecurity));

const views = await q(`select relname, reloptions from pg_class where relnamespace = 'public'::regnamespace
                       and relkind = 'v' and relname = any($1)`, [VIEWS]);
check("all 6 views exist", views.length === 6, views.map((v) => v.relname));
check("every view is security_invoker", views.every((v) => (v.reloptions || []).includes("security_invoker=true")),
  views.map((v) => [v.relname, v.reloptions]));

const fns = await q(`select proname, prosecdef, proconfig from pg_proc
                     where pronamespace = 'public'::regnamespace and proname like 'fn_fin_%' order by 1`);
const definers = fns.filter((f) => f.prosecdef).map((f) => f.proname).sort();
check("security definer only on apply_rules, check_sync_secret, enrollment_token, store_enrollment, store_simplefin",
  JSON.stringify(definers) === JSON.stringify(["fn_fin_apply_rules", "fn_fin_check_sync_secret", "fn_fin_enrollment_token", "fn_fin_store_enrollment", "fn_fin_store_simplefin"]),
  definers);
check("every fn_fin_ function pins search_path = public, pg_temp",
  fns.every((f) => (f.proconfig || []).some((c) => c.replace(/\s/g, "") === "search_path=public,pg_temp")),
  fns.filter((f) => !(f.proconfig || []).length).map((f) => f.proname));

const priv = await one(`select
  has_function_privilege('authenticated', 'public.fn_fin_enrollment_token(uuid)', 'execute') as auth_token,
  has_function_privilege('anon', 'public.fn_fin_enrollment_token(uuid)', 'execute') as anon_token,
  has_function_privilege('service_role', 'public.fn_fin_enrollment_token(uuid)', 'execute') as svc_token,
  has_function_privilege('anon', 'public.fn_fin_store_enrollment(uuid,text,text,text,text)', 'execute') as anon_store,
  has_function_privilege('authenticated', 'public.fn_fin_store_enrollment(uuid,text,text,text,text)', 'execute') as auth_store,
  has_function_privilege('anon', 'public.fn_fin_store_simplefin(uuid,text)', 'execute') as anon_sf,
  has_function_privilege('authenticated', 'public.fn_fin_store_simplefin(uuid,text)', 'execute') as auth_sf,
  has_function_privilege('anon', 'public.fn_fin_check_sync_secret(text)', 'execute') as anon_secret,
  has_function_privilege('anon', 'public.fn_fin_apply_rules(uuid)', 'execute') as anon_apply,
  has_table_privilege('anon', 'public.fin_transactions', 'select') as anon_txn,
  has_table_privilege('anon', 'public.v_fin_debt_summary', 'select') as anon_view,
  has_table_privilege('authenticated', 'public.fin_enrollments', 'insert') as auth_enr_insert,
  has_table_privilege('authenticated', 'public.fin_enrollments', 'update') as auth_enr_update,
  has_table_privilege('authenticated', 'public.fin_enrollments', 'select') as auth_enr_select,
  has_table_privilege('authenticated', 'public.fin_transactions', 'truncate') as auth_truncate`);
check("fn_fin_enrollment_token: service_role only",
  priv.svc_token && !priv.auth_token && !priv.anon_token, priv);
check("fn_fin_store_enrollment: authenticated yes, anon no", priv.auth_store && !priv.anon_store, priv);
check("fn_fin_store_simplefin: authenticated yes, anon no", priv.auth_sf && !priv.anon_sf, priv);
check("fn_fin_check_sync_secret callable by anon (fn_push_outbox pattern)", priv.anon_secret, priv);
check("anon has nothing on tables, views or apply_rules", !priv.anon_txn && !priv.anon_view && !priv.anon_apply, priv);
check("authenticated: select-only on fin_enrollments, no truncate anywhere",
  priv.auth_enr_select && !priv.auth_enr_insert && !priv.auth_enr_update && !priv.auth_truncate, priv);

const enrPolicies = await q(`select cmd from pg_policies where tablename = 'fin_enrollments'`);
check("fin_enrollments has only a SELECT policy", enrPolicies.length === 1 && enrPolicies[0].cmd === "SELECT", enrPolicies);

const idx = await q(`select indexdef from pg_indexes where tablename = 'fin_transactions'`);
check("index (family_id, posted_on)", idx.some((i) => /\(family_id, posted_on\)/.test(i.indexdef)));
check("index (account_id, posted_on)", idx.some((i) => /\(account_id, posted_on\)/.test(i.indexdef)));

// ── Seeding ──────────────────────────────────────────────────────────────────
console.log("\nSeeding");
const seeded = await one(`select
  (select count(*)::int from fin_groups where family_id = $1) as a_groups,
  (select count(*)::int from fin_rules where family_id = $1) as a_rules,
  (select count(*)::int from fin_groups where family_id = $2) as b_groups`, [FAM_A, FAM_B]);
check("migration seeded 16 groups for a pre-existing family", seeded.a_groups === 16, seeded);
check("migration seeded rules for a pre-existing family", seeded.a_rules > 70, seeded);
check("every family seeded (family B too)", seeded.b_groups === 16, seeded);
const flags = await q(`select key, is_household, is_excluded from fin_groups where family_id = $1
                       and (not is_household or is_excluded) order by key`, [FAM_A]);
check("bankforge is_household=false; not_spending, pass_through is_excluded",
  JSON.stringify(flags) === JSON.stringify([
    { key: "bankforge", is_household: false, is_excluded: false },
    { key: "not_spending", is_household: true, is_excluded: true },
    { key: "pass_through", is_household: true, is_excluded: true },
  ]), flags);
const again = await one(`select fn_fin_seed_groups($1) as g, fn_fin_seed_rules($1) as r`, [FAM_A]);
check("seed functions are idempotent (second run inserts 0)", again.g === 0 && again.r === 0, again);
await q(`update fin_rules set group_key = 'shopping' where family_id = $1 and match_text = 'NETFLIX'`, [FAM_A]);
const reseed = await one(`select fn_fin_seed_rules($1) as r,
  (select count(*)::int from fin_rules where family_id = $1 and match_text = 'NETFLIX') as netflix`, [FAM_A]);
check("a family with groups is not re-seeded (a re-pointed rule stays single)", reseed.r === 0 && reseed.netflix === 1, reseed);
await q(`update fin_rules set group_key = 'subscriptions' where family_id = $1 and match_text = 'NETFLIX'`, [FAM_A]);

// ── Enrollment and Vault ─────────────────────────────────────────────────────
console.log("\nEnrollment token path");
const TOKEN1 = "test_token_SENTINEL_one";
const TOKEN2 = "test_token_SENTINEL_two";
const enrId = await as("authenticated", FERNANDO, async () =>
  (await one(`select fn_fin_store_enrollment($1, 'Fernando', 'enr_test_1', 'Bank of America', $2) as id`,
    [FAM_A, TOKEN1])).id);
check("member can store an enrollment", !!enrId);
const enrRow = await one(`select row_to_json(e)::text as j from fin_enrollments e where id = $1`, [enrId]);
check("token is not in any fin_enrollments column", !enrRow.j.includes("SENTINEL"));
const svcToken = await as("service_role", null, async () =>
  (await one(`select fn_fin_enrollment_token($1) as t`, [enrId])).t);
check("service_role reads the token back from Vault", svcToken === TOKEN1);
const authTokenErr = await as("authenticated", FERNANDO, () =>
  rejects(() => q(`select fn_fin_enrollment_token($1)`, [enrId])));
check("authenticated cannot read the token", /permission denied/.test(authTokenErr || ""), authTokenErr);
const enrId2 = await as("authenticated", YENNY, async () =>
  (await one(`select fn_fin_store_enrollment($1, 'Fernando', 'enr_test_1', null, $2) as id`, [FAM_A, TOKEN2])).id);
const vaultCount = await one(`select count(*)::int as n from vault.secrets where name like 'finance_teller_enrollment_%'`);
const rotated = await as("service_role", null, async () => (await one(`select fn_fin_enrollment_token($1) as t`, [enrId])).t);
check("re-link reuses the enrollment, rotates the token in place, keeps institution",
  enrId2 === enrId && vaultCount.n === 1 && rotated === TOKEN2 &&
  (await one(`select institution_name from fin_enrollments where id = $1`, [enrId])).institution_name === "Bank of America",
  { enrId, enrId2, vaultCount, rotated });
const outsiderErr = await as("authenticated", OUTSIDER, () =>
  rejects(() => q(`select fn_fin_store_enrollment($1, 'X', 'enr_x', null, 'tok')`, [FAM_A])));
check("non-member cannot store into another family", /forbidden/.test(outsiderErr || ""), outsiderErr);
check("error message never echoes the token", !(outsiderErr || "").includes("tok'"));
const directErr = await as("authenticated", FERNANDO, () =>
  rejects(() => q(`insert into fin_enrollments (family_id, owner_label, provider_enrollment_id, vault_secret_id)
                   values ($1, 'F', 'x', gen_random_uuid())`, [FAM_A])));
check("client cannot insert into fin_enrollments directly", /permission denied/.test(directErr || ""), directErr);

console.log("\nSync secret");
await q(`select vault.create_secret('cron-secret-0123456789abcdef0123456789', 'finance_sync_secret', 'test')`);
const secret = await as("anon", null, async () => one(`select fn_fin_check_sync_secret('cron-secret-0123456789abcdef0123456789') as ok,
  fn_fin_check_sync_secret('cron-secret-0123456789abcdef01234567XX') as bad, fn_fin_check_sync_secret('short') as short, fn_fin_check_sync_secret('') as empty, fn_fin_check_sync_secret(null) as nul`));
check("check_sync_secret: right=true, wrong/empty/null=false",
  secret.ok === true && secret.bad === false && secret.empty === false && secret.nul === false, secret);

// ── Data, as the server and as members ───────────────────────────────────────
console.log("\nTransactions and rules");
const today = (await one(`select (now() at time zone 'America/New_York')::date::text as d`)).d;
const day = async (n) => (await one(`select ($1::date + $2::int)::text as d`, [today, n])).d;

const acct = await as("service_role", null, async () => {
  const chk = await one(`insert into fin_accounts (family_id, enrollment_id, provider_account_id, name, institution_name,
                           type, subtype, last_four, owner_label, balance_cents)
                         values ($1, $2, 'acc_chk', 'Checking', 'Bank of America', 'depository', 'checking', '1234',
                           'Fernando', 525000) returning id`, [FAM_A, enrId]);
  const yen = await one(`insert into fin_accounts (family_id, enrollment_id, provider_account_id, name, type, owner_label)
                         values ($1, $2, 'acc_yen', 'Yenny Checking', 'depository', 'Yenny') returning id`, [FAM_A, enrId]);
  const card = await one(`insert into fin_accounts (family_id, enrollment_id, provider_account_id, name, type, owner_label)
                          values ($1, $2, 'acc_card', 'Venture', 'credit', 'Fernando') returning id`, [FAM_A, enrId]);
  const idle = await one(`insert into fin_accounts (family_id, enrollment_id, provider_account_id, name, type, owner_label)
                          values ($1, $2, 'acc_idle', 'Savings', 'depository', 'Fernando') returning id`, [FAM_A, enrId]);
  const closed = await one(`insert into fin_accounts (family_id, provider_account_id, name, type, owner_label, status)
                            values ($1, 'import:Old Bank:Old', 'Old', 'depository', 'Fernando', 'closed') returning id`, [FAM_A]);
  await q(`update fin_enrollments set last_synced_at = now() - interval '20 days' where id = $1`, [enrId]);
  return { chk: chk.id, yen: yen.id, card: card.id, idle: idle.id, closed: closed.id };
});

const TXNS = [
  // [key, account, day offset, cents, description, expected group]
  ["publix", "chk", 0, 8734, "PUBLIX #1017", "groceries"],
  ["loan", "chk", -2, 50000, "ZELLE TO MARINO HERNAN ON 11/30 REF # ABC123 LOAN REPAYMENT", "debt"],
  ["zelle_pt", "yen", -8, 150000, "ZELLE TO MARINO HERNAN ON 09/02 REF # WFCT22LSYP8D", "pass_through"],
  ["wire_ok", "yen", -10, -150000, "WT FED#01234 BANCOLOMBIA S.A. /ORG=PENSION SRF# 99", "pass_through"],
  ["wire_lost", "yen", -20, -200000, "WT FED#05678 BANCOLOMBIA S.A. /ORG=PENSION SRF# 77", "pass_through"],
  ["zelle_lost", "yen", -15, 70000, "ZELLE TO LEYTON YOLANDA ON 11/20 REF # QQQ", "pass_through"],
  ["supabase", "card", -1, 2500, "SUPABASE", "bankforge"],
  ["chase", "chk", -3, 120000, "CHASE CREDIT CRD DES:EPAY ID:XXXXX INDN:ZEVALLOS", "not_spending"],
  ["netflix", "card", -4, 1549, "NETFLIX AUTOPAY", "subscriptions"],
  ["interest", "card", 0, 4500, "INTEREST CHARGE ON PURCHASES", "interest_fees"],
  ["late", "card", 0, 3900, "LATE FEE", "interest_fees"],
  ["mystery", "chk", -1, 4200, "SOME UNKNOWN MERCHANT 4411", null],
  ["rent", "chk", -1, 310000, "BILT PAYMENT RENT", "housing"],
];
const ids = {};
await as("service_role", null, async () => {
  for (const [key, a, off, cents, desc] of TXNS) {
    const r = await one(`insert into fin_transactions (family_id, account_id, provider_txn_id, posted_on, amount_cents,
                           description, status) values ($1, $2, $3, $4, $5, $6, 'posted') returning id`,
      [FAM_A, acct[a], `txn_${key}`, await day(off), cents, desc]);
    ids[key] = r.id;
  }
});
const applied = await as("authenticated", YENNY, async () => (await one(`select fn_fin_apply_rules($1) as n`, [FAM_A])).n);
check(`fn_fin_apply_rules returns rows changed (${applied})`, applied === TXNS.filter((t) => t[5]).length, applied);
for (const [key, , , , desc, expected] of TXNS) {
  const r = await one(`select group_key, group_source from fin_transactions where id = $1`, [ids[key]]);
  check(`'${desc}' -> ${expected ?? "null (needs review)"}`,
    r.group_key === expected && r.group_source === (expected ? "rule" : null), r);
}
const rerun = await as("authenticated", FERNANDO, async () => (await one(`select fn_fin_apply_rules($1) as n`, [FAM_A])).n);
check("apply_rules is idempotent (second run changes 0)", rerun === 0, rerun);

const before = await one(`select updated_at from fin_transactions where id = $1`, [ids.mystery]);
await as("authenticated", FERNANDO, () => q(`select fn_fin_set_group($1, 'health')`, [ids.mystery]));
await as("authenticated", FERNANDO, () => q(`select fn_fin_set_group($1, 'dining')`, [ids.publix]));
await as("authenticated", FERNANDO, () => q(`select fn_fin_apply_rules($1)`, [FAM_A]));
const manual = await one(`select (select group_key || '/' || group_source from fin_transactions where id = $1) as m,
                                 (select group_key || '/' || group_source from fin_transactions where id = $2) as p,
                                 (select updated_at from fin_transactions where id = $1) as u`, [ids.mystery, ids.publix]);
check("fn_fin_set_group sets manual; apply_rules never overrides manual",
  manual.m === "health/manual" && manual.p === "dining/manual", manual);
check("updated_at trigger bumps on update", manual.u > before.updated_at, { before, after: manual.u });
const badGroup = await as("authenticated", FERNANDO, () => rejects(() => q(`select fn_fin_set_group($1, 'nope')`, [ids.mystery])));
check("fn_fin_set_group rejects an unknown group", /foreign key/.test(badGroup || ""), badGroup);
await as("authenticated", FERNANDO, () => q(`select fn_fin_set_group($1, null)`, [ids.publix]));
await as("authenticated", FERNANDO, () => q(`select fn_fin_apply_rules($1)`, [FAM_A]));
const cleared = await one(`select group_key, group_source from fin_transactions where id = $1`, [ids.publix]);
check("clearing a manual group hands it back to rules", cleared.group_key === "groceries" && cleared.group_source === "rule", cleared);

// A Rocket Money fallback ('default') row keeps its group until a rule matches.
await as("service_role", null, async () => {
  await q(`insert into fin_transactions (family_id, account_id, provider_txn_id, posted_on, amount_cents, description,
             status, source, group_key, group_source)
           values ($1, $2, 'import:x1', $3, 999, 'CORNER PHARMACY 12', 'posted', 'import', 'health', 'default'),
                  ($1, $2, 'import:x2', $3, 777, 'ALDI 55', 'posted', 'import', 'shopping', 'default')`,
    [FAM_A, acct.chk, await day(-6)]);
});
await as("authenticated", FERNANDO, () => q(`select fn_fin_apply_rules($1)`, [FAM_A]));
const defaults = await q(`select description, group_key, group_source from fin_transactions
                          where provider_txn_id like 'import:x%' order by provider_txn_id`);
check("'default' row with no rule keeps fallback; with a matching rule becomes 'rule'",
  defaults[0].group_key === "health" && defaults[0].group_source === "default" &&
  defaults[1].group_key === "groceries" && defaults[1].group_source === "rule", defaults);

// ── RLS and cross-family integrity ───────────────────────────────────────────
console.log("\nRLS");
const outsiderSees = await as("authenticated", OUTSIDER, async () => one(`select
  (select count(*)::int from fin_transactions) as t, (select count(*)::int from fin_accounts) as a,
  (select count(*)::int from fin_enrollments) as e, (select count(*)::int from v_fin_monthly_by_group where family_id = '${FAM_A}') as v`));
check("another family sees none of family A's rows or view rows",
  outsiderSees.t === 0 && outsiderSees.a === 0 && outsiderSees.e === 0 && outsiderSees.v === 0, outsiderSees);
const outsiderApply = await as("authenticated", OUTSIDER, () => rejects(() => q(`select fn_fin_apply_rules($1)`, [FAM_A])));
check("apply_rules on another family is refused", /forbidden/.test(outsiderApply || ""), outsiderApply);
const serviceApply = await as("service_role", null, async () => (await one(`select fn_fin_apply_rules($1) as n`, [FAM_A])).n);
check("service_role (the cron sync) can apply rules", serviceApply === 0, serviceApply);
const crossErr = await as("authenticated", OUTSIDER, () =>
  rejects(() => q(`insert into fin_transactions (family_id, account_id, provider_txn_id, posted_on, amount_cents, description, status)
                   values ($1, $2, 'evil', current_date, 1, 'x', 'posted')`, [FAM_B, acct.chk])));
check("cannot attach a row to another family's account (composite FK)", /foreign key/.test(crossErr || ""), crossErr);
const anonErr = await as("anon", null, () => rejects(() => q(`select * from fin_transactions`)));
check("anon cannot read fin_transactions", /permission denied/.test(anonErr || ""), anonErr);

// ── Debts, snapshots, bills, limits as a member (what the UI and MCP need) ──
console.log("\nDebts, bills and limits as a member");
const firstOfLast = (await one(`select (date_trunc('month', $1::date::timestamp) - interval '1 month')::date::text as d`, [today])).d;
const debts = await as("authenticated", FERNANDO, async () => {
  const card = await one(`insert into fin_debts (family_id, name, kind, owner_label, account_id, apr_bps, min_payment_cents, due_day, credit_limit_cents)
                          values ($1, 'Cap One-Venture', 'credit_card', 'Fernando', $2, 2999, 3500, 15, 1000000) returning id`, [FAM_A, acct.card]);
  const lc = await one(`insert into fin_debts (family_id, name, kind, owner_label, apr_bps, min_payment_cents)
                        values ($1, 'LendingClub', 'personal_loan', 'Yenny', 1100, 25000) returning id`, [FAM_A]);
  const fam = await one(`insert into fin_debts (family_id, name, kind, owner_label)
                         values ($1, 'Hernan loan', 'family_loan', 'Fernando') returning id`, [FAM_A]);
  const done = await one(`insert into fin_debts (family_id, name, kind, owner_label, apr_bps)
                          values ($1, 'Old card', 'credit_card', 'Fernando', 3500) returning id`, [FAM_A]);
  await q(`update fin_debts set apr_bps = 1200 where id = $1`, [lc.id]);
  const snaps = [
    [card.id, firstOfLast, 500000, "manual"], [lc.id, firstOfLast, 300000, "manual"], [fam.id, firstOfLast, 100000, "manual"],
    [card.id, today, 480000, "manual"], [card.id, today, 470000, "teller"], [lc.id, today, 290000, "manual"],
    [done.id, firstOfLast, 20000, "manual"], [done.id, today, 0, "manual"],
  ];
  for (const [d, asOf, bal, src] of snaps) {
    await q(`insert into fin_debt_snapshots (family_id, debt_id, as_of, balance_cents, source) values ($1, $2, $3, $4, $5)`,
      [FAM_A, d, asOf, bal, src]);
  }
  return { card: card.id, lc: lc.id, fam: fam.id, done: done.id };
});
const aprNow = await one(`select apr_bps from fin_debts where id = $1`, [debts.lc]);
check("member can insert and update fin_debts (apr_bps)", aprNow.apr_bps === 1200, aprNow);
const dupSnap = await as("authenticated", FERNANDO, () =>
  rejects(() => q(`insert into fin_debt_snapshots (family_id, debt_id, as_of, balance_cents, source) values ($1, $2, $3, 1, 'manual')`,
    [FAM_A, debts.card, today])));
check("snapshot unique (debt_id, as_of, source) enforced", /unique|duplicate/.test(dupSnap || ""), dupSnap);

const limit = await as("authenticated", YENNY, async () => {
  await q(`update fin_groups set monthly_limit_cents = 60000 where family_id = $1 and key = 'groceries'`, [FAM_A]);
  return one(`select monthly_limit_cents from fin_groups where family_id = $1 and key = 'groceries'`, [FAM_A]);
});
check("member can set fin_groups.monthly_limit_cents", Number(limit.monthly_limit_cents) === 60000, limit);

const dueSoonDay = Number((await day(3)).slice(8, 10));
const farDay = Number((await day(20)).slice(8, 10));
await as("authenticated", FERNANDO, async () => {
  await q(`insert into fin_bills (family_id, name, owner_label, amount_cents, due_day, autopay, match_text, debt_id)
           values ($1, 'Rent', 'Fernando', 310000, $2, false, 'BILT PAYMENT', null),
                  ($1, 'LendingClub', 'Yenny', 25000, $2, true, 'LENDINGCLUB', $3),
                  ($1, 'Doula', 'Yenny', null, $2, false, null, null),
                  ($1, 'Far away', 'Fernando', 100, $4, false, 'NOTHING', null)`,
    [FAM_A, dueSoonDay, debts.lc, farDay]);
  await q(`update fin_bills set autopay = true where family_id = $1 and name = 'Rent'`, [FAM_A]);
});

// ── Views ────────────────────────────────────────────────────────────────────
console.log("\nViews (queried as a member)");
const month = (await one(`select date_trunc('month', $1::date::timestamp)::date::text as m`, [today])).m;
await as("authenticated", FERNANDO, async () => {
  const mbg = await q(`select group_key, spent_cents::int as spent, limit_cents, is_household, sort, month::text
                       from v_fin_monthly_by_group where family_id = $1 and month = $2 order by sort`, [FAM_A, month]);
  const byKey = Object.fromEntries(mbg.map((r) => [r.group_key, r]));
  console.log("    monthly_by_group (this month):", mbg.filter((r) => r.spent).map((r) => `${r.group_key}=${r.spent}`).join(", "));
  check("monthly_by_group: 14 rows per month (excluded groups dropped)", mbg.length === 14 && !byKey.pass_through && !byKey.not_spending, mbg.length);
  check("monthly_by_group: limit shown, null when unset",
    Number(byKey.groceries.limit_cents) === 60000 && byKey.dining.limit_cents === null, [byKey.groceries, byKey.dining]);
  check("monthly_by_group: bankforge on its own line, is_household=false", byKey.bankforge.is_household === false, byKey.bankforge);
  const thisMonthPublix = (await day(0)).slice(0, 7) === month.slice(0, 7) ? 8734 : 0;
  const thisMonthAldi = (await day(-6)).slice(0, 7) === month.slice(0, 7) ? 777 : 0;
  check("monthly_by_group: groceries = PUBLIX + ALDI posted this month",
    byKey.groceries.spent === thisMonthPublix + thisMonthAldi, byKey.groceries);
  check("monthly_by_group: interest_fees = 4500 + 3900", byKey.interest_fees.spent === 8400, byKey.interest_fees);

  const cov = await q(`select name, last_txn_on::text, last_synced_at, is_stale from v_fin_account_coverage
                       where family_id = $1 order by name`, [FAM_A]);
  const c = Object.fromEntries(cov.map((r) => [r.name, r]));
  console.log("    account_coverage:", cov.map((r) => `${r.name}:${r.is_stale ? "STALE" : "ok"}`).join(", "));
  check("coverage: account with a recent transaction is not stale", c.Checking.is_stale === false, c.Checking);
  check("coverage: no txn + last sync 20 days ago is stale", c.Savings.is_stale === true, c.Savings);
  check("coverage: closed account is never stale", c.Old.is_stale === false, c.Old);

  const pt = await q(`select description, direction, amount_cents::int as amt from v_fin_pass_through_unmatched
                      where family_id = $1 order by direction, posted_on`, [FAM_A]);
  console.log("    pass_through_unmatched:", pt.map((r) => `${r.direction} ${r.amt}`).join(", "));
  check("pass-through: matched wire/transfer pair is absent",
    !pt.some((r) => r.amt === -150000 || r.amt === 150000), pt);
  check("pass-through: inbound wire with no transfer is flagged",
    pt.some((r) => r.direction === "inbound" && r.amt === -200000), pt);
  check("pass-through: outbound transfer with no wire is flagged",
    pt.some((r) => r.direction === "outbound" && r.amt === 70000), pt);
  check("pass-through: LOAN REPAYMENT Zelle (group debt) is not checked", !pt.some((r) => r.amt === 50000), pt);
  check("pass-through: exactly 2 rows", pt.length === 2, pt);

  const ds = await q(`select as_of_month::text as m, total_balance_cents::int as total, prev_total_balance_cents::int as prev,
                       change_cents::int as change, interest_cents::int as interest, late_fee_cents::int as late
                       from v_fin_debt_summary where family_id = $1 order by as_of_month`, [FAM_A]);
  console.log("    debt_summary:", JSON.stringify(ds));
  const cur = ds.find((r) => r.m === month);
  check("debt summary: two months, last month total = 920000", ds.length === 2 && ds[0].total === 920000, ds);
  check("debt summary: this month carries the unlogged family loan forward and prefers manual over teller (870000)",
    cur && cur.total === 870000, cur);
  check("debt summary: prev and change (falling = negative)", cur && cur.prev === 920000 && cur.change === -50000, cur);
  check("debt summary: interest 4500 and late fee 3900 split", cur && cur.interest === 4500 && cur.late === 3900, cur);

  const po = await q(`select name, apr_bps, balance_cents::int as bal, rank::int from v_fin_payoff_order
                      where family_id = $1 order by rank`, [FAM_A]);
  console.log("    payoff_order:", po.map((r) => `${r.rank}.${r.name}`).join(" "));
  check("payoff order: highest APR first, unknown APR last, paid-off dropped",
    JSON.stringify(po.map((r) => r.name)) === JSON.stringify(["Cap One-Venture", "LendingClub", "Hernan loan"]), po);

  const bd = await q(`select name, due_on::text, paid, autopay, is_overdue from v_fin_bills_due where family_id = $1 order by name`, [FAM_A]);
  const today = (await one(`select current_date::text as d`)).d;
  const b = Object.fromEntries(bd.map((r) => [r.name, r]));
  console.log("    bills_due:", bd.map((r) => `${r.name} ${r.due_on} paid=${r.paid}`).join(", "));
  check("bills due: next occurrence within 14 days computed", b.Rent && b.Rent.due_on === (await day(3)), b.Rent);
  check("bills due: matching transaction this cycle = paid", b.Rent && b.Rent.paid === true && b.Rent.autopay === true, b.Rent);
  check("bills due: no matching transaction = unpaid", b.LendingClub && b.LendingClub.paid === false, b.LendingClub);
  check("bills due: no match_text = paid null (unknown)", b.Doula && b.Doula.paid === null, b.Doula);
  check("bills due: bill 20 days out is not listed for its next occurrence",
    !bd.some((r) => r.name === "Far away" && r.due_on > today), bd);
  check("bills due: an unpaid occurrence from the last 10 days stays listed as overdue",
    bd.some((r) => r.name === "Far away" && r.due_on < today && r.paid === false), bd);
});

// due-day clamping
const clamp = await one(`select fn_fin_occurrence('2026-02-10', 31)::text as feb, fn_fin_occurrence('2028-02-01', 30)::text as leap,
                         fn_fin_occurrence('2026-04-30', 31)::text as apr, fn_fin_occurrence('2026-12-01', 5)::text as dec`);
check("due day 31 clamps to the month's last day", clamp.feb === "2026-02-28" && clamp.leap === "2028-02-29" &&
  clamp.apr === "2026-04-30" && clamp.dec === "2026-12-05", clamp);

// Import batch undo
const undo = await as("authenticated", FERNANDO, async () => {
  const batch = await one(`insert into fin_import_batches (family_id, imported_by_user_id, source, file_name, row_count)
                           values ($1, $2, 'rocket_money', 'rm.csv', 1) returning id`, [FAM_A, FERNANDO]);
  await q(`insert into fin_transactions (family_id, account_id, provider_txn_id, posted_on, amount_cents, description, status, source, import_batch_id)
           values ($1, $2, 'import:undo1', current_date - 40, 100, 'OLD PUBLIX', 'posted', 'import', $3)`, [FAM_A, acct.chk, batch.id]);
  await q(`delete from fin_import_batches where id = $1`, [batch.id]);
  return one(`select count(*)::int as n from fin_transactions where provider_txn_id = 'import:undo1'`);
});
check("deleting an import batch removes its rows (undo)", undo.n === 0, undo);

// Deleting a linked account unlinks the debt but keeps it (and its family_id).
await as("service_role", null, () => q(`delete from fin_accounts where id = $1`, [acct.card]));
const unlinked = await one(`select account_id, family_id from fin_debts where id = $1`, [debts.card]);
check("deleting a linked account sets fin_debts.account_id null, keeps family_id",
  unlinked.account_id === null && unlinked.family_id === FAM_A, unlinked);

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
