/**
 * The build the server is running, so a phone running an older copy of the
 * app can tell and reload itself (components/providers/UpdateChecker.tsx).
 */
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    { build: process.env.VERCEL_GIT_COMMIT_SHA ?? "dev" },
    { headers: { "Cache-Control": "no-store" } }
  );
}
