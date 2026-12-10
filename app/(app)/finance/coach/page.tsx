import { MoneyHeader } from "@/components/finance/MoneyTabs";
import { MoneyCoach } from "@/components/finance/MoneyCoach";
import { daysSinceCall } from "@/lib/finance/call";
import { loadMoney, readError } from "../data";
import { NotSetUp, PAGE } from "../shell";

export const dynamic = "force-dynamic";

/** /finance/coach — the weekly money call and the questions only you two can answer. */
export default async function CoachPage() {
  const d = await loadMoney(Promise.resolve({}));
  if (d.notSetUp) return <NotSetUp />;

  return (
    <div className={PAGE}>
      <MoneyHeader title="Money coach" blurb="Your weekly call with Claude, past calls, and the questions waiting on you." />
      {d.wikiRes.error ? (
        <p className="px-1 text-sm text-stone-500">{readError("the money coach", d.wikiRes.error)}</p>
      ) : (
        <MoneyCoach
          mode="page"
          questions={d.agent.open.map((q) => ({ slug: q.slug, title: q.title, body: q.body }))}
          prompt={d.callPrompt}
          calls={d.agent.calls.slice(0, 20).map((c) => ({ slug: c.slug, title: c.title, body: c.body }))}
          daysSince={daysSinceCall(d.agent.calls, d.today)}
        />
      )}
    </div>
  );
}
