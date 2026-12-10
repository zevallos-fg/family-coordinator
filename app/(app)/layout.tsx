import { TopNav } from "@/components/nav/TopNav";
import { MobileNav } from "@/components/nav/MobileNav";
import { SideNav } from "@/components/nav/SideNav";
import { requireFamily } from "@/lib/auth/current-family";
import { OutboxBanner } from "@/components/baby/OutboxBanner";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The shell renders for everyone in the app group, so this is the gate: no
  // session sends you to /login, no family to /onboarding, and a lookup that
  // fails throws to app/error.tsx rather than picking one of those for you.
  await requireFamily();

  return (
    <div className="min-h-screen bg-stone-50">
      <div className="hidden lg:block">
        <SideNav />
      </div>
      <div className="hidden sm:block lg:hidden">
        <TopNav />
      </div>
      <div className="sm:hidden">
        <MobileNav />
      </div>
      <div className="lg:pl-56">
        <main className="max-w-6xl mx-auto px-4 py-6 pb-24 sm:pb-6 lg:px-8">
          <OutboxBanner />
          {children}
        </main>
      </div>
    </div>
  );
}
