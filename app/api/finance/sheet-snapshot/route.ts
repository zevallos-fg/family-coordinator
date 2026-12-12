import { createClient as createAnonClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database, Json } from "@/lib/supabase/database.types";
import { sanitize } from "@/lib/finance/simplefin";
import { adminConfigured, notConfigured } from "@/lib/finance/route-helpers";
import { buildSheetPayload, samePayload, type SheetScriptInput } from "@/lib/finance/sheet-ingest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/finance/sheet-snapshot — called by the Apps Script inside the
 * cash-flow Google Sheet (docs/finance/sheet-sync.gs), every 2 hours.
 *
 * This replaces the "Cash-flow sheet read" Claude scheduled task (2026-12-12
 * usage check): the same read, checks and save, in code, so it costs no tokens.
 *
 * Auth: header x-sheet-sync-secret, compared against Vault (`sheet_sync_secret`)
 * by fn_fin_check_sheet_secret, the fn_fin_check_sync_secret arrangement. The
 * route holds no copy of the secret, and nothing privileged happens before the
 * check passes. The sheet must already belong to a family (an earlier snapshot
 * of the same sheet id), so the script can't create a new one.
 */
const MAX_ROWS = 46;
const MAX_COLUMNS = 600;

export async function POST(request: Request) {
  const secret = request.headers.get("x-sheet-sync-secret");
  if (!secret || secret.length < 32) return Response.json({ error: "forbidden" }, { status: 403 });

  const anon = createAnonClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } }
  );
  const { data: allowed, error } = await anon.rpc("fn_fin_check_sheet_secret", { p_secret: secret });
  if (error) {
    console.error("[api/finance/sheet-snapshot] secret check failed", sanitize(error.message, [secret]));
    return Response.json({ error: "secret check failed" }, { status: 500 });
  }
  if (allowed !== true) return Response.json({ error: "forbidden" }, { status: 403 });
  if (!adminConfigured()) return notConfigured("Sheet sync not configured: the server key is missing.");

  let input: SheetScriptInput;
  try {
    input = (await request.json()) as SheetScriptInput;
  } catch {
    return Response.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const shapeOk =
    typeof input?.sheet_id === "string" &&
    typeof input?.tab === "string" &&
    Array.isArray(input.labels) && input.labels.length <= MAX_ROWS &&
    Array.isArray(input.grid) && input.grid.length <= MAX_ROWS &&
    input.grid.every((r) => Array.isArray(r) && r.length <= MAX_COLUMNS) &&
    Array.isArray(input.bg25) && Array.isArray(input.bg44);
  if (!shapeOk) return Response.json({ error: "Unexpected sheet shape." }, { status: 400 });

  const admin = createAdminClient();
  const { data: latest, error: latestError } = await admin
    .from("fin_sheet_snapshots")
    .select("family_id, payload")
    .eq("sheet_id", input.sheet_id)
    .order("taken_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestError) {
    console.error("[api/finance/sheet-snapshot] read failed", sanitize(latestError.message));
    return Response.json({ error: "Could not read the last snapshot." }, { status: 503 });
  }
  if (!latest) return Response.json({ error: "Unknown sheet." }, { status: 404 });

  // supabase-error-ignored: a failed timezone read falls back to New York, the family's zone.
  const { data: family } = await admin.from("families").select("timezone").eq("id", latest.family_id).maybeSingle();
  const tz = family?.timezone || "America/New_York";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  const built = buildSheetPayload(input, today);
  if (!built.ok) return Response.json({ saved: false, error: built.error }, { status: 422 });

  if (samePayload(built.payload, latest.payload)) return Response.json({ saved: false, unchanged: true });

  const { error: insertError } = await admin.from("fin_sheet_snapshots").insert({
    family_id: latest.family_id,
    sheet_id: input.sheet_id,
    tab: input.tab,
    payload: built.payload as unknown as Json,
    written_by: "sheet_script",
  });
  if (insertError) {
    console.error("[api/finance/sheet-snapshot] insert failed", sanitize(insertError.message));
    return Response.json({ error: "Could not save the snapshot." }, { status: 503 });
  }
  return Response.json({ saved: true });
}
