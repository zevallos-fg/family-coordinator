import { createClient as createAnonClient } from "@supabase/supabase-js";
import { lookupFamily } from "@/lib/auth/current-family";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";
import { tellerConfig, sanitize } from "@/lib/finance/teller";
import { ENROLLMENT_COLUMNS, summarize, syncEnrollments, type EnrollmentRef } from "@/lib/finance/sync";
import { adminConfigured, familyFailure, notConfigured } from "@/lib/finance/route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST /api/finance/sync — two callers.
 *
 * (a) A signed-in member: syncs that family's enrollments.
 * (b) pg_cron, with header x-finance-sync-secret: syncs every family. The
 *     route holds no copy of the secret; fn_fin_check_sync_secret compares it
 *     against Vault (`finance_sync_secret`), the same arrangement as
 *     fn_push_outbox. Nothing privileged happens before that check passes.
 *
 * The service-role client is created only after the caller is verified, and
 * is used to read tokens (fn_fin_enrollment_token) and write rows.
 */
export async function POST(request: Request) {
  const secret = request.headers.get("x-finance-sync-secret");
  return secret !== null ? cronSync(secret) : memberSync();
}

async function memberSync(): Promise<Response> {
  const family = await lookupFamily();
  if (!family.ok) return familyFailure(family, "api/finance/sync");

  const teller = tellerConfig();
  if (!teller.ok) return notConfigured(teller.reason);
  if (!adminConfigured()) return notConfigured("Sync not configured: the server key is missing.");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fin_enrollments")
    .select(ENROLLMENT_COLUMNS)
    .eq("family_id", family.familyId)
    .neq("status", "disconnected");
  if (error) {
    console.error("[api/finance/sync] could not read enrollments", sanitize(error.message));
    return Response.json({ error: "Could not read your connected accounts." }, { status: 503 });
  }
  const enrollments = (data ?? []) as EnrollmentRef[];
  if (enrollments.length === 0) {
    return Response.json({ configured: true, enrollments: 0, ok: 0, failed: 0, accounts: 0, transactions: 0, results: [] });
  }

  const families = await syncEnrollments(createAdminClient(), teller.config, enrollments, supabase);
  return Response.json({
    configured: true,
    ...summarize(families),
    results: families.flatMap((f) =>
      f.enrollments.map((e) => ({
        enrollmentId: e.enrollmentId,
        ok: e.ok,
        status: e.status,
        accounts: e.accounts,
        transactions: e.transactions,
        error: e.error,
      }))
    ),
    rulesError: families.find((f) => f.rulesError)?.rulesError,
  });
}

async function cronSync(secret: string): Promise<Response> {
  if (secret.length < 20) return Response.json({ error: "forbidden" }, { status: 403 });

  const anon = createAnonClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } }
  );
  const { data: allowed, error } = await anon.rpc("fn_fin_check_sync_secret", { p_secret: secret });
  if (error) {
    const forbidden = error.code === "42501";
    if (!forbidden) console.error("[api/finance/sync] secret check failed", sanitize(error.message, [secret]));
    return Response.json({ error: forbidden ? "forbidden" : "secret check failed" }, { status: forbidden ? 403 : 500 });
  }
  // Only an explicit true passes. null, false or anything else is a refusal.
  if (allowed !== true) return Response.json({ error: "forbidden" }, { status: 403 });

  const teller = tellerConfig();
  if (!teller.ok) return notConfigured(teller.reason);
  if (!adminConfigured()) return notConfigured("Sync not configured: the server key is missing.");

  const admin = createAdminClient();
  const { data, error: listError } = await admin
    .from("fin_enrollments")
    .select(ENROLLMENT_COLUMNS)
    .neq("status", "disconnected");
  if (listError) {
    console.error("[api/finance/sync] could not list enrollments", sanitize(listError.message));
    return Response.json({ error: "could not list enrollments" }, { status: 500 });
  }

  const families = await syncEnrollments(admin, teller.config, (data ?? []) as EnrollmentRef[], admin);
  const summary = summarize(families);
  if (summary.failed || summary.rulesFailed) {
    console.error("[api/finance/sync] cron sync had failures", summary);
  }
  return Response.json(summary);
}
