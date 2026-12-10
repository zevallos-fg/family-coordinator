import { z } from "zod";
import { lookupFamily } from "@/lib/auth/current-family";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { claimSetupToken, sanitize, SimpleFinError } from "@/lib/finance/simplefin";
import { ENROLLMENT_COLUMNS, summarize, syncEnrollments, type EnrollmentRef } from "@/lib/finance/sync";
import { adminConfigured, familyFailure, notConfigured } from "@/lib/finance/route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.object({ setupToken: z.string().trim().min(16).max(4096) });

/**
 * POST /api/finance/enroll — connect the family's SimpleFIN Bridge.
 *
 * The browser sends the one-time setup token; the server claims it (the only
 * POST this module ever makes, to a simplefin.org host), puts the returned
 * access URL straight into Vault via fn_fin_store_simplefin, and runs the
 * first sync. Neither the token nor the URL is echoed, logged or returned,
 * including in validation errors.
 */
export async function POST(request: Request) {
  const family = await lookupFamily();
  if (!family.ok) return familyFailure(family, "api/finance/enroll");

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const parsed = Body.safeParse(raw);
  // Zod's messages are not returned: an issue can quote the input, and the input is the token.
  if (!parsed.success) {
    return Response.json({ error: "Paste the SimpleFIN setup token (a long block of letters and numbers)." }, { status: 400 });
  }
  const { setupToken } = parsed.data;

  // Refuse before claiming if the server could not sync afterwards: a claimed token can't be reused.
  if (!adminConfigured()) return notConfigured("Sync not configured: the server key is missing.");

  let accessUrl: string | null = null;
  try {
    try {
      accessUrl = await claimSetupToken(setupToken);
    } catch (e) {
      const status = e instanceof SimpleFinError && e.status >= 400 && e.status < 500 ? 400 : 502;
      return Response.json({ error: sanitize(e, [setupToken]) }, { status });
    }

    const supabase = await createClient();
    const { data: enrollmentId, error } = await supabase.rpc("fn_fin_store_simplefin", {
      p_family_id: family.familyId,
      p_access_url: accessUrl,
    });
    if (error || typeof enrollmentId !== "string") {
      console.error("[api/finance/enroll] store failed", sanitize(error?.message ?? "no id returned", [accessUrl, setupToken]));
      return Response.json(
        { error: "SimpleFIN accepted the token, but the app couldn't save the connection. Create a new setup token and try again." },
        { status: 500 }
      );
    }

    // Families created after the finance migration have no groups or rules yet; the seed is idempotent.
    const { error: seedError } = await supabase.rpc("fn_fin_seed_rules", { p_family_id: family.familyId });
    if (seedError) console.error("[api/finance/enroll] seeding groups/rules failed", sanitize(seedError.message));

    const { data: ref, error: refError } = await supabase
      .from("fin_enrollments")
      .select(ENROLLMENT_COLUMNS)
      .eq("id", enrollmentId)
      .single();
    if (refError || !ref) {
      console.error("[api/finance/enroll] saved but could not re-read", sanitize(refError?.message ?? "missing"));
      return Response.json({ enrollmentId, synced: false, warning: "Connected. The first sync did not start; use Sync now." });
    }

    const families = await syncEnrollments(createAdminClient(), [ref as EnrollmentRef], supabase);
    const result = families[0]?.enrollments[0];
    return Response.json({
      enrollmentId,
      synced: !!result?.ok,
      messages: result?.messages ?? [],
      ...summarize(families),
      ...(result?.ok ? {} : { warning: `Connected, but the first sync failed: ${result?.error ?? "unknown error"}` }),
    });
  } finally {
    accessUrl = null;
  }
}
