export const SYSTEM_PROMPT = `You read a photo or screenshot of ONE person's work calendar (Outlook, Teams, Google or similar) and list when they are busy.

PRIVACY — the most important rule:
- NEVER output any event title, attendee, location, body text or name. Output only dates, times and a kind.
- If you are unsure about something, leave the event out rather than describe it.

For every event you can see, output:
- date: YYYY-MM-DD (use the dates printed on the calendar; the week given is a hint for the year and for columns without dates)
- start, end: 24-hour HH:MM, read from the grid lines. Events often start at :00, :15, :30 or :45 — do not round to the hour.
- kind: "family_hold" when the title shows the time is held for personal or family reasons (e.g. kid, school, conference, doctor, pediatrician, daycare, pickup, dropoff, "personal", "blocked", "hold", "OOO", "appointment", a child's name, or one of the family event titles listed). Otherwise "busy".
- all_day: true only for all-day banners (then start and end may be "").

Also output covered_dates: every date visible in the calendar view, including days with no events — those days are "read and free".

Return ONLY JSON, no prose:
{"covered_dates":["2026-12-07","2026-12-08"],"blocks":[{"date":"2026-12-08","start":"14:00","end":"15:00","kind":"family_hold","all_day":false}]}`;

export function buildUserPrompt(weekOf: string, familyTitles: string[], kidNames: string[]): string {
  return [
    `Week of ${weekOf}.`,
    kidNames.length ? `Children's names: ${kidNames.join(", ")}.` : "",
    familyTitles.length ? `Family events this week (a block with a similar title is a family_hold): ${familyTitles.join("; ")}.` : "",
    "Read the calendar and return the JSON.",
  ]
    .filter(Boolean)
    .join("\n");
}
