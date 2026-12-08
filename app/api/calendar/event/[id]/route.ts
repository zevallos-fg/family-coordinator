import { createClient } from "@/lib/supabase/server";
import { lookupFamily } from "@/lib/auth/current-family";
import { eventIcs } from "@/lib/calendar/schedule";

export const runtime = "nodejs";

/**
 * GET /api/calendar/event/:id — one family event as an .ics file, so adding
 * a kid's appointment to a work calendar (Outlook, Google) is one tap.
 * Read through RLS: only the family's own events.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const family = await lookupFamily();
  if (!family.ok) return new Response("Not signed in", { status: family.reason === "lookup-failed" ? 503 : 401 });
  const supabase = await createClient();
  const { data: event, error } = await supabase
    .from("family_events")
    .select("id, title, starts_at, ends_at, location, kid_id")
    .eq("id", id)
    .eq("family_id", family.familyId)
    .maybeSingle();
  if (error) return new Response("Couldn't load that event", { status: 503 });
  if (!event) return new Response("Not found", { status: 404 });
  let kid: string | null = null;
  if (event.kid_id) {
    const { data } = await supabase.from("kids").select("name").eq("id", event.kid_id).maybeSingle();
    // supabase-error-ignored: the kid's name only decorates the title.
    kid = data?.name ?? null;
  }
  const ics = eventIcs(event, Date.now(), kid);
  const slug = event.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "event";
  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${slug}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}
