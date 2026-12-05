import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { addDays, localDate, normalizeTellerTransaction, tellerBalanceToCents } from "./normalize";
import type { NormalizedTxn } from "./normalize";
import {
  getBalances,
  listAccounts,
  listTransactions,
  sanitize,
  TellerError,
  type TellerAccount,
  type TellerConfig,
} from "./teller";

type Db = SupabaseClient<Database>;

export interface EnrollmentRef {
  id: string;
  family_id: string;
  owner_label: string;
  institution_name: string | null;
  last_synced_at: string | null;
}

export interface EnrollmentResult {
  enrollmentId: string;
  ok: boolean;
  status: "active" | "disconnected" | "error";
  accounts: number;
  transactions: number;
  pendingRemoved: number;
  skippedInvalid: number;
  error?: string;
}

export interface FamilyResult {
  familyId: string;
  enrollments: EnrollmentResult[];
  rulesApplied: number | null;
  rulesError?: string;
}

/**
 * Teller: "Expand the window 7-10 days beyond your last sync to capture
 * transactions that shift dates when moving from pending to posted."
 * https://teller.io/docs/api/account/transactions/#syncing-transactions
 */
const RESYNC_OVERLAP_DAYS = 10;
const CHUNK = 500;

/** A Supabase/PostgREST failure, made safe to store or show. */
class DbError extends Error {}
/** fn_fin_enrollment_token raised P0002: no token in Vault, so only a reconnect fixes it. */
class MissingTokenError extends Error {}
function dbFail(step: string, error: { message?: string } | null): never {
  throw new DbError(`${step}: ${sanitize(error?.message ?? "unknown database error")}`);
}

/**
 * Sync one enrollment. `admin` is the service-role client and must only be
 * passed in after the caller has been verified (member of this family, or the
 * cron secret). It is used for fn_fin_enrollment_token and the writes.
 */
export async function syncEnrollment(
  admin: Db,
  config: TellerConfig,
  enrollment: EnrollmentRef,
  now: Date = new Date()
): Promise<EnrollmentResult> {
  const result: EnrollmentResult = {
    enrollmentId: enrollment.id,
    ok: false,
    status: "active",
    accounts: 0,
    transactions: 0,
    pendingRemoved: 0,
    skippedInvalid: 0,
  };
  let token: string | null = null;

  try {
    const { data, error } = await admin.rpc("fn_fin_enrollment_token", { p_enrollment_id: enrollment.id });
    if (error?.code === "P0002") {
      throw new MissingTokenError("No stored access token for this connection. Reconnect the bank.");
    }
    if (error || typeof data !== "string" || !data) dbFail("could not read the access token", error);
    token = data;

    const accounts = await listAccounts(config, token);
    const today = localDate(now);
    for (const account of accounts) {
      const r = await syncAccount(admin, config, token, enrollment, account, today, now);
      result.accounts++;
      result.transactions += r.upserted;
      result.pendingRemoved += r.pendingRemoved;
      result.skippedInvalid += r.invalid;
    }

    const { error: updError } = await admin
      .from("fin_enrollments")
      .update({ status: "active", last_synced_at: now.toISOString(), last_error: null })
      .eq("id", enrollment.id);
    if (updError) dbFail("synced, but could not record the sync time", updError);

    result.ok = true;
    return result;
  } catch (e) {
    const message = sanitize(e, [token]);
    result.error = message;
    result.status =
      (e instanceof TellerError && e.disconnected) || e instanceof MissingTokenError ? "disconnected" : "error";
    const { error: updError } = await admin
      .from("fin_enrollments")
      .update({ status: result.status, last_error: message })
      .eq("id", enrollment.id);
    if (updError) {
      console.error("[finance/sync] could not record enrollment error", {
        enrollmentId: enrollment.id,
        error: sanitize(updError.message, [token]),
      });
    }
    return result;
  } finally {
    token = null;
  }
}

async function syncAccount(
  admin: Db,
  config: TellerConfig,
  token: string,
  enrollment: EnrollmentRef,
  account: TellerAccount,
  today: string,
  now: Date
): Promise<{ upserted: number; pendingRemoved: number; invalid: number }> {
  const type = account.type === "credit" ? "credit" : "depository";
  const open = account.status === "open";

  // Was this account already known? A new account gets full history even when
  // the enrollment has synced before.
  const { data: existing, error: existingError } = await admin
    .from("fin_accounts")
    .select("id")
    .eq("family_id", enrollment.family_id)
    .eq("provider_account_id", account.id)
    .maybeSingle();
  if (existingError) dbFail("could not read accounts", existingError);

  let balanceCents: number | null = null;
  if (open && account.links?.balances) {
    try {
      balanceCents = tellerBalanceToCents(await getBalances(config, token, account.id));
    } catch (e) {
      // A closed or vanished account (410/404) has no balance; anything else is a real failure.
      if (!(e instanceof TellerError && (e.status === 410 || (e.status === 404 && !e.disconnected)))) throw e;
    }
  }

  const { data: row, error: upsertError } = await admin
    .from("fin_accounts")
    .upsert(
      {
        family_id: enrollment.family_id,
        enrollment_id: enrollment.id,
        provider_account_id: account.id,
        name: account.name,
        institution_name: account.institution?.name ?? enrollment.institution_name,
        type,
        subtype: account.subtype ?? null,
        last_four: account.last_four ?? null,
        owner_label: enrollment.owner_label,
        status: open ? "open" : "closed",
        ...(balanceCents !== null ? { balance_cents: balanceCents, balance_as_of: now.toISOString() } : {}),
      },
      { onConflict: "family_id,provider_account_id" }
    )
    .select("id")
    .single();
  if (upsertError || !row) dbFail("could not save the account", upsertError);
  const accountRowId = row.id;

  // Linked card: today's balance becomes a debt snapshot (one per day, idempotent).
  if (type === "credit" && balanceCents !== null) {
    const { data: debts, error: debtError } = await admin
      .from("fin_debts")
      .select("id")
      .eq("family_id", enrollment.family_id)
      .eq("account_id", accountRowId)
      .eq("is_active", true);
    if (debtError) dbFail("could not read linked debts", debtError);
    if (debts?.length) {
      const { error: snapError } = await admin.from("fin_debt_snapshots").upsert(
        debts.map((d) => ({
          family_id: enrollment.family_id,
          debt_id: d.id,
          as_of: today,
          balance_cents: balanceCents as number,
          source: "teller",
        })),
        { onConflict: "debt_id,as_of,source" }
      );
      if (snapError) dbFail("could not save the debt snapshot", snapError);
    }
  }

  if (!open || !account.links?.transactions) return { upserted: 0, pendingRemoved: 0, invalid: 0 };

  const startDate =
    existing && enrollment.last_synced_at
      ? addDays(enrollment.last_synced_at.slice(0, 10), -RESYNC_OVERLAP_DAYS)
      : undefined;
  const raw = await listTransactions(config, token, account.id, { startDate });

  const rows: NormalizedTxn[] = [];
  let invalid = 0;
  for (const t of raw) {
    try {
      rows.push(normalizeTellerTransaction(t, type));
    } catch {
      invalid++;
    }
  }

  // group_key/group_source are deliberately absent: an update never clobbers a
  // rule or manual assignment; fn_fin_apply_rules runs afterwards.
  const stamp = now.toISOString();
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await admin.from("fin_transactions").upsert(
      rows.slice(i, i + CHUNK).map((r) => ({
        ...r,
        family_id: enrollment.family_id,
        account_id: accountRowId,
        source: "teller",
        updated_at: stamp,
      })),
      { onConflict: "account_id,provider_txn_id" }
    );
    if (error) dbFail("could not save transactions", error);
  }

  // Teller: a pending transaction that "changes significantly upon posting ...
  // is created as a new record with a new ID" (same doc section as above). A
  // pending row inside the fetched window that Teller no longer returns is that
  // ghost; left alone it double-counts. Only Teller pending rows are touched.
  const fetched = new Set(rows.map((r) => r.provider_txn_id));
  let pendingQuery = admin
    .from("fin_transactions")
    .select("id, provider_txn_id")
    .eq("account_id", accountRowId)
    .eq("status", "pending")
    .eq("source", "teller");
  if (startDate) pendingQuery = pendingQuery.gte("posted_on", startDate);
  const { data: pending, error: pendingError } = await pendingQuery;
  if (pendingError) dbFail("could not read pending transactions", pendingError);
  const ghosts = (pending ?? []).filter((p) => !fetched.has(p.provider_txn_id)).map((p) => p.id);
  if (ghosts.length) {
    const { error } = await admin.from("fin_transactions").delete().in("id", ghosts);
    if (error) dbFail("could not remove superseded pending transactions", error);
  }

  return { upserted: rows.length, pendingRemoved: ghosts.length, invalid };
}

/**
 * Sync a set of enrollments, then run the rules once per family. `rulesClient`
 * runs fn_fin_apply_rules: the member's own client on the authenticated path,
 * the admin client on the cron path.
 */
export async function syncEnrollments(
  admin: Db,
  config: TellerConfig,
  enrollments: readonly EnrollmentRef[],
  rulesClient: Db = admin,
  now: Date = new Date()
): Promise<FamilyResult[]> {
  const byFamily = new Map<string, EnrollmentRef[]>();
  for (const e of enrollments) byFamily.set(e.family_id, [...(byFamily.get(e.family_id) ?? []), e]);

  const out: FamilyResult[] = [];
  for (const [familyId, list] of byFamily) {
    const results: EnrollmentResult[] = [];
    for (const e of list) results.push(await syncEnrollment(admin, config, e, now));

    const fam: FamilyResult = { familyId, enrollments: results, rulesApplied: null };
    const { data, error } = await rulesClient.rpc("fn_fin_apply_rules", { p_family_id: familyId });
    if (error) {
      fam.rulesError = sanitize(error.message);
      console.error("[finance/sync] fn_fin_apply_rules failed", { familyId, error: fam.rulesError });
    } else {
      fam.rulesApplied = typeof data === "number" ? data : null;
    }
    out.push(fam);
  }
  return out;
}

export function summarize(families: readonly FamilyResult[]) {
  const all = families.flatMap((f) => f.enrollments);
  return {
    enrollments: all.length,
    ok: all.filter((e) => e.ok).length,
    failed: all.filter((e) => !e.ok).length,
    accounts: all.reduce((n, e) => n + e.accounts, 0),
    transactions: all.reduce((n, e) => n + e.transactions, 0),
    rulesFailed: families.filter((f) => f.rulesError).length,
  };
}

/** Columns the sync needs from fin_enrollments. */
export const ENROLLMENT_COLUMNS = "id, family_id, owner_label, institution_name, last_synced_at" as const;
