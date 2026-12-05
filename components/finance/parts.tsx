import type { ReactNode } from "react";

/**
 * Small shared pieces for the Money page. Colours come from the app's dark
 * palette (globals.css): white is the card, stone the navy ramp, amber the
 * rose-gold action accent.
 */

export const inputClass =
  "w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-sm text-stone-800 focus:outline-none focus:ring-2 focus:ring-amber-400";
export const labelClass = "mb-1 block text-xs font-medium text-stone-500";
export const primaryButton =
  "inline-flex items-center justify-center rounded-full bg-amber-700 px-3.5 py-1.5 text-xs font-medium text-white active:bg-amber-600 disabled:opacity-50";
export const secondaryButton =
  "inline-flex items-center justify-center rounded-full px-3 py-1.5 text-xs text-stone-600 ring-1 ring-stone-200 active:bg-stone-100 disabled:opacity-50";

/**
 * Debt direction is the one place this page judges good and bad, because the
 * contract asks for it: green when total debt falls, red when it rises. The
 * palette remaps Tailwind's green scale to lavender, so the green is spelled
 * out here rather than borrowed from a scale that isn't green any more.
 * The arrow and the words carry the same meaning for anyone who can't tell
 * the colours apart.
 */
export const FALLING_TEXT = "text-[#8fd6a6]";
export const RISING_TEXT = "text-red-500";

export function Section({
  title,
  aside,
  children,
  testId,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="text-[11px] font-medium uppercase tracking-wide text-stone-400">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl bg-white ring-1 ring-stone-200 ${className}`}>{children}</div>;
}

/** An empty state is a sentence in the card, never a blank panel. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-5 text-sm text-stone-500">{children}</p>;
}

/** A failed read, saying which read failed. */
export function LoadError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200">
      {children}
    </p>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "accent" | "alert" | "plan" }) {
  const tones = {
    neutral: "bg-stone-100 text-stone-600",
    accent: "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
    alert: "bg-red-50 text-red-600 ring-1 ring-red-200",
    plan: "bg-violet-50 text-violet-700 ring-1 ring-violet-200",
  } as const;
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${tones[tone]}`}>{children}</span>;
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200">
      {message}
    </p>
  );
}

export function OwnerSelect({ name = "owner_label", defaultValue }: { name?: string; defaultValue?: string }) {
  return (
    <select name={name} defaultValue={defaultValue ?? ""} required className={inputClass}>
      <option value="" disabled>
        Whose?
      </option>
      <option value="Fernando">Fernando</option>
      <option value="Yenny">Yenny</option>
    </select>
  );
}
