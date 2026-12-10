import { describe, it, expect } from "vitest";
import {
  balanceToCents,
  claimUrlFromSetupToken,
  decimalToCents,
  inferAccountType,
  normalizeSimpleFinTransaction,
  parseAccessUrl,
  sanitize,
} from "./simplefin";
import { syncStartDate } from "./sync";

const b64 = (s: string) => Buffer.from(s).toString("base64");

describe("setup token", () => {
  it("accepts a token whose claim URL is a SimpleFIN host", () => {
    const u = claimUrlFromSetupToken(b64("https://beta-bridge.simplefin.org/simplefin/claim/abc123"));
    expect(u?.hostname).toBe("beta-bridge.simplefin.org");
  });
  it("refuses any other host, plain http, or junk", () => {
    expect(claimUrlFromSetupToken(b64("https://evil.example.com/claim/abc"))).toBeNull();
    expect(claimUrlFromSetupToken(b64("https://simplefin.org.evil.com/claim/abc"))).toBeNull();
    expect(claimUrlFromSetupToken(b64("http://beta-bridge.simplefin.org/claim/abc"))).toBeNull();
    expect(claimUrlFromSetupToken("not a token at all")).toBeNull();
  });
});

describe("access URL", () => {
  it("splits credentials into a Basic header", () => {
    const p = parseAccessUrl("https://user:secret@beta-bridge.simplefin.org/simplefin");
    expect(p?.base).toBe("https://beta-bridge.simplefin.org/simplefin");
    expect(p?.authorization).toBe(`Basic ${b64("user:secret")}`);
  });
  it("refuses a URL without credentials or on another host", () => {
    expect(parseAccessUrl("https://beta-bridge.simplefin.org/simplefin")).toBeNull();
    expect(parseAccessUrl("https://u:p@example.com/simplefin")).toBeNull();
  });
  it("is redacted from any text", () => {
    expect(sanitize("failed GET https://user:secret@beta-bridge.simplefin.org/simplefin/accounts")).not.toContain("secret");
  });
});

describe("amounts and signs", () => {
  it("parses decimals exactly", () => {
    expect(decimalToCents("-33293.43")).toBe(-3329343);
    expect(decimalToCents("12.5")).toBe(1250);
    expect(decimalToCents("0.00")).toBe(0);
    expect(decimalToCents("abc")).toBeNull();
  });
  it("flips the protocol's sign: deposits in, spending out", () => {
    const spend = normalizeSimpleFinTransaction({ id: "t1", posted: 1765200000, amount: "-25.10", description: "PUBLIX" });
    const pay = normalizeSimpleFinTransaction({ id: "t2", posted: 1765200000, amount: "4000.00", description: "PAYROLL" });
    expect(spend.amount_cents).toBe(2510);
    expect(pay.amount_cents).toBe(-400000);
    expect(spend.status).toBe("posted");
  });
  it("marks pending and dates it by transacted_at", () => {
    const t = normalizeSimpleFinTransaction({ id: "t3", posted: 0, transacted_at: 1765200000, amount: "-1", description: "X", pending: true });
    expect(t.status).toBe("pending");
    expect(t.posted_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it("infers cards and reports owed balance as positive", () => {
    expect(inferAccountType({ name: "Customized Cash Rewards Visa Signature", balance: "-1200.00" })).toBe("credit");
    expect(inferAccountType({ name: "Adv Plus Banking", balance: "-15.00" })).toBe("depository");
    expect(inferAccountType({ name: "Everyday Checking", balance: "500" })).toBe("depository");
    expect(balanceToCents({ balance: "-1200.00" }, "credit")).toBe(120000);
    expect(balanceToCents({ balance: "500.00" }, "depository")).toBe(50000);
  });
});

describe("sync start date", () => {
  it("starts the day after the CSV history on the first sync", () => {
    expect(syncStartDate("2026-12-10", null, "2026-12-03")).toBe("2026-12-04");
  });
  it("overlaps 10 days after a sync, never past the 89-day window", () => {
    expect(syncStartDate("2026-12-10", "2026-12-09T14:00:00Z", null)).toBe("2026-11-29");
    expect(syncStartDate("2026-12-10", null, "2025-01-01")).toBe("2026-09-12");
    expect(syncStartDate("2026-12-10", null, null)).toBe("2026-09-12");
  });
});
