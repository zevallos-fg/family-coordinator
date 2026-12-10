import { describe, it, expect } from "vitest";
import {
  answerOf,
  buildCallPrompt,
  callSlug,
  daysSinceCall,
  sortAgentPages,
  wikiLinks,
  withAnswer,
  type WikiPage,
} from "./call";

const page = (over: Partial<WikiPage> & { slug: string }): WikiPage => ({
  title: over.slug,
  kind: "topic",
  status: "active",
  body: "",
  version: 1,
  created_at: "2026-12-10T12:00:00Z",
  links: [],
  ...over,
});

describe("sortAgentPages", () => {
  it("splits open questions, answers since the last call, calls and goals", () => {
    const r = sortAgentPages([
      page({ slug: "q-card-priority", created_at: "2026-12-10T10:00:00Z" }),
      page({ slug: "q-old", status: "retired", created_at: "2026-12-01T10:00:00Z" }),
      page({ slug: "q-new", status: "retired", created_at: "2026-12-09T10:00:00Z" }),
      page({ slug: "money-call-2026-12-07", created_at: "2026-12-07T23:00:00Z" }),
      page({ slug: "money-call-2026-11-30", created_at: "2026-11-30T23:00:00Z" }),
      page({ slug: "goal-debt-free", kind: "goal" }),
      page({ slug: "habit-amazon-returns", kind: "habit" }),
    ]);
    expect(r.open.map((p) => p.slug)).toEqual(["q-card-priority"]);
    expect(r.answeredSinceCall.map((p) => p.slug)).toEqual(["q-new"]);
    expect(r.calls.map((p) => p.slug)).toEqual(["money-call-2026-12-07", "money-call-2026-11-30"]);
    expect(r.goals.map((p) => p.slug)).toEqual(["goal-debt-free"]);
  });

  it("counts every answer when there has been no call", () => {
    const r = sortAgentPages([page({ slug: "q-a", status: "retired" })]);
    expect(r.answeredSinceCall).toHaveLength(1);
    expect(daysSinceCall(r.calls, "2026-12-10")).toBeNull();
  });
});

describe("answers and links", () => {
  it("appends an answer and reads it back", () => {
    const body = withAnswer("Coterie, Colored Organics…", "Coterie is Evaluna's", "in the app", "2026-12-10");
    expect(body).toBe("Coterie, Colored Organics…\n\n**Answer** (in the app, Dec 10, 2026): Coterie is Evaluna's");
    expect(answerOf(body)).toBe("Coterie is Evaluna's");
    expect(answerOf("no answer here")).toBeNull();
  });

  it("collects [[slug]] links once each", () => {
    expect(wikiLinks("see [[goal-debt-free]] and [[q-a]] and [[goal-debt-free]] [[Bad Slug]]")).toEqual(["goal-debt-free", "q-a"]);
  });

  it("names a call by its day and counts days since", () => {
    expect(callSlug("2026-12-14")).toBe("money-call-2026-12-14");
    expect(daysSinceCall([page({ slug: "money-call-2026-12-07" })], "2026-12-14")).toBe(7);
  });
});

describe("buildCallPrompt", () => {
  const pages = sortAgentPages([
    page({ slug: "q-card-priority", title: "Which card do we pay down first?", body: "20 cards." }),
    page({ slug: "q-kids", title: "Which brands are Evaluna's?", status: "retired", body: withAnswer("Coterie…", "Coterie", "in the app", "2026-12-10") }),
    page({ slug: "goal-debt-free", kind: "goal", title: "Get out of credit card debt", body: "Pay the cards to zero." }),
  ]);

  it("carries the numbers, questions, answers and the save steps", () => {
    const p = buildCallPrompt(
      {
        today: "2026-12-14",
        spentCents: 1_000_000,
        limitCents: 1_800_000,
        over: [{ label: "Kids", spent_cents: 262_800, limit_cents: 249_600 }],
        cards: { balanceCents: 8_012_900, limitCents: 16_153_000 },
        returnsDue: 2,
      },
      pages
    );
    expect(p).toContain("$10,000 of a $18,000 budget");
    expect(p).toContain("Kids $2,628 of $2,496");
    expect(p).toContain("$80,129 owed on $161,530 of limits (49.6%)");
    expect(p).toContain("Amazon returns closing in the next 7 days: 2");
    expect(p).toContain("1. Which card do we pay down first? (slug q-card-priority)");
    expect(p).toContain("- Which brands are Evaluna's? (slug q-kids): Coterie");
    expect(p).toContain("Get out of credit card debt [[goal-debt-free]]");
    expect(p).toContain('wiki_write slug "money-call-2026-12-14"');
    expect(p).toContain("This is our first saved call.");
  });

  it("says plainly when nothing is over and no card balances are logged", () => {
    const p = buildCallPrompt({ today: "2026-12-14", spentCents: 0, limitCents: null, over: [], cards: null, returnsDue: 0 }, sortAgentPages([]));
    expect(p).toContain("no total budget set");
    expect(p).toContain("No category is over its limit.");
    expect(p).not.toContain("Credit cards:");
    expect(p).toContain("None written down yet.");
  });
});
