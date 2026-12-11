import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { lookupFamily } from "@/lib/auth/current-family";
import { withSkillContext } from "@/lib/skill-action";
import * as recipeImporter from "@/skills/family-recipe-importer";
import { resolveRecipeIngredientIds } from "@/lib/recipes/ingredients";
import { MAX_RECIPE_IMAGES } from "@/lib/recipes/photo-limits";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4MB (Vercel Hobby ceiling is 4.5MB)
const SUPPORTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
type SupportedImageType = (typeof SUPPORTED_IMAGE_TYPES)[number];

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const family = await lookupFamily();
    if (!family.ok) {
      if (family.reason === "unauthenticated") {
        return NextResponse.json({ error: "Not signed in" }, { status: 401 });
      }
      if (family.reason === "no-family") {
        return NextResponse.json({ error: "No family found" }, { status: 400 });
      }
      // Not the caller's fault and not a permanent answer: a retry may work,
      // and this route spends money once it gets past here.
      return NextResponse.json(
        { error: "Couldn't reach your family record. Try again." },
        { status: 503 }
      );
    }
    const familyId = family.familyId;

    // Parse multipart form
    // Up to MAX_RECIPE_IMAGES photos of the same recipe, sent as repeated
    // "image" fields. Their total must stay under Vercel's 4.5 MB request
    // limit; the page shrinks each photo so they fit.
    const formData = await request.formData();
    const files = formData.getAll("image").filter((f): f is File => f instanceof File);

    if (files.length === 0) {
      return NextResponse.json({ error: "No image uploaded" }, { status: 400 });
    }
    if (files.length > MAX_RECIPE_IMAGES) {
      return NextResponse.json({ error: `Up to ${MAX_RECIPE_IMAGES} photos per recipe` }, { status: 400 });
    }
    if (files.some((f) => f.size === 0)) {
      return NextResponse.json({ error: "Image file is empty" }, { status: 400 });
    }
    const total = files.reduce((n, f) => n + f.size, 0);
    if (total > MAX_IMAGE_BYTES) {
      return NextResponse.json(
        { error: `Photos must add up to 4MB or less (were ${(total / 1024 / 1024).toFixed(1)}MB)` },
        { status: 400 }
      );
    }
    const wrongType = files.find((f) => !SUPPORTED_IMAGE_TYPES.includes(f.type as SupportedImageType));
    if (wrongType) {
      return NextResponse.json(
        { error: `Image must be JPEG, PNG, or WEBP (got ${wrongType.type})` },
        { status: 400 }
      );
    }

    const images = await Promise.all(
      files.map(async (f) => ({
        base64: Buffer.from(await f.arrayBuffer()).toString("base64"),
        mimeType: f.type as SupportedImageType,
      }))
    );

    // Invoke skill
    const result = await withSkillContext(recipeImporter.run, { mode: "image", images });

    if (!result.ok) {
      if (result.error?.code === "budget_exceeded") {
        return NextResponse.json(
          { error: "Family monthly AI budget reached" },
          { status: 402 }
        );
      }
      return NextResponse.json(
        { error: result.error?.message ?? "Recipe import failed" },
        { status: 500 }
      );
    }

    const recipe = result.data!;

    // All or nothing, and before the recipe row exists.
    const resolved = await resolveRecipeIngredientIds(
      familyId,
      recipe.ingredients.map((ing) => ing.canonicalName)
    );
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: 503 });
    }
    const ingredientIds = resolved.ids;

    // Insert recipe
    const { data: newRecipe, error: recipeErr } = await supabase
      .from("recipes")
      .insert({
        family_id: familyId,
        title: recipe.name,
        source_url: "",
        servings: recipe.servings,
        cook_time_min: recipe.totalTimeMin ?? null,
        instructions: JSON.stringify(recipe.instructions),
        created_by_user_id: family.userId,
      })
      .select("id")
      .single();

    if (recipeErr || !newRecipe) {
      return NextResponse.json({ error: "Failed to save recipe" }, { status: 500 });
    }

    // Insert recipe_ingredients
    const ingredientRows = recipe.ingredients
      .filter((ing) => ingredientIds[ing.canonicalName])
      .map((ing) => ({
        recipe_id: newRecipe.id,
        ingredient_id: ingredientIds[ing.canonicalName],
        amount: ing.quantity,
        unit: ing.unit,
        notes: ing.note,
      }));

    if (ingredientRows.length > 0) {
      const { error: ingError } = await supabase
        .from("recipe_ingredients")
        .insert(ingredientRows);
      if (ingError) {
        console.error("import-from-photo: ingredients insert failed", ingError.message);
        return NextResponse.json(
          { recipeId: newRecipe.id, warning: "Recipe saved, but its ingredients could not be." },
          { status: 207 }
        );
      }
    }

    return NextResponse.json({ recipeId: newRecipe.id });
  } catch (err) {
    console.error("import-from-photo failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unknown server error" },
      { status: 500 }
    );
  }
}