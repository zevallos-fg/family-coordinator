import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assignGroup, SEED_RULES } from "./groups";
import {
  dedupeKey,
  detectSource,
  ImportFormatError,
  parseBofaStatement,
  parseCsv,
  parseDate,
  parseRocketMoney,
  syntheticTxnId,
} from "./import";

const fixture = (name: string) => readFileSync(path.join(__dirname, "__fixtures__", name), "utf8");
const ROCKET = fixture("rocket-money.csv");
const BOFA = fixture("bofa-statement.csv");

describe("parseCsv", () => {
  it("handles quoted commas, escaped quotes, CRLF and a BOM", () => {
    expect(parseCsv('﻿a,"b, c","say ""hi"""\r\n1,2,3\n')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
  });

  it("keeps empty fields and a final line without a newline", () => {
    expect(parseCsv("a,,c\nd,e,")).toEqual([["a", "", "c"], ["d", "e", ""]]);
  });

  it("allows a newline inside quotes", () => {
    expect(parseCsv('"line one\nline two",x')).toEqual([["line one\nline two", "x"]]);
  });
});

describe("parseDate", () => {
  it("reads ISO and US dates, and refuses impossible ones", () => {
    expect(parseDate("2026-11-22")).toBe("2026-11-22");
    expect(parseDate("11/03/2026")).toBe("2026-11-03");
    expect(parseDate("1/3/26")).toBe("2026-01-03");
    expect(parseDate("02/30/2026")).toBeNull();
    expect(parseDate("not a date")).toBeNull();
  });
});

describe("detectSource", () => {
  it("tells the two formats apart by content", () => {
    expect(detectSource(parseCsv(ROCKET))).toBe("rocket_money");
    expect(detectSource(parseCsv(BOFA))).toBe("bofa_statement");
    expect(detectSource(parseCsv("foo,bar\n1,2"))).toBeNull();
  });
});

describe("Rocket Money export", () => {
  const result = parseRocketMoney(ROCKET);

  it("skips Ignored From rows and reports unreadable ones by line", () => {
    expect(result.ignored).toBe(1);
    expect(result.invalid).toEqual([{ line: 12, reason: "unreadable date" }]);
    expect(result.rows).toHaveLength(9);
  });

  it("keeps Rocket Money's sign (positive = out) and reads quoted thousands", () => {
    const byDesc = Object.fromEntries(result.rows.map((r) => [r.description, r.amount_cents]));
    expect(byDesc["PUBLIX #1017 11/22 PURCHASE NORTH MIAMI FL"]).toBe(8743);
    expect(byDesc["TARGET 00012345 NORTH MIAMI FL"]).toBe(104520);
    expect(byDesc["ACME CORP DES:PAYROLL ID:000123"]).toBe(-341255);
    expect(byDesc["ZELLE TO RENATO, RENT NOV"]).toBe(250000);
  });

  it("builds one synthetic import account per institution and account name", () => {
    const accounts = new Map(result.rows.map((r) => [r.account.provider_account_id, r.account]));
    expect([...accounts.keys()].sort()).toEqual([
      "import:Bank of America:Adv Plus Banking",
      "import:Capital One:Cap One-Venture",
    ]);
    expect(accounts.get("import:Capital One:Cap One-Venture")).toMatchObject({ type: "credit", last_four: "4821" });
    expect(accounts.get("import:Bank of America:Adv Plus Banking")).toMatchObject({ type: "depository", last_four: "7702" });
  });

  it("two identical coffees on the same day stay two rows, with stable distinct ids", () => {
    const coffees = result.rows.filter((r) => r.description.startsWith("STARBUCKS"));
    expect(coffees).toHaveLength(2);
    expect(coffees[0].provider_txn_id).not.toBe(coffees[1].provider_txn_id);
    const again = parseRocketMoney(ROCKET).rows.filter((r) => r.description.startsWith("STARBUCKS"));
    expect(again.map((r) => r.provider_txn_id)).toEqual(coffees.map((r) => r.provider_txn_id));
  });

  it("re-importing the same file yields exactly the same ids (so the upsert adds nothing)", () => {
    expect(parseRocketMoney(ROCKET).rows.map((r) => r.provider_txn_id)).toEqual(result.rows.map((r) => r.provider_txn_id));
  });

  it("rules first, category fallback second, Uncategorized needs review", () => {
    const groups = Object.fromEntries(
      result.rows.map((r) => [
        r.description,
        assignGroup(SEED_RULES, { description: r.description, amount_cents: r.amount_cents }, { rocketMoneyCategory: r.rocket_money_category }),
      ])
    );
    expect(groups["PUBLIX #1017 11/22 PURCHASE NORTH MIAMI FL"]).toEqual({ group_key: "groceries", group_source: "rule" });
    expect(groups["ZELLE TO RENATO, RENT NOV"]).toEqual({ group_key: "housing", group_source: "rule" });
    expect(groups["ACME CORP DES:PAYROLL ID:000123"]).toEqual({ group_key: "not_spending", group_source: "rule" });
    expect(groups["INTEREST CHARGE ON PURCHASES"]).toEqual({ group_key: "interest_fees", group_source: "rule" });
    expect(groups["TARGET 00012345 NORTH MIAMI FL"]).toEqual({ group_key: "shopping", group_source: "default" });
    expect(groups["DUOLINGO APPSTORE"]).toEqual({ group_key: "subscriptions", group_source: "default" });
    expect(groups["UBER *TRIP HELP.UBER.COM"]).toEqual({ group_key: null, group_source: null });
  });

  it("refuses a file that is not a Rocket Money export", () => {
    expect(() => parseRocketMoney(BOFA)).toThrow(ImportFormatError);
  });
});

describe("Bank of America statement", () => {
  const result = parseBofaStatement(BOFA, { name: "Adv Plus Banking", last_four: "7702" });

  it("finds the header after the summary block (line 8) and skips the beginning balance", () => {
    expect(parseCsv(BOFA)[7]).toEqual(["Date", "Description", "Amount", "Running Bal."]);
    expect(result.rows).toHaveLength(9);
    expect(result.rows[0]).toMatchObject({ line: 10, posted_on: "2026-11-03" });
    expect(result.invalid).toEqual([]);
  });

  it("flips BofA's sign (negative = out) to ours and reads quoted thousands", () => {
    const amounts = result.rows.map((r) => [r.description, r.amount_cents]);
    expect(amounts).toEqual([
      ["PUBLIX #1017 11/22 PURCHASE NORTH MIAMI FL", 8743],
      ["ZELLE TO MARINO HERNAN ON 09/02 REF # WFCT22LSW4Z7 LOAN REPAYMENT", 50000],
      ["WT 2026090100620637 BANCOLOMBIA S.A ORG=1/YOLANDA LEYTO MOREN", -125000],
      ["ZELLE TO MARINO HERNAN ON 09/02 REF # WFCT22LSYP8D", 125000],
      ["CHASE CREDIT CRD DES:EPAY ID:9873240474", 120000],
      ["CITY OF NORTH MIAMI, FL UTILITY", 6410],
      ["ACME CORP DES:PAYROLL ID:000123", -341255],
      ["OVERDRAFT ITEM FEE", 3500],
      ["SUPABASE 11/26 PURCHASE SINGAPORE", 2500],
    ]);
  });

  it("the parsed rows reconcile to the statement's own summary", () => {
    const net = result.rows.reduce((n, r) => n + r.amount_cents, 0);
    // Beginning 4,665.89 - net out = ending 6,166.91
    expect(466589 - net).toBe(616691);
  });

  it("all rows land on one depository import account", () => {
    const ids = new Set(result.rows.map((r) => r.account.provider_account_id));
    expect([...ids]).toEqual(["import:Bank of America:Adv Plus Banking"]);
    expect(result.rows[0].account).toMatchObject({ type: "depository", last_four: "7702" });
  });

  it("groups the statement with the seed rules", () => {
    const g = (d: string) =>
      assignGroup(SEED_RULES, { description: d, amount_cents: 0 }).group_key;
    expect(result.rows.map((r) => g(r.description))).toEqual([
      "groceries", "debt", "pass_through", "pass_through", "not_spending", null, "not_spending", "interest_fees", "bankforge",
    ]);
  });

  it("refuses a file without the statement header", () => {
    expect(() => parseBofaStatement(ROCKET, { name: "x" })).toThrow(ImportFormatError);
  });
});

describe("synthetic provider_txn_id", () => {
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");

  it("is 'import:' + sha256(posted_on|amount_cents|description), the shared formula", () => {
    expect(syntheticTxnId("2026-11-03", 8743, "PUBLIX #1017 11/22 PURCHASE NORTH MIAMI FL")).toBe(
      `import:${sha("2026-11-03|8743|PUBLIX #1017 11/22 PURCHASE NORTH MIAMI FL")}`
    );
    expect(syntheticTxnId("2026-11-03", -125000, "  X  ")).toBe(`import:${sha("2026-11-03|-125000|X")}`);
  });

  it("the first occurrence uses the plain formula; later identical rows get #n", () => {
    expect(syntheticTxnId("2026-11-23", 645, "S", 2)).toBe(`import:${sha("2026-11-23|645|S#2")}`);
    const bofa = parseBofaStatement(BOFA, { name: "Adv Plus Banking" }).rows[0];
    expect(bofa.provider_txn_id).toBe(syntheticTxnId(bofa.posted_on, bofa.amount_cents, bofa.description));
  });

  it("occurrences are counted per account", () => {
    expect(dedupeKey("import:A:B", "2026-11-03", 8743, " X ")).toBe(dedupeKey("import:A:B", "2026-11-03", 8743, "X"));
    expect(dedupeKey("import:A:B", "2026-11-03", 8743, "X")).not.toBe(dedupeKey("import:A:C", "2026-11-03", 8743, "X"));
  });
});
