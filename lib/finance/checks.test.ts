import { describe, expect, it } from "vitest";
import { isStale, matchPassThrough, type CheckTxn } from "./checks";

const WIRE = "WT 2026090100620637 BANCOLOMBIA S.A ORG=1/YOLANDA LEYTO MOREN";
const ZELLE = "ZELLE TO MARINO HERNAN ON 09/02 REF # WFCT22LSYP8D";

const t = (id: string, posted_on: string, amount_cents: number, description: string, group_key: string | null = null): CheckTxn => ({
  id, posted_on, amount_cents, description, group_key,
});

describe("pension pass-through matching", () => {
  it("a wire followed by an equal transfer within 5 days is matched", () => {
    expect(
      matchPassThrough([
        t("w1", "2026-09-01", -125000, WIRE, "pass_through"),
        t("z1", "2026-09-02", 125000, ZELLE, "pass_through"),
      ])
    ).toEqual([]);
  });

  it("day 5 counts; day 6 does not", () => {
    expect(matchPassThrough([t("w", "2026-09-01", -125000, WIRE), t("z", "2026-09-06", 125000, ZELLE, "pass_through")])).toEqual([]);
    const late = matchPassThrough([t("w", "2026-09-01", -125000, WIRE), t("z", "2026-09-07", 125000, ZELLE, "pass_through")]);
    expect(late.map((u) => [u.txn_id, u.direction])).toEqual([["w", "inbound"], ["z", "outbound"]]);
  });

  it("a transfer before the wire does not clear it", () => {
    const r = matchPassThrough([t("z", "2026-08-31", 125000, ZELLE, "pass_through"), t("w", "2026-09-01", -125000, WIRE)]);
    expect(r.map((u) => u.txn_id)).toEqual(["z", "w"]);
  });

  it("amounts must match exactly", () => {
    const r = matchPassThrough([t("w", "2026-09-01", -125000, WIRE), t("z", "2026-09-02", 124999, ZELLE, "pass_through")]);
    expect(r).toHaveLength(2);
  });

  it("one transfer clears one wire, not two", () => {
    const r = matchPassThrough([
      t("w1", "2026-09-01", -125000, WIRE),
      t("w2", "2026-09-02", -125000, WIRE),
      t("z1", "2026-09-03", 125000, ZELLE, "pass_through"),
    ]);
    expect(r).toEqual([
      { txn_id: "w2", posted_on: "2026-09-02", amount_cents: -125000, description: WIRE, direction: "inbound" },
    ]);
  });

  it("only BANCOLOMBIA inbound and pass_through outbound take part", () => {
    expect(
      matchPassThrough([
        t("p", "2026-09-01", -341255, "ACME CORP DES:PAYROLL ID:000123", "not_spending"),
        t("l", "2026-09-02", 50000, "ZELLE TO MARINO HERNAN ON 09/02 REF # WFCT22LSW4Z7 LOAN REPAYMENT", "debt"),
        t("g", "2026-09-03", 8743, "PUBLIX #1017 11/22 PURCHASE NORTH MIAMI FL", "groceries"),
      ])
    ).toEqual([]);
  });

  it("an outbound pass-through with no wire is flagged", () => {
    expect(matchPassThrough([t("z", "2026-09-02", 125000, ZELLE, "pass_through")])).toEqual([
      { txn_id: "z", posted_on: "2026-09-02", amount_cents: 125000, description: ZELLE, direction: "outbound" },
    ]);
  });
});

describe("account staleness", () => {
  const today = "2026-12-05";

  it("fresh by sync or by transaction", () => {
    expect(isStale({ status: "open", last_txn_on: "2026-11-01", last_synced_at: "2026-12-04T10:05:00Z" }, today)).toBe(false);
    expect(isStale({ status: "open", last_txn_on: "2026-12-01", last_synced_at: null }, today)).toBe(false);
  });

  it("exactly 10 days is fine; 11 is stale", () => {
    expect(isStale({ status: "open", last_txn_on: "2026-11-25", last_synced_at: null }, today)).toBe(false);
    expect(isStale({ status: "open", last_txn_on: "2026-11-24", last_synced_at: null }, today)).toBe(true);
  });

  it("the later of the two signals counts", () => {
    expect(isStale({ status: "open", last_txn_on: "2026-10-01", last_synced_at: "2026-11-30T00:00:00Z" }, today)).toBe(false);
    expect(isStale({ status: "open", last_txn_on: "2026-11-30", last_synced_at: "2026-10-01T00:00:00Z" }, today)).toBe(false);
  });

  it("an open account with no evidence at all is stale, not fine", () => {
    expect(isStale({ status: "open", last_txn_on: null, last_synced_at: null }, today)).toBe(true);
  });

  it("a sync time is read as the household's local date", () => {
    // 03:00 UTC on Nov 25 is the evening of Nov 24 in Miami: 11 days before Dec 5.
    expect(isStale({ status: "open", last_txn_on: null, last_synced_at: "2026-11-25T03:00:00Z" }, today)).toBe(true);
    expect(isStale({ status: "open", last_txn_on: null, last_synced_at: "2026-11-25T15:00:00Z" }, today)).toBe(false);
  });

  it("closed accounts are never flagged", () => {
    expect(isStale({ status: "closed", last_txn_on: null, last_synced_at: null }, today)).toBe(false);
  });
});
