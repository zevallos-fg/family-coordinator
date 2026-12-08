/**
 * Shown the instant a tab or link is tapped, while the server renders the
 * page. Without it, a tap did nothing visible until the whole page arrived.
 */
export default function Loading() {
  return (
    <div className="mx-auto max-w-md space-y-2.5" aria-busy="true" aria-label="Loading">
      <div className="h-7 w-40 animate-pulse rounded-lg bg-stone-200" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-20 animate-pulse rounded-2xl border border-stone-200 bg-white" />
      ))}
    </div>
  );
}
