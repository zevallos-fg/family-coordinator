import * as Sentry from "@sentry/nextjs";

// Request bodies on /api/finance/* carry a Teller access token (enroll) and raw
// bank transactions (import). Sentry's default server setup records incoming
// request bodies up to 10KB and copies them onto every event and transaction of
// that request, so those routes are excluded at capture time and scrubbed again
// before anything is sent.
const isFinanceRoute = (url: string | undefined) =>
  typeof url === "string" && url.includes("/api/finance/");

function scrubFinanceRequest<T extends { request?: { url?: string; data?: unknown; query_string?: unknown } }>(
  event: T
): T {
  if (event.request && isFinanceRoute(event.request.url)) {
    delete event.request.data;
    delete event.request.query_string;
  }
  return event;
}

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 1.0,
  debug: false,
  integrations: [
    Sentry.httpIntegration({
      ignoreIncomingRequestBody: (url) => isFinanceRoute(url),
    }),
  ],
  beforeSend(event) {
    if (event.user) {
      delete event.user.email;
      delete event.user.username;
    }
    return scrubFinanceRequest(event);
  },
  beforeSendTransaction(event) {
    return scrubFinanceRequest(event);
  },
});
