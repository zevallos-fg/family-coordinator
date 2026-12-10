import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { addDays, localDate } from "./normalize";
import type { NormalizedTxn } from "./normalize";
import { learnCategories, type KnownRow, type OpenRow } from "./learn";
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
  /** Ungrouped feed rows placed from history (group_source 'default', so a rule can still override). */
  learned?: number;
}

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
 * The first day to ask the bridge for: always the whole window (MAX_WINDOW_DAYS).
 * Rows are upserted by id, so re-reading is harmless, and a bank linked later
 * gets the window's history on its first sync, not only the days since the last.
 */
export function syncStartDate(today: string): string {
  return addDays(today, -MAX_WINDOW_DAYS);
}

/** An account loaded from CSV history: its type, last four and newest row. */
export interface ImportedAccount {
  type: string;
  last_four: string | null;
  newest_on: string | null;
}

const four = (s: string | null | undefined) => (s ? s.replace(/\D/g, "").padStart(4, "0").slice(-4) : null);

/**
 * The last day the CSV history already covers for this feed account, or null.
 * A feed account matches an imported one with the same type and last four
 * ("176" and "0176" are the same account). Feed rows on or before that day are
 * skipped, so history and the feed never count the same purchase twice.
 */
export function importCutoff(feedType: string, feedLastFour: string | null, imported: ImportedAccount[]): string | null {
  const mine = four(feedLastFour);
  if (!mine) return null;
  let cutoff: string | null = null;
  for (const a of imported) {
    if (a.type !== feedType || four(a.last_four) !== mine || !a.newest_on) continue;
    if (!cutoff || a.newest_on > cutoff) cutoff = a.newest_on;
  }
  return cutoff;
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
    const startDate = syncStartDate(today);
    const imported = await importedAccounts(admin, enrollment.family_id);

    const set = await fetchAccounts(accessUrl, startDate);
    result.messages = set.messages;
    for (const account of set.accounts) {
      const r = await syncAccount(admin, enrollment, account, startDate, today, now, imported);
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

/** Every CSV-imported account in the family, with the newest day it covers. */
async function importedAccounts(admin: Db, familyId: string): Promise<ImportedAccount[]> {
  const { data: accts, error } = await admin
    .from("fin_accounts")
    .select("id, type, last_four")
    .eq("family_id", familyId)
    .like("provider_account_id", "import:%");
  if (error) dbFail("could not read imported accounts", error);
  const out: ImportedAccount[] = [];
  for (const a of accts ?? []) {
    const { data: newest, error: nError } = await admin
      .from("fin_transactions")
      .select("posted_on")
      .eq("account_id", a.id)
      .eq("source", "import")
      .order("posted_on", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (nError) dbFail("could not read the import history", nError);
    out.push({ type: a.type, last_four: a.last_four, newest_on: newest?.posted_on ?? null });
  }
  return out;
}

async function syncAccount(
  admin: Db,
  enrollment: EnrollmentRef,
  account: SfAccount,
  startDate: string,
  today: string,
  now: Date,
  imported: ImportedAccount[]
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

  // Days the CSV history already covers for this account are left to it.
  const cutoff = importCutoff(type, lastFour, imported);
  const rows: NormalizedTxn[] = [];
  let invalid = 0;
  for (const t of account.transactions ?? []) {
    try {
      const r = normalizeSimpleFinTransaction(t);
      if (!cutoff || r.posted_on > cutoff) rows.push(r);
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
    // What the rules left ungrouped, history can usually place.
    try {
      fam.learned = await applyLearned(admin, familyId);
    } catch (e) {
      console.error("[finance/sync] learning from history failed", { familyId, error: sanitize(e) });
    }
    out.push(fam);
  }
  return out;
}

/** Place ungrouped feed rows from a year of decided history. */
async function applyLearned(admin: Db, familyId: string): Promise<number> {
  const since = addDays(localDate(new Date()), -365);
  const [knownRes, openRes] = await Promise.all([
    // Read in pages: the API returns at most 1,000 rows per request.
    (async () => {
      const rows: KnownRow[] = [];
      for (let from = 0; from < 20000; from += 1000) {
        const { data, error } = await admin
          .from("fin_transactions")
          .select("description, counterparty, group_key")
          .eq("family_id", familyId)
          .in("group_source", ["manual", "rule"])
          .not("group_key", "is", null)
          .gte("posted_on", since)
          .order("id", { ascending: true })
          .range(from, from + 999);
        if (error) return { data: rows, error };
        rows.push(...((data ?? []) as KnownRow[]));
        if (!data || data.length < 1000) break;
      }
      return { data: rows, error: null };
    })(),
    admin
      .from("fin_transactions")
      .select("id, description, counterparty")
      .eq("family_id", familyId)
      .is("group_key", null)
      .limit(2000),
  ]);
  if (knownRes.error) dbFail("could not read decided history", knownRes.error);
  if (openRes.error) dbFail("could not read ungrouped transactions", openRes.error);
  const picks = learnCategories((knownRes.data ?? []) as KnownRow[], (openRes.data ?? []) as OpenRow[]);
  const byGroup = new Map<string, string[]>();
  for (const p of picks) (byGroup.get(p.group_key) ?? byGroup.set(p.group_key, []).get(p.group_key)!).push(p.id);
  let n = 0;
  for (const [group_key, ids] of byGroup) {
    const { error } = await admin
      .from("fin_transactions")
      .update({ group_key, group_source: "default" })
      .in("id", ids)
      .is("group_key", null);
    if (error) dbFail("could not save learned categories", error);
    n += ids.length;
  }
  return n;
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
