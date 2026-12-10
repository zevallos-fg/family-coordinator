/**
 * The money agent's to-do list and the weekly money call.
 *
 * Both live in the family wiki (memory_pages), so they join the same memory
 * graph as goals and habits:
 *   - a question waiting for Fernando and Yenny is an active page whose slug
 *     starts "q-"; answering it writes a new version with status "retired"
 *     and the answer appended, so the question and its answer stay on record;
 *   - each weekly call is a page "money-call-YYYY-MM-DD" holding the notes.
 */

export const QUESTION_PREFIX = "q-";
export const CALL_PREFIX = "money-call-";

export type WikiPage = {
  slug: string;
  title: string;
  kind: string;
  status: string;
  body: string;
  version: number;
  created_at: string;
  links: string[];
};

export type AgentPages = {
  /** Questions still waiting, oldest first. */
  open: WikiPage[];
  /** Questions answered since the last saved call (all of them if no call yet), oldest first. */
  answeredSinceCall: WikiPage[];
  /** Saved calls, newest first. */
  calls: WikiPage[];
  /** Active goal pages. */
  goals: WikiPage[];
};

const byCreated = (a: WikiPage, b: WikiPage) => a.created_at.localeCompare(b.created_at);

export function sortAgentPages(pages: WikiPage[]): AgentPages {
  const calls = pages
    .filter((p) => p.slug.startsWith(CALL_PREFIX) && p.status === "active")
    .sort((a, b) => b.slug.localeCompare(a.slug) || b.created_at.localeCompare(a.created_at));
  const lastCallAt = calls[0]?.created_at ?? "";
  const questions = pages.filter((p) => p.slug.startsWith(QUESTION_PREFIX));
  return {
    open: questions.filter((p) => p.status === "active").sort(byCreated),
    answeredSinceCall: questions.filter((p) => p.status === "retired" && p.created_at > lastCallAt).sort(byCreated),
    calls,
    goals: pages.filter((p) => p.kind === "goal" && p.status === "active").sort(byCreated),
  };
}

/** "money-call-2026-12-14" for a call held on that day. */
export function callSlug(today: string): string {
  return `${CALL_PREFIX}${today}`;
}

/** "Dec 14, 2026". */
export function longDate(isoDate: string): string {
  return new Date(`${isoDate}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The date in a call slug, or null. */
export function callDate(slug: string): string | null {
  const m = /^money-call-(\d{4}-\d{2}-\d{2})$/.exec(slug);
  return m ? m[1] : null;
}

/** Whole days from the last call to today; null when there has been none. */
export function daysSinceCall(calls: WikiPage[], today: string): number | null {
  const d = calls[0] ? callDate(calls[0].slug) : null;
  if (!d) return null;
  return Math.round((Date.parse(today) - Date.parse(d)) / 86_400_000);
}

/** The question's body with the answer added, as written to the retired version. */
export function withAnswer(body: string, answer: string, where: string, today: string): string {
  const head = body.trim();
  return `${head}${head ? "\n\n" : ""}**Answer** (${where}, ${longDate(today)}): ${answer.trim()}`;
}

/** The answer text from a retired question's body, if it has one. */
export function answerOf(body: string): string | null {
  const i = body.lastIndexOf("**Answer**");
  if (i < 0) return null;
  return body.slice(i).replace(/^\*\*Answer\*\*\s*\([^)]*\):\s*/, "").trim() || null;
}

/** [[slug]] links in a body, de-duplicated, for the wiki's links column. */
export function wikiLinks(body: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(/\[\[([a-z0-9][a-z0-9-]{0,79})\]\]/g)) out.add(m[1]);
  return [...out];
}

function firstLines(body: string, max: number): string {
  const text = body.replace(/\s+\n/g, "\n").trim();
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`;
}

export type CallFacts = {
  today: string;
  spentCents: number;
  limitCents: number | null;
  /** Categories over their limit this month. */
  over: Array<{ label: string; spent_cents: number; limit_cents: number }>;
  /** Card balances and limits from the latest logged balances; null when none. */
  cards: { balanceCents: number; limitCents: number } | null;
  /** Upcoming return deadlines in the next 7 days. */
  returnsDue: number;
};

const usd = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);

/**
 * The prompt Fernando pastes into a Claude voice chat to run the weekly call.
 * Everything Claude needs is in it, so the call works even if the connector
 * isn't reachable from that chat; the connector, when it is, saves the notes.
 */
export function buildCallPrompt(facts: CallFacts, pages: AgentPages): string {
  const { today } = facts;
  const label = longDate(today);
  const slug = callSlug(today);
  const last = pages.calls[0] ?? null;
  const lastDate = last ? callDate(last.slug) : null;

  const numbers: string[] = [];
  numbers.push(
    facts.limitCents === null
      ? `- Spending this month so far: ${usd(facts.spentCents)} (no total budget set).`
      : `- Spending this month so far: ${usd(facts.spentCents)} of a ${usd(facts.limitCents)} budget.`
  );
  numbers.push(
    facts.over.length === 0
      ? "- No category is over its limit."
      : `- Over limit: ${facts.over.map((o) => `${o.label} ${usd(o.spent_cents)} of ${usd(o.limit_cents)}`).join("; ")}.`
  );
  if (facts.cards) {
    const pct = facts.cards.limitCents > 0 ? Math.round((facts.cards.balanceCents / facts.cards.limitCents) * 1000) / 10 : null;
    numbers.push(
      `- Credit cards: ${usd(facts.cards.balanceCents)} owed${pct === null ? "" : ` on ${usd(facts.cards.limitCents)} of limits (${pct}%)`}, from the latest logged balances.`
    );
  }
  if (facts.returnsDue > 0) numbers.push(`- Amazon returns closing in the next 7 days: ${facts.returnsDue}.`);

  const goals = pages.goals.length
    ? pages.goals.map((g) => `- ${g.title} [[${g.slug}]]: ${firstLines(g.body, 240).replace(/\n+/g, " ")}`).join("\n")
    : "- None written down yet. Ask us for one.";

  const open = pages.open.length
    ? pages.open.map((q, i) => `${i + 1}. ${q.title} (slug ${q.slug})\n   Context: ${firstLines(q.body, 400).replace(/\n+/g, " ")}`).join("\n")
    : "None waiting.";

  const answered = pages.answeredSinceCall.length
    ? pages.answeredSinceCall.map((q) => `- ${q.title} (slug ${q.slug}): ${answerOf(q.body) ?? "(answer not found)"}`).join("\n")
    : "None.";

  const lastBlock = last
    ? `LAST CALL (${lastDate ? longDate(lastDate) : last.title})\n${firstLines(last.body, 1200)}`
    : "LAST CALL\nThis is our first saved call.";

  return `You're running our weekly money call. Fernando and Yenny are both here, talking to you by voice. Keep each turn short, ask one question at a time, and say whose turn it is. Aim for about 20 minutes. Be plain and direct, stay neutral between us, and don't lecture. Our goal is getting out of credit card debt. You're not our financial advisor; give us the facts and let us decide.

If the Family Co AI connector is available in this chat, first call wiki_index, then wiki_read our goal pages and the last money-call page, and use them over the summary below. If it isn't available, use what's below and tell us once that you can't save at the end.

WHERE WE ARE (${label})
${numbers.join("\n")}

GOALS ON FILE
${goals}

${lastBlock}

QUESTIONS WAITING FOR US (the money agent's to-do list)
${open}

ANSWERED IN THE APP SINCE THE LAST CALL (confirm each one, then act on it)
${answered}

AGENDA
1. Last call's commitments: for each, done, not done, or dropped? No judgment, just the status.
2. The numbers above in two or three sentences. Ask what surprised us.
3. The waiting questions, one at a time. "Skip" is a fine answer; move on.
4. Goals: is the debt goal still right, and which card are we paying first? Change them only if we both agree.
5. Close with this week's commitments. Each gets an owner (Fernando, Yenny or both) and a day.

WHEN WE SAY WE'RE DONE, SAVE THE CALL with the Family Co AI connector:
a. wiki_write slug "${slug}", kind "topic", title "Money call: ${label}". Body in Markdown with these sections: Who was on; Numbers we looked at; Decisions; Commitments (owner, by when); Answers to questions; Goal changes; Still open. Link [[goal-debt-free]] and every page you touched with [[slug]].
b. Each question we answered: wiki_write its slug with the same title and kind, status "retired", and the body ending "**Answer** (weekly call, ${label}): <our answer>".
c. Each commitment: remember_decision with the owner in the text and a due date.
d. Each goal we changed: wiki_write that goal page with the new wording and a change note.
e. If an answer means moving transactions or teaching the app a merchant (for example a brand that's Evaluna's), do it with find_transactions, file_transactions and add_money_rule, then tell us what moved.
f. Anything we couldn't settle that you need from us: wiki_write a new page with slug "q-<short-name>", kind "topic", the question as the title and the context in the body. It shows up in the app's "Questions for you".
Only say it's saved when the tool returned success. If you couldn't save, finish by writing the notes from (a) as plain text in this chat so we can paste them into the app's "Save call notes" box.`;
}
