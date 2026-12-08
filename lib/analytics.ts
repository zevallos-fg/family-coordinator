import { loadPostHog } from "@/lib/posthog-lazy";

export function track(event: string, properties?: Record<string, unknown>) {
  if (typeof window !== "undefined") {
    void loadPostHog().then((ph) => ph?.capture(event, properties));
  }
}
