import Link from "next/link";
import { Lightbulb } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireFamily } from "@/lib/auth/current-family";
import { IdeaStatus } from "@/components/ideas/IdeaStatus";

export const dynamic = "force-dynamic";

const KINDS: Record<string, string> = {
  trip: "Trips",
  activity: "Activities",
  place: "Places",
  parenting: "Parenting",
  gift: "Gifts",
  purchase: "To buy",
  home: "Home",
  other: "Other",
};

type Idea = {
  id: string;
  kind: string;
  title: string;
  summary: string | null;
  status: string;
  tags: string[];
  kids: { name: string } | null;
  shared_sources: { url: string; author: string | null; extraction_path: string | null } | null;
};

/** Things the family wants to try but hasn't booked: from reels, links, or said out loud. */
export default async function IdeasPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show } = await searchParams;
  const supabase = await createClient();
  const { familyId } = await requireFamily();
  const statuses = show === "all" ? ["saved", "planned", "done", "dropped"] : ["saved", "planned"];

  const [ideasRes, sourcesRes] = await Promise.all([
    supabase
      .from("ideas")
      .select("id, kind, title, summary, status, tags, kids(name), shared_sources(url, author, extraction_path)")
      .eq("family_id", familyId)
      .in("status", statuses)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("shared_sources")
      .select("id, url, title, author, platform, extraction_path, shared_at")
      .eq("family_id", familyId)
      .order("shared_at", { ascending: false })
      .limit(8),
  ]);
  const ideas = (ideasRes.data ?? []) as unknown as Idea[];
  const byKind = new Map<string, Idea[]>();
  for (const i of ideas) byKind.set(i.kind, [...(byKind.get(i.kind) ?? []), i]);

  return (
    <div className="mx-auto max-w-md space-y-5 pb-4" data-testid="ideas">
      <header className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-xl font-medium text-stone-800">
          <Lightbulb className="h-5 w-5 text-amber-600" aria-hidden /> Ideas
        </h1>
        <Link href={show === "all" ? "/ideas" : "/ideas?show=all"} className="text-sm text-sky-600">
          {show === "all" ? "Open only" : "Show all"}
        </Link>
      </header>

      {(ideasRes.error || sourcesRes.error) && (
        <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">Some of this didn&apos;t load. Reload to try again.</p>
      )}

      {ideas.length === 0 ? (
        <p className="rounded-xl border border-stone-200 bg-white px-4 py-6 text-center text-sm text-stone-500">
          Nothing saved yet. Share a reel or link to Family, or tell Claude &quot;save this trip idea&quot;.
        </p>
      ) : (
        Object.keys(KINDS)
          .filter((k) => byKind.has(k))
          .map((k) => (
            <section key={k} className="space-y-2">
              <h2 className="text-xs uppercase tracking-wide text-stone-400">{KINDS[k]}</h2>
              {byKind.get(k)!.map((i) => (
                <div key={i.id} className="rounded-2xl border border-stone-200 bg-white p-3">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-medium text-stone-800">{i.title}</span>
                    <IdeaStatus id={i.id} status={i.status} />
                  </div>
                  {i.summary && <p className="mt-1 line-clamp-3 text-xs text-stone-600">{i.summary}</p>}
                  <p className="mt-1 text-[11px] text-stone-500">
                    {[i.kids?.name, ...(i.tags ?? [])].filter(Boolean).join(" · ")}
                    {i.shared_sources && (
                      <>
                        {" "}
                        <a href={i.shared_sources.url} target="_blank" rel="noreferrer" className="text-sky-600">
                          {i.shared_sources.author ?? "source"} ↗
                        </a>
                      </>
                    )}
                  </p>
                </div>
              ))}
            </section>
          ))
      )}

      {(sourcesRes.data ?? []).length > 0 && (
        <section className="space-y-1">
          <h2 className="text-xs uppercase tracking-wide text-stone-400">Recently shared</h2>
          {(sourcesRes.data ?? []).map((s) => (
            <a key={s.id} href={s.url} target="_blank" rel="noreferrer" className="block truncate text-xs text-stone-600">
              <span className="text-stone-400">{s.platform}</span> {s.title ?? s.author ?? s.url}
              {s.extraction_path === "caption" && <span className="text-stone-400"> · transcript pending</span>}
            </a>
          ))}
        </section>
      )}
    </div>
  );
}
