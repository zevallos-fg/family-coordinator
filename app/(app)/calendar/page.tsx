import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireFamily } from "@/lib/auth/current-family";
import { formatWeekParam, startOfWeek } from "@/lib/week";
import { addDate, zonedInstant } from "@/lib/calendar/schedule";
import { CalendarWeek } from "@/components/calendar/CalendarWeek";
import { SYNC_REQUEST_TEXT } from "@/lib/calendar/sync-request";

export const dynamic = "force-dynamic";
// Server Actions take their time limit from the page. Reading a work-calendar
// photo is a vision call that runs past the default limit: on 2026-12-08 the
// function was cut off mid-read (the call started, and neither a result nor a
// failure was ever recorded). 60 s is the most a Hobby function without fluid
// compute may run.
export const maxDuration = 60;

/**
 * /calendar — the family's week: kids' and family events, each parent's work
 * time (busy-only, from photos), and the Google calendars Claude syncs.
 */
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const { week } = await searchParams;
  if (!week || !/^\d{4}-\d{2}-\d{2}$/.test(week)) {
    redirect(`/calendar?week=${formatWeekParam(startOfWeek(new Date()))}`);
  }
  const supabase = await createClient();
  const { familyId } = await requireFamily();

  const fam = await supabase.from("families").select("timezone").eq("id", familyId).maybeSingle();
  const tz = fam.data?.timezone ?? "America/New_York";
  const from = new Date(zonedInstant(week, "00:00", tz)).toISOString();
  const to = new Date(zonedInstant(addDate(week, 7), "00:00", tz)).toISOString();

  const [members, kids, events, blocks, imports, syncReq] = await Promise.all([
    supabase.from("family_members").select("user_id, users(id, full_name)").eq("family_id", familyId),
    supabase.from("kids").select("id, name").eq("family_id", familyId).order("name"),
    supabase
      .from("family_events")
      .select("id, title, kind, starts_at, ends_at, kid_id, location, status")
      .eq("family_id", familyId)
      .gte("starts_at", from)
      .lt("starts_at", to)
      .order("starts_at"),
    supabase
      .from("schedule_blocks")
      .select("id, person_user_id, source, kind, starts_at, ends_at, all_day, label, calendar")
      .eq("family_id", familyId)
      .lt("starts_at", to)
      .gt("ends_at", from)
      .order("starts_at")
      .limit(1000),
    supabase
      .from("schedule_imports")
      .select("person_user_id, source, range_from, range_to, imported_at")
      .eq("family_id", familyId)
      .order("imported_at", { ascending: false })
      .limit(200),
    supabase
      .from("captures")
      .select("created_at")
      .eq("family_id", familyId)
      .eq("text", SYNC_REQUEST_TEXT)
      .in("status", ["new", "working"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const failed = !!(events.error || blocks.error || imports.error || members.error);

  const adults = (members.data ?? []).map((m) => {
    const u = m.users as { id: string; full_name: string | null } | null;
    return { id: m.user_id, name: (u?.full_name ?? "Someone").split(" ")[0] };
  });

  return (
    <CalendarWeek
      week={week}
      timeZone={tz}
      adults={adults}
      kids={kids.data ?? []}
      events={events.data ?? []}
      blocks={blocks.data ?? []}
      imports={imports.data ?? []}
      failed={failed}
      syncRequestedAt={syncReq.data?.created_at ?? null}
    />
  );
}
