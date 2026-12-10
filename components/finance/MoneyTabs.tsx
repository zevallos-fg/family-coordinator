"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export const MONEY_PAGES = [
  { href: "/finance", label: "Overview" },
  { href: "/finance/budget", label: "Budget" },
  { href: "/finance/cash-flow", label: "Cash flow" },
  { href: "/finance/cards", label: "Cards & debt" },
  { href: "/finance/transactions", label: "Transactions" },
  { href: "/finance/coach", label: "Coach" },
] as const;

/** The Money section's own pages, as a row of tabs under the title. Scrolls sideways on a phone; fits on a desktop. */
export function MoneyTabs() {
  const pathname = usePathname();
  const active = (href: string) => (href === "/finance" ? pathname === "/finance" : pathname === href || pathname.startsWith(href + "/"));
  return (
    <nav aria-label="Money pages" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <ul className="flex gap-1.5 whitespace-nowrap">
        {MONEY_PAGES.map((p) => (
          <li key={p.href}>
            <Link
              href={p.href}
              aria-current={active(p.href) ? "page" : undefined}
              className={`block rounded-full px-3 py-1.5 text-xs font-medium ring-1 transition-colors ${
                active(p.href) ? "bg-amber-100 text-amber-800 ring-amber-200" : "text-stone-600 ring-stone-200 hover:bg-stone-100"
              }`}
            >
              {p.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Title row shared by every Money page: the name, a one-line purpose, Search, and the tabs. */
export function MoneyHeader({ title, blurb }: { title: string; blurb: string }) {
  return (
    <header className="space-y-3">
      <div>
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-medium text-stone-800">{title}</h1>
          <Link
            href="/finance/search"
            className="rounded-full px-3 py-1 text-xs text-stone-600 ring-1 ring-stone-200 active:bg-stone-100"
            data-testid="finance-search-link"
          >
            Search
          </Link>
        </div>
        <p className="mt-0.5 text-xs text-stone-500">{blurb}</p>
      </div>
      <MoneyTabs />
    </header>
  );
}
