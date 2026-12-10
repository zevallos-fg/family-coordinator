# familyco-mcp

A remote MCP server that lets one Claude.ai account write to Family Co AI **as a
specific Supabase user**, with RLS binding every read and write.

## Why not the Supabase MCP

The Supabase MCP authenticates with an account-level PAT, runs as `postgres` with
RLS bypassed, and can reach every project in the org. This server holds no PAT, has
no service-role credential, and is pinned to one project.

## How a request is authorised

```
Claude ──Bearer <connector token>──▶ worker
                                      │  1. connector token → user id   (secret map only)
                                      │  2. exchange her stored refresh token for an access token
                                      │  3. resolve family from membership, as that user
                                      ▼
                                    PostgREST  ── RLS via fn_user_in_family(family_id)
```

Three rules the code enforces:

- **The request never names the user.** Identity comes only from the connector-token
  map. A `user_id` or `family_id` in the tool arguments is ignored.
- **The worker cannot mint a token.** It holds no signing secret — only a refresh
  token per user, which is scoped to that one user and carries no elevated role.
- **`family_id` is resolved server-side** from the caller's own membership, read with
  their own token. A user in two families is refused rather than guessed at.

## Secrets

Set with `wrangler secret put <NAME>`:

| Name | What |
|---|---|
| `SUPABASE_ANON_KEY` | Public anon key. Required as the `apikey` header; on its own it is `role=anon`. |
| `CONNECTOR_TOKEN_MAP` | `{"<connector-token>":"<supabase auth user uuid>"}` |

Never set here, and no code path uses one: service-role key, Supabase PAT, and the
project JWT secret (see *Why not a signing secret* below).

Per-user refresh tokens live in the `TOKENS` KV namespace, not in secrets:

```bash
wrangler kv namespace create TOKENS      # paste the id into wrangler.toml
node scripts/link-user.mjs <email>       # stores refresh:<user-id>, prints a connector token
```

Generate a connector token with real entropy:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

## Tools

### Purchases and wiki tools (Dec 2026)

- `save_purchases` (insert, or PATCH the same order+item), `returns_due` (reads only),
  `update_purchase` (PATCH status, filtered by id and family) on `fin_purchases`.
- `wiki_index`, `wiki_read` (reads only) and `wiki_write` on `memory_pages`, which is
  append-only: a write inserts the next version; there is no update or delete grant.

### Money and baby-log tools (Dec 2026)

- `budget_categories`, `find_transactions` (search by text, dates, category, unfiled, amount; reads only).
- `file_transactions`: up to 200 `{id, category}` at once, through `fn_fin_set_group` (the same
  manual choice the app makes; SECURITY INVOKER, so RLS binds it to the caller).
- `add_money_rule`: inserts or re-points a `fin_rules` row, then calls `fn_fin_apply_rules`
  (which checks the caller's family membership itself). Never overrides a manual choice.
- `add_budget_category`: insert a `fin_groups` row, or PATCH one category's monthly limit.
- `baby_log`: raw `baby_events` for one child over up to 31 days (reads only).

Append-only, with two exceptions. `mark_done` calls the same two RPCs the Now
screen's tick calls (`fn_chore_done`, `fn_task_done`), which update a chore's
last-done date or a task's status. Both are SECURITY INVOKER, so RLS binds them to
the connector's user. `log_debt_balance` with `apr_percent` updates that one
debt's `fin_debts.apr_bps` (a PATCH filtered by id and family, as the user, through
RLS). No DELETE, no SQL passthrough, no schema access.

| Tool | Writes to / reads |
|---|---|
| `mark_done` | `fn_chore_done` / `fn_task_done`; a decision gets a superseding `done` row in `memory_decisions` |
| `remember_fact` | `memory_facts` |
| `remember_decision` | `memory_decisions` |
| `remember_task` | `tasks` (optional `remind_at` sends a phone notification) |
| `define_term` | `memory_lexicon` |
| `record_correction` | `memory_corrections` |
| `recall` | reads `fn_memory_recall` |
| `whats_due` | reads `v_whats_due` |
| `add_grocery` | `grocery_items` |
| `add_chore` | `maintenance` |
| `finance_brief` | reads `v_fin_debt_summary`, `v_fin_payoff_order` (top 3), `v_fin_bills_due`, `v_fin_monthly_by_group` (this month, family's time zone), `v_fin_account_coverage` (stale only), `v_fin_pass_through_unmatched` (count) — numbers from the database, formatted from cents, never recomputed |
| `log_debt_balance` | `fin_debt_snapshots` (source `manual`); optional `apr_percent` updates `fin_debts.apr_bps`. Debt matched by name; no match or several changes nothing and returns the candidates. `as_of` required, never defaulted |
| `add_bill` | `fin_bills` (an active bill with the same name changes nothing and is returned) |
| `family_brief` | reads `fn_family_brief` — the whole family's current state, computed by the database |
| `log_feed` | `baby_events` (feed; breast sides or bottle in ml/oz/g) |
| `log_diaper` | `baby_events` (diaper) |
| `log_sleep` | `baby_events` (sleep); optional settling: settle_started_at, tried, worked, mood |
| `log_growth` | `baby_events` (growth, lb/oz and inches) |
| `add_medication` | `medications` |
| `log_medicine_dose` | `baby_events` (medicine) |
| `save_evidence` | `evidence_cards` (citations required; optional `event_id` shows it on that event) |
| `find_evidence` | reads `evidence_cards` |
| `add_event` | `family_events` + its starter checklist in `event_items` (same templates as the app: `lib/plan/templates.ts`) |
| `add_event_item` | `event_items` (question, bring, prep or decision; https sources only) |
| `list_events` | reads `family_events` with their checklists |
| `save_source` | `shared_sources`: one row per shared link (caption, transcript, how it was read, credits). A re-share fills gaps instead of duplicating |
| `pending_sources` | read-only: shared videos whose transcript is missing (`transcript` null or `extraction_path` = caption), oldest first |
| `save_recipe` | `recipes` (+ `source_id`); returns the existing recipe on a title/link match |
| `save_idea` / `update_idea` / `list_ideas` | `ideas`: trips, activities, places, gifts, parenting approaches; `planned_event_id` when booked |
| `log_kid_moment` | `kid_milestones` with `kind` moment / milestone / insight, `logged_at` = when it happened |
| `inbox_pending` / `answer_inbox` | `captures` with `kind` link/question and `status` new → answered/failed: the app's queue for Claude |
| `draft_email` | `email_drafts` insert, status draft only. Nothing is sent; a person approves in the app |
| `emails_to_send` / `mark_email_sent` | approved, unsent drafts; marking sent is refused unless a person approved it. The worker sends `x-family-client: connector` on every request, and `fn_approve_email_draft` refuses any request carrying it |
| `family_schedule` | reads `family_events`, `schedule_blocks`, `schedule_imports`: per-day events with each parent's work status (held / clash / open / unknown) and what still needs adding to a work calendar |
| `add_schedule_blocks` | `fn_replace_schedule_blocks`: replaces one person's google / work_photo / manual blocks for a range; work_photo titles are dropped here and refused by the database |
| `care_status` | reads `care_profiles`, `care_logs`, `v_care_medication_status` — a grown-up's recovery picture with the published BP actions and matched warning signs (`lib/care/rules.ts`) |
| `log_bp` | `care_logs` (bp); returns the Preeclampsia Foundation action for the reading |
| `add_care_medication` | `care_medications` (dose as on the label; never computed) |
| `log_care_dose` | `care_logs` (dose) |
| `log_checkin` | `care_logs` (checkin); returns matched POST-BIRTH warning signs |
| `add_care_note` | `care_logs` (note) |
| `log_food` | `care_logs` (food); nutrients validated by `lib/care/nutrition.ts`; Claude's numbers carry `estimated: true` |
| `log_activity` | `care_logs` (move) |
| `nutrition_today` | reads `care_profiles`, `person_nutrition_targets`, `care_logs` — a day's food against the sourced breastfeeding intakes, plus movement and the exercise-clearance gate |
| `set_food_goal` | `person_nutrition_targets` (append; latest start_date in effect wins) |
| `log_settle_attempt` | `baby_events` (settle, outcome stopped) — a settling attempt that didn't end in sleep |
| `add_sleep_trial` | `baby_events` (note, kind trial) — something they're trying; compared against the week before in `sleep_patterns` |
| `end_sleep_trial` | `baby_events` (closes the trial) |
| `add_sleep_note` | `baby_events` (note, kind sleep_note), optionally tied to a trial |
| `sleep_patterns` | reads `baby_events` (sleep, settle, reference notes) — naps by number, awake window before, minutes to settle, what was tried and what worked (`lib/baby/settle.ts`) |

The baby-log tools build their rows with `src/baby.ts`, which is tested against
the app's own builders (`src/baby.test.ts`, run by the app's vitest): a feed
told to Claude and a feed tapped in the app are byte-for-byte the same row.

Money goes in as dollars and is stored as integer cents (`src/finance.ts`). Dollars
are parsed as decimal text and assembled with BigInt, never multiplied as a float —
`19.99 * 100` is `1998.9999999999998` — and more than two decimal places is refused
rather than rounded. Tested in `src/finance.test.ts`.

**A child's weight is a `log_growth`, never a `remember_fact`.** Before these
tools existed, the first two weights went to memory and never reached Growth.

### Task or decision?

**A dated one-off is a task. A stated intention is a decision.**

"Book the dentist by Friday" is a `remember_task`: there is a thing to do and a
date it has to be done by. "We're switching Mateo to the later nap" is a
`remember_decision`: the family has settled something, and nothing is scheduled.

Before `remember_task` existed, dated one-offs rode in as decisions carrying a
`due_at`. That landed in `v_whats_due` correctly — the view unions both — so
nothing looked broken. What it lost was the distinction between something the
family *said they would do* and *a thing with a date*, which is the difference
between a record and a commitment.

A decision may still carry `due_at`; that is a decision with a deadline, not a
task. If you are unsure, ask whether the row would still make sense with the date
removed. A decision would; a task would not.

`observed_at`, `decided_at`, `occurred_at` and `due_at` are required and are
**never** defaulted to `now()`. The column comment on `memory_facts.observed_at` is the
reason: it records when the fact became true, not when it was typed, and stamping
it at write time destroys the only timing signal the row carries. A missing value
is an error that tells the model to ask.

### Attribution, and where it does not reach

`written_by = 'claude_chat'` is set on all four memory tables. The actor column
differs per table — `recorded_by_user_id` on facts and corrections,
`decided_by_user_id` on decisions, `confirmed_by_user_id` on lexicon.

`grocery_items` and `maintenance` have **no** `written_by` and no actor column, so
rows from `add_grocery` and `add_chore` are indistinguishable from app-created ones.
Closing that needs a schema change, which is out of scope here.

## Local testing

```bash
cp .dev.vars.example .dev.vars                              # fill in the real values
node scripts/link-user.mjs e2e+fixture@familyco.test --local
npm run dev                                                 # terminal 1
node test/run-tests.mjs                                     # terminal 2
```

The suite probes at startup whether the connector is actually linked, and skips the
write tests with that reason rather than failing as if the code were broken. The
harness uses a service-role key from `.env.local` to read rows back and to mint the
initial session — the worker does not have one and has no code path that could use
one.

## Why not a signing secret

An earlier version minted its own HS256 tokens using the project JWT secret. Two
problems, both fatal:

1. **It was not least privilege.** That secret can sign `role: "service_role"` and
   bypass RLS completely. Holding it is at least as powerful as holding the
   service-role key the design set out to avoid — the hardcoded claims in the signer
   were a convention, not a boundary.
2. **It rested on a deprecated path.** The project has migrated to asymmetric
   signing: real sessions come back ES256 with a `kid`, and the JWKS advertises only
   the EC key. Self-signed HS256 worked only while legacy verification stayed
   enabled, so disabling it in the dashboard — the correct thing to do — would have
   broken this worker without warning.

A refresh token is scoped to one user, cannot be widened, and is revoked by signing
that user out. Rotation is handled on every exchange.

## Deploying

```bash
op run --env-file=../../.env.op -- npm run deploy
```

`npm run deploy`, not `wrangler deploy` directly. The `predeploy` hook
(`scripts/assert-deployable.mjs`) refuses unless the branch is `main`, the tree is
clean, and HEAD matches origin. `wrangler deploy` ships the working tree and tells
you nothing about which branch that is — on 2026-09-08 it shipped a feature branch
to production, successfully and silently, and the resulting outage read as an
authentication problem for an hour.

`ALLOW_DEPLOY_FROM=<branch>` excuses the branch check and nothing else.

**`op run` wraps the outermost process.** Every script here that touches Cloudflare
shells out to `wrangler` as a child, so wrapping the inner commands achieves
nothing — children inherit an environment, they do not create one:

```bash
op run --env-file=../../.env.op -- node scripts/link-user.mjs <email>
```

`link-user.mjs` proves the credential works before it signs anyone in, so a
forgotten wrapper costs you an error message rather than a half-linked user.
