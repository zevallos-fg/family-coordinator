import { describe, expect, it } from "vitest";
import {
  assignGroup,
  matchGroup,
  reapplyRules,
  rocketMoneyCategoryGroup,
  ROCKET_MONEY_CATEGORY_MAP,
  SEED_RULES,
  sortRules,
  type Rule,
} from "./groups";

const group = (description: string, amount_cents = 1000) => matchGroup(SEED_RULES, { description, amount_cents });

describe("seed rules on the household's real descriptions", () => {
  it.each([
    ["PUBLIX #1017 11/22 PURCHASE NORTH MIAMI FL", "groceries"],
    ["ZELLE TO MARINO HERNAN ON 09/02 REF # WFCT22LSW4Z7 LOAN REPAYMENT", "debt"],
    ["ZELLE TO MARINO HERNAN ON 09/02 REF # WFCT22LSYP8D", "pass_through"],
    ["WT 2026090100620637 BANCOLOMBIA S.A ORG=1/YOLANDA LEYTO MOREN", "pass_through"],
    ["SUPABASE 11/26 PURCHASE SINGAPORE", "bankforge"],
    ["CHASE CREDIT CRD DES:EPAY ID:9873240474", "not_spending"],
    ["INTEREST CHARGE ON PURCHASES", "interest_fees"],
    ["LATE FEE FOR PAYMENT DUE", "interest_fees"],
  ])("%s -> %s", (description, expected) => {
    expect(group(description)).toBe(expected);
  });

  it("a fee is never read as a transfer", () => {
    expect(group("OVERDRAFT ITEM FEE")).toBe("interest_fees");
    expect(group("OVERDRAFT PROTECTION FROM SAV 1234")).toBe("not_spending");
  });

  it("has no bare AUTOPAY rule: a known biller keeps its group, an unknown one needs review", () => {
    expect(group("FPL DIRECT DEBIT AUTOPAY")).toBe("housing");
    expect(group("SOME LENDER AUTOPAY")).toBeNull();
  });

  it("is the same 78 rules fn_fin_seed_rules writes", () => {
    expect(SEED_RULES).toHaveLength(78);
  });

  it("matching is case-insensitive", () => {
    expect(group("Publix Super Market #1017")).toBe("groceries");
  });

  it("an unknown merchant stays null (needs review)", () => {
    expect(group("UBER *TRIP HELP.UBER.COM")).toBeNull();
  });
});

describe("rule semantics (mirror of fn_fin_apply_rules)", () => {
  it("lower priority runs first, regardless of input order", () => {
    const rules: Rule[] = [
      { priority: 100, match_text: "ZELLE", group_key: "other" },
      { priority: 10, match_text: "ZELLE", group_key: "debt" },
    ];
    expect(matchGroup(rules, { description: "ZELLE TO X", amount_cents: 1 })).toBe("debt");
  });

  it("on equal priority the longer (more specific) text wins", () => {
    const rules: Rule[] = [
      { priority: 100, match_text: "COSTCO", group_key: "groceries" },
      { priority: 100, match_text: "COSTCO GAS", group_key: "transport" },
    ];
    expect(sortRules(rules)[0].match_text).toBe("COSTCO GAS");
    expect(matchGroup(rules, { description: "COSTCO GAS #1234", amount_cents: 1 })).toBe("transport");
    expect(matchGroup(rules, { description: "COSTCO WHSE #1234", amount_cents: 1 })).toBe("groceries");
  });

  it("final tie-break is id, as in the SQL order by", () => {
    const rules: Rule[] = [
      { id: "b", priority: 100, match_text: "ACME", group_key: "other" },
      { id: "a", priority: 100, match_text: "ACME", group_key: "shopping" },
    ];
    expect(matchGroup(rules, { description: "ACME", amount_cents: 1 })).toBe("shopping");
  });

  it("owner, account type and absolute amount narrow a rule only when set", () => {
    const rules: Rule[] = [
      { priority: 10, match_text: "ZELLE TO RENATO", group_key: "housing", amount_cents: 250000 },
      { priority: 20, match_text: "AMAZON", group_key: "kids", owner_label: "Yenny" },
      { priority: 30, match_text: "AMAZON", group_key: "shopping", account_type: "credit" },
    ];
    expect(matchGroup(rules, { description: "ZELLE TO RENATO", amount_cents: 250000 })).toBe("housing");
    expect(matchGroup(rules, { description: "ZELLE TO RENATO", amount_cents: -250000 })).toBe("housing");
    expect(matchGroup(rules, { description: "ZELLE TO RENATO", amount_cents: 10000 })).toBeNull();
    expect(matchGroup(rules, { description: "AMAZON MKTPL", amount_cents: 1, owner_label: "Yenny" })).toBe("kids");
    expect(
      matchGroup(rules, { description: "AMAZON MKTPL", amount_cents: 1, owner_label: "Fernando", account_type: "credit" })
    ).toBe("shopping");
    expect(
      matchGroup(rules, { description: "AMAZON MKTPL", amount_cents: 1, owner_label: "Fernando", account_type: "depository" })
    ).toBeNull();
  });
});

describe("re-running rules on existing rows (fn_fin_apply_rules)", () => {
  const base = { description: "TARGET 00012345", amount_cents: 104520 };
  const rules: Rule[] = [{ priority: 100, match_text: "TARGET", group_key: "kids" }];

  it("never touches a person's choice", () => {
    expect(reapplyRules(rules, { ...base, group_key: "one_off", group_source: "manual" })).toEqual({
      group_key: "one_off",
      group_source: "manual",
    });
  });

  it("a matching rule replaces the Rocket Money fallback", () => {
    expect(reapplyRules(rules, { ...base, group_key: "shopping", group_source: "default" })).toEqual({
      group_key: "kids",
      group_source: "rule",
    });
  });

  it("with no matching rule, a fallback stays and a stale rule assignment goes back to review", () => {
    expect(reapplyRules([], { ...base, group_key: "shopping", group_source: "default" })).toEqual({
      group_key: "shopping",
      group_source: "default",
    });
    expect(reapplyRules([], { ...base, group_key: "kids", group_source: "rule" })).toEqual({
      group_key: null,
      group_source: null,
    });
  });
});

describe("Rocket Money category fallback", () => {
  it("applies only when no rule matched, with source 'default'", () => {
    expect(
      assignGroup(SEED_RULES, { description: "TARGET 00012345", amount_cents: 104520 }, { rocketMoneyCategory: "Shopping" })
    ).toEqual({ group_key: "shopping", group_source: "default" });
  });

  it("a rule beats the category", () => {
    // Rocket Money calls the loan repayment a transfer; the rule says debt.
    expect(
      assignGroup(
        SEED_RULES,
        { description: "ZELLE TO MARINO HERNAN ON 09/02 REF # WFCT22LSW4Z7 LOAN REPAYMENT", amount_cents: 50000 },
        { rocketMoneyCategory: "Internal Transfers" }
      )
    ).toEqual({ group_key: "debt", group_source: "rule" });
  });

  it("Uncategorized and unknown categories stay null; non-Rocket rows never fall back", () => {
    expect(assignGroup(SEED_RULES, { description: "UBER *TRIP", amount_cents: 2310 }, { rocketMoneyCategory: "Uncategorized" }))
      .toEqual({ group_key: null, group_source: null });
    expect(assignGroup(SEED_RULES, { description: "UBER *TRIP", amount_cents: 2310 })).toEqual({
      group_key: null,
      group_source: null,
    });
  });

  it("maps every category the contract lists", () => {
    expect(rocketMoneyCategoryGroup("Dining & Drinks")).toBe("dining");
    expect(rocketMoneyCategoryGroup("Loan Repayment Da")).toBe("debt");
    expect(rocketMoneyCategoryGroup("Entertainment & Rec.")).toBe("subscriptions");
    expect(rocketMoneyCategoryGroup("Business")).toBe("bankforge");
    expect(rocketMoneyCategoryGroup("Credit Card Payment")).toBe("not_spending");
    expect(rocketMoneyCategoryGroup(" Groceries ")).toBe("groceries");
    expect(Object.keys(ROCKET_MONEY_CATEGORY_MAP)).toHaveLength(32);
    const valid = new Set([
      "housing", "debt", "interest_fees", "kids", "groceries", "dining", "shopping", "transport",
      "subscriptions", "health", "travel", "one_off", "other", "bankforge", "not_spending", "pass_through",
    ]);
    for (const g of Object.values(ROCKET_MONEY_CATEGORY_MAP)) expect(valid.has(g)).toBe(true);
    for (const r of SEED_RULES) expect(valid.has(r.group_key)).toBe(true);
  });
});

import { ruleMatches as ruleMatchesSpacing } from "./groups";

describe("rule spacing", () => {
  it("treats runs of spaces in bank text as one", () => {
    const rule = { match_text: "ZELLE TO RENATO", group_key: "housing", priority: 100, owner_label: null, account_type: null, amount_cents: null, id: "r" };
    const txn = { description: "ZELLE TO  RENATO ON 12/07 REF # X", owner_label: "Household", account_type: "depository", amount_cents: 92000 };
    expect(ruleMatchesSpacing(rule as never, txn as never)).toBe(true);
  });
});
