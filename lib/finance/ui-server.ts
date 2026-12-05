import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { FinanceDatabase } from "@/lib/supabase/database.types";

/**
 * The same authenticated server client every page uses (cookies, RLS as the
 * signed-in member), typed with the finance tables until the generated types
 * carry them. Only the type changes; nothing here bypasses RLS.
 */
export async function financeClient(): Promise<SupabaseClient<FinanceDatabase>> {
  const client = await createClient();
  return client as unknown as SupabaseClient<FinanceDatabase>;
}
