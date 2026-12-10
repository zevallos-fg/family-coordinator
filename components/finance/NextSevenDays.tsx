"use client";

import { useState } from "react";
import Link from "next/link";
import { formatCents } from "@/lib/finance/ui";
import type { WeekPlan, WeekItem } from "@/lib/finance/week";
import { Card, FALLING_TEXT, RISING_TEXT } from "./parts";
import { MerchantAvatar } from "./icons";

type Tile = "cash" | "due" | "after";

const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
const when = (today: string, d: string) => {
  const n = dayDiff(today, d);
  return n <= 0 ? "Today" : n === 1 ? "Tomorrow" : n < 7 ? weekday(d) : `${weekday(d)} ${shortDay(d)}`;
};
function shortDay(d: string) {
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/**
 * The week between now and the next paychecks, in one card: three numbers
 * (each opens to show what makes it up), the week as a strip, and what repeats
 * after it. Replaces the separate "Next 7 days" and "Coming up" cards.
 */
export function NextSevenDays({
  plans,
  initialDays = 7,
  cardDebt,
  moreHref,
}: {
  plans: { 7: WeekPlan; 14: WeekPlan };
  initialDays?: 7 | 14;
  cardDebt: { balanceCents: number; cards: number } | null;
  /** Where "Cash flow ›" goes; the overview links to the cash flow page. */
  moreHref?: string;
}) {
  const [days, setDays] = useState<7 | 14>(initialDays);
  const plan = plans[days];
  const [open, setOpen] = useState<Tile | null>(null);
  const [showLater, setShowLater] = useState(true);
  const short = plan.afterCents !== null && plan.afterCents < 0;
  const toggle = (t: Tile) => setOpen((o) => (o === t ? null : t));
  const all = [...plan.out, ...plan.pay];

  const tile = (t: Tile, label: string, value: string, tone: string, extra = "") => (
    <button
      type="button"
      onClick={() => toggle(t)}
      aria-expanded={open === t}
      aria-controls="week-detail"
      data-testid={`week-tile-${t}`}
      className={`rounded-xl px-2 py-2 text-center ring-1 active:opacity-80 ${
        open === t ? "bg-stone-100 ring-stone-300" : extra || "bg-stone-50 ring-stone-100"
      }`}
    >
      <p className="text-[11px] text-stone-500">
        {label} <span aria-hidden className={`inline-block text-[10px] transition-transform ${open === t ? "rotate-90" : ""}`}>›</span>
      </p>
      <p className={`text-lg font-semibold tabular-nums ${tone}`}>{value}</p>
    </button>
  );

  return (
    <Card className="p-4">
      <div data-testid="next-seven-days">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-medium text-stone-800">
            {moreHref ? (
              <Link href={moreHref} className="hover:underline">
                Next {days} days <span className="text-stone-400">›</span>
              </Link>
            ) : (
              `Next ${days} days`
            )}
          </h2>
          <span className="flex rounded-full bg-stone-100 p-0.5 text-[11px]" role="group" aria-label="How far ahead">
            {([7, 14] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setDays(d);
                  setOpen(null);
                }}
                aria-pressed={days === d}
                data-testid={`week-span-${d}`}
                className={`rounded-full px-2.5 py-0.5 ${days === d ? "bg-white text-stone-800 shadow-sm" : "text-stone-500"}`}
              >
                {d === 7 ? "1 week" : "2 weeks"}
              </button>
            ))}
          </span>
        </div>
        {plan.nextPay && (
          <p className="mt-0.5 text-xs text-stone-500">
            Next payday {dayDiff(plan.today, plan.nextPay.next_on) <= 0 ? "today" : `${weekday(plan.nextPay.next_on)} ${shortDay(plan.nextPay.next_on)}`}{" "}
            <span className={`tabular-nums ${FALLING_TEXT}`}>+{formatCents(plan.nextPay.amount_cents, { whole: true })}</span> · {plan.nextPay.name}
          </p>
        )}

        <div className="mt-3 grid grid-cols-3 gap-2">
          {tile("cash", "Cash on hand", plan.cashCents === null ? "—" : formatCents(plan.cashCents, { whole: true }), "text-stone-800")}
          {tile("due", "Due out", `−${formatCents(plan.dueCents, { whole: true })}`, plan.dueCents > 0 ? RISING_TEXT : "text-stone-800")}
          {tile(
            "after",
            plan.payCents > 0 ? "After pay" : "Left",
            plan.afterCents === null ? "—" : `${plan.afterCents < 0 ? "−" : ""}${formatCents(Math.abs(plan.afterCents), { whole: true })}`,
            short ? RISING_TEXT : FALLING_TEXT,
            short ? "bg-red-500/10 ring-red-500/30" : ""
          )}
        </div>

        {open && (
          <div id="week-detail" className="mt-2 rounded-xl bg-stone-50 px-3 py-2 text-sm ring-1 ring-stone-100" data-testid={`week-detail-${open}`}>
            {open === "cash" &&
              (plan.accounts.length === 0 ? (
                <p className="text-stone-500">No checking balance from the bank feed yet.</p>
              ) : (
                <ul className="divide-y divide-stone-100">
                  {plan.accounts.map((a) => (
                    <li key={a.name} className="flex justify-between gap-3 py-1.5">
                      <span className="truncate text-stone-700">{a.name}</span>
                      <span className="shrink-0 tabular-nums text-stone-800">{formatCents(a.balance_cents)}</span>
                    </li>
                  ))}
                  <li className="pt-1.5 text-[11px] text-stone-500">Checking and savings balances from the last bank sync.</li>
                </ul>
              ))}
            {open === "due" && (
              <>
                {plan.out.length === 0 ? (
                  <p className="text-stone-500">Nothing due in the next 7 days.</p>
                ) : (
                  <ItemList items={plan.out} today={plan.today} />
                )}
                {plan.paid.filter((p) => p.kind === "bill").length > 0 && (
                  <div className="mt-2 border-t border-stone-200 pt-1.5" data-testid="week-paid">
                    <p className="text-[11px] text-stone-500">Already paid this week</p>
                    <ul className="divide-y divide-stone-100">
                      {plan.paid
                        .filter((p) => p.kind === "bill")
                        .map((p) => (
                          <li key={`${p.name}-${p.due_on}-${p.amount_cents}`} className="flex justify-between gap-3 py-1 text-xs text-stone-500">
                            <span className="truncate">✓ {p.name}</span>
                            <span className="shrink-0 tabular-nums">{formatCents(p.amount_cents)}</span>
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
                <p className="pt-1.5 text-[11px] text-stone-500">
                  {plan.source === "sheet"
                    ? "From your cash-flow sheet: what it plans out of both checking accounts, minus what the bank already shows paid."
                    : "Saved bills plus charges that repeat in your history. Card minimums count here once each card's due day and minimum are saved."}
                </p>
              </>
            )}
            {open === "after" && (
              <div className="space-y-1 tabular-nums">
                <Row label="Cash on hand" value={plan.cashCents === null ? "—" : formatCents(plan.cashCents)} />
                <Row label="Due out" value={`−${formatCents(plan.dueCents)}`} />
                {plan.pay.map((p) => (
                  <Row key={`${p.name}-${p.due_on}`} label={`${p.name}, ${when(plan.today, p.due_on)}`} value={`+${formatCents(p.amount_cents)}`} tone={FALLING_TEXT} />
                ))}
                <div className="border-t border-stone-200 pt-1">
                  <Row
                    label={plan.payCents > 0 ? "After pay" : "Left"}
                    value={plan.afterCents === null ? "—" : formatCents(plan.afterCents)}
                    tone={short ? RISING_TEXT : "text-stone-800"}
                    strong
                  />
                </div>
                {plan.untilPaydayCents !== null && plan.nextPay && (
                  <p className="pt-1 text-[11px] text-stone-500">
                    Until payday ({shortDay(plan.nextPay.next_on)}), checking can cover{" "}
                    <span className={plan.untilPaydayCents < 0 ? "text-red-500" : "text-stone-700"}>{formatCents(plan.untilPaydayCents, { whole: true })}</span>{" "}
                    after the bills due before it.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {short && (
          <p className="mt-2 text-xs text-red-500">
            {formatCents(-(plan.afterCents ?? 0), { whole: true })} short this week. Move money in or push a bill before it bounces or lands on a card.
          </p>
        )}

        <div className="mt-3 grid grid-cols-7 gap-1 text-center" aria-label="This week">
          {plan.days.map((d) => {
            const date = new Date(`${d}T12:00:00Z`);
            const bills = plan.out.filter((i) => i.due_on === d).length;
            const pay = plan.pay.some((i) => i.due_on === d);
            return (
              <span key={d} className="flex flex-col items-center">
                <span className="text-[10px] text-stone-500">{weekday(d)}</span>
                <span className={`mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-xs ${d === plan.today ? "bg-amber-700 text-white" : "text-stone-800"}`}>
                  {date.getUTCDate()}
                </span>
                <span className="mt-0.5 h-3 text-[10px] leading-3">
                  {pay ? <span className={FALLING_TEXT}>$</span> : bills > 0 ? <span className="text-red-500">{"•".repeat(Math.min(bills, 3))}</span> : null}
                </span>
              </span>
            );
          })}
        </div>
        {all.length > 0 && !open && <ItemList items={[...all].sort((a, b) => a.due_on.localeCompare(b.due_on))} today={plan.today} />}

        {plan.later.length > 0 && (
          <div className="mt-2 border-t border-stone-100 pt-2">
            <button type="button" onClick={() => setShowLater((s) => !s)} aria-expanded={showLater} className="text-xs text-stone-500" data-testid="week-later-toggle">
              After {days === 7 ? "this week" : "these 2 weeks"} · {plan.later.length} repeating {showLater ? "▾" : "▸"}
            </button>
            {showLater && (
              <ul data-testid="week-later" className="mt-1 divide-y divide-stone-100">
                {plan.later.map((i) => (
                  <li key={`${i.name}-${i.next_on}-${i.amount_cents}`} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                    <span className="w-14 shrink-0 text-xs text-stone-500">{shortDay(i.next_on)}</span>
                    <span className="min-w-0 flex-1 truncate text-stone-700">{i.name}</span>
                    <span className={`shrink-0 tabular-nums ${i.kind === "income" ? FALLING_TEXT : "text-stone-800"}`}>
                      {i.kind === "income" ? "+" : ""}
                      {formatCents(i.amount_cents)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {cardDebt && (
          <p className="mt-2 text-[11px] text-stone-500">
            Cards owe {formatCents(cardDebt.balanceCents, { whole: true })} across {cardDebt.cards} cards (latest balances, same as Credit card usage).
          </p>
        )}
      </div>
    </Card>
  );
}

function ItemList({ items, today }: { items: WeekItem[]; today: string }) {
  return (
    <ul className="mt-2 divide-y divide-stone-100">
      {items.map((d) => (
        <li key={`${d.name}-${d.due_on}-${d.amount_cents}`} className="flex items-center gap-3 py-2">
          <MerchantAvatar name={d.name} size={28} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-stone-800">{d.name}</span>
            <span className={`block text-[11px] ${d.late_from ? "text-red-500" : "text-stone-500"}`}>
              {d.late_from ? `Late: was due ${shortDay(d.late_from)}` : when(today, d.due_on)}
              {d.source === "recurring" ? " · repeats" : d.source === "sheet" ? "" : " · saved bill"}
            </span>
          </span>
          <span className={`shrink-0 text-sm tabular-nums ${d.kind === "income" ? FALLING_TEXT : "text-stone-800"}`}>
            {d.kind === "income" ? "+" : "−"}
            {formatCents(d.amount_cents)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Row({ label, value, tone = "text-stone-800", strong = false }: { label: string; value: string; tone?: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <span className={`truncate ${strong ? "font-medium text-stone-800" : "text-stone-600"}`}>{label}</span>
      <span className={`shrink-0 ${strong ? "font-semibold" : ""} ${tone}`}>{value}</span>
    </div>
  );
}
