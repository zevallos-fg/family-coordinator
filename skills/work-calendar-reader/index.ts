import { z } from "zod";

import { parseJsonResponse } from "../_lib/parse";
import { callSkill } from "../_lib/runner";
import type { SkillContext, SkillResult, SkillRunner } from "../_lib/types";

import { SYSTEM_PROMPT, buildUserPrompt } from "./prompt";

/**
 * Reads a photo of one person's work calendar into busy times only. Titles
 * are never asked for and never returned; schedule_blocks would refuse them
 * anyway (schedule_blocks_work_busy_only).
 */
export interface Input {
  imageBase64: string;
  imageMimeType: "image/jpeg" | "image/png" | "image/webp";
  weekOf: string;
  familyTitles: string[];
  kidNames: string[];
}

const blockSchema = z.object({
  date: z.string(),
  start: z.string(),
  end: z.string(),
  kind: z.enum(["busy", "family_hold"]),
  all_day: z.boolean().optional(),
});
const outputSchema = z.object({
  covered_dates: z.array(z.string()),
  blocks: z.array(blockSchema),
});
export type Output = z.infer<typeof outputSchema>;

export const run: SkillRunner<Input, Output> = async (input, ctx: SkillContext): Promise<SkillResult<Output>> => {
  if (!input.imageBase64?.trim()) return { ok: false, error: { code: "invalid_input", message: "imageBase64 is required" } };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.weekOf ?? "")) return { ok: false, error: { code: "invalid_input", message: "weekOf must be YYYY-MM-DD" } };

  const result = await callSkill<string>(
    {
      skillName: "work-calendar-reader",
      tier: "sonnet",
      system: SYSTEM_PROMPT,
      maxTokens: 3000,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: input.imageMimeType, data: input.imageBase64 } },
            { type: "text", text: buildUserPrompt(input.weekOf, input.familyTitles, input.kidNames) },
          ],
        },
      ],
    },
    ctx
  );
  if (!result.ok || !result.data) return result as unknown as SkillResult<Output>;
  try {
    const parsed = outputSchema.parse(parseJsonResponse(result.data));
    // Belt and braces: whatever came back, only dates, times and kinds go on.
    const blocks = parsed.blocks.map((b) => ({ date: b.date, start: b.start, end: b.end, kind: b.kind, all_day: b.all_day ?? false }));
    return { ok: true, data: { covered_dates: parsed.covered_dates, blocks }, usage: result.usage };
  } catch (err) {
    return {
      ok: false,
      error: { code: "parse_error", message: err instanceof Error ? `Response did not match expected shape: ${err.message}` : "Response parse failed" },
    };
  }
};
