import { describe, expect, it } from "vitest";
import { HANDLERS, ToolError, cleanUrl, platformOf } from "./tools";
import type { UserClient } from "./supabase";

const KIDS = [{ id: "leo", name: "Leo", birth_date: "2023-02-09" }];

function fakeDb(selects: Record<string, unknown[]> = {}) {
  const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];
  const updates: Array<{ table: string; query: string; patch: Record<string, unknown> }> = [];
  const queries: string[] = [];
  const db = {
    async insert(table: string, row: Record<string, unknown>) {
      inserts.push({ table, row });
      return { id: `${table}-1` };
    },
    async select(table: string, query: string) {
      queries.push(`${table}?${query}`);
      if (table === "kids") return KIDS;
      return selects[table] ?? [];
    },
    async update(table: string, query: string, patch: Record<string, unknown>) {
      updates.push({ table, query, patch });
      return selects[`${table}:update`] ?? [{ id: "x", title: "t" }];
    },
  } as unknown as UserClient;
  return { db, inserts, updates, queries };
}

describe("cleanUrl", () => {
  it("drops tracking so the same reel shared twice is one source", () => {
    expect(cleanUrl("https://instagram.com/reel/DfpU3LeNFh_?hvrq=MTIy&igsh=abc")).toBe("https://www.instagram.com/reel/DfpU3LeNFh_/");
    expect(cleanUrl("https://example.com/r?id=7&utm_source=x#top")).toBe("https://example.com/r?id=7");
    expect(platformOf("https://youtu.be/abc")).toBe("youtube");
    expect(() => cleanUrl("not a link")).toThrow(ToolError);
    expect(() => cleanUrl("ftp://x.com/a")).toThrow(ToolError);
  });
});

describe("save_source", () => {
  it("stores a new link with how it was read", async () => {
    const { db, inserts } = fakeDb();
    const out = await HANDLERS.save_source(db, "u", "fam", {
      url: "https://www.instagram.com/reel/abc/?igsh=1",
      caption: "Toddler snack ideas",
      extraction_path: "whisper",
      transcript: "Hoy les traigo...",
      language: "es",
      credits_spent: 0,
    });
    expect(inserts[0]).toMatchObject({
      table: "shared_sources",
      row: { url: "https://www.instagram.com/reel/abc/", platform: "instagram", extraction_path: "whisper", language: "es", written_by: "claude_chat" },
    });
    expect(out).toMatchObject({ repeat: false, source_id: "shared_sources-1" });
  });
  it("a repeat fills in only what was missing and adds up credits", async () => {
    const { db, inserts, updates } = fakeDb({
      shared_sources: [{ id: "s1", title: "Snacks", caption: "c", transcript: null, extraction_path: "caption", credits_spent: 0 }],
    });
    const out = await HANDLERS.save_source(db, "u", "fam", {
      url: "https://instagram.com/reel/abc",
      title: "Different title",
      transcript: "full text",
      extraction_path: "oriane",
      credits_spent: 65,
    });
    expect(inserts).toHaveLength(0);
    expect(updates[0].patch).toMatchObject({ transcript: "full text", extraction_path: "oriane", credits_spent: 65 });
    expect(updates[0].patch.title).toBeUndefined();
    expect(out).toMatchObject({ repeat: true, source_id: "s1" });
  });
});

describe("save_recipe", () => {
  it("keeps ingredients and steps as written, with the source", async () => {
    const { db, inserts } = fakeDb();
    await HANDLERS.save_recipe(db, "u", "fam", {
      title: "Arepas de queso",
      source_id: "s1",
      source_url: "https://www.instagram.com/reel/abc/?igsh=2",
      ingredients: ["2 cups masarepa", "1 cup queso"],
      steps: ["Mix", "Cook 5 min per side"],
      tags: ["toddler"],
    });
    expect(inserts[0].row).toMatchObject({
      title: "Arepas de queso",
      source_id: "s1",
      source_url: "https://www.instagram.com/reel/abc/",
      instructions: "Ingredients:\n- 2 cups masarepa\n- 1 cup queso\n\nSteps:\n1. Mix\n2. Cook 5 min per side",
      tags: ["toddler"],
      written_by: "claude_chat",
    });
  });
  it("returns the existing recipe instead of a duplicate", async () => {
    const { db, inserts } = fakeDb({ recipes: [{ id: "r9", title: "Arepas de queso" }] });
    expect(await HANDLERS.save_recipe(db, "u", "fam", { title: "arepas de queso" })).toMatchObject({ repeat: true, id: "r9" });
    expect(inserts).toHaveLength(0);
  });
});

describe("ideas", () => {
  it("save_idea ties an idea to a child and its source; refuses unknown kinds", async () => {
    const { db, inserts } = fakeDb();
    await HANDLERS.save_idea(db, "u", "fam", { kind: "trip", title: "Blowing Rock in fall", kid: "Leo", source_id: "s1", details: { season: "Oct" } });
    expect(inserts[0].row).toMatchObject({ kind: "trip", kid_id: "leo", source_id: "s1", details: { season: "Oct" } });
    await expect(HANDLERS.save_idea(db, "u", "fam", { kind: "vacation", title: "x" })).rejects.toBeInstanceOf(ToolError);
  });
  it("update_idea links the booked event and refuses an event from elsewhere", async () => {
    const ok = fakeDb({ family_events: [{ id: "ev1" }] });
    await HANDLERS.update_idea(ok.db, "u", "fam", { idea_id: "i1", status: "planned", event_id: "ev1" });
    expect(ok.updates[0].patch).toMatchObject({ status: "planned", planned_event_id: "ev1" });
    const bad = fakeDb({ family_events: [] });
    await expect(HANDLERS.update_idea(bad.db, "u", "fam", { idea_id: "i1", status: "planned", event_id: "evX" })).rejects.toBeInstanceOf(ToolError);
    const missing = fakeDb({ "ideas:update": [] });
    await expect(HANDLERS.update_idea(missing.db, "u", "fam", { idea_id: "nope", status: "done" })).rejects.toBeInstanceOf(ToolError);
  });
});

describe("log_kid_moment", () => {
  it("records when it happened, not when it was told", async () => {
    const { db, inserts } = fakeDb();
    await HANDLERS.log_kid_moment(db, "u", "fam", {
      kid: "Leo",
      kind: "insight",
      note: "Settles faster with the white noise on",
      observed_at: "2026-12-06T20:00:00-05:00",
    });
    expect(inserts[0]).toMatchObject({
      table: "kid_milestones",
      row: { kid_id: "leo", kind: "insight", milestone_type: "general", logged_at: "2026-12-07T01:00:00.000Z" },
    });
  });
  it("refuses a missing or future time and unknown areas", async () => {
    const { db, inserts } = fakeDb();
    await expect(HANDLERS.log_kid_moment(db, "u", "fam", { kid: "Leo", kind: "moment", note: "x" })).rejects.toBeInstanceOf(ToolError);
    await expect(HANDLERS.log_kid_moment(db, "u", "fam", { kid: "Leo", kind: "moment", note: "x", observed_at: "2099-01-01T00:00:00Z" })).rejects.toBeInstanceOf(ToolError);
    await expect(
      HANDLERS.log_kid_moment(db, "u", "fam", { kid: "Leo", kind: "moment", note: "x", area: "iq", observed_at: "2026-12-06T20:00:00-05:00" })
    ).rejects.toBeInstanceOf(ToolError);
    expect(inserts).toHaveLength(0);
  });
});

describe("inbox", () => {
  it("lists only new links and questions, oldest first", async () => {
    const { db, queries } = fakeDb();
    await HANDLERS.inbox_pending(db, "u", "fam", {});
    expect(queries[0]).toContain("kind=in.(link,question)");
    expect(queries[0]).toContain("status=eq.new");
    expect(queries[0]).toContain("order=created_at.asc");
  });
  it("answer_inbox writes the answer for whoever asked; failed carries the reason", async () => {
    const { db, updates } = fakeDb();
    await HANDLERS.answer_inbox(db, "u", "fam", { capture_id: "c1", answer: "Saved the recipe." });
    expect(updates[0].patch).toMatchObject({ status: "answered", answer: "Saved the recipe.", answered_by: "claude_chat" });
    await HANDLERS.answer_inbox(db, "u", "fam", { capture_id: "c1", answer: "Computer was off; transcript pending.", status: "failed" });
    expect(updates[1].patch).toMatchObject({ status: "failed" });
    const none = fakeDb({ "captures:update": [] });
    await expect(HANDLERS.answer_inbox(none.db, "u", "fam", { capture_id: "zz", answer: "x" })).rejects.toBeInstanceOf(ToolError);
  });
});

describe("email approval", () => {
  it("draft_email only drafts, and says it isn't sent", async () => {
    const { db, inserts } = fakeDb();
    const out = await HANDLERS.draft_email(db, "u", "fam", { to: ["Returns@Coterie.com"], subject: "Return", body: "Hi" });
    expect(inserts[0]).toMatchObject({ table: "email_drafts", row: { to_addresses: ["returns@coterie.com"], written_by: "claude_chat" } });
    expect(inserts[0].row.status).toBeUndefined();
    expect(out).toMatchObject({ sent: false, status: "waiting for approval" });
    await expect(HANDLERS.draft_email(db, "u", "fam", { to: ["nope"], subject: "x", body: "y" })).rejects.toBeInstanceOf(ToolError);
  });
  it("only approved emails can be marked sent", async () => {
    const ok = fakeDb();
    await HANDLERS.mark_email_sent(ok.db, "u", "fam", { draft_id: "d1", gmail_message_id: "m1" });
    expect(ok.updates[0].query).toContain("status=eq.approved");
    const none = fakeDb({ "email_drafts:update": [] });
    await expect(HANDLERS.mark_email_sent(none.db, "u", "fam", { draft_id: "d1", gmail_message_id: "m1" })).rejects.toBeInstanceOf(ToolError);
  });
  it("the connector offers no way to approve", () => {
    expect(Object.keys(HANDLERS).filter((k) => /approve/.test(k))).toEqual([]);
  });
});

describe("pending transcripts", () => {
  it("pending_sources asks only for videos with no transcript or a caption-only read, oldest first", async () => {
    const { db, queries } = fakeDb({
      shared_sources: [
        { id: "s1", url: "https://www.instagram.com/reel/a/", platform: "instagram", title: null, extraction_path: "caption", shared_at: "2026-12-08T15:00:00Z", users: { full_name: "Yenny Marino" } },
      ],
    });
    const out = (await HANDLERS.pending_sources(db, "u", "fam", {})) as { count: number; pending: Array<Record<string, unknown>> };
    expect(queries[0]).toContain("platform=in.(instagram,tiktok,youtube)");
    expect(queries[0]).toContain("or=(transcript.is.null,extraction_path.eq.caption)");
    expect(queries[0]).toContain("order=shared_at.asc");
    expect(out).toMatchObject({ count: 1, pending: [{ source_id: "s1", read_so_far: "caption", shared_by: "Yenny Marino" }] });
  });
  it("a re-save with Whisper and on-screen text fills the transcript and moves the path off caption", async () => {
    const { db, updates, inserts } = fakeDb({
      shared_sources: [{ id: "s1", title: "Snack ideas", caption: "3 snacks", transcript: null, extraction_path: "caption", credits_spent: 0 }],
    });
    const transcript = "Hoy les traigo tres snacks...\n\nOn screen: 1) yogurt bark 2) mini muffins 3) fruit kabobs";
    const out = await HANDLERS.save_source(db, "u", "fam", { url: "https://www.instagram.com/reel/a/?igsh=x", transcript, extraction_path: "whisper", caption: "different" });
    expect(inserts).toHaveLength(0);
    expect(updates[0].patch).toMatchObject({ transcript, extraction_path: "whisper" });
    expect(updates[0].patch.caption).toBeUndefined();
    expect(out).toMatchObject({ repeat: true, filled_in: expect.arrayContaining(["transcript", "extraction_path"]) });
  });
});
