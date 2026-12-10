import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { addDays, localDate } from "./normalize";
import type { NormalizedTxn } from "./normalize";
import {
  balanceToCents,
  fetchAccounts,
  inferAccountType,
  MAX_WINDOW_DAYS,
  normalizeSimpleFinTransaction,
  sanitize,
  SimpleFinError,
  type SfAccount,
} from "./simplefin";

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
  /** Notices from the bridge, e.g. a bank that needs its login refreshed. */
  messages: string[];
  error?: string;
}

export interface FamilyResult {
  familyId: string;
  enrollments: EnrollmentResult[];
  rulesApplied: number | null;
  rulesError?: string;
}

/** Re-read this many days before the last sync, so pending rows that post late are caught. */
const RESYNC_OVERLAP_DAYS = 10;
const CHUNK = 500;
export const SIMPLEFIN_ACCOUNT_PREFIX = "sf:";

/** A Supabase/PostgREST failure, made safe to store or show. */
class DbError extends Error {}
/** fn_fin_enrollment_token raised P0002: nothing in Vault, so only a reconnect fixes it. */
class MissingTokenError extends Error {}
function dbFail(step: string, error: { message?: string } | null): never {
  throw new DbError(`${step}: ${sanitize(error?.message ?? "unknown database error")}`);
}

/**
 * The first day to ask the bridge for. After a sync: the last sync minus the
 * overlap. First sync: the day after the newest imported transaction, so CSV
 * history and the feed don't double count; never more than the bridge's
 * 90-day window.
 */
export function syncStartDate(today: string, lastSyncedAt: string | null, lastImportedOn: string | null): string {
  const floor = addDays(today, -MAX_WINDOW_DAYS);
  const wanted = lastSyncedAt
    ? addDays(lastSyncedAt.slice(0, 10), -RESYNC_OVERLAP_DAYS)
    : lastImportedOn
      ? addDays(lastImportedOn, 1)
      : floor;
  return wanted < floor ? floor : wanted > today ? today : wanted;
}

/**
 * Sync one SimpleFIN connection. `admin` is the service-role client and must
 * only be passed in after the caller has been verified (member of this family,
 * or the cron secret). It reads the access URL from Vault and writes rows.
 */
export async function syncEnrollment(admin: Db, enrollment: EnrollmentRef, now: Date = new Date()): Promise<EnrollmentResult> {
  const result: EnrollmentResult = {
    enrollmentId: enrollment.id,
    ok: false,
    status: "active",
    accounts: 0,
    transactions: 0,
    pendingRemoved: 0,
    skippedInvalid: 0,
    messages: [],
  };
  let accessUrl: string | null = null;

  try {
    const { data, error } = await admin.rpc("fn_fin_enrollment_token", { p_enrollment_id: enrollment.id });
    if (error?.code === "P0002") {
      throw new MissingTokenError("No stored access for this connection. Connect the bank feed again.");
    }
    if (error || typeof data !== "string" || !data) dbFail("could not read the stored access", error);
    accessUrl = data;

    const today = localDate(now);
    let lastImportedOn: string | null = null;
    if (!enrollment.last_synced_at) {
      const { data: imp, error: impError } = await admin
        .from("fin_transactions")
        .select("posted_on")
        .eq("family_id", enrollment.family_id)
        .eq("source", "import")
        .order("posted_on", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (impError) dbFail("could not read the import history", impError);
      lastImportedOn = imp?.posted_on ?? null;
    }
    const startDate = syncStartDate(today, enrollment.last_synced_at, lastImportedOn);

    const set = await fetchAccounts(accessUrl, startDate);
    result.messages = set.messages;
    for (const account of set.accounts) {
      const r = await syncAccount(admin, enrollment, account, startDate, today, now);
      result.accounts++;
      result.transactions += r.upserted;
      result.pendingRemoved += r.pendingRemoved;
      result.skippedInvalid += r.invalid;
    }

    const note = set.messages.length ? set.messages.join(" · ").slice(0, 300) : null;
    const { error: updError } = await admin
      .from("fin_enrollments")
      .update({ status: "active", last_synced_at: now.toISOString(), last_error: note })
      .eq("id", enrollment.id);
    if (updError) dbFail("synced, but could not record the sync time", updError);

    result.ok = true;
    return result;
  } catch (e) {
    const message = sanitize(e, [accessUrl]);
    result.error = message;
    result.status =
      (e instanceof SimpleFinError && e.disconnected) || e instanceof MissingTokenError ? "disconnected" : "error";
    const { error: updError } = await admin
      .from("fin_enrollments")
      .update({ status: result.status, last_error: message })
      .eq("id", enrollment.id);
    if (updError) {
      console.error("[finance/sync] could not record enrollment error", {
        enrollmentId: enrollment.id,
        error: sanitize(updError.message, [accessUrl]),
      });
    }
    return result;
  } finally {
    accessUrl = null;
  }
}

async function syncAccount(
  admin: Db,
  enrollment: EnrollmentRef,
  account: SfAccount,
  startDate: string,
  today: string,
  now: Date
): Promise<{ upserted: number; pendingRemoved: number; invalid: number }> {
  const type = inferAccountType(account);
  const balanceCents = balanceToCents(account, type);
  const providerAccountId = `${SIMPLEFIN_ACCOUNT_PREFIX}${account.id}`;
  const lastFour = /(\d{4})\D*$/.exec(account.name)?.[1] ?? null;

  const { data: row, error: upsertError } = await admin
    .from("fin_accounts")
    .upsert(
      {
        family_id: enrollment.family_id,
        enrollment_id: enrollment.id,
        provider_account_id: providerAccountId,
        name: account.name,
        institution_name: account.org?.name ?? account.org?.domain ?? enrollment.institution_name,
        type,
        subtype: null,
        last_four: lastFour,
        owner_label: enrollment.owner_label,
        status: "open",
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
          balance_cents: balanceCents,
          source: "simplefin",
        })),
        { onConflict: "debt_id,as_of,source" }
      );
      if (snapError) dbFail("could not save the debt snapshot", snapError);
    }
  }

  const rows: NormalizedTxn[] = [];
  let invalid = 0;
  for (const t of account.transactions ?? []) {
    try {
      rows.push(normalizeSimpleFinTransaction(t));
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
        source: "simplefin",
        updated_at: stamp,
      })),
      { onConflict: "account_id,provider_txn_id" }
    );
    if (error) dbFail("could not save transactions", error);
  }

  // A pending row in the fetched window that the bridge no longer returns was
  // replaced when it posted; left alone it double-counts.
  const fetched = new Set(rows.map((r) => r.provider_txn_id));
  const { data: pending, error: pendingError } = await admin
    .from("fin_transactions")
    .select("id, provider_txn_id")
    .eq("account_id", accountRowId)
    .eq("status", "pending")
    .eq("source", "simplefin")
    .gte("posted_on", startDate);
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
  enrollments: readonly EnrollmentRef[],
  rulesClient: Db = admin,
  now: Date = new Date()
): Promise<FamilyResult[]> {
  const byFamily = new Map<string, EnrollmentRef[]>();
  for (const e of enrollments) byFamily.set(e.family_id, [...(byFamily.get(e.family_id) ?? []), e]);

  const out: FamilyResult[] = [];
  for (const [familyId, list] of byFamily) {
    const results: EnrollmentResult[] = [];
    for (const e of list) results.push(await syncEnrollment(admin, e, now));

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
