import Link from "next/link";
import { Brain, PiggyBank, UtensilsCrossed } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireFamily } from "@/lib/auth/current-family";
import { KidsCard } from "@/components/home/KidsCard";
import { CareCard } from "@/components/home/CareCard";
import { HomeHeader } from "@/components/home/HomeHeader";
import { WhatsNew } from "@/components/home/WhatsNew";
import { EmailApprovals, type EmailDraft } from "@/components/emails/EmailApprovals";
import { CaptureBar } from "@/components/home/CaptureBar";
import { ScheduleCard } from "@/components/home/ScheduleCard";
import type { Block, FamilyEvent, Import } from "@/lib/calendar/schedule";

/** The Google account whose Calendar connector syncs the family calendar. */
const CALENDAR_SYNC_ACCOUNT = "zevallos.fg@gmail.com";

export const dynamic = "force-dynamic";

type DueRow = { source_id: string; source_table: string; item: string; due_on: string; bucket: string };

/**
 * Home: the four modules (Dec 2026).
 *
 *   Kids        — live, client-side (timers tick; see KidsCard) → /baby
 *   Schedule    — the family's calendars: booked events, synced Google events,
 *                 and family events that clash with or aren't on a work
 *                 calendar → /calendar
 *   Money       — the finance module (in review; says so until it lands)
 *   Brain dump  — what's due, open to-dos, unsorted notes, and the capture bar
 *
 * Care (when someone has a care profile) and Food sit below. Every card opens
 * the full screen it summarises, so this page never grows its own copy of a
 * list.
 */
export default async function HomePage() {
  const supabase = await createClient();
  const { familyId } = await requireFamily();
  // Google calendars reach the app through Fernando's connector, so anyone
  // else shares theirs with that account once. Read locally from the session.
  const { data: claims } = await supabase.auth.getClaims();
  const myEmail = (claims?.claims?.email as string | undefined)?.toLowerCase() ?? null;
  const shareWith = myEmail && myEmail !== CALENDAR_SYNC_ACCOUNT ? CALENDAR_SYNC_ACCOUNT : null;

  const { data: fam } = await supabase.from("families").select("timezone").eq("id", familyId).maybeSingle();
  // supabase-error-ignored: a missing timezone falls back to the family's usual one.
  const tz = fam?.timezone ?? "America/New_York";
  const todayLocal = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());

  const nowMs = new Date().getTime();
  const weekAhead = new Date(nowMs + 7 * 86_400_000).toISOString();
  const recent = new Date(nowMs - 2 * 3600_000).toISOString();
  const [dueRes, anytimeRes, groceryRes, mealRes, inboxRes, eventsRes, blocksRes, importsRes, membersRes, kidsRes, draftsRes] = await Promise.all([
    supabase
      .from("v_whats_due")
      .select("source_id, source_table, item, due_on, bucket")
      .eq("family_id", familyId)
      .order("due_on", { ascending: true }),
    supabase
      .from("tasks")
      .select("id, title")
      .eq("family_id", familyId)
      .in("status", ["open", "in_progress"])
      .is("due_at", null)
      .order("created_at", { ascending: false }),
    supabase.from("grocery_items").select("id, stores(name)").eq("family_id", familyId).is("completed_at", null),
    supabase
      .from("meal_plan_entries")
      .select("meal_type, notes, recipes(name), meal_plans!inner(family_id)")
      .eq("meal_plans.family_id", familyId)
      .eq("date", todayLocal),
    supabase
      .from("captures")
      .select("id", { count: "exact", head: true })
      .eq("family_id", familyId)
      .is("completed_at", null),
    supabase
      .from("family_events")
      .select("id, title, kind, starts_at, ends_at, kid_id, location, status")
      .eq("family_id", familyId)
      .eq("status", "planned")
      .gte("starts_at", recent)
      .lt("starts_at", weekAhead)
      .order("starts_at"),
    supabase
      .from("schedule_blocks")
      .select("id, person_user_id, source, kind, starts_at, ends_at, all_day, label, calendar")
      .eq("family_id", familyId)
      .lt("starts_at", weekAhead)
      .gt("ends_at", recent)
      .limit(500),
    supabase.from("schedule_imports").select("person_user_id, source, range_from, range_to").eq("family_id", familyId).gt("range_to", recent).limit(100),
    supabase.from("family_members").select("user_id, users(full_name)").eq("family_id", familyId),
    supabase.from("kids").select("id, name").eq("family_id", familyId),
    supabase
      .from("email_drafts")
      .select("id, to_addresses, cc_addresses, subject, body, why, send_from, status, updated_at, approved_at, approver:users!email_drafts_approved_by_user_id_fkey(full_name)")
      .eq("family_id", familyId)
      .in("status", ["draft", "approved"])
      .order("created_at")
      .limit(10),
  ]);

  const failed = [dueRes, anytimeRes, groceryRes, mealRes, eventsRes, blocksRes, importsRes, draftsRes].some((r) => r.error);
  const due = (dueRes.data ?? []) as unknown as DueRow[];
  const todayRows = due.filter((d) => d.bucket === "today");
  const overdue = due.filter((d) => d.bucket === "overdue");
  const anytime = anytimeRes.data ?? [];
  const todayList = [...todayRows.map((d) => d.item), ...overdue.map((d) => d.item), ...anytime.map((t) => t.title)];
  const adults = (membersRes.data ?? []).map((m) => ({
    id: m.user_id,
    name: ((m.users as { full_name: string | null } | null)?.full_name ?? "Someone").split(" ")[0],
  }));
  const comingUp = due.filter((d) => d.bucket === "this_week").length;

  const byStore = new Map<string, number>();
  for (const g of groceryRes.data ?? []) {
    const store = (g as unknown as { stores: { name: string } | null }).stores?.name ?? "No store";
    byStore.set(store, (byStore.get(store) ?? 0) + 1);
  }
  const buyTotal = groceryRes.data?.length ?? 0;
  const topStore = [...byStore.entries()].filter(([n]) => n !== "No store").sort((a, b) => b[1] - a[1])[0];

  const meals = (mealRes.data ?? []) as unknown as Array<{ meal_type: string; notes: string | null; recipes: { name: string } | null }>;
  const dinner = meals.find((m) => m.meal_type === "dinner") ?? meals[0];
  const dinnerName = dinner ? (dinner.recipes?.name ?? dinner.notes ?? null) : null;

  const dueLine =
    todayRows.length > 0
      ? `${todayRows.length} due today${overdue.length ? ` · ${overdue.length} overdue` : ""}`
      : overdue.length
        ? `${overdue.length} overdue`
        : "nothing due today";

  return (
    <div className="mx-auto max-w-md pb-4" data-testid="home">
      <HomeHeader familyId={familyId} dueLine={dueLine} />

      {failed && (
        <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
          Some of this didn&apos;t load. Pull to refresh.
        </p>
      )}

      <div className="space-y-2.5">
        <EmailApprovals drafts={(draftsRes.data ?? []) as EmailDraft[]} timeZone={tz} />

        <WhatsNew shareWith={shareWith} />

        <KidsCard familyId={familyId} />

        <ScheduleCard
          events={(eventsRes.data ?? []) as FamilyEvent[]}
          blocks={(blocksRes.data ?? []) as Block[]}
          imports={(importsRes.data ?? []) as Import[]}
          adults={adults}
          kids={kidsRes.data ?? []}
          tz={tz}
          nowMs={nowMs}
        />

        <section className="rounded-2xl border border-stone-200 bg-white p-3" data-testid="home-money">
          <span className="mb-1 flex items-center gap-1.5 font-medium text-violet-600">
            <PiggyBank className="h-4 w-4" aria-hidden /> Money
          </span>
          <span className="block text-xs text-stone-800">The finance module is built and waiting on one call: full, or slim.</span>
          <span className="block text-[11px] text-stone-500">Debts, bills due, budget vs. actual and weekly checks land here once it&apos;s merged.</span>
        </section>

        <section className="space-y-2 rounded-2xl border border-stone-200 bg-white p-3" data-testid="home-brain">
          <Link href="/now" className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-medium text-amber-600">
              <Brain className="h-4 w-4" aria-hidden /> Brain dump
            </span>
            <span className="text-xs text-stone-500">
              {[anytime.length && `${anytime.length} to-dos`, (inboxRes.count ?? 0) > 0 && `${inboxRes.count} to sort`].filter(Boolean).join(" · ") || "all clear"}
            </span>
          </Link>
          {todayList.length === 0 ? (
            <span className="block text-xs text-stone-500">Nothing due today{comingUp ? ` · ${comingUp} later this week` : ""}</span>
          ) : (
            <Link href="/now" className="block">
              {todayList.slice(0, 3).map((t, i) => (
                <span key={i} className="block truncate text-xs text-stone-800">
                  {t}
                </span>
              ))}
              {(todayList.length > 3 || overdue.length > 0) && (
                <span className="block text-xs text-stone-500">
                  {[todayList.length > 3 && `+${todayList.length - 3} more`, overdue.length > 0 && `${overdue.length} overdue`].filter(Boolean).join(" · ")}
                </span>
              )}
            </Link>
          )}
          <CaptureBar inboxCount={inboxRes.count ?? 0} />
        </section>

        <CareCard familyId={familyId} />

        <div className="rounded-2xl border border-stone-200 bg-white p-3" data-testid="home-food">
          <Link href="/meal-plans" className="mb-1 flex items-center gap-1.5 font-medium text-amber-600">
            <UtensilsCrossed className="h-4 w-4" aria-hidden /> Food
          </Link>
          <Link href="/meal-plans" className="block truncate text-xs text-stone-800">
            {dinnerName ? `Tonight: ${dinnerName}` : "Nothing planned tonight"}
          </Link>
          <Link href="/grocery" className="block text-xs text-stone-500">
            Buy {buyTotal}
            {topStore ? ` · ${topStore[0]} ${topStore[1]}` : ""}
          </Link>
        </div>
      </div>
    </div>
  );
}
