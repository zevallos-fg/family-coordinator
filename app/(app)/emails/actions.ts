"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { familyForAction } from "@/lib/auth/current-family";

/**
 * A person's explicit yes to one email, exactly as they saw it. The database
 * function refuses Claude's connector and refuses a draft that changed since
 * `seenUpdatedAt`, so what gets sent is what was read.
 */
export async function approveEmail(id: string, seenUpdatedAt: string) {
  const who = await familyForAction();
  if (!who.ok) return { ok: false as const, error: who.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("fn_approve_email_draft", { p_id: id, p_seen_updated_at: seenUpdatedAt });
  if (error) {
    return {
      ok: false as const,
      error: error.code === "P0E06" ? "That draft changed or was already handled. Reload to see it." : "That didn't go through. Nothing was approved.",
    };
  }
  revalidatePath("/home");
  return { ok: true as const };
}

export async function discardEmail(id: string) {
  const who = await familyForAction();
  if (!who.ok) return { ok: false as const, error: who.error };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("email_drafts")
    .update({ status: "discarded" })
    .eq("id", id)
    .eq("family_id", who.context.familyId)
    .in("status", ["draft", "approved"])
    .select("id");
  if (error || !data?.length) return { ok: false as const, error: "That didn't go through." };
  revalidatePath("/home");
  return { ok: true as const };
}
