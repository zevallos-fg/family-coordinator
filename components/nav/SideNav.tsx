"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MORE_GROUPS } from "./MobileNav";
import { MONEY_PAGES } from "@/components/finance/MoneyTabs";
import { SpendIndicator } from "./SpendIndicator";

/**
 * The desktop menu: a left rail with every room grouped the way the phone's
 * More sheet is, so nothing scrolls sideways and everything has the same
 * address on both. Money's own pages sit under it.
 */
export function SideNav() {
  const pathname = usePathname();
  const isActive = (href: string) =>
    href === "/finance" ? pathname === "/finance" : pathname === href || pathname.startsWith(href + "/");
  const inMoney = pathname === "/finance" || pathname.startsWith("/finance/");

  const link = (href: string, label: string, indent = false) => (
    <Link
      key={`${href}-${label}`}
      href={href}
      aria-current={isActive(href) ? "page" : undefined}
      className={`block rounded-lg px-3 py-1.5 text-sm transition-colors ${indent ? "ml-3 text-[13px]" : ""} ${
        isActive(href) ? "bg-amber-100 font-medium text-amber-800" : "text-stone-600 hover:bg-stone-100"
      }`}
    >
      {label}
    </Link>
  );

  return (
    <aside
      className="fixed inset-y-0 left-0 z-30 flex w-56 flex-col border-r border-stone-200 bg-white"
      aria-label="Main menu"
      data-testid="side-nav"
    >
      <div className="flex h-14 items-center px-4">
        <Link href="/home" className="text-base font-bold text-amber-700">
          Family
        </Link>
      </div>
      <nav className="flex-1 space-y-4 overflow-y-auto px-2 pb-4">
        <div className="space-y-0.5">
          {link("/home", "Home")}
          {link("/capture", "Capture")}
        </div>
        <div className="space-y-0.5">
          <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-stone-400">Money</p>
          {link("/finance", "Money")}
          {inMoney && MONEY_PAGES.filter((p) => p.href !== "/finance").map((p) => link(p.href, p.label, true))}
        </div>
        {MORE_GROUPS.map((g) => (
          <div key={g.title} className="space-y-0.5">
            <p className={`px-3 pb-1 text-[11px] font-medium uppercase tracking-wide ${g.tone}`}>{g.title}</p>
            {g.items.filter((i) => i.href !== "/finance").map((i) => link(i.href, i.label))}
          </div>
        ))}
      </nav>
      <div className="space-y-1 border-t border-stone-200 px-4 py-3">
        <p className="flex items-center justify-between text-[11px] text-stone-500" title="What the app's own AI features (capture, parsing, digests) cost this month, against a $10 cap. Claude chats and the connector are on your Claude plan and aren't counted here.">
          <span>App AI this month</span>
          <SpendIndicator />
        </p>
        <form action="/api/auth/signout" method="POST">
          <button type="submit" className="text-xs text-stone-500 hover:text-stone-700">
            Sign out
          </button>
        </form>
      </div>
    </aside>
  );
}
