import { describe, expect, it } from "vitest";
import { learnCategories } from "./learn";

describe("learnCategories", () => {
  const known = [
    { description: "WHOLEFDS NMI 10184", counterparty: "Whole Foods", group_key: "groceries" },
    { description: "WHOLE FOODS MARKET", counterparty: null, group_key: "groceries" },
    { description: "WHOLEFDS NMI", counterparty: null, group_key: "groceries" },
    { description: "ZELLE TO LIZETH", counterparty: null, group_key: "other" },
    { description: "ZELLE TO LIZETH", counterparty: null, group_key: "kids" },
    { description: "ONCE ONLY CAFE", counterparty: null, group_key: "dining" },
  ];
  it("files a feed row by what history mostly called that merchant", () => {
    const open = [
      { id: "a", description: "WHOLEFDS SSC #  12/05 #XXXXX2224 PURCHASE   WHOLEFDS SSC #10   NORTH MIAMI   FL", counterparty: null },
      { id: "b", description: "ZELLE TO LIZETH", counterparty: null },
      { id: "c", description: "ONCE ONLY CAFE", counterparty: null },
    ];
    // a: 3 of 3 groceries. b: split 50/50, left for a person. c: seen once, left.
    expect(learnCategories(known, open)).toEqual([{ id: "a", group_key: "groceries" }]);
  });
});
