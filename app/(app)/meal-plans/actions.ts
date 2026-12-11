"use server";

import { captureIntent } from "@/lib/capture/intent";
import { requireFamily } from "@/lib/auth/current-family";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { withSkillContext } from "@/lib/skill-action";
import * as recipeImporter from "@/skills/family-recipe-importer";
import * as mealPlanner from "@/skills/family-meal-planner";
import { addGroceryItem } from "@/lib/grocery/dedup";
import { resolveRecipeIngredientIds } from "@/lib/recipes/ingredients";

// ── helpers ──────────────────────────────────────────────────────────────────

async function getFamilyId(supabase: Awaited<ReturnType<typeof createClient>>, userId: string): Promise<string | null> {
  const { data } = await supabase
    .from("family_members")
    .select("family_id")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();
  return data?.family_id ?? null;
}

// ── Recipe actions ────────────────────────────────────────────────────────────

export async function importRecipeAction(url: string): Promise<{ error?: string; recipeId?: string; warning?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const familyId = await getFamilyId(supabase, user.id);
  if (!familyId) return { error: "No family found — complete onboarding first" };

// Fetch HTML from the recipe URL
  // We send a real-browser User-Agent to bypass bot detection on recipe sites.
  let html: string;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept":
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip, deflate, br",
        "Cache-Control": "no-cache",
      },
    });
    clearTimeout(timeout);
    if (!res.ok) return { error: `Could not fetch page (HTTP ${res.status})` };
    html = await res.text();
  } catch (err) {
    return {
      error:
        err instanceof Error && err.name === "AbortError"
          ? "Page took too long to load"
          : "Could not reach that URL",
    };
  }

  // Check for duplicate
  // Read the error: this check is the only thing standing between a re-import and
  // paying the model for a recipe already in the library. A failed read used to
  // mean "no duplicate", so a blink of the database bought it twice and left two
  // rows behind.
  const { data: existing, error: duplicateError } = await supabase
    .from("recipes")
    .select("id")
    .eq("family_id", familyId)
    .eq("source_url", url)
    .maybeSingle();
  if (duplicateError) {
    return { error: "Couldn't check whether you already have this recipe. Try again." };
  }
  if (existing) return { recipeId: existing.id };

  // Invoke skill
  const result = await withSkillContext(recipeImporter.run, { mode: "url", url, html });
  if (!result.ok) {
    if (result.error?.code === "budget_exceeded") {
      return { error: "Family monthly AI budget reached. Try again next month." };
    }
    return { error: result.error?.message ?? "Recipe import failed" };
  }

  const recipe = result.data!;

  // All or nothing, and before the recipe row exists: a partial id map used to be
  // filtered down silently, saving a recipe with fewer ingredients than it has.
  const resolved = await resolveRecipeIngredientIds(
    familyId,
    recipe.ingredients.map((ing) => ing.canonicalName)
  );
  if (!resolved.ok) return { error: resolved.error };
  const ingredientIds = resolved.ids;

  // Total time: use cook_time_min for the sum
  const cookTimeMin = recipe.cookTimeMin ?? recipe.totalTimeMin ?? null;
  const prepTimeMin = recipe.prepTimeMin ?? null;

  // Insert recipe with all enriched fields from the upgraded importer
  const { data: newRecipe, error: recipeErr } = await supabase
    .from("recipes")
    .insert({
      family_id: familyId,
      title: recipe.name,
      description: recipe.description,
      source_url: recipe.sourceUrl,
      servings: recipe.servings,
      prep_time_min: prepTimeMin,
      cook_time_min: cookTimeMin,
      tags: recipe.tags.length > 0 ? recipe.tags : null,
      instructions: recipe.instructions.length > 0 ? JSON.stringify(recipe.instructions) : null,
      created_by_user_id: user.id,
    })
    .select("id")
    .single();

  if (recipeErr || !newRecipe) return { error: "Failed to save recipe" };

  // Insert recipe_ingredients
  const ingredientRows = recipe.ingredients
    .filter(ing => ingredientIds[ing.canonicalName])
    .map(ing => ({
      recipe_id: newRecipe.id,
      ingredient_id: ingredientIds[ing.canonicalName],
      amount: ing.quantity,
      unit: ing.unit,
      notes: ing.note,
    }));

  if (ingredientRows.length > 0) {
    // A recipe with no ingredients is not a recipe. Report it rather than hand
    // back a recipeId for a shell the user will only discover when they open it.
    const { error: ingErr } = await supabase
      .from("recipe_ingredients")
      .insert(ingredientRows);
    if (ingErr) {
      return { recipeId: newRecipe.id, warning: "Recipe saved, but its ingredients could not be." };
    }
  }

  revalidatePath("/meal-plans/recipes");
  return { recipeId: newRecipe.id };
}

// ── Photo-based recipe import (no URL fetch; works on blocked sites and cookbook photos)

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
const SUPPORTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
type SupportedImageType = (typeof SUPPORTED_IMAGE_TYPES)[number];

export async function importRecipeFromPhotoAction(
  formData: FormData
): Promise<{ error?: string; recipeId?: string; warning?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const familyId = await getFamilyId(supabase, user.id);
  if (!familyId) return { error: "No family found — complete onboarding first" };

  const file = formData.get("image");
  if (!(file instanceof File)) return { error: "No image uploaded" };
  if (file.size === 0) return { error: "Image file is empty" };
  if (file.size > MAX_IMAGE_BYTES) {
    return { error: "Image is larger than 5MB. Try a smaller photo or crop it first." };
  }
  if (!SUPPORTED_IMAGE_TYPES.includes(file.type as SupportedImageType)) {
    return { error: "Image must be JPEG, PNG, or WEBP" };
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const imageBase64 = buffer.toString("base64");
  const imageMimeType = file.type as SupportedImageType;

  const result = await withSkillContext(recipeImporter.run, {
    mode: "image",
    imageBase64,
    imageMimeType,
  });

  if (!result.ok) {
    if (result.error?.code === "budget_exceeded") {
      return { error: "Family monthly AI budget reached. Try again next month." };
    }
    return { error: result.error?.message ?? "Recipe import failed" };
  }

  const recipe = result.data!;

  // All or nothing, and before the recipe row exists: a partial id map used to be
  // filtered down silently, saving a recipe with fewer ingredients than it has.
  const resolved = await resolveRecipeIngredientIds(
    familyId,
    recipe.ingredients.map((ing) => ing.canonicalName)
  );
  if (!resolved.ok) return { error: resolved.error };
  const ingredientIds = resolved.ids;

  // Insert recipe with enriched fields — source_url is empty for photo imports
  const { data: newRecipe, error: recipeErr } = await supabase
    .from("recipes")
    .insert({
      family_id: familyId,
      title: recipe.name,
      description: recipe.description,
      source_url: "",
      servings: recipe.servings,
      prep_time_min: recipe.prepTimeMin ?? null,
      cook_time_min: recipe.cookTimeMin ?? recipe.totalTimeMin ?? null,
      tags: recipe.tags.length > 0 ? recipe.tags : null,
      instructions: recipe.instructions.length > 0 ? JSON.stringify(recipe.instructions) : null,
      created_by_user_id: user.id,
    })
    .select("id")
    .single();

  if (recipeErr || !newRecipe) return { error: "Failed to save recipe" };

  // Insert recipe_ingredients
  const ingredientRows = recipe.ingredients
    .filter(ing => ingredientIds[ing.canonicalName])
    .map(ing => ({
      recipe_id: newRecipe.id,
      ingredient_id: ingredientIds[ing.canonicalName],
      amount: ing.quantity,
      unit: ing.unit,
      notes: ing.note,
    }));

  if (ingredientRows.length > 0) {
    // A recipe with no ingredients is not a recipe. Report it rather than hand
    // back a recipeId for a shell the user will only discover when they open it.
    const { error: ingErr } = await supabase
      .from("recipe_ingredients")
      .insert(ingredientRows);
    if (ingErr) {
      return { recipeId: newRecipe.id, warning: "Recipe saved, but its ingredients could not be." };
    }
  }

  revalidatePath("/meal-plans/recipes");
  return { recipeId: newRecipe.id };
}
export async function deleteRecipeAction(recipeId: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const familyId = await getFamilyId(supabase, user.id);
  if (!familyId) return { error: "No family found" };

  const { error } = await supabase
    .from("recipes")
    .delete()
    .eq("id", recipeId)
    .eq("family_id", familyId);

  if (error) return { error: error.message };
  revalidatePath("/meal-plans/recipes");
  return {};
}

// ── Pantry actions ────────────────────────────────────────────────────────────

export async function addPantryItemAction(data: {
  ingredientName: string;
  amount: number | null;
  unit: string | null;
  expiresOn: string | null;
}): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const familyId = await getFamilyId(supabase, user.id);
  if (!familyId) return { error: "No family found" };

  const canonicalName = data.ingredientName.trim().toLowerCase();
  if (!canonicalName) return { error: "Ingredient name is required" };

  // Upsert ingredient
  let ingredientId: string;
  const { data: existing } = await supabase
    .from("ingredients")
    .select("id")
    .eq("family_id", familyId)
    .eq("canonical_name", canonicalName)
    .maybeSingle();

  if (existing) {
    ingredientId = existing.id;
  } else {
    const { data: inserted, error: insertErr } = await supabase
      .from("ingredients")
      .insert({ family_id: familyId, canonical_name: canonicalName, name: canonicalName })
      .select("id")
      .single();
    if (insertErr || !inserted) return { error: "Failed to create ingredient" };
    ingredientId = inserted.id;
  }

  const { error } = await supabase.from("pantry_items").insert({
    family_id: familyId,
    ingredient_id: ingredientId,
    amount: data.amount,
    unit: data.unit,
    expires_on: data.expiresOn,
  });

  if (error) return { error: error.message };
  revalidatePath("/meal-plans/pantry");
  return {};
}

export async function updatePantryItemAction(id: string, amount: number): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const familyId = await getFamilyId(supabase, user.id);
  if (!familyId) return { error: "No family found" };

  const { error } = await supabase
    .from("pantry_items")
    .update({ amount, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("family_id", familyId);

  if (error) return { error: error.message };
  revalidatePath("/meal-plans/pantry");
  return {};
}

export async function removePantryItemAction(id: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const familyId = await getFamilyId(supabase, user.id);
  if (!familyId) return { error: "No family found" };

  const { error } = await supabase
    .from("pantry_items")
    .delete()
    .eq("id", id)
    .eq("family_id", familyId);

  if (error) return { error: error.message };
  revalidatePath("/meal-plans/pantry");
  return {};
}

export async function searchIngredientsAction(query: string): Promise<Array<{ id: string; name: string }>> {
  if (!query.trim()) return [];
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const familyId = await getFamilyId(supabase, user.id);
  if (!familyId) return [];

  const { data } = await supabase
    .from("ingredients")
    .select("id, canonical_name")
    .eq("family_id", familyId)
    .ilike("canonical_name", `%${query}%`)
    .order("canonical_name")
    .limit(10);

  return (data ?? []).map(r => ({ id: r.id, name: r.canonical_name }));
}

// ── Meal plan actions ─────────────────────────────────────────────────────────

type GeneratePlanResult =
  | { planId: string; requiresConfirmation?: undefined; error?: undefined }
  | { requiresConfirmation: true; existingPlanId: string; existingCreatedAt: string; planId?: undefined; error?: undefined }
  | { error: string; planId?: undefined; requiresConfirmation?: undefined };

export async function generatePlanAction(weekOf: string): Promise<GeneratePlanResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const familyId = await getFamilyId(supabase, user.id);
  if (!familyId) return { error: "No family found — complete onboarding first" };

  // Check for existing plan — return confirmation request without calling Sonnet
  const { data: existing } = await supabase
    .from("meal_plans")
    .select("id, created_at")
    .eq("family_id", familyId)
    .eq("week_start_date", weekOf)
    .maybeSingle();

  if (existing) {
    return {
      requiresConfirmation: true,
      existingPlanId: existing.id,
      existingCreatedAt: existing.created_at,
    };
  }

  return runPlanGeneration(supabase, familyId, weekOf, user.id);
}

// Replace an existing plan: delete old → generate new, all guarded so no half-states on Sonnet failure.
export async function replacePlanAction(
  existingPlanId: string,
  weekOf: string
): Promise<{ error?: string; planId?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const familyId = await getFamilyId(supabase, user.id);
  if (!familyId) return { error: "No family found" };

  // Verify plan belongs to this family
  const { data: planCheck } = await supabase
    .from("meal_plans")
    .select("id")
    .eq("id", existingPlanId)
    .eq("family_id", familyId)
    .maybeSingle();
  if (!planCheck) return { error: "Plan not found" };

  // Run Sonnet BEFORE deleting — if generation fails, the old plan survives
  const result = await runPlanGeneration(supabase, familyId, weekOf, user.id, existingPlanId);
  return result;
}

async function runPlanGeneration(
  supabase: Awaited<ReturnType<typeof createClient>>,
  familyId: string,
  weekOf: string,
  userId: string,
  deletePlanId?: string
): Promise<{ error: string; planId?: undefined } | { planId: string; error?: undefined; warning?: string }> {
  // Load family settings (default_serves) and recipes in parallel
  const [{ data: familyData }, { data: recipesRaw }] = await Promise.all([
    supabase
      .from("families")
      .select("default_serves")
      .eq("id", familyId)
      .maybeSingle(),
    supabase
      .from("recipes")
      .select("id, title, servings, cook_time_min, recipe_ingredients(amount, unit, ingredients(canonical_name))")
      .eq("family_id", familyId),
  ]);

  const servingsPerMeal = familyData?.default_serves ?? 4;

  if (!recipesRaw || recipesRaw.length === 0) {
    return { error: "No recipes found. Import some recipes first." };
  }

  const recipes = recipesRaw.map(r => ({
    id: r.id,
    name: r.title,
    servings: r.servings ?? 4,
    totalTimeMin: r.cook_time_min,
    ingredients: (r.recipe_ingredients as Array<{ amount: number | null; unit: string | null; ingredients: { canonical_name: string } | null }>)
      .filter(ri => ri.ingredients)
      .map(ri => ({
        canonicalName: ri.ingredients!.canonical_name,
        quantity: ri.amount,
        unit: ri.unit,
      })),
  }));

  // Load pantry. A failed read here is not "the pantry is empty" — it is "I do
  // not know what you have", and the difference is a Sonnet call that puts
  // everything back on the grocery list and a shop for food already in the house.
  const { data: pantryRaw, error: pantryError } = await supabase
    .from("pantry_items")
    .select("amount, unit, ingredients(canonical_name)")
    .eq("family_id", familyId)
    .gt("amount", 0);

  if (pantryError) {
    return {
      error:
        "Couldn't read your pantry, so the plan would shop for things you already have. Nothing was generated — try again.",
    };
  }

  const pantry = (pantryRaw ?? [])
    .filter(p => (p.ingredients as { canonical_name: string } | null)?.canonical_name)
    .map(p => ({
      ingredientName: (p.ingredients as { canonical_name: string }).canonical_name,
      quantity: p.amount ?? 0,
      unit: p.unit ?? "",
    }));

  // Build 7 days of meals starting from weekOf (Monday)
  const monday = new Date(weekOf + "T12:00:00");
  const mealsNeeded = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return {
      date: d.toISOString().split("T")[0],
      mealTypes: ["breakfast", "lunch", "dinner"] as Array<"breakfast" | "lunch" | "dinner">,
    };
  });

  // Invoke flagship Sonnet skill
  const result = await withSkillContext(mealPlanner.run, {
    recipes,
    pantry,
    mealsNeeded,
    preferences: {
      servingsPerMeal,
      dislikes: [],
      dietaryConstraints: [],
      varietyPreference: "medium",
    },
  });

  if (!result.ok) {
    if (result.error?.code === "budget_exceeded") {
      return { error: "Family monthly AI budget reached ($10). Try again next month." };
    }
    return { error: result.error?.message ?? "Meal plan generation failed" };
  }

  // Sonnet succeeded — now it's safe to delete the old plan (CASCADE clears entries).
  // If the delete fails and we insert anyway, the week ends up with two plans and
  // the page shows whichever it reads first.
  if (deletePlanId) {
    const { error: deleteErr } = await supabase
      .from("meal_plans")
      .delete()
      .eq("id", deletePlanId);
    if (deleteErr) return { error: "Could not replace the existing plan for that week." };
  }

  const plan = result.data!;

  // Insert meal_plan
  const { data: mealPlan, error: planErr } = await supabase
    .from("meal_plans")
    .insert({ family_id: familyId, week_start_date: weekOf })
    .select("id")
    .single();

  if (planErr || !mealPlan) return { error: "Failed to create meal plan" };

  // Insert meal_plan_entries
  const entryRows = plan.entries.map(e => ({
    meal_plan_id: mealPlan.id,
    date: e.date,
    meal_type: e.mealType,
    recipe_id: e.recipeId,
    notes: e.notes,
  }));

  if (entryRows.length > 0) {
    // These rows ARE the meal plan. Losing them leaves an empty week wearing a
    // plan's name, which is exactly what "0 of 1 meals planned" looked like.
    const { error: entryErr } = await supabase
      .from("meal_plan_entries")
      .insert(entryRows);
    if (entryErr) {
      // Roll the empty plan back so the week is not left holding a shell. If
      // even the rollback fails, say so — "nothing was changed" would be false.
      const { error: rollbackErr } = await supabase
        .from("meal_plans")
        .delete()
        .eq("id", mealPlan.id);
      return {
        error: rollbackErr
          ? "Could not save the meals for that week, and an empty plan was left behind. Try generating again."
          : "Could not save the meals for that week. Nothing was changed.",
      };
    }
  }

  // Resolve suggestedStore names to UUIDs (fixes silent store-drop bug)
  const { data: storeList, error: storeError } = await supabase
    .from("stores")
    .select("id, name")
    .eq("family_id", familyId);

  // Not fatal — the plan is already saved and the items still belong on the list.
  // But an unread error here silently wrote every one of them with no store,
  // undoing the store resolution the line below exists to do, so it is reported
  // rather than absorbed.
  const storeByName: Record<string, string> = {};
  for (const s of storeList ?? []) {
    storeByName[s.name.toLowerCase()] = s.id;
  }
  if (storeError) {
    console.error("[generateMealPlan] store lookup failed", storeError.message);
  }

  // Write grocery delta items via dedup orchestrator
  const filteredDelta = plan.groceryDelta.filter(
    (g) => (g.quantityNeeded ?? 0) > 0 || g.quantityNeeded === null
  );

  const droppedDelta: string[] = [];
  for (const g of filteredDelta) {
    const resolvedStoreId = g.suggestedStore
      ? (storeByName[g.suggestedStore.toLowerCase()] ?? null)
      : null;

    try {
      await addGroceryItem({
        rawName: g.name,
        qtyValue: g.quantityNeeded !== null ? g.quantityNeeded : null,
        qtyUnit: g.unit ?? null,
        storeId: resolvedStoreId,
        familyId,
        userId,
        createIfMissing: true,
      });
    } catch {
      // Fallback: direct insert so we never silently drop grocery delta items —
      // a promise that only held while nobody read this insert's error.
      const { error: deltaErr } = await supabase.from("grocery_items").insert({
        family_id: familyId,
        name: g.quantityNeeded !== null && g.unit
          ? `${g.name} (${g.quantityNeeded} ${g.unit})`
          : g.name,
        quantity: g.quantityNeeded !== null
          ? `${g.quantityNeeded}${g.unit ? ` ${g.unit}` : ""}`
          : null,
        in_cart: false,
      });
      if (deltaErr) droppedDelta.push(g.name);
    }
  }

  revalidatePath("/meal-plans");
  revalidatePath("/grocery");
  const warnings = [
    droppedDelta.length > 0
      ? `these didn't reach your grocery list: ${droppedDelta.join(", ")}`
      : null,
    storeError ? "the store list couldn't be read, so items were added without one" : null,
  ].filter(Boolean);

  return {
    planId: mealPlan.id,
    warning: warnings.length > 0 ? `Plan saved, but ${warnings.join("; ")}.` : undefined,
  };
}

// ── Manual recipe entry ───────────────────────────────────────────────────────

export interface ManualIngredientRow {
  name: string;
  qty: number | null;
  unit: string;
  notes: string;
}

export async function addRecipeAction(
  title: string,
  servings: number,
  ingredients: ManualIngredientRow[],
  optional?: {
    description?: string;
    prepTimeMin?: number | null;
    cookTimeMin?: number | null;
    cuisine?: string;
    tags?: string;
    instructions?: string;
  }
): Promise<{ error?: string; recipeId?: string; warning?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const familyId = await getFamilyId(supabase, user.id);
  if (!familyId) return { error: "No family found — complete onboarding first" };

  const tags = optional?.tags
    ? optional.tags.split(",").map((t) => t.trim()).filter(Boolean)
    : null;

  const { data: newRecipe, error: recipeErr } = await supabase
    .from("recipes")
    .insert({
      family_id: familyId,
      title: title.trim(),
      description: optional?.description?.trim() || null,
      servings,
      prep_time_min: optional?.prepTimeMin ?? null,
      cook_time_min: optional?.cookTimeMin ?? null,
      cuisine: optional?.cuisine?.trim() || null,
      tags: tags && tags.length > 0 ? tags : null,
      instructions: optional?.instructions?.trim()
        ? JSON.stringify([{ step: 1, text: optional.instructions.trim() }])
        : null,
      source_url: "",
      created_by_user_id: user.id,
    })
    .select("id")
    .single();

  if (recipeErr || !newRecipe) return { error: "Failed to save recipe" };

  const { resolveIngredient } = await import("@/lib/grocery/resolve-ingredient");
  const droppedIngredients: string[] = [];
  for (const ing of ingredients) {
    if (!ing.name.trim()) continue;

    const resolved = await resolveIngredient({
      rawName: ing.name,
      familyId,
      createIfMissing: true,
      userId: user.id,
    });

    if (!resolved.ingredientId) continue;

    const descriptorNotes = resolved.descriptors.length > 0
      ? resolved.descriptors.join(", ")
      : (ing.notes?.trim() || null);

    const { error: rowErr } = await supabase.from("recipe_ingredients").insert({
      recipe_id: newRecipe.id,
      ingredient_id: resolved.ingredientId,
      amount: ing.qty,
      unit: ing.unit?.trim() || null,
      notes: descriptorNotes,
    });
    if (rowErr) droppedIngredients.push(ing.name);
  }

  revalidatePath("/meal-plans/recipes");
  return {
    recipeId: newRecipe.id,
    warning:
      droppedIngredients.length > 0
        ? `Recipe saved without these ingredients: ${droppedIngredients.join(", ")}.`
        : undefined,
  };
}

export async function swapMealEntryAction(entryId: string, newRecipeId: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const familyId = await getFamilyId(supabase, user.id);
  if (!familyId) return { error: "No family found" };

  // Verify recipe belongs to family
  const { data: recipe } = await supabase
    .from("recipes")
    .select("id")
    .eq("id", newRecipeId)
    .eq("family_id", familyId)
    .maybeSingle();

  if (!recipe) return { error: "Recipe not found" };

  const { error } = await supabase
    .from("meal_plan_entries")
    .update({ recipe_id: newRecipeId, notes: null })
    .eq("id", entryId);

  if (error) return { error: error.message };
  revalidatePath("/meal-plans");
  return {};
}

/**
 * Video links (Instagram, TikTok, YouTube, Facebook) can't be read by fetching
 * the page: the recipe is spoken or shown in the video. They go to the same
 * intake pipeline as the phone's Share menu: a link in the Capture inbox, which
 * Claude's scheduled run (every 2 hours, 7 am–11 pm) watches, transcribes and
 * saves as a recipe, answering on the note. Also offered when a normal recipe
 * site refuses the import.
 */
export async function sendRecipeLinkToIntake(url: string): Promise<{ ok: true } | { ok: false; error: string }> {
  let clean: string;
  try {
    clean = new URL(url.trim()).toString();
  } catch {
    return { ok: false, error: "That isn't a link." };
  }
  const supabase = await createClient();
  const { userId, familyId } = await requireFamily();
  const text = `Recipe to save: ${clean}`;
  const { error } = await supabase.from("captures").insert({
    family_id: familyId,
    text,
    created_by_user_id: userId,
    ...captureIntent(text),
  });
  if (error) return { ok: false, error: "That didn't go through. Try again." };
  return { ok: true };
}
