import { z } from "zod";
import { lookupFamily } from "@/lib/auth/current-family";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { tellerConfig, sanitize } from "@/lib/finance/teller";
import { ENROLLMENT_COLUMNS, summarize, syncEnrollments, type EnrollmentRef } from "@/lib/finance/sync";
import { adminConfigured, familyFailure, notConfigured } from "@/lib/finance/route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Teller Connect onSuccess payload (https://teller.io/docs/guides/connect):
 * { accessToken, user: { id }, enrollment: { id, institution: { name } }, signatures? }
 * plus ownerLabel, which the UI asks for ("whose accounts are these").
 */
const Body = z.object({
  accessToken: z.string().min(8).max(512),
  enrollment: z.object({
    id: z.string().min(1).max(200),
    institution: z.object({ name: z.string().max(200).optional().nullable() }).optional().nullable(),
  }),
  ownerLabel: z.string().trim().min(1).max(40),
});

/**
 * POST /api/finance/enroll — store a new Teller enrollment and run its first
 * sync. The token goes straight into Vault via fn_fin_store_enrollment and is
 * never echoed, logged or returned, including in validation errors.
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
  // Zod's messages are not returned: an issue can quote the input, and the input holds the token.
  if (!parsed.success) {
    return Response.json(
      { error: "That is not a Teller Connect enrollment (need accessToken, enrollment.id and ownerLabel)." },
      { status: 400 }
    );
  }
  const { accessToken, enrollment, ownerLabel } = parsed.data;

  // Refuse before storing anything if the server cannot sync it.
  const teller = tellerConfig();
  if (!teller.ok) return notConfigured(teller.reason);
  if (!adminConfigured()) return notConfigured("Sync not configured: the server key is missing.");

  const supabase = await createClient();
  const { data: enrollmentId, error } = await supabase.rpc("fn_fin_store_enrollment", {
    p_family_id: family.familyId,
    p_owner_label: ownerLabel,
    p_provider_enrollment_id: enrollment.id,
    // null, not "": the function keeps the stored name when Teller sends none.
    p_institution_name: enrollment.institution?.name?.trim() || null,
    p_access_token: accessToken,
  });
  if (error || typeof enrollmentId !== "string") {
    console.error("[api/finance/enroll] store failed", sanitize(error?.message ?? "no id returned", [accessToken]));
    return Response.json({ error: "Could not save the connection. Nothing was stored." }, { status: 500 });
  }

  // Families created after the migration have no groups or rules yet; the
  // seed is idempotent. A failure here does not undo the connection.
  const { error: seedError } = await supabase.rpc("fn_fin_seed_rules", { p_family_id: family.familyId });
  if (seedError) console.error("[api/finance/enroll] seeding groups/rules failed", sanitize(seedError.message));

  const { data: ref, error: refError } = await supabase
    .from("fin_enrollments")
    .select(ENROLLMENT_COLUMNS)
    .eq("id", enrollmentId)
    .single();
  if (refError || !ref) {
    console.error("[api/finance/enroll] saved but could not re-read", sanitize(refError?.message ?? "missing"));
    return Response.json({
      enrollmentId,
      synced: false,
      warning: "Connected. The first sync did not start; use Sync now.",
    });
  }

  const families = await syncEnrollments(createAdminClient(), teller.config, [ref as EnrollmentRef], supabase);
  const result = families[0]?.enrollments[0];
  return Response.json({
    enrollmentId,
    synced: !!result?.ok,
    ...summarize(families),
    ...(result?.ok ? {} : { warning: `Connected, but the first sync failed: ${result?.error ?? "unknown error"}` }),
  });
}
