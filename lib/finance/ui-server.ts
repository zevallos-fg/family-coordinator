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

/**
 * Every row of a query, read 1,000 at a time. The API returns at most 1,000
 * rows per request (supabase/config.toml max_rows), so a bare .limit(5000)
 * silently stops at 1,000; without an order it is an arbitrary 1,000. The
 * query must carry its own stable order.
 */
export async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>,
  max = 20000
): Promise<{ data: T[]; error: { message: string; code?: string } | null }> {
  const out: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) return { data: out, error };
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return { data: out, error: null };
}
