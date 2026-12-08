/**
 * The family calendar: kids' and family events next to each parent's outside
 * calendars, and whether each family event is already held on a parent's work
 * calendar.
 *
 * Sources:
 *   family_events      booked in the app (checkups, school, activities)
 *   schedule_blocks    work_photo  busy-only times read from a work-calendar photo
 *                      google      events Claude synced from their Google calendars
 *                      manual      typed in
 *   schedule_imports   which days each import actually covered, so "not on the
 *                      work calendar" is only said for days that were read
 *
 * Pure: shared by the app and the Claude connector.
 */

export type FamilyEvent = {
  id: string;
  title: string;
  kind: string;
  starts_at: string;
  ends_at: string | null;
  kid_id: string | null;
  location: string | null;
  status?: string;
};

export type Block = {
  id: string;
  person_user_id: string | null;
  source: "work_photo" | "google" | "manual" | string;
  kind: "busy" | "family_hold" | "event" | string;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  label: string | null;
  calendar: string | null;
};

export type Import = { person_user_id: string | null; source: string; range_from: string; range_to: string };

export class ScheduleError extends Error {}

/** A family event with no end runs an hour. */
export const DEFAULT_EVENT_MINUTES = 60;
export function eventEnd(e: Pick<FamilyEvent, "starts_at" | "ends_at">): number {
  return e.ends_at ? Date.parse(e.ends_at) : Date.parse(e.starts_at) + DEFAULT_EVENT_MINUTES * 60_000;
}

const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) => aStart < bEnd && bStart < aEnd;

/**
 * Is this family event on a parent's work calendar?
 *   held     a block the photo read as time held for family overlaps it
 *   clash    only ordinary meetings overlap it
 *   open     the day was read and nothing overlaps: add it to the work calendar
 *   unknown  that day of their work calendar hasn't been read
 */
export type WorkStatus = "held" | "clash" | "open" | "unknown";

export function workStatus(event: Pick<FamilyEvent, "starts_at" | "ends_at">, person: string, blocks: Block[], imports: Import[]): WorkStatus {
  const s = Date.parse(event.starts_at);
  const e = eventEnd(event);
  const covered = imports.some(
    (i) => i.source === "work_photo" && i.person_user_id === person && Date.parse(i.range_from) <= s && Date.parse(i.range_to) >= e
  );
  const mine = blocks.filter(
    (b) => b.source === "work_photo" && b.person_user_id === person && overlaps(s, e, Date.parse(b.starts_at), Date.parse(b.ends_at))
  );
  if (mine.some((b) => b.kind === "family_hold")) return "held";
  if (mine.length) return "clash";
  return covered ? "open" : "unknown";
}

export type DayItem =
  | { type: "event"; at: number; end: number; event: FamilyEvent }
  | { type: "block"; at: number; end: number; block: Block };

/** Everything on one local day, in time order (all-day first). */
export function dayItems(dayStart: number, dayEnd: number, events: FamilyEvent[], blocks: Block[]): DayItem[] {
  const items: DayItem[] = [];
  for (const ev of events) {
    const at = Date.parse(ev.starts_at);
    if (ev.status === "cancelled") continue;
    if (at >= dayStart && at < dayEnd) items.push({ type: "event", at, end: eventEnd(ev), event: ev });
  }
  for (const b of blocks) {
    const at = Date.parse(b.starts_at);
    const end = Date.parse(b.ends_at);
    if (overlaps(at, end, dayStart, dayEnd)) items.push({ type: "block", at: b.all_day ? dayStart - 1 : Math.max(at, dayStart), end, block: b });
  }
  return items.sort((a, b) => a.at - b.at);
}

// ── Reading a work-calendar photo ────────────────────────────────────────────

export type ReadBlock = { date: string; start: string; end: string; kind: "busy" | "family_hold"; all_day?: boolean };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Turn what the photo reader returned into blocks with real instants, in the
 * family's zone. Refuses anything malformed rather than guessing a time.
 */
export function blocksFromRead(read: ReadBlock[], toInstant: (date: string, hm: string) => number): Array<{ starts_at: string; ends_at: string; kind: string; all_day: boolean }> {
  return read.map((b, i) => {
    if (!DATE.test(b.date)) throw new ScheduleError(`block ${i + 1}: date "${b.date}" isn't YYYY-MM-DD`);
    if (b.all_day) {
      const s = toInstant(b.date, "00:00");
      return { starts_at: new Date(s).toISOString(), ends_at: new Date(s + 86_400_000).toISOString(), kind: b.kind, all_day: true };
    }
    if (!HM.test(b.start) || !HM.test(b.end)) throw new ScheduleError(`block ${i + 1}: times must be HH:MM`);
    const s = toInstant(b.date, b.start);
    const e = toInstant(b.date, b.end);
    if (e <= s) throw new ScheduleError(`block ${i + 1}: ends before it starts (${b.start}–${b.end})`);
    if (b.kind !== "busy" && b.kind !== "family_hold") throw new ScheduleError(`block ${i + 1}: kind must be busy or family_hold`);
    return { starts_at: new Date(s).toISOString(), ends_at: new Date(e).toISOString(), kind: b.kind, all_day: false };
  });
}

// ── .ics for the work calendar ───────────────────────────────────────────────

const icsDate = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/**
 * One event as an .ics file Outlook or Google opens as "add to calendar".
 * The title is the family's own wording; nothing from a work calendar goes in.
 */
export function eventIcs(e: Pick<FamilyEvent, "id" | "title" | "starts_at" | "ends_at" | "location">, nowMs: number, who?: string | null): string {
  const title = who ? `${e.title} (${who})` : e.title;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Family Coordinator//Family calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${e.id}@family-coordinator`,
    `DTSTAMP:${icsDate(nowMs)}`,
    `DTSTART:${icsDate(Date.parse(e.starts_at))}`,
    `DTEND:${icsDate(eventEnd(e))}`,
    `SUMMARY:${icsText(title)}`,
    ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
    "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

// ── Local times in the family's zone ─────────────────────────────────────────

function offsetMs(ms: number, timeZone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value])
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}

/** "2026-12-08" + "14:00" in America/New_York → epoch ms, DST-safe. */
export function zonedInstant(date: string, hm: string, timeZone: string): number {
  if (!DATE.test(date)) throw new ScheduleError(`date "${date}" isn't YYYY-MM-DD`);
  if (!HM.test(hm)) throw new ScheduleError(`time "${hm}" isn't HH:MM`);
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = hm.split(":").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const first = guess - offsetMs(guess, timeZone);
  return guess - offsetMs(first, timeZone);
}

/** The local date (YYYY-MM-DD) of an instant in a zone. */
export function zonedDate(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

/** Add days to a YYYY-MM-DD date. */
export function addDate(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
