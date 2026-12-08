"use client";

import { createClient } from "@/lib/supabase/client";

/**
 * fn_family_brief is the heaviest call on Home (~40 ms in the database, plus
 * a round trip from the phone), and two cards ask for it on the same render.
 * Share one request: callers within a few seconds get the same promise.
 */
const SHARE_MS = 5_000;
const inflight = new Map<string, { at: number; p: Promise<{ data: unknown; error: unknown }> }>();

export function familyBrief(familyId: string): Promise<{ data: unknown; error: unknown }> {
  const hit = inflight.get(familyId);
  if (hit && Date.now() - hit.at < SHARE_MS) return hit.p;
  const p = (async () => {
    const { data, error } = await createClient().rpc("fn_family_brief", { p_family_id: familyId });
    return { data, error };
  })();
  inflight.set(familyId, { at: Date.now(), p });
  return p;
}
