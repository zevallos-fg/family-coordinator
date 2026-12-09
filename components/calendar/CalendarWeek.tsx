"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck, CalendarPlus, ChevronLeft, ChevronRight, ImageUp, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { readWorkPhoto, requestCalendarSync, saveWorkBlocks, type ReadBlock } from "@/app/(app)/calendar/actions";
import { shrinkImage } from "@/lib/image/shrink";
import { addDate, dayItems, eventEnd, workStatus, zonedDate, zonedInstant, type Block, type FamilyEvent, type Import } from "@/lib/calendar/schedule";

type Adult = { id: string; name: string };
type Kid = { id: string; name: string };

const fmtTime = (ms: number, timeZone: string) =>
  new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone }).replace(":00", "").toLowerCase();
const range = (a: number, b: number, tz: string) => `${fmtTime(a, tz)}–${fmtTime(b, tz)}`;

/** Merge overlapping or touching intervals so a day of meetings reads as a few spans. */
function merge(spans: Array<[number, number]>): Array<[number, number]> {
  const s = [...spans].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * The family's week. Kids' and family events in rose gold, Google calendar
 * events in blue, each parent's work time in lavender (busy only — no meeting
 * names). Each family event says whether it's already held on each parent's
 * work calendar, and offers a file to add it there.
 */
export function CalendarWeek({
  week,
  timeZone,
  adults,
  kids,
  events,
  blocks,
  imports,
  failed,
  syncRequestedAt,
}: {
  week: string;
  timeZone: string;
  adults: Adult[];
  kids: Kid[];
  events: FamilyEvent[];
  blocks: Block[];
  imports: Array<Import & { imported_at?: string }>;
  failed: boolean;
  syncRequestedAt: string | null;
}) {
  const [nowMs] = useState(() => Date.now());
  const today = zonedDate(nowMs, timeZone);
  const days = Array.from({ length: 7 }, (_, i) => addDate(week, i));
  const name = (id: string | null) => adults.find((a) => a.id === id)?.name ?? "";
  const kidName = (id: string | null) => kids.find((k) => k.id === id)?.name ?? null;
  const lastGoogle = imports.find((i) => i.source === "google")?.imported_at;
  const thisWeek = (() => {
    const d = new Date(zonedInstant(today, "12:00", timeZone));
    const dow = (d.getUTCDay() + 6) % 7;
    return addDate(today, -dow);
  })();

  return (
    <div className="mx-auto max-w-md space-y-4 pb-8" data-testid="family-calendar">
      <header className="space-y-2">
        <h1 className="text-lg font-medium text-stone-800">Family calendar</h1>
        <div className="flex items-center gap-1">
          <Link href={`/calendar?week=${addDate(week, -7)}`} aria-label="Earlier week" className="p-1.5 text-stone-500">
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Link>
          <p className="flex-1 text-center text-sm text-stone-700">
            {new Date(zonedInstant(week, "12:00", timeZone)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone })} –{" "}
            {new Date(zonedInstant(addDate(week, 6), "12:00", timeZone)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone })}
          </p>
          <Link href={`/calendar?week=${addDate(week, 7)}`} aria-label="Later week" className="p-1.5 text-stone-500">
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
          {week !== thisWeek && (
            <Link href={`/calendar?week=${thisWeek}`} className="rounded-full bg-white px-2.5 py-1 text-xs text-stone-600 ring-1 ring-stone-200">
              This week
            </Link>
          )}
        </div>
        <div className="flex flex-wrap gap-3 text-[11px] text-stone-600">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-600" aria-hidden /> Kids &amp; family
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-sky-600" aria-hidden /> Google calendars
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-violet-600" aria-hidden /> Work (busy only)
          </span>
        </div>
      </header>

      {failed && <p className="text-xs text-rose-700">Some of the week didn&apos;t load. Reload to try again.</p>}

      <ol className="space-y-2">
        {days.map((d) => {
          const start = zonedInstant(d, "00:00", timeZone);
          const end = zonedInstant(addDate(d, 1), "00:00", timeZone);
          const items = dayItems(start, end, events, blocks);
          const shown = items.filter((i) => i.type === "event" || i.block.source !== "work_photo");
          const work = adults
            .map((a) => {
              const mine = blocks.filter((b) => b.source === "work_photo" && b.person_user_id === a.id && Date.parse(b.starts_at) < end && Date.parse(b.ends_at) > start);
              const read = imports.some((i) => i.source === "work_photo" && i.person_user_id === a.id && Date.parse(i.range_from) <= start && Date.parse(i.range_to) >= end);
              return {
                adult: a,
                read,
                busy: merge(mine.filter((b) => b.kind === "busy").map((b) => [Date.parse(b.starts_at), Date.parse(b.ends_at)])),
                held: mine.filter((b) => b.kind === "family_hold").map((b) => [Date.parse(b.starts_at), Date.parse(b.ends_at)] as [number, number]),
              };
            })
            .filter((w) => w.read || w.busy.length || w.held.length);
          const isToday = d === today;
          return (
            <li key={d} className={`rounded-2xl bg-white px-3 py-2.5 ring-1 ${isToday ? "ring-2 ring-amber-600" : "ring-stone-200"}`} data-testid={`cal-day-${d}`}>
              <p className="text-xs font-medium text-stone-800">
                {new Date(zonedInstant(d, "12:00", timeZone)).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone })}
                {isToday && <span className="ml-1.5 text-amber-700">today</span>}
              </p>
              {shown.length === 0 && work.length === 0 && <p className="mt-1 text-[11px] text-stone-400">Nothing on the calendars.</p>}
              <ul className="mt-1.5 space-y-1.5">
                {shown.map((i) =>
                  i.type === "event" ? (
                    <li key={i.event.id} className="border-l-2 border-amber-600 pl-2" data-testid={`cal-event-${i.event.id}`}>
                      <Link href={`/plan/${i.event.id}`} className="block text-sm text-stone-800">
                        <span className="tabular-nums text-stone-500">{range(i.at, eventEnd(i.event), timeZone)}</span> {i.event.title}
                        {kidName(i.event.kid_id) && <span className="text-stone-500"> · {kidName(i.event.kid_id)}</span>}
                      </Link>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                        {adults.map((a) => {
                          const st = workStatus(i.event, a.id, blocks, imports);
                          if (st === "unknown") return null;
                          return st === "held" ? (
                            <span key={a.id} className="flex items-center gap-1 text-stone-600">
                              <CalendarCheck className="h-3 w-3 text-violet-600" aria-hidden /> On {a.name}&apos;s work calendar
                            </span>
                          ) : st === "clash" ? (
                            <span key={a.id} className="flex items-center gap-1 font-medium text-amber-700">
                              <TriangleAlert className="h-3 w-3" aria-hidden /> {a.name} has a meeting then
                            </span>
                          ) : (
                            <span key={a.id} className="text-stone-600">Not on {a.name}&apos;s work calendar</span>
                          );
                        })}
                        <a href={`/api/calendar/event/${i.event.id}`} className="flex items-center gap-1 text-violet-600" data-testid="cal-ics">
                          <CalendarPlus className="h-3 w-3" aria-hidden /> Add to work calendar
                        </a>
                      </div>
                    </li>
                  ) : (
                    <li key={i.block.id} className="border-l-2 border-sky-600 pl-2 text-sm text-stone-700">
                      <span className="tabular-nums text-stone-500">{i.block.all_day ? "All day" : range(Date.parse(i.block.starts_at), Date.parse(i.block.ends_at), timeZone)}</span>{" "}
                      {i.block.label ?? "Busy"}
                      {(i.block.calendar || i.block.person_user_id) && (
                        <span className="text-stone-500"> · {[i.block.calendar, name(i.block.person_user_id)].filter(Boolean).join(", ")}</span>
                      )}
                    </li>
                  )
                )}
                {work.map((w) => (
                  <li key={w.adult.id} className="border-l-2 border-violet-600 pl-2 text-[11px] text-stone-600" data-testid={`cal-work-${w.adult.id}`}>
                    <span className="text-stone-800">{w.adult.name}&apos;s work:</span>{" "}
                    {w.busy.length ? w.busy.map(([a, b]) => range(a, b, timeZone)).join(", ") : "nothing booked"}
                    {w.held.length > 0 && <span> · held for family {w.held.map(([a, b]) => range(a, b, timeZone)).join(", ")}</span>}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>

      <WorkPhotoImport adults={adults} week={week} timeZone={timeZone} />

      <GoogleSync lastGoogle={lastGoogle ?? null} requestedAt={syncRequestedAt} timeZone={timeZone} />
    </div>
  );
}

function WorkPhotoImport({ adults, week, timeZone }: { adults: Adult[]; week: string; timeZone: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<string | null>(adults[0]?.id ?? null);
  const [weekOf, setWeekOf] = useState(week);
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState<{ from: string; to: string; covered: string[]; blocks: ReadBlock[] } | null>(null);
  const [photo, setPhoto] = useState<{ name: string; url: string } | null>(null);

  function pickPhoto(file: File | null) {
    setPhoto((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return file ? { name: file.name, url: URL.createObjectURL(file) } : null;
    });
  }

  async function onRead(form: HTMLFormElement) {
    setBusy(true);
    try {
      const fd = new FormData(form);
      const file = fd.get("image");
      if (!(file instanceof File) || file.size === 0) throw new Error("Add a photo of the calendar.");
      fd.set("image", await shrinkImage(file));
      fd.set("weekOf", weekOf);
      const r = await readWorkPhoto(fd);
      if (!r.ok) toast.error(r.error);
      else setRead({ from: r.from, to: r.to, covered: r.covered, blocks: r.blocks });
    } catch (e) {
      // Never leave the button on "Reading…": a failed upload says so.
      toast.error(e instanceof Error && e.message && !e.message.includes("Server") ? e.message : "That didn't go through. Try again, or use a screenshot.");
    } finally {
      setBusy(false);
    }
  }

  async function onSave() {
    if (!read || !person) return;
    setBusy(true);
    const r = await saveWorkBlocks({ personId: person, from: read.from, to: read.to, blocks: read.blocks }).catch(() => ({
      ok: false as const,
      error: "That didn't save. Nothing was changed.",
    }));
    setBusy(false);
    if (!r.ok) {
      toast.error(r.error);
      return;
    }
    toast.success(`Saved ${r.saved} busy ${r.saved === 1 ? "time" : "times"}`);
    setRead(null);
    pickPhoto(null);
    setOpen(false);
    router.refresh();
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-violet-600 py-3 text-sm text-violet-600"
        data-testid="work-photo-open"
      >
        <ImageUp className="h-4 w-4" aria-hidden /> Read a work-calendar photo
      </button>
    );
  }

  return (
    <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-3.5" data-testid="work-photo">
      <p className="text-sm text-stone-800">Work-calendar photo</p>
      <p className="text-[11px] text-stone-500">
        Only busy times are kept — never meeting names. Time held for family (a block that says “Leo”, “personal”, “hold”…) is marked so.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {adults.map((a) => (
          <button
            key={a.id}
            type="button"
            onClick={() => setPerson(a.id)}
            aria-pressed={person === a.id}
            className={`rounded-full px-3 py-1.5 text-xs ${person === a.id ? "bg-violet-600 text-white" : "bg-stone-100 text-stone-700"}`}
          >
            {a.name}
          </button>
        ))}
      </div>
      {read === null ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void onRead(e.currentTarget);
          }}
        >
          <label className="block text-[11px] text-stone-500">
            Week it shows (any day in it)
            <input type="date" value={weekOf} onChange={(e) => setWeekOf(e.target.value)} className="mt-0.5 w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-800" />
          </label>
          {/* The whole tile is the file picker: a bare "Choose File" link was easy to miss on a phone. */}
          <label
            className={`flex min-h-24 cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed p-3 transition active:scale-[0.99] ${
              photo ? "border-violet-600 bg-violet-600/5" : "border-violet-400 hover:border-violet-600"
            }`}
            data-testid="work-photo-pick"
          >
            <input
              type="file"
              name="image"
              accept="image/*"
              className="sr-only"
              onChange={(e) => pickPhoto(e.target.files?.[0] ?? null)}
              data-testid="work-photo-file"
            />
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element -- a local blob preview, not a remote image
              <img src={photo.url} alt="" className="h-20 w-16 shrink-0 rounded-lg object-cover" />
            ) : (
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-violet-600 text-white">
                <ImageUp className="h-6 w-6" aria-hidden />
              </span>
            )}
            <span className="min-w-0">
              <span className="block text-sm text-stone-800">{photo ? "Photo added" : "Add a photo"}</span>
              <span className="block truncate text-xs text-stone-500">{photo ? "Tap to change it" : "Take one or pick a screenshot"}</span>
            </span>
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !person || !photo} className="flex-1 rounded-lg bg-violet-600 py-2.5 text-sm text-white disabled:opacity-50" data-testid="work-photo-read">
              {busy ? "Reading…" : "Read it"}
            </button>
            <button
              type="button"
              onClick={() => {
                pickPhoto(null);
                setOpen(false);
              }}
              className="px-3 text-sm text-stone-500"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-2" data-testid="work-photo-preview">
          <p className="text-xs text-stone-700">
            Read {read.covered.length} {read.covered.length === 1 ? "day" : "days"}, {read.blocks.length} busy {read.blocks.length === 1 ? "time" : "times"}. Check them before saving —
            saving replaces what an earlier photo said about these days.
          </p>
          <ul className="max-h-60 space-y-1 overflow-y-auto text-xs text-stone-700">
            {read.covered.map((d) => {
              const s = zonedInstant(d, "00:00", timeZone);
              const e = zonedInstant(addDate(d, 1), "00:00", timeZone);
              const bs = read.blocks.filter((b) => Date.parse(b.starts_at) >= s && Date.parse(b.starts_at) < e);
              return (
                <li key={d}>
                  <span className="text-stone-500">{new Date(zonedInstant(d, "12:00", timeZone)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone })}: </span>
                  {bs.length
                    ? bs
                        .map((b) => (b.all_day ? "all day" : range(Date.parse(b.starts_at), Date.parse(b.ends_at), timeZone)) + (b.kind === "family_hold" ? " (family)" : ""))
                        .join(", ")
                    : "free"}
                </li>
              );
            })}
          </ul>
          <div className="flex gap-2">
            <button type="button" onClick={() => void onSave()} disabled={busy} className="flex-1 rounded-lg bg-violet-600 py-2.5 text-sm text-white disabled:opacity-50" data-testid="work-photo-save">
              Save for {adults.find((a) => a.id === person)?.name ?? "them"}
            </button>
            <button
              type="button"
              onClick={() => {
                // The form remounts with an empty file input, so the old preview must go too.
                setRead(null);
                pickPhoto(null);
              }}
              className="px-3 text-sm text-stone-500"
            >
              Redo
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Google calendars arrive through Claude's scheduled run (every two hours, 7 am–11 pm).
 * "Sync now" queues a request that the next run handles first; the answer lands in Capture.
 */
function GoogleSync({ lastGoogle, requestedAt, timeZone }: { lastGoogle: string | null; requestedAt: string | null; timeZone: string }) {
  const [pending, setPending] = useState(requestedAt);
  const [busy, setBusy] = useState(false);
  const at = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone });

  async function onSync() {
    setBusy(true);
    const r = await requestCalendarSync().catch(() => ({ ok: false as const, error: "That didn't go through. Try again." }));
    setBusy(false);
    if (!r.ok) {
      toast.error(r.error);
      return;
    }
    setPending(r.requestedAt);
    toast.success("Sync requested. Claude's next run picks it up.");
  }

  return (
    <section className="space-y-2 rounded-2xl border border-stone-200 bg-white p-3.5" data-testid="google-sync">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-stone-800">Google calendars</p>
          <p className="text-[11px] text-stone-500">{lastGoogle ? `Last synced ${at(lastGoogle)}` : "Not synced yet"}</p>
        </div>
        <button
          type="button"
          onClick={() => void onSync()}
          disabled={busy || !!pending}
          className="flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2.5 text-sm text-white disabled:opacity-60"
          data-testid="google-sync-now"
        >
          <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} aria-hidden />
          {pending ? "Requested" : busy ? "Asking…" : "Sync now"}
        </button>
      </div>
      <p className="text-[11px] text-stone-500">
        {pending
          ? `Requested ${at(pending)}. Claude syncs it on its next run (every 2 hours, 7 am–11 pm) and answers in Capture.`
          : "Claude also syncs on its own every 2 hours, 7 am–11 pm."}
      </p>
    </section>
  );
}
