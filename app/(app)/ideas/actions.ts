"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { familyForAction } from "@/lib/auth/current-family";

const STATUSES = ["saved", "planned", "done", "dropped"] as const;

export async function setIdeaStatus(id: string, status: string) {
  if (!STATUSES.includes(status as (typeof STATUSES)[number])) return { ok: false as const, error: "Unknown status." };
  const who = await familyForAction();
  if (!who.ok) return { ok: false as const, error: who.error };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ideas")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("family_id", who.context.familyId)
    .select("id");
  if (error || !data?.length) return { ok: false as const, error: "That didn't save." };
  revalidatePath("/ideas");
  return { ok: true as const };
}
