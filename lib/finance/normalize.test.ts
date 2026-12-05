import { describe, expect, it } from "vitest";
import {
  addDays,
  daysBetween,
  localDate,
  normalizeTellerTransaction,
  parseCents,
  tellerAmountToCents,
  tellerBalanceToCents,
  type TellerTransaction,
} from "./normalize";

describe("parseCents", () => {
  it("reads decimals exactly, with no float drift", () => {
    expect(parseCents("0.1")).toBe(10);
    expect(parseCents("0.29")).toBe(29); // 0.29 * 100 = 28.999999999999996 in floats
    expect(parseCents("1.005")).toBe(101); // half away from zero on the third digit
    expect(parseCents("1.004")).toBe(100);
    expect(parseCents("19.99")).toBe(1999);
    expect(parseCents("86.46")).toBe(8646);
    expect(parseCents("3")).toBe(300);
    expect(parseCents(".5")).toBe(50);
  });

  it("handles signs, currency symbols, thousands and accounting negatives", () => {
    expect(parseCents("-86.46")).toBe(-8646);
    expect(parseCents("+42.47")).toBe(4247);
    expect(parseCents("4,665.89")).toBe(466589);
    expect(parseCents("-1,250.00")).toBe(-125000);
    expect(parseCents("$1,045.20")).toBe(104520);
    expect(parseCents("(12.00)")).toBe(-1200);
    expect(parseCents("  28575.02 ")).toBe(2857502);
  });

  it("refuses what it cannot read instead of returning zero", () => {
    expect(parseCents("")).toBeNull();
    expect(parseCents(null)).toBeNull();
    expect(parseCents("abc")).toBeNull();
    expect(parseCents("1,2")).toBeNull();
    expect(parseCents("12.3.4")).toBeNull();
    expect(parseCents("-")).toBeNull();
  });

  it("never yields negative zero", () => {
    expect(Object.is(parseCents("-0.00"), 0)).toBe(true);
    expect(Object.is(tellerAmountToCents("0.00", "depository"), 0)).toBe(true);
  });
});

describe("Teller sign -> ours (positive = money out)", () => {
  it("depository: Teller negative is money out, so it flips", () => {
    expect(tellerAmountToCents("-42.47", "depository")).toBe(4247);
    expect(tellerAmountToCents("2500.00", "depository")).toBe(-250000);
  });

  it("credit: Teller positive is a charge, so it keeps", () => {
    expect(tellerAmountToCents("87.43", "credit")).toBe(8743);
    expect(tellerAmountToCents("-1200.00", "credit")).toBe(-120000);
  });
});

const txn = (over: Partial<TellerTransaction> = {}): TellerTransaction => ({
  id: "txn_oiluj93igokseo0i3a005",
  account_id: "acc_oiin624kqjrg2mp2ea000",
  amount: "-42.47",
  date: "2023-07-13",
  description: "ATM Withdrawal",
  details: { processing_status: "complete", category: "service", counterparty: { name: "CARDTRONICS", type: "organization" } },
  status: "posted",
  running_balance: null,
  type: "atm",
  ...over,
});

describe("normalizeTellerTransaction", () => {
  it("maps a documented Teller transaction to our row", () => {
    expect(normalizeTellerTransaction(txn(), "depository")).toEqual({
      provider_txn_id: "txn_oiluj93igokseo0i3a005",
      posted_on: "2023-07-13",
      amount_cents: 4247,
      description: "ATM Withdrawal",
      counterparty: "CARDTRONICS",
      provider_category: "service",
      status: "posted",
    });
  });

  it("keeps pending as pending and tolerates missing details", () => {
    const row = normalizeTellerTransaction(txn({ status: "pending", details: null, amount: "86.46" }), "credit");
    expect(row).toMatchObject({ status: "pending", counterparty: null, provider_category: null, amount_cents: 8646 });
  });

  it("refuses a malformed amount or date rather than storing $0", () => {
    expect(() => normalizeTellerTransaction(txn({ amount: "n/a" }), "depository")).toThrow();
    expect(() => normalizeTellerTransaction(txn({ date: "13/07/2023" }), "depository")).toThrow();
  });
});

describe("balances and dates", () => {
  it("uses ledger, falls back to available", () => {
    expect(tellerBalanceToCents({ account_id: "a", ledger: "28575.02", available: "28000.00" })).toBe(2857502);
    expect(tellerBalanceToCents({ account_id: "a", ledger: null, available: "1,204.11" })).toBe(120411);
    expect(tellerBalanceToCents({ account_id: "a", ledger: null, available: null })).toBeNull();
  });

  it("local date is the household's, not UTC's", () => {
    // 02:30 UTC on Dec 5 is still Dec 4 in Miami.
    expect(localDate(new Date("2026-12-05T02:30:00Z"))).toBe("2026-12-04");
    expect(localDate(new Date("2026-12-05T15:00:00Z"))).toBe("2026-12-05");
  });

  it("day arithmetic crosses month ends", () => {
    expect(addDays("2026-11-28", 5)).toBe("2026-12-03");
    expect(addDays("2026-03-01", -10)).toBe("2026-02-19");
    expect(daysBetween("2026-11-28", "2026-12-03")).toBe(5);
  });
});
