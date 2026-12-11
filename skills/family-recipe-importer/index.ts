import { z } from "zod";

import { parseJsonResponse } from "../_lib/parse";
import { callSkill } from "../_lib/runner";
import { MAX_RECIPE_IMAGES } from "../../lib/recipes/photo-limits";
import type { SkillContext, SkillResult, SkillRunner } from "../_lib/types";

import {
  SYSTEM_PROMPT,
  buildUserPrompt,
  IMAGE_SYSTEM_PROMPT,
  buildImageUserPrompt,
} from "./prompt";

export type Input =
  | { mode: "url"; url: string; html: string }
  | {
      mode: "image";
      /** One photo (the original shape). */
      imageBase64?: string;
      imageMimeType?: ImageMime;
      /** Several photos of the same recipe, read together (e.g. ingredients, then steps). Up to 4. */
      images?: Array<{ base64: string; mimeType: ImageMime }>;
    };

type ImageMime = "image/jpeg" | "image/png" | "image/webp";

export interface Output {
  name: string;
  description: string | null;
  servings: number;
  prepTimeMin: number | null;
  cookTimeMin: number | null;
  totalTimeMin: number | null;
  tags: string[];
  instructions: string[];
  ingredients: Array<{
    canonicalName: string;
    quantity: number | null;
    unit: string | null;
    note: string | null;
  }>;
  sourceUrl: string;
}

const ingredientSchema = z.object({
  canonicalName: z.string().min(1),
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  note: z.string().nullable(),
});

const outputSchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable().default(null),
  servings: z.number().int().positive().default(4),
  prep_time_min: z.number().int().positive().nullable().default(null),
  cook_time_min: z.number().int().positive().nullable().default(null),
  totalTimeMin: z.number().int().positive().nullable().default(null),
  tags: z.array(z.string().min(1)).default([]),
  instructions: z.array(z.string().min(1)).default([]),
  ingredients: z.array(ingredientSchema),
  sourceUrl: z.string().default(""),
});

/** The photos to read, whichever shape the caller used. */
function imagesOf(input: Extract<Input, { mode: "image" }>): Array<{ base64: string; mimeType: ImageMime }> {
  if (input.images?.length) return input.images;
  if (input.imageBase64 && input.imageMimeType) return [{ base64: input.imageBase64, mimeType: input.imageMimeType }];
  return [];
}

export const run: SkillRunner<Input, Output> = async (
  input,
  ctx: SkillContext
): Promise<SkillResult<Output>> => {
  if (input.mode === "url") {
    if (!input.url?.trim()) return { ok: false, error: { code: "invalid_input", message: "url is required" } };
    if (!input.html?.trim()) return { ok: false, error: { code: "invalid_input", message: "html is required" } };
  } else if (input.mode === "image") {
    const imgs = imagesOf(input);
    if (imgs.length === 0) return { ok: false, error: { code: "invalid_input", message: "at least one image is required" } };
    if (imgs.length > MAX_RECIPE_IMAGES) return { ok: false, error: { code: "invalid_input", message: `at most ${MAX_RECIPE_IMAGES} images` } };
    if (imgs.some((i) => !i.base64 || !i.mimeType)) return { ok: false, error: { code: "invalid_input", message: "each image needs data and a type" } };
  } else {
    return { ok: false, error: { code: "invalid_input", message: "unknown input mode" } };
  }

  const callOpts =
    input.mode === "url"
      ? {
          skillName: "family-recipe-importer",
          tier: "haiku" as const,
          system: SYSTEM_PROMPT,
          maxTokens: 2000,
          messages: [{ role: "user" as const, content: buildUserPrompt(input.html, input.url) }],
        }
      : {
          skillName: "family-recipe-importer",
          tier: "haiku" as const,
          system: IMAGE_SYSTEM_PROMPT,
          maxTokens: 2000,
          messages: [
            {
              role: "user" as const,
              content: [
                ...imagesOf(input).map((img) => ({
                  type: "image" as const,
                  source: { type: "base64" as const, media_type: img.mimeType, data: img.base64 },
                })),
                { type: "text" as const, text: buildImageUserPrompt(imagesOf(input).length) },
              ],
            },
          ],
        };

  const result = await callSkill<string>(callOpts, ctx);

  if (!result.ok || !result.data) return result as unknown as SkillResult<Output>;

  try {
    const raw = parseJsonResponse<Record<string, unknown>>(result.data);
    if ("error" in raw && raw.error === "no_recipe_found") {
      return {
        ok: false,
        error: {
          code: "parse_error",
          message:
            input.mode === "url"
              ? "The page does not contain a recipe"
              : "The image does not appear to contain a recipe",
        },
      };
    }
    const parsed = outputSchema.parse(raw);
    const output: Output = {
      name: parsed.name,
      description: parsed.description,
      servings: parsed.servings,
      prepTimeMin: parsed.prep_time_min,
      cookTimeMin: parsed.cook_time_min,
      totalTimeMin: parsed.totalTimeMin,
      tags: parsed.tags,
      instructions: parsed.instructions,
      ingredients: parsed.ingredients,
      sourceUrl: parsed.sourceUrl,
    };
    return { ok: true, data: output, usage: result.usage };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "parse_error",
        message: err instanceof Error
          ? `Response did not match expected shape: ${err.message}`
          : "Response parse failed",
      },
    };
  }
};
