import { describe, expect, it } from "vitest";
import { detectRecurring, safeToSpend, type HistoryRow } from "./recurring";

const row = (posted_on: string, amount_cents: number, description: string, group_key: string | null = "debt"): HistoryRow => ({
  posted_on, amount_cents, description, counterparty: null, group_key,
});

describe("detectRecurring", () => {
  const rows: HistoryRow[] = [
    // Two Toyota loans, different amounts, stay separate.
    row("2026-09-02", 38836, "SETOYOTA FIN/EZP DES:AUTO FINAN ID:1"),
    row("2026-10-02", 38836, "SETOYOTA FIN/EZP DES:AUTO FINAN ID:2"),
    row("2026-11-03", 38836, "SETOYOTA FIN/EZP DES:AUTO FINAN ID:3"),
    row("2026-09-28", 57500, "SETOYOTA FIN/EZP DES:AUTO FINAN ID:4"),
    row("2026-10-28", 57500, "SETOYOTA FIN/EZP DES:AUTO FINAN ID:5"),
    row("2026-11-28", 57500, "SETOYOTA FIN/EZP DES:AUTO FINAN ID:6"),
    // Biweekly paycheck.
    row("2026-10-31", -482000, "CITY NATL OF FL DES:PPDPAYROLL ID:1", "income"),
    row("2026-11-14", -482000, "CITY NATL OF FL DES:PPDPAYROLL ID:2", "income"),
    row("2026-11-28", -482000, "CITY NATL OF FL DES:PPDPAYROLL ID:3", "income"),
    // Card payments are transfers, never bills.
    row("2026-09-05", 90000, "PAYMENT THANK YOU", "card_payment"),
    row("2026-10-05", 90000, "PAYMENT THANK YOU", "card_payment"),
    row("2026-11-05", 90000, "PAYMENT THANK YOU", "card_payment"),
    // A subscription that stopped in August.
    row("2026-06-10", 1500, "HULU 877", "subscriptions"),
    row("2026-07-10", 1500, "HULU 877", "subscriptions"),
    row("2026-08-10", 1500, "HULU 877", "subscriptions"),
  ];
  const items = detectRecurring(rows, "2026-12-09");

  it("finds both loans, the paycheck, and nothing else", () => {
    expect(items.map((i) => `${i.name}:${i.amount_cents}:${i.next_on}`).sort()).toEqual([
      "Payroll · City National:482000:2026-12-12",
      "Toyota Financial:38836:2026-12-03".replace("2026-12-03", "2027-01-03"),
      "Toyota Financial:57500:2026-12-28",
    ].sort());
  });

  it("puts payday first among income and works out safe to spend", () => {
    const s = safeToSpend(150000, items, "2026-12-09");
    expect(s.payday?.next_on).toBe("2026-12-12");
    expect(s.safeCents).toBe(150000);
    expect(safeToSpend(null, items, "2026-12-09").safeCents).toBeNull();
  });
});
