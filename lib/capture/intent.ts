/**
 * What a capture is asking for. A link (a reel, a recipe, a place) or a
 * question goes to Claude's queue; anything else stays a note the app sorts.
 */
export type CaptureIntent = { kind: "note" | "link" | "question"; source_url: string | null };

const URL_RE = /https?:\/\/[^\s<>"')]+/i;

export function captureIntent(text: string): CaptureIntent {
  const t = text.trim();
  const m = t.match(URL_RE);
  if (m) {
    const url = m[0].replace(/[.,;:!?]+$/, "");
    return { kind: "link", source_url: url.length <= 2000 ? url : null };
  }
  // A question to Claude: ends in "?" and reads like one, not a two-word reminder ("milk?").
  if (/\?\s*$/.test(t) && t.split(/\s+/).length >= 4) return { kind: "question", source_url: null };
  return { kind: "note", source_url: null };
}
