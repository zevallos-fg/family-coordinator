import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { lookupFamily } from "@/lib/auth/current-family";
import { captureIntent } from "@/lib/capture/intent";

/**
 * The phone's Share sheet → Family (Android; the manifest's share_target).
 * Whatever was shared lands in the notes inbox; a link or a question goes to
 * Claude's queue, and the answer appears on that note.
 */
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const parts = [p.get("title"), p.get("text"), p.get("url")].map((x) => (x ?? "").trim()).filter(Boolean);
  // Apps often repeat the link in both text and url.
  const text = [...new Set(parts)].join("\n").slice(0, 4000);
  const back = (q: string) => NextResponse.redirect(new URL(`/capture?${q}`, request.url), 303);
  if (!text) return back("shared=empty");

  const who = await lookupFamily();
  if (!who.ok) {
    if (who.reason === "unauthenticated") return NextResponse.redirect(new URL("/login", request.url), 303);
    return back("shared=failed");
  }
  const supabase = await createClient();
  const { error } = await supabase.from("captures").insert({
    family_id: who.familyId,
    text,
    created_by_user_id: who.userId,
    ...captureIntent(text),
  });
  return back(error ? "shared=failed" : "shared=1");
}
