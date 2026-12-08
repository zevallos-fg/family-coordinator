import Link from "next/link";
import { CalendarDays, TriangleAlert } from "lucide-react";
import { eventEnd, workStatus, type Block, type FamilyEvent, type Import } from "@/lib/calendar/schedule";

type Adult = { id: string; name: string };
type Item = { key: string; at: number; end: number; label: string; tone: "family" | "google"; flag?: string; href?: string };

const time = (ms: number, tz: string) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).replace(":00", "").toLowerCase();
const dayName = (ms: number, tz: string, todayKey: string) => {
  const key = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(ms));
  return key === todayKey ? "Today" : new Date(ms).toLocaleDateString("en-US", { weekday: "short", timeZone: tz });
};

/**
 * Home's schedule: the next few things on the family's calendars (booked
 * events and synced Google events), and any family event that clashes with
 * a parent's work time or isn't on their work calendar yet.
 */
export function ScheduleCard({
  events,
  blocks,
  imports,
  adults,
  kids,
  tz,
  nowMs,
}: {
  events: FamilyEvent[];
  blocks: Block[];
  imports: Import[];
  adults: Adult[];
  kids: Array<{ id: string; name: string }>;
  tz: string;
  nowMs: number;
}) {
  const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(nowMs));
  const kidName = (id: string | null) => kids.find((k) => k.id === id)?.name;
  const items: Item[] = [
    ...events
      .filter((e) => e.status !== "cancelled" && eventEnd(e) > nowMs)
      .map((e) => {
        const flags = adults
          .map((a) => ({ a, st: workStatus(e, a.id, blocks, imports) }))
          .filter((x) => x.st === "clash" || x.st === "open")
          .map((x) => (x.st === "clash" ? `${x.a.name} has a meeting then` : `not on ${x.a.name}'s work calendar`));
        return {
          key: `e-${e.id}`,
          at: Date.parse(e.starts_at),
          end: eventEnd(e),
          label: `${kidName(e.kid_id) ? `${kidName(e.kid_id)} · ` : ""}${e.title}`,
          tone: "family" as const,
          flag: flags[0],
          href: `/plan/${e.id}`,
        };
      }),
    ...blocks
      .filter((b) => b.source === "google" && !b.all_day && Date.parse(b.ends_at) > nowMs)
      .map((b) => ({ key: `b-${b.id}`, at: Date.parse(b.starts_at), end: Date.parse(b.ends_at), label: b.label ?? "Busy", tone: "google" as const })),
  ]
    .sort((a, b) => a.at - b.at)
    .slice(0, 4);
  const flagged = items.filter((i) => i.flag).length;

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-3" data-testid="home-schedule">
      <Link href="/calendar" className="mb-1.5 flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-medium text-sky-600">
          <CalendarDays className="h-4 w-4" aria-hidden /> Schedule
        </span>
        <span className="text-xs text-stone-500">{flagged ? `${flagged} to check` : "week →"}</span>
      </Link>
      {items.length === 0 ? (
        <Link href="/calendar" className="block text-xs text-stone-500">
          Nothing coming up on the calendars
        </Link>
      ) : (
        <ul className="space-y-1">
          {items.map((i) => (
            <li key={i.key}>
              <Link href={i.href ?? "/calendar"} className={`block border-l-2 pl-2 ${i.tone === "family" ? "border-amber-600" : "border-sky-600"}`}>
                <span className="block truncate text-xs text-stone-800">
                  <span className="tabular-nums text-stone-500">
                    {dayName(i.at, tz, todayKey)} {time(i.at, tz)}
                  </span>{" "}
                  {i.label}
                </span>
                {i.flag && (
                  <span className="flex items-center gap-1 text-[11px] font-medium text-amber-700">
                    <TriangleAlert className="h-3 w-3" aria-hidden /> {i.flag}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
