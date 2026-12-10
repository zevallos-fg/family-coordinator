import Link from "next/link";
import { requireFamily } from "@/lib/auth/current-family";
import { financeClient } from "@/lib/finance/ui-server";
import { localDate } from "@/lib/finance/ui";
import { TransactionSearch, type SearchTxn } from "@/components/finance/TransactionSearch";

export const dynamic = "force-dynamic";

const LIMIT = 200;

/**
 * /finance/search — find transactions by merchant or description text, then
 * re-file or ignore several at once. Reads go through the member's own client,
 * so RLS scopes them to this family.
 */
export default async function FinanceSearchPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { familyId } = await requireFamily();
  const supabase = await financeClient();
  const sp = await searchParams;
  // Commas, parentheses and quotes would break the or() filter syntax.
  const q = (typeof sp.q === "string" ? sp.q : "").replace(/[,()"]/g, " ").trim().slice(0, 60);

  const groupsRes = await supabase
    .from("fin_groups")
    .select("key, label, sort")
    .eq("family_id", familyId)
    .order("sort", { ascending: true });

  let txns: SearchTxn[] = [];
  let error: string | null = null;
  if (q) {
    // % and _ are wildcards in ilike; a search for them means the characters.
    const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const res = await supabase
      .from("fin_transactions")
      .select("id, posted_on, amount_cents, description, counterparty, status, group_key")
      .eq("family_id", familyId)
      .or(`description.ilike.${pattern},counterparty.ilike.${pattern}`)
      .order("posted_on", { ascending: false })
      .limit(LIMIT);
    if (res.error) error = `Couldn't search. Reload to try again. (${res.error.message})`;
    txns = (res.data ?? []) as SearchTxn[];
  }

  return (
    <div className="mx-auto max-w-md space-y-4 pb-4">
      <header className="flex items-center justify-between">
        <h1 className="text-lg font-medium text-stone-800">Search transactions</h1>
        <Link href="/finance" className="text-xs text-stone-500 active:text-stone-700">
          Back to Money
        </Link>
      </header>
      <form action="/finance/search" className="flex gap-2">
        <input
          name="q"
          defaultValue={q}
          placeholder="Merchant or description"
          className="w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-sm text-stone-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
          autoFocus={!q}
        />
        <button type="submit" className="rounded-full bg-amber-700 px-4 text-xs font-medium text-white active:bg-amber-600">
          Search
        </button>
      </form>
      {error ? (
        <p className="text-sm text-stone-500">{error}</p>
      ) : q ? (
        <TransactionSearch
          key={q}
          txns={txns}
          capped={txns.length === LIMIT}
          groups={(groupsRes.data ?? []).map((g) => ({ key: g.key, label: g.label }))}
          today={localDate(new Date())}
        />
      ) : (
        <p className="text-sm text-stone-500">Search a merchant, like &ldquo;Costco&rdquo; or &ldquo;Zelle&rdquo;.</p>
      )}
    </div>
  );
}
