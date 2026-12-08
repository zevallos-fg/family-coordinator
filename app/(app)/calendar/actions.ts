"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireFamily } from "@/lib/auth/current-family";
import { withSkillContext } from "@/lib/skill-action";
import * as reader from "@/skills/work-calendar-reader";
import { ScheduleError, addDate, blocksFromRead, zonedInstant } from "@/lib/calendar/schedule";
import { SYNC_REQUEST_TEXT } from "@/lib/calendar/sync-request";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export type ReadBlock = { starts_at: string; ends_at: string; kind: string; all_day: boolean };
export type ReadResult =
  | { ok: true; from: string; to: string; covered: string[]; blocks: ReadBlock[] }
  | { ok: false; error: string };

/**
 * Read a photo of one parent's work calendar into busy times. Nothing is
 * saved here: the page shows what was read, and Save stores it.
 */
export async function readWorkPhoto(formData: FormData): Promise<ReadResult> {
  const supabase = await createClient();
  const { familyId } = await requireFamily();
  const file = formData.get("image");
  const weekOf = String(formData.get("weekOf") ?? "");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Add a photo of the calendar." };
  if (!TYPES.includes(file.type as (typeof TYPES)[number])) return { ok: false, error: "Use a JPEG, PNG or WebP image." };
  if (file.size > MAX_IMAGE_BYTES) return { ok: false, error: "That image is over 4 MB. A screenshot works best." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekOf)) return { ok: false, error: "Pick the week the photo shows." };

  const [fam, kids, events] = await Promise.all([
    supabase.from("families").select("timezone").eq("id", familyId).maybeSingle(),
    supabase.from("kids").select("name").eq("family_id", familyId),
    supabase.from("family_events").select("title, starts_at").eq("family_id", familyId).gte("starts_at", `${weekOf}T00:00:00Z`).lt("starts_at", `${addDate(weekOf, 8)}T00:00:00Z`),
  ]);
  if (fam.error) return { ok: false, error: "Couldn't read the family's time zone. Nothing was read." };
  const tz = fam.data?.timezone ?? "America/New_York";

  const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
  const result = await withSkillContext(reader.run, {
    imageBase64: base64,
    imageMimeType: file.type as (typeof TYPES)[number],
    weekOf,
    familyTitles: (events.data ?? []).map((e) => e.title),
    kidNames: (kids.data ?? []).map((k) => k.name),
  });
  if (!result.ok || !result.data) return { ok: false, error: result.error?.message ?? "Couldn't read that photo." };

  let blocks: ReadBlock[];
  try {
    blocks = blocksFromRead(result.data.blocks, (d, hm) => zonedInstant(d, hm, tz));
  } catch (e) {
    return { ok: false, error: e instanceof ScheduleError ? `The photo read oddly: ${e.message}. Try a clearer screenshot.` : "Couldn't read that photo." };
  }
  // Every day with a block counts as read, plus the days the photo showed empty.
  const covered = [...new Set([...result.data.covered_dates, ...result.data.blocks.map((b) => b.date)])]
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  if (!covered.length) return { ok: false, error: "Couldn't tell which days the photo shows. Try a week view." };
  const from = new Date(zonedInstant(covered[0], "00:00", tz)).toISOString();
  const to = new Date(zonedInstant(addDate(covered[covered.length - 1], 1), "00:00", tz)).toISOString();
  return { ok: true, from, to, covered, blocks };
}

/** Store what was read for that person, replacing what an earlier photo said about the same days. */
export async function saveWorkBlocks(input: { personId: string; from: string; to: string; blocks: ReadBlock[] }) {
  const supabase = await createClient();
  const { familyId } = await requireFamily();
  const { data: member, error: memberError } = await supabase
    .from("family_members")
    .select("user_id")
    .eq("family_id", familyId)
    .eq("user_id", input.personId)
    .maybeSingle();
  if (memberError || !member) return { ok: false as const, error: "That person isn't in this family." };
  const { data, error } = await supabase.rpc("fn_replace_schedule_blocks", {
    p_family_id: familyId,
    p_person: input.personId,
    p_source: "work_photo",
    p_from: input.from,
    p_to: input.to,
    p_blocks: input.blocks.map((b) => ({ starts_at: b.starts_at, ends_at: b.ends_at, kind: b.kind, all_day: b.all_day })),
  });
  if (error) return { ok: false as const, error: "That didn't save. Nothing was changed." };
  revalidatePath("/calendar");
  revalidatePath("/home");
  return { ok: true as const, saved: data ?? 0 };
}

/**
 * "Sync now": the app can't read Google Calendar itself, so it queues a request
 * in the Capture inbox. Claude's scheduled run picks it up (it runs every two
 * hours, 7 am–11 pm), syncs both calendars and answers in Capture. One open
 * request at a time: a second tap returns the one already waiting.
 */
export async function requestCalendarSync(): Promise<{ ok: true; requestedAt: string } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { userId, familyId } = await requireFamily();
  const open = await supabase
    .from("captures")
    .select("created_at")
    .eq("family_id", familyId)
    .eq("text", SYNC_REQUEST_TEXT)
    .in("status", ["new", "working"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (open.error) return { ok: false, error: "That didn't go through. Try again." };
  if (open.data) return { ok: true, requestedAt: open.data.created_at };
  const { data, error } = await supabase
    .from("captures")
    .insert({ family_id: familyId, text: SYNC_REQUEST_TEXT, kind: "question", created_by_user_id: userId })
    .select("created_at")
    .single();
  if (error || !data) return { ok: false, error: "That didn't go through. Try again." };
  revalidatePath("/calendar");
  return { ok: true, requestedAt: data.created_at };
}
