import { describe, it, expect } from "vitest";
import {
  formatCents,
  centsToInput,
  parseDollarsToCents,
  parseAprToBps,
  formatApr,
  parseDueDay,
  debtDirection,
  debtChangeSentence,
  cashCoversBills,
  checkingCash,
  cleanDescription,
  monthFromParam,
  shiftMonth,
  splitGroups,
  nestGroups,
  limitStatus,
  localDate,
  monthStart,
  daysBetween,
  relativeDay,
  shortDate,
  ordinal,
  readImportCounts,
  readRouteError,
  isMissingRelation,
  type GroupLine,
} from "./ui";

describe("formatCents", () => {
  it("formats dollars and cents with separators", () => {
    expect(formatCents(123456)).toBe("$1,234.56");
    expect(formatCents(5)).toBe("$0.05");
    expect(formatCents(0)).toBe("$0.00");
  });
  it("puts the minus sign before the dollar sign", () => {
    expect(formatCents(-500)).toBe("-$5.00");
  });
  it("drops cents when asked", () => {
    expect(formatCents(123456, { whole: true })).toBe("$1,235");
  });
  it("handles large balances exactly", () => {
    expect(formatCents(4_523_199)).toBe("$45,231.99");
  });
});

describe("centsToInput", () => {
  it("round-trips through parseDollarsToCents", () => {
    for (const c of [0, 1, 29, 100, 123456, 9_999_999]) {
      const parsed = parseDollarsToCents(centsToInput(c));
      expect(parsed).toEqual({ ok: true, value: c });
    }
  });
  it("is blank for null", () => {
    expect(centsToInput(null)).toBe("");
  });
});

describe("parseDollarsToCents", () => {
  it("parses without floating-point drift", () => {
    expect(parseDollarsToCents("0.29")).toEqual({ ok: true, value: 29 });
    expect(parseDollarsToCents("1,234.56")).toEqual({ ok: true, value: 123456 });
    expect(parseDollarsToCents("$1234.5")).toEqual({ ok: true, value: 123450 });
    expect(parseDollarsToCents("1234")).toEqual({ ok: true, value: 123400 });
    expect(parseDollarsToCents(".5")).toEqual({ ok: true, value: 50 });
  });
  it("treats blank as no value", () => {
    expect(parseDollarsToCents("")).toEqual({ ok: true, value: null });
    expect(parseDollarsToCents("  ")).toEqual({ ok: true, value: null });
    expect(parseDollarsToCents(null)).toEqual({ ok: true, value: null });
  });
  it("rejects junk, three decimals and negatives by default", () => {
    expect(parseDollarsToCents("abc").ok).toBe(false);
    expect(parseDollarsToCents("1.234").ok).toBe(false);
    expect(parseDollarsToCents(".").ok).toBe(false);
    expect(parseDollarsToCents("-5").ok).toBe(false);
  });
  it("allows negatives when asked", () => {
    expect(parseDollarsToCents("-5.10", { allowNegative: true })).toEqual({ ok: true, value: -510 });
  });
});

describe("APR", () => {
  it("parses percent to basis points", () => {
    expect(parseAprToBps("24.99")).toEqual({ ok: true, value: 2499 });
    expect(parseAprToBps("24.99%")).toEqual({ ok: true, value: 2499 });
    expect(parseAprToBps("7")).toEqual({ ok: true, value: 700 });
    expect(parseAprToBps("0")).toEqual({ ok: true, value: 0 });
    expect(parseAprToBps("")).toEqual({ ok: true, value: null });
  });
  it("rejects nonsense", () => {
    expect(parseAprToBps("abc").ok).toBe(false);
    expect(parseAprToBps("250").ok).toBe(false);
  });
  it("formats, with unknown spelled out", () => {
    expect(formatApr(2499)).toBe("24.99%");
    expect(formatApr(null)).toBe("APR unknown");
  });
});

describe("parseDueDay", () => {
  it("accepts 1 to 31", () => {
    expect(parseDueDay("1")).toEqual({ ok: true, value: 1 });
    expect(parseDueDay("31")).toEqual({ ok: true, value: 31 });
  });
  it("rejects out of range and fractions", () => {
    expect(parseDueDay("0").ok).toBe(false);
    expect(parseDueDay("32").ok).toBe(false);
    expect(parseDueDay("2.5").ok).toBe(false);
  });
  it("blank is null unless required", () => {
    expect(parseDueDay("")).toEqual({ ok: true, value: null });
    expect(parseDueDay("", true).ok).toBe(false);
  });
});

describe("debtDirection", () => {
  it("falling when the total went down", () => {
    expect(debtDirection(-120000, 5000000)).toBe("falling");
  });
  it("rising when the total went up", () => {
    expect(debtDirection(3000, 5000000)).toBe("rising");
  });
  it("flat when unchanged", () => {
    expect(debtDirection(0, 5000000)).toBe("flat");
  });
  it("unknown, not flat, when there is no last month", () => {
    expect(debtDirection(null, null)).toBe("unknown");
    expect(debtDirection(0, null)).toBe("unknown");
    expect(debtDirection(null, 100)).toBe("unknown");
  });
  it("says it in a sentence", () => {
    expect(debtChangeSentence("falling", -120000)).toBe("Down $1,200.00 since last month");
    expect(debtChangeSentence("rising", 3000)).toBe("Up $30.00 since last month");
    expect(debtChangeSentence("flat", 0)).toBe("No change since last month");
    expect(debtChangeSentence("unknown", null)).toMatch(/nothing to compare/);
  });
});

describe("cashCoversBills", () => {
  const bill = (amount_cents: number | null, paid: boolean | null) => ({ amount_cents, paid });

  it("nothing unpaid when every bill is paid", () => {
    expect(cashCoversBills(1000, [bill(500, true)]).status).toBe("nothing_unpaid");
    expect(cashCoversBills(null, []).status).toBe("nothing_unpaid");
  });
  it("covered when cash is at least the unpaid total", () => {
    const r = cashCoversBills(100000, [bill(40000, false), bill(60000, null), bill(99999, true)]);
    expect(r).toMatchObject({ status: "covered", unpaidCents: 100000, leftoverCents: 0 });
  });
  it("short by the difference", () => {
    const r = cashCoversBills(50000, [bill(40000, false), bill(30000, false)]);
    expect(r).toMatchObject({ status: "short", unpaidCents: 70000, shortByCents: 20000 });
  });
  it("can't tell without a checking balance, even with bills unpaid", () => {
    expect(cashCoversBills(null, [bill(100, false)]).status).toBe("unknown_cash");
  });
  it("counts varying-amount bills separately instead of as $0", () => {
    const r = cashCoversBills(1000, [bill(null, false), bill(500, false)]);
    expect(r).toMatchObject({ status: "covered", unpaidCents: 500, varyingCount: 1 });
  });
  it("counts bills whose paid state is unknown as unpaid, and says how many", () => {
    const r = cashCoversBills(10000, [bill(4000, null), bill(3000, false), bill(9999, true)]);
    expect(r).toMatchObject({ status: "covered", unpaidCents: 7000, unknownPaidCount: 1 });
  });
  it("an overdrawn account is short", () => {
    expect(cashCoversBills(-2000, [bill(100, false)])).toMatchObject({ status: "short", shortByCents: 2100 });
  });
});

describe("checkingCash", () => {
  const acct = (over: Partial<Parameters<typeof checkingCash>[0][number]>) => ({
    type: "depository" as const,
    subtype: "checking",
    status: "open",
    balance_cents: 1000,
    ...over,
  });
  it("sums open checking accounts only", () => {
    expect(
      checkingCash([
        acct({ balance_cents: 1000 }),
        acct({ balance_cents: 2500, subtype: null }),
        acct({ balance_cents: 9999, subtype: "savings" }),
        acct({ balance_cents: 7777, type: "credit", subtype: "credit_card" }),
        acct({ balance_cents: 5555, status: "closed" }),
      ])
    ).toBe(3500);
  });
  it("is null when no checking balance is known", () => {
    expect(checkingCash([])).toBeNull();
    expect(checkingCash([acct({ balance_cents: null })])).toBeNull();
  });
});

describe("splitGroups", () => {
  const g = (over: Partial<GroupLine> & { key: string }): GroupLine => ({
    label: over.key,
    is_household: true,
    is_excluded: false,
    sort: 100,
    spent_cents: 0,
    limit_cents: null,
    ...over,
  });

  it("keeps interest & fees and BankForge out of the household total", () => {
    const r = splitGroups([
      g({ key: "groceries", spent_cents: 50000, limit_cents: 80000, sort: 10 }),
      g({ key: "dining", spent_cents: 20000, sort: 20 }),
      g({ key: "interest_fees", spent_cents: 9000 }),
      g({ key: "bankforge", is_household: false, spent_cents: 30000 }),
      g({ key: "not_spending", is_excluded: true, spent_cents: 999999 }),
    ]);
    expect(r.household.map((l) => l.key)).toEqual(["groceries", "dining"]);
    expect(r.separate.map((l) => l.key).sort()).toEqual(["bankforge", "interest_fees"]);
    expect(r.householdSpentCents).toBe(70000);
    expect(r.householdLimitCents).toBe(80000);
  });
  it("household limit is null when no group has one", () => {
    expect(splitGroups([g({ key: "dining", spent_cents: 5 })]).householdLimitCents).toBeNull();
  });
});

describe("limitStatus", () => {
  it("names each state", () => {
    expect(limitStatus(100, null)).toBe("no_limit");
    expect(limitStatus(100, 1000)).toBe("under");
    expect(limitStatus(900, 1000)).toBe("near");
    expect(limitStatus(1001, 1000)).toBe("over");
    expect(limitStatus(1, 0)).toBe("over");
    expect(limitStatus(0, 0)).toBe("under");
  });
});

describe("dates", () => {
  it("uses the household time zone, not UTC", () => {
    // 03:00 UTC on Dec 1 is still Nov 30 in Miami.
    const t = new Date("2026-12-01T03:00:00Z");
    expect(localDate(t)).toBe("2026-11-30");
    expect(monthStart(t)).toBe("2026-11-01");
    expect(monthStart(new Date("2026-12-01T12:00:00Z"))).toBe("2026-12-01");
  });
  it("counts days across a month end", () => {
    expect(daysBetween("2026-11-30", "2026-12-02")).toBe(2);
    expect(relativeDay("2026-12-05", "2026-12-05")).toBe("today");
    expect(relativeDay("2026-12-05", "2026-12-06")).toBe("tomorrow");
    expect(relativeDay("2026-12-05", "2026-12-10")).toBe("in 5 days");
    expect(relativeDay("2026-12-05", "2026-12-03")).toBe("2 days ago");
  });
  it("short dates never slip a day", () => {
    expect(shortDate("2026-12-01")).toBe("Dec 1");
  });
  it("ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "31st",
    ]);
  });
});

describe("readImportCounts", () => {
  it("reads the contract's counts in common spellings", () => {
    expect(readImportCounts({ added: 10, duplicates: 2, needsReview: 3 })).toEqual({ added: 10, duplicates: 2, needsReview: 3 });
    expect(readImportCounts({ counts: { inserted: 1, duplicates_skipped: 4, needs_review: 0 } })).toEqual({
      added: 1,
      duplicates: 4,
      needsReview: 0,
    });
  });
  it("null when nothing readable came back", () => {
    expect(readImportCounts({ ok: true })).toBeNull();
    expect(readImportCounts(null)).toBeNull();
    expect(readImportCounts("done")).toBeNull();
  });
});

describe("readRouteError", () => {
  it("prefers the server's sentence", () => {
    expect(readRouteError({ error: "Teller not configured" }, 503, "Sync failed.")).toBe("Teller not configured");
    expect(readRouteError({ error: { userMessage: "Bad file" } }, 400, "Import failed.")).toBe("Bad file");
  });
  it("names the status when the body says nothing", () => {
    expect(readRouteError(null, 500, "Sync failed.")).toBe("Sync failed. (HTTP 500)");
    expect(readRouteError(null, 404, "Sync failed.")).toMatch(/isn't there yet/);
    expect(readRouteError(null, 401, "Sync failed.")).toMatch(/signed out/);
  });
});

describe("isMissingRelation", () => {
  it("recognises a missing table or function", () => {
    expect(isMissingRelation({ code: "42P01", message: "relation does not exist" })).toBe(true);
    expect(isMissingRelation({ code: "PGRST205", message: "Could not find the table" })).toBe(true);
    expect(isMissingRelation({ message: "Could not find the function public.fn_fin_set_group" })).toBe(true);
  });
  it("does not mistake other failures for it", () => {
    expect(isMissingRelation({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isMissingRelation(null)).toBe(false);
  });
});

describe("cleanDescription", () => {
  it("prefers a clean Rocket Money name", () => {
    expect(cleanDescription("PURCHASE AUTHORIZED ON 01/19 COSTCO WHSE #1332 NORTH MIAMI FL P346019650494064 CARD 0402", "Costco")).toBe("Costco");
  });
  it("strips card plumbing when there is no clean name", () => {
    expect(cleanDescription("PURCHASE AUTHORIZED ON 02/27 OPEN LATTE CAFE MIAMI FL S466058579709183 CARD 0402", null)).toBe("OPEN LATTE CAFE MIAMI FL");
    expect(cleanDescription("CHECKCARD 0101 SQ *STUBBEES St Augustine FL XXXXX1660XXXXXXXXXX8398", null)).toBe("STUBBEES St Augustine FL");
    expect(cleanDescription("PURCHASE 0430 OPENAI OPENAI.COM CA XXXXX1661XXXXXXXXXX0672 RECURRING", null)).toBe("OPENAI OPENAI.COM CA");
    expect(cleanDescription("FPL DIRECT DEBIT DES:ELEC PYMT ID:XXXXX27105", null)).toBe("FPL DIRECT DEBIT");
  });
  it("ignores a counterparty that is the raw text again", () => {
    expect(cleanDescription("LATE FEE", "LATE FEE")).toBe("LATE FEE");
  });
});

describe("month params", () => {
  it("accepts YYYY-MM only", () => {
    expect(monthFromParam("2026-11")).toBe("2026-11-01");
    expect(monthFromParam("2026-13")).toBeNull();
    expect(monthFromParam("nope")).toBeNull();
    expect(monthFromParam(undefined)).toBeNull();
  });
  it("shifts across years", () => {
    expect(shiftMonth("2026-01-01", -1)).toBe("2025-12-01");
    expect(shiftMonth("2026-12-01", 1)).toBe("2027-01-01");
  });
});

import { cashFlow, dayLabel, merchantName } from "./ui";

describe("merchantName", () => {
  it("names feed rows the way people say them", () => {
    expect(merchantName("WHOLEFDS SSC #  12/05 #XXXXX2224 PURCHASE                   WHOLEFDS SSC #10   NORTH MIAMI   FL")).toBe("Whole Foods");
    expect(merchantName("COSTCO WHSE #1  12/04 #XXXXX3470 PURCHASE                   COSTCO WHSE #1332  NORTH MIAMI   FL")).toBe("Costco");
    expect(merchantName("NETFLIX.COM              NETFLIX.COM  CA")).toBe("Netflix");
    expect(merchantName("Google 1Password Pass    650-2530000  CA")).toBe("1Password");
    expect(merchantName("CHECKCARD  1205 HAPPY TIMES                                 MIAMI        FL XXXXX2963XXXXXXXXXX7397")).toBe("Happy Times");
    expect(merchantName("PDLJ-BOOMERANG  12/05 #XXXXX2440 PURCHASE                   12500 BISCAYNE BL  NORTH MIAMI   FL")).not.toMatch(/X{3}|PURCHASE|FL$/);
  });
  it("keeps a clean counterparty", () => {
    expect(merchantName("SQ *BLUE BOTTLE 123456789", "Blue Bottle Coffee")).toBe("Blue Bottle Coffee");
  });
});

describe("cashFlow", () => {
  it("leaves transfers out and signs money in and out", () => {
    const f = cashFlow([
      { amount_cents: 5000, group_key: "groceries" },
      { amount_cents: -200000, group_key: "income" },
      { amount_cents: 90000, group_key: "card_payment" },
      { amount_cents: -1000, group_key: "shopping" },
      { amount_cents: 700, group_key: null },
    ]);
    expect(f).toEqual({ inCents: 201000, outCents: 5700, netCents: 195300 });
  });
});

describe("dayLabel", () => {
  it("reads like a feed", () => {
    expect(dayLabel("2026-12-09", "2026-12-09")).toBe("Today");
    expect(dayLabel("2026-12-08", "2026-12-09")).toBe("Yesterday");
    expect(dayLabel("2026-12-07", "2026-12-09")).toBe("Monday");
    expect(dayLabel("2026-11-20", "2026-12-09")).toBe("Nov 20");
  });
});

import { spendSeries } from "./ui";

describe("spendSeries", () => {
  it("compares this month to date with last month on the same day", () => {
    const s = spendSeries(
      [
        { posted_on: "2026-12-01", amount_cents: 1000, group_key: "groceries" },
        { posted_on: "2026-12-03", amount_cents: 500, group_key: null },
        { posted_on: "2026-12-03", amount_cents: 90000, group_key: "card_payment" },
        { posted_on: "2026-11-02", amount_cents: 4000, group_key: "dining" },
        { posted_on: "2026-11-20", amount_cents: 9000, group_key: "dining" },
        { posted_on: "2026-11-15", amount_cents: -480000, group_key: "income" },
      ],
      "2026-12-01",
      "2026-12-03",
      new Set(["groceries", "dining"])
    );
    // Unsorted (null) rows, card payments and income never count as spending.
    expect(s.thisMonth).toEqual([1000, 1000, 1000]);
    expect(s.spentCents).toBe(1000);
    expect(s.lastSameDayCents).toBe(4000);
    expect(s.lastMonth[29]).toBe(13000);
  });
});

describe("nestGroups", () => {
  const g = (key: string, spent: number, limit: number | null): GroupLine => ({
    key, label: key, is_household: true, is_excluded: false, sort: 0, spent_cents: spent, limit_cents: limit,
  });

  it("rolls children into one parent line, in place of the first child", () => {
    const r = nestGroups([
      g("housing", 100, 200),
      g("education", 1000, 1100),
      g("kids", 500, 800),
      g("evaluna", 90, null),
      g("groceries", 10, 20),
      g("shopping", 300, 900),
      g("shopping_f", 40, 70),
      g("gifts", 0, null),
    ]);
    expect(r.map((e) => (e.kind === "line" ? e.line.key : e.label))).toEqual(["housing", "Kids", "groceries", "Shopping"]);
    const kids = r[1];
    expect(kids.kind).toBe("parent");
    if (kids.kind === "parent") {
      expect(kids.spent_cents).toBe(1590);
      expect(kids.limit_cents).toBe(1900);
      expect(kids.children.map((c) => c.key)).toEqual(["education", "kids", "evaluna"]);
    }
  });

  it("leaves a lone child as a plain line and a limitless parent at null", () => {
    const r = nestGroups([g("gifts", 5, null), g("dining", 1, 2)]);
    expect(r[0]).toEqual({ kind: "line", line: g("gifts", 5, null) });
    const r2 = nestGroups([g("gifts", 5, null), g("christmas_2026", 7, null)]);
    expect(r2[0].kind === "parent" && r2[0].limit_cents).toBeNull();
  });
});
