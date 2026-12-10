import { formatCents } from "@/lib/finance/ui";
import { isOff, type SectionCheck } from "@/lib/finance/sheet";
import { Card, FALLING_TEXT, RISING_TEXT } from "./parts";

const SHEET_URL = "https://docs.google.com/spreadsheets/d/16YV0QaKDum4VFBt5qYzhLimbontoWxx3ElPWfSol8zE/edit";
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const signed = (c: number) => `${c < 0 ? "−" : "+"}${formatCents(Math.abs(c), { whole: true })}`;

function ago(iso: string, now: Date) {
  const mins = Math.round((now.getTime() - Date.parse(iso)) / 60_000);
  if (mins < 60) return `${Math.max(1, mins)} min ago`;
  const h = Math.round(mins / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

/**
 * The cash-flow Google Sheet checked against the bank feed, per person: each
 * past Friday's sheet subtotal against the checking balance that day, this
 * week's plan against the bank now plus what's still to post, bills planned
 * that never went out, and weeks ahead the sheet runs below $0.
 */
export function SheetCheckCard({ sheet, now, today }: { sheet: { takenAt: string; checks: SectionCheck[] } | null; now: Date; today: string }) {
  if (!sheet) {
    return (
      <Card className="p-4">
        <h2 className="text-sm font-medium text-stone-800">Cash-flow sheet</h2>
        <p className="mt-1 text-sm text-stone-500">
          The sheet hasn&apos;t been read into the app yet. Once the daily read runs, this card checks it against the bank.
        </p>
      </Card>
    );
  }
  const flags = sheet.checks.reduce(
    (n, c) =>
      n +
      c.tieOuts.filter((t) => isOff(t.diffCents)).length +
      c.missed.length +
      c.shortWeeks.length +
      (c.current && isOff(c.current.diffCents) ? 1 : 0),
    0
  );

  return (
    <Card className="p-4">
      <div data-testid="sheet-check">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-medium text-stone-800">
            Cash-flow sheet vs bank{" "}
            <a href={SHEET_URL} target="_blank" rel="noreferrer" className="text-xs font-normal text-stone-500 underline">
              open sheet
            </a>
          </h2>
          <span className={`text-xs font-medium ${flags ? "text-amber-500" : FALLING_TEXT}`}>
            {flags ? `${flags} to look at` : "All tied"}
          </span>
        </div>
        <p className="text-[11px] text-stone-500">Sheet read {ago(sheet.takenAt, now)} · bank from the last sync</p>

        <div className="mt-3 space-y-4">
          {sheet.checks.map((c) => (
            <SectionBlock key={c.section} c={c} today={today} />
          ))}
        </div>
      </div>
    </Card>
  );
}

function SectionBlock({ c, today }: { c: SectionCheck; today: string }) {
  const offWeeks = c.tieOuts.filter((t) => isOff(t.diffCents));
  return (
    <section data-testid={`sheet-${c.section}`}>
      <h3 className="text-xs font-medium uppercase tracking-wide text-stone-400">{c.who}</h3>

      {c.current ? (
        <div className="mt-1 rounded-xl bg-stone-50 px-3 py-2 text-sm ring-1 ring-stone-100">
          <p className="text-stone-700">
            This week (to Fri {day(c.current.end)}): sheet plans{" "}
            <span className="tabular-nums">{c.current.sheetCents === null ? "—" : formatCents(c.current.sheetCents, { whole: true })}</span>
          </p>
          <p className="text-xs text-stone-500">
            Bank now {formatCents(c.current.bankNowCents, { whole: true })}
            {c.current.stillToPost.length > 0 &&
              ` − still to go out: ${c.current.stillToPost
                .map((i) => `${i.label} ${formatCents(-i.cents, { whole: true })}${i.dueOn < today ? ` (was due ${day(i.dueOn)})` : ""}`)
                .join(", ")}`}{" "}
            = {formatCents(c.current.expectedFridayCents, { whole: true })} by Friday
          </p>
          {c.current.diffCents !== null && (
            <p className={`mt-0.5 text-xs font-medium ${isOff(c.current.diffCents) ? (c.current.diffCents < 0 ? RISING_TEXT : FALLING_TEXT) : "text-stone-500"}`}>
              {isOff(c.current.diffCents)
                ? `${formatCents(Math.abs(c.current.diffCents), { whole: true })} ${c.current.diffCents < 0 ? "below" : "above"} the sheet's plan`
                : "On the sheet's plan"}
            </p>
          )}
        </div>
      ) : (
        <p className="mt-1 text-xs text-stone-500">No checking balance from the bank feed for this section.</p>
      )}

      {offWeeks.map((t) => (
        <p key={t.end} className="mt-1.5 text-xs text-amber-500">
          Week to {day(t.end)}: sheet {formatCents(t.sheetCents, { whole: true })}, bank {formatCents(t.bankCents, { whole: true })} ({signed(t.diffCents)})
          {t.reconciled ? " · marked reconciled but doesn't tie" : " · not reconciled yet"}
        </p>
      ))}

      {c.missed.map((m) => (
        <p key={`${m.end}-${m.label}`} className={`mt-1.5 text-xs ${RISING_TEXT}`}>
          {m.label} {formatCents(-m.cents, { whole: true })} was planned the week to {day(m.end)} and never went out: still due.
        </p>
      ))}

      {c.shortWeeks.map((w) => (
        <p key={w.end} className={`mt-1.5 text-xs ${RISING_TEXT}`}>
          Week to {day(w.end)} runs to {formatCents(w.subtotalCents, { whole: true })}
          {w.payments.length > 0 && ` (${w.payments.slice(0, 4).map((p) => `${p.label} ${formatCents(-p.cents, { whole: true })}`).join(", ")})`}.
        </p>
      ))}

      {c.tieOuts.length > 0 && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[11px] text-stone-500">
            Last {c.tieOuts.length} Fridays: {c.tieOuts.length - offWeeks.length} tie to the bank
          </summary>
          <table className="mt-1 w-full text-xs tabular-nums">
            <thead>
              <tr className="text-stone-500">
                <th className="text-left font-normal">Friday</th>
                <th className="text-right font-normal">Sheet</th>
                <th className="text-right font-normal">Bank</th>
                <th className="text-right font-normal">Diff</th>
              </tr>
            </thead>
            <tbody>
              {c.tieOuts.map((t) => (
                <tr key={t.end} className="text-stone-700">
                  <td>
                    {day(t.end)}
                    {t.reconciled && <span className="ml-1 inline-block h-2 w-2 rounded-full bg-[#ff99ff] align-middle" title="Marked reconciled in the sheet" />}
                  </td>
                  <td className="text-right">{formatCents(t.sheetCents, { whole: true })}</td>
                  <td className="text-right">{formatCents(t.bankCents, { whole: true })}</td>
                  <td className={`text-right ${isOff(t.diffCents) ? "text-amber-500" : FALLING_TEXT}`}>{isOff(t.diffCents) ? signed(t.diffCents) : "✓"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
