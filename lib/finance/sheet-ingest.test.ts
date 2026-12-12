import { describe, expect, it } from "vitest";
import { buildSheetPayload, columnLetter, samePayload, type SheetScriptInput } from "./sheet-ingest";
import { parseSheet } from "./sheet";

const money = (c: number) => (c < 0 ? `($${(-c / 100).toFixed(2)})` : `$${(c / 100).toFixed(2)} `);

/** A sheet with 20 weekly columns from Fri 2026-10-02, one bill each week per section, subtotals that add up. */
function sheet(opts: { breakWeek?: number } = {}): SheetScriptInput {
  const weeks = 20;
  const grid: string[][] = Array.from({ length: 46 }, () => Array.from({ length: weeks }, () => ""));
  let fz = 100000;
  let ym = 50000;
  for (let c = 0; c < weeks; c++) {
    const d = new Date(Date.UTC(2026, 9, 2 + 7 * c));
    grid[0][c] = `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`;
    grid[1][c] = money(-1000); // row 2: Fernando spends $10
    grid[25][c] = money(-500); // row 26: Yenny spends $5
    fz -= 1000;
    ym -= 500;
    grid[24][c] = money(fz + (opts.breakWeek === c ? 1 : 0)); // row 25
    grid[43][c] = money(ym); // row 44
    grid[45][c] = money(fz + ym + (opts.breakWeek === c ? 1 : 0)); // row 46
  }
  const labels = Array.from({ length: 46 }, (_, r) => [`Row ${r + 1}`, "", r === 1 ? "1st" : ""]);
  const bg = Array.from({ length: weeks }, (_, c) => (c < 9 ? "#FF99FF" : "#ffffff"));
  return { sheet_id: "s", tab: "t", labels, grid, bg25: bg, bg44: bg.map(() => "#ffffff") };
}

describe("sheet snapshot built by code, not by Claude", () => {
  it("takes 7 weeks before the current week to 10 after, in the shape the Cash flow page reads", () => {
    const r = buildSheetPayload(sheet(), "2026-12-12"); // Sat Dec 12 is in the week ending Fri Dec 18 (column 11)
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payload.values[0][0]).toBe("10/30/2026"); // column 11 - 7 = 4
    expect(r.payload.values[0].length).toBe(16); // columns 4..19 (the sheet ends before +10)
    expect(r.payload.first_column).toBe(columnLetter(4 + 4)); // D + 4 = H
    expect(r.payload.reconciled_fz?.slice(0, 6)).toEqual([true, true, true, true, true, false]); // purple until column 8, any case
    expect(r.payload.reconciled_ym?.every((x) => !x)).toBe(true);
    const weeks = parseSheet(r.payload);
    expect(weeks).toHaveLength(16);
    expect(weeks[0].fz.items[0]).toMatchObject({ row: 2, cents: -1000, isBill: true });
  });

  it("refuses a week whose subtotal doesn't add up, naming the week and row", () => {
    const r = buildSheetPayload(sheet({ breakWeek: 12 }), "2026-12-12");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/12\/25\/2026: row 25/);
  });

  it("says so when no column holds today's week", () => {
    const r = buildSheetPayload(sheet(), "2027-06-01");
    expect(r).toMatchObject({ ok: false });
  });

  it("treats the same data with keys in another order as unchanged", () => {
    expect(samePayload({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 })).toBe(true);
    expect(samePayload({ a: 1 }, { a: 2 })).toBe(false);
  });

  it("names columns past Z", () => {
    expect([columnLetter(4), columnLetter(26), columnLetter(27), columnLetter(52)]).toEqual(["D", "Z", "AA", "AZ"]);
  });
});
