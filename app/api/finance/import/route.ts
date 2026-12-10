import { lookupFamily } from "@/lib/auth/current-family";
import { createClient } from "@/lib/supabase/server";
import { sanitize } from "@/lib/finance/simplefin";
import { assignGroup, sortRules, type Rule } from "@/lib/finance/groups";
import {
  detectSource,
  ImportFormatError,
  parseBofaStatement,
  parseCsv,
  parseRocketMoney,
  type ImportAccount,
  type ParseResult,
} from "@/lib/finance/import";
import { familyFailure } from "@/lib/finance/route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 5 * 1024 * 1024;
const CHUNK = 500;

/**
 * POST /api/finance/import — multipart form:
 *   file        the CSV (required)
 *   ownerLabel  whose accounts these are (required; Rocket Money has no owner column)
 *   source      'rocket_money' | 'bofa_statement' (optional; detected from the header)
 *   accountName BofA statements only: the account the statement is for
 *               (default 'BofA checking'); accountLastFour optional
 *
 * Everything runs as the signed-in member through RLS; no service-role client.
 * Returns { batchId, added, duplicates, needsReview, ignored, invalid }.
 */
export async function POST(request: Request) {
  const family = await lookupFamily();
  if (!family.ok) return familyFailure(family, "api/finance/import");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Expected a multipart form with a CSV file." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "No file uploaded." }, { status: 400 });
  if (file.size > MAX_BYTES) return Response.json({ error: "That file is over 5 MB." }, { status: 413 });
  const ownerLabel = String(form.get("ownerLabel") ?? "").trim();
  if (!ownerLabel || ownerLabel.length > 40) {
    return Response.json({ error: "Say whose accounts these are (ownerLabel)." }, { status: 400 });
  }

  const text = await file.text();
  const requested = String(form.get("source") ?? "").trim();
  const source =
    requested === "rocket_money" || requested === "bofa_statement" ? requested : detectSource(parseCsv(text));
  if (!source) {
    return Response.json(
      { error: "Could not tell what this file is. Upload a Rocket Money export or a Bank of America statement CSV." },
      { status: 400 }
    );
  }

  let parsed: ParseResult;
  try {
    parsed =
      source === "rocket_money"
        ? parseRocketMoney(text)
        : parseBofaStatement(text, {
            // A statement doesn't say whose account it is. Without a name, the
            // owner keeps Fernando's and Yenny's statements in separate accounts.
            name: String(form.get("accountName") ?? "").trim() || `BofA checking (${ownerLabel})`,
            last_four: String(form.get("accountLastFour") ?? "").replace(/\D/g, "").slice(-4) || null,
          });
  } catch (e) {
    if (e instanceof ImportFormatError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }

  const counts = { ignored: parsed.ignored, invalid: parsed.invalid.length, invalidLines: parsed.invalid.slice(0, 20) };
  if (parsed.rows.length === 0) {
    return Response.json({ batchId: null, added: 0, duplicates: 0, needsReview: 0, ...counts });
  }

  const supabase = await createClient();
  const familyId = family.familyId;
  const fail = (step: string, message: string | undefined) => {
    console.error(`[api/finance/import] ${step}`, sanitize(message ?? "unknown"));
    return Response.json({ error: `Import stopped: ${step}.` }, { status: 500 });
  };

  // Groups must exist before any row can carry a group_key (foreign key), and
  // families created after the migration have none yet. Idempotent.
  const { error: seedError } = await supabase.rpc("fn_fin_seed_rules", { p_family_id: familyId });
  if (seedError) return fail("could not set up your budget groups", seedError.message);

  // Rules, for the Rocket Money fallback decision (rule first, category second).
  const { data: ruleRows, error: rulesError } = await supabase
    .from("fin_rules")
    .select("id, priority, match_text, group_key, owner_label, account_type, amount_cents")
    .eq("family_id", familyId);
  if (rulesError) return fail("could not read your rules", rulesError.message);
  const rules = sortRules((ruleRows ?? []) as Rule[]);

  // Accounts: find or create one per synthetic provider_account_id.
  const accounts = new Map<string, ImportAccount>();
  for (const r of parsed.rows) accounts.set(r.account.provider_account_id, r.account);
  // fn_fin_apply_rules matches owner_label and type on the account row, so the
  // pre-insert decision uses the same values.
  const accountIds = new Map<string, { id: string; owner_label: string; type: string }>();
  const { data: existing, error: acctError } = await supabase
    .from("fin_accounts")
    .select("id, provider_account_id, owner_label, type")
    .eq("family_id", familyId)
    .in("provider_account_id", [...accounts.keys()]);
  if (acctError) return fail("could not read accounts", acctError.message);
  for (const a of existing ?? []) accountIds.set(a.provider_account_id, a);

  const missing = [...accounts.values()].filter((a) => !accountIds.has(a.provider_account_id));
  if (missing.length) {
    const { data: created, error } = await supabase
      .from("fin_accounts")
      .insert(
        missing.map((a) => ({
          family_id: familyId,
          enrollment_id: null,
          provider_account_id: a.provider_account_id,
          name: a.name,
          institution_name: a.institution,
          type: a.type,
          last_four: a.last_four,
          owner_label: ownerLabel,
        }))
      )
      .select("id, provider_account_id, owner_label, type");
    if (error) return fail("could not create the imported account", error.message);
    for (const a of created ?? []) accountIds.set(a.provider_account_id, a);
  }

  const { data: batch, error: batchError } = await supabase
    .from("fin_import_batches")
    .insert({
      family_id: familyId,
      imported_by_user_id: family.userId,
      source,
      file_name: file.name.slice(0, 200) || null,
      row_count: parsed.rows.length,
    })
    .select("id")
    .single();
  if (batchError || !batch) return fail("could not start the import batch", batchError?.message);

  const rows = parsed.rows.map((r) => {
    const acct = accountIds.get(r.account.provider_account_id)!;
    const group = assignGroup(
      rules,
      { description: r.description, amount_cents: r.amount_cents, owner_label: acct.owner_label, account_type: acct.type },
      { rocketMoneyCategory: r.rocket_money_category, presorted: true }
    );
    return {
      family_id: familyId,
      account_id: acct.id,
      provider_txn_id: r.provider_txn_id,
      posted_on: r.posted_on,
      amount_cents: r.amount_cents,
      description: r.description,
      counterparty: r.counterparty,
      provider_category: r.provider_category,
      status: "posted",
      source: "import",
      import_batch_id: batch.id,
      group_key: group.group_key,
      group_source: group.group_source,
    };
  });

  // Duplicates (same account, date, amount, description and occurrence) already
  // exist under the same provider_txn_id and are skipped, not overwritten.
  let added = 0;
  let needsReview = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { data: inserted, error } = await supabase
      .from("fin_transactions")
      .upsert(rows.slice(i, i + CHUNK), { onConflict: "account_id,provider_txn_id", ignoreDuplicates: true })
      .select("id, group_key");
    if (error) return fail(`could not save rows ${i + 1}-${Math.min(i + CHUNK, rows.length)}`, error.message);
    added += inserted?.length ?? 0;
    needsReview += (inserted ?? []).filter((t) => t.group_key === null).length;
  }

  const { error: applyError } = await supabase.rpc("fn_fin_apply_rules", { p_family_id: familyId });
  const warning = applyError ? "Imported, but the grouping rules did not run; some rows may show as needing review." : undefined;
  if (applyError) console.error("[api/finance/import] fn_fin_apply_rules failed", sanitize(applyError.message));

  return Response.json({
    batchId: batch.id,
    source,
    added,
    duplicates: rows.length - added,
    needsReview,
    ...counts,
    ...(warning ? { warning } : {}),
  });
}
