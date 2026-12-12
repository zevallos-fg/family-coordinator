/**
 * Builds the cash-flow sheet snapshot from what the sheet's own Apps Script
 * sends (docs/finance/sheet-sync.gs), with the same checks the Claude scheduled
 * run used to do by hand. Moving this out of Claude (2026-12-12 usage check)
 * means the daily copy costs no tokens at all.
 *
 * Input, as the script reads it with getDisplayValues/getBackgrounds:
 *   labels   A1:C46
 *   grid     D1:<last>46 (every week column)
 *   bg25/bg44  background colours of rows 25 and 44 for the same columns
 * Output: the SheetPayload the Cash flow page already reads (lib/finance/sheet.ts),
 * for a window of 7 weeks before the current week to 10 after.
 */
import { parseMoney, parseSheetDate, SECTION_ROWS, type SheetPayload } from "./sheet";
import { addDays } from "./normalize";

export type SheetScriptInput = {
  sheet_id: string;
  tab: string;
  labels: string[][];
  grid: string[][];
  bg25: string[];
  bg44: string[];
};

export type IngestResult =
  | { ok: true; payload: SheetPayload }
  | { ok: false; error: string };

const FIRST_DATA_COLUMN = 4; // D
const ROWS = 46;
const BEFORE = 7;
const AFTER = 10;
/** The purple a reconciled subtotal is painted: red 1, green 0.6, blue 1. */
const PURPLE = "#ff99ff";

export function columnLetter(n: number): string {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/** Trailing blanks dropped and a blank row as [], the shape the Sheets API returns. */
function trimRow(row: string[] | undefined): string[] {
  const r = (row ?? []).map((c) => (c ?? "").toString());
  let end = r.length;
  while (end > 0 && r[end - 1].trim() === "") end--;
  return r.slice(0, end);
}

/** Rows 45-46 of column A-C are blank; the Sheets API leaves them out, so this does too. */
function dropTrailingEmptyRows(rows: string[][]): string[][] {
  let end = rows.length;
  while (end > 0 && rows[end - 1].length === 0) end--;
  return rows.slice(0, end);
}

export function buildSheetPayload(input: SheetScriptInput, today: string): IngestResult {
  if (!Array.isArray(input.labels) || !Array.isArray(input.grid) || input.grid.length === 0) {
    return { ok: false, error: "The script sent no sheet data." };
  }
  const header = input.grid[0] ?? [];
  // The week containing today: its Friday is today or later, and its Saturday is today or earlier.
  const current = header.findIndex((h) => {
    const end = parseSheetDate(h);
    return end !== null && end >= today && addDays(end, -6) <= today;
  });
  if (current < 0) return { ok: false, error: `No week column in row 1 contains ${today}.` };

  const start = Math.max(0, current - BEFORE);
  const stop = Math.min(header.length, current + AFTER + 1);
  const values: string[][] = [];
  for (let r = 0; r < ROWS; r++) values.push(trimRow((input.grid[r] ?? []).slice(start, stop)));
  const purple = (bg: string[] | undefined, i: number) => (bg?.[start + i] ?? "").toLowerCase() === PURPLE;
  const width = stop - start;

  const payload: SheetPayload = {
    labels: dropTrailingEmptyRows(Array.from({ length: ROWS }, (_, r) => trimRow(input.labels[r]))),
    first_column: columnLetter(FIRST_DATA_COLUMN + start),
    values,
    reconciled_fz: Array.from({ length: width }, (_, i) => purple(input.bg25, i)),
    reconciled_ym: Array.from({ length: width }, (_, i) => purple(input.bg44, i)),
  };

  // To the cent, for every window column after the first: each running subtotal
  // is the previous one plus its section, and row 46 is the two subtotals.
  const cell = (row: number, col: number) => parseMoney((values[row - 1] ?? [])[col]);
  for (let c = 1; c < width; c++) {
    const week = (values[0] ?? [])[c] || `column ${columnLetter(FIRST_DATA_COLUMN + start + c)}`;
    for (const s of ["fz", "ym"] as const) {
      const { first, last, subtotal } = SECTION_ROWS[s];
      const prev = cell(subtotal, c - 1);
      const now = cell(subtotal, c);
      if (prev === null || now === null) continue; // a blank subtotal can't be checked
      let sum = 0;
      for (let r = first; r <= last; r++) sum += cell(r, c) ?? 0;
      if (prev + sum !== now) return { ok: false, error: `Week ${week}: row ${subtotal} doesn't add up (off by ${((now - prev - sum) / 100).toFixed(2)}).` };
    }
    const fz = cell(25, c);
    const ym = cell(44, c);
    const both = cell(46, c);
    if (fz !== null && ym !== null && both !== null && fz + ym !== both) {
      return { ok: false, error: `Week ${week}: row 46 isn't row 25 plus row 44.` };
    }
  }
  return { ok: true, payload };
}

/** Equal as data, key order ignored: the "nothing changed, save nothing" test. */
export function samePayload(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}
