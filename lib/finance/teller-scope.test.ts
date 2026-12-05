import { describe, expect, it } from "vitest";
import { isAllowedTellerPath, READ_ONLY_PRODUCTS } from "./teller-scope";

describe("Teller read-only scope", () => {
  it("Connect asks only for transactions and balance", () => {
    expect([...READ_ONLY_PRODUCTS]).toEqual(["transactions", "balance"]);
  });

  it("allows accounts, one account, its transactions and its balances", () => {
    for (const p of ["/accounts", "/accounts/acc_oiin624kqjrg2mp2ea000", "/accounts/acc_1/transactions", "/accounts/acc_1/balances"]) {
      expect(isAllowedTellerPath(p)).toBe(true);
    }
  });

  it("refuses payments, identity, verify and anything else", () => {
    for (const p of [
      "/accounts/acc_1/payments",
      "/accounts/acc_1/payments/payees",
      "/accounts/acc_1/details",
      "/identity",
      "/payees",
      "/accounts/acc_1/transactions/txn_1/../../payments",
      "/accounts/acc_1/transactions/txn_1",
      "/enrollments",
      "/",
    ]) {
      expect(isAllowedTellerPath(p)).toBe(false);
    }
  });
});
