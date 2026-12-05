import "server-only";

import type { FamilyLookup } from "@/lib/auth/current-family";

/** The member-auth failures, as responses. Same split as /api/spend. */
export function familyFailure(family: Exclude<FamilyLookup, { ok: true }>, route: string): Response {
  if (family.reason === "unauthenticated") {
    return Response.json({ error: "Not signed in." }, { status: 401 });
  }
  if (family.reason === "no-family") {
    return Response.json({ error: "No family found." }, { status: 403 });
  }
  console.error(`[${route}] membership lookup failed`, family.message);
  return Response.json({ error: "Could not check your family. Nothing was changed." }, { status: 503 });
}

/** The server-side sync needs the service-role key to read tokens from Vault. */
export function adminConfigured(): boolean {
  return !!process.env.SUPABASE_SERVICE_ROLE_KEY && !!process.env.NEXT_PUBLIC_SUPABASE_URL;
}

export function notConfigured(reason: string): Response {
  return Response.json({ configured: false, error: reason }, { status: 503 });
}
