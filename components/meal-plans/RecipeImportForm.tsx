"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

import { importRecipeAction, addRecipeAction, sendRecipeLinkToIntake, type ManualIngredientRow } from "@/app/(app)/meal-plans/actions";
import { shrinkImage } from "@/lib/image/shrink";
import { MAX_RECIPE_IMAGES, perPhotoBytes } from "@/lib/recipes/photo-limits";
import { ImagePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { stripDescriptors } from "@/lib/grocery/strip-descriptors";

type Mode = "url" | "photo" | "manual";

// Phone photos are routinely 3–8 MB. Bigger ones are shrunk on the phone
// (lib/image/shrink.ts) instead of being refused; this is only a sanity cap.
const MAX_PHOTO_BYTES = 40 * 1024 * 1024;

/** Video posts: the recipe is in the video, so fetching the page can't read it. */
const VIDEO_HOSTS = /(^|\.)(instagram\.com|instagr\.am|tiktok\.com|youtube\.com|youtu\.be|facebook\.com|fb\.watch)$/i;
function isVideoLink(url: string): boolean {
  try {
    return VIDEO_HOSTS.test(new URL(url).hostname);
  } catch {
    return false;
  }
}
const SUPPORTED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const EMPTY_ROW: ManualIngredientRow = { name: "", qty: null, unit: "", notes: "" };

function descriptorHint(name: string): string | null {
  if (!name.trim()) return null;
  const { cleanedName, descriptors } = stripDescriptors(name);
  if (descriptors.length === 0 || cleanedName === name.trim().toLowerCase()) return null;
  return `Will save as: ${cleanedName} (descriptor: ${descriptors.join(", ")} → notes)`;
}

export function RecipeImportForm() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("url");
  // Uncontrolled: this is the one field of this form that is server-rendered.
  // Everything under the Manual tab is reached by a click, which cannot happen
  // before hydration, so those fields are not exposed to this race and stay as
  // they are rather than being rewritten for a problem they do not have.
  const urlRef = useRef<HTMLInputElement>(null);
  const [sentToIntake, setSentToIntake] = useState(false);
  const [offerIntake, setOfferIntake] = useState<string | null>(null);
  // Picked as chosen; shrunk only on send, when the count (and so each photo's share of the size limit) is known.
  const [photos, setPhotos] = useState<Array<{ file: File; url: string }>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [manualTitle, setManualTitle] = useState("");
  const [manualServings, setManualServings] = useState<string>("4");
  const [manualDescription, setManualDescription] = useState("");
  const [manualPrepTime, setManualPrepTime] = useState<string>("");
  const [manualCookTime, setManualCookTime] = useState<string>("");
  const [manualCuisine, setManualCuisine] = useState("");
  const [manualTags, setManualTags] = useState("");
  const [manualInstructions, setManualInstructions] = useState("");
  const [manualIngredients, setManualIngredients] = useState<ManualIngredientRow[]>([
    { ...EMPTY_ROW }, { ...EMPTY_ROW }, { ...EMPTY_ROW },
  ]);
  const [manualErrors, setManualErrors] = useState<Record<string, string>>({});
  const [manualTouched, setManualTouched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function resetErrors() { setError(null); setManualErrors({}); setManualTouched(false); }
  function switchMode(next: Mode) { setMode(next); resetErrors(); }

  function validateManual(): Record<string, string> {
    const errs: Record<string, string> = {};
    if (manualTitle.trim().length < 3) errs.title = "Title must be at least 3 characters";
    const servNum = Number(manualServings);
    if (!manualServings || isNaN(servNum) || servNum < 1 || servNum > 20 || !Number.isInteger(servNum)) {
      errs.servings = "Servings must be a whole number between 1 and 20";
    }
    if (!manualIngredients.some((r) => r.name.trim() && r.unit.trim() && r.qty !== null)) {
      errs.ingredients = "Add at least one complete ingredient (name, qty, and unit)";
    }
    return errs;
  }

  function isManualValid() { return Object.keys(validateManual()).length === 0; }

  function updateIngredient(i: number, field: keyof ManualIngredientRow, value: string | number | null) {
    setManualIngredients((prev) => { const next = [...prev]; next[i] = { ...next[i], [field]: value }; return next; });
  }

  async function handleUrlSubmit(e: React.FormEvent) {
    e.preventDefault(); resetErrors();
    const trimmed = urlRef.current?.value.trim() ?? "";
    if (!trimmed) return;
    try { new URL(trimmed); } catch { setError("Enter a valid URL (e.g. https://allrecipes.com/recipe/...)"); return; }
    setSentToIntake(false); setOfferIntake(null);
    if (isVideoLink(trimmed)) { await toIntake(trimmed); return; }
    setLoading(true);
    try {
      const result = await importRecipeAction(trimmed);
      if (result.error) { setError(result.error); setOfferIntake(trimmed); }
      else if (result.recipeId) router.push(`/meal-plans/recipes/${result.recipeId}`);
    } finally { setLoading(false); }
  }

  async function toIntake(url: string) {
    setLoading(true); setError(null);
    try {
      const r = await sendRecipeLinkToIntake(url);
      if (!r.ok) { setError(r.error); return; }
      setSentToIntake(true); setOfferIntake(null);
      if (urlRef.current) urlRef.current.value = "";
    } catch {
      setError("That didn't go through. Try again.");
    } finally { setLoading(false); }
  }

  function handlePhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    resetErrors();
    const picked = Array.from(e.target.files ?? []);
    if (fileInputRef.current) fileInputRef.current.value = ""; // the same photo can be picked again after removing it
    if (!picked.length) return;
    const ok = picked.filter((f) => SUPPORTED_PHOTO_TYPES.includes(f.type) && f.size <= MAX_PHOTO_BYTES);
    if (ok.length < picked.length) setError("Some photos were skipped: use JPEG, PNG or WEBP.");
    setPhotos((prev) => {
      const room = MAX_RECIPE_IMAGES - prev.length;
      if (ok.length > room) setError(`Up to ${MAX_RECIPE_IMAGES} photos per recipe.`);
      return [...prev, ...ok.slice(0, Math.max(0, room)).map((file) => ({ file, url: URL.createObjectURL(file) }))];
    });
  }

  function removePhoto(i: number) {
    setPhotos((prev) => {
      URL.revokeObjectURL(prev[i].url);
      return prev.filter((_, j) => j !== i);
    });
  }

  async function handlePhotoSubmit(e: React.FormEvent) {
    e.preventDefault(); resetErrors(); if (!photos.length) return;
    setLoading(true);
    try {
      // Each photo shrunk to its share of the upload limit, in the order picked.
      const formData = new FormData();
      for (const p of photos) formData.append("image", await shrinkImage(p.file, perPhotoBytes(photos.length)));
      const res = await fetch("/api/recipes/import-from-photo", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? `Server returned ${res.status}`); return; }
      if (data.recipeId) router.push(`/meal-plans/recipes/${data.recipeId}`);
      else setError("Server returned an empty response");
    } catch (err) {
      setError(err instanceof Error ? `Upload failed: ${err.message}` : "Upload failed with an unknown error");
    } finally { setLoading(false); }
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault(); setManualTouched(true);
    const errs = validateManual(); setManualErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setLoading(true); setError(null);
    try {
      const filledIngredients = manualIngredients.filter((r) => r.name.trim() && r.unit.trim() && r.qty !== null);
      const result = await addRecipeAction(manualTitle.trim(), Number(manualServings), filledIngredients, {
        description: manualDescription.trim() || undefined,
        prepTimeMin: manualPrepTime ? Number(manualPrepTime) : null,
        cookTimeMin: manualCookTime ? Number(manualCookTime) : null,
        cuisine: manualCuisine.trim() || undefined,
        tags: manualTags.trim() || undefined,
        instructions: manualInstructions.trim() || undefined,
      });
      if (result.error) setError(result.error);
      else if (result.recipeId) router.push(`/meal-plans/recipes/${result.recipeId}`);
    } finally { setLoading(false); }
  }

  const fieldCls = (key: string) => `w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 ${manualTouched && manualErrors[key] ? "border-red-400" : "border-stone-200"}`;

  return (
    <div className="max-w-xl mx-auto px-4 py-8">
      <Link href="/meal-plans/recipes" className="text-sm text-orange-600 hover:text-orange-800 font-medium">← Back to recipes</Link>
      <h1 className="mt-4 text-2xl font-bold text-gray-900">Import a Recipe</h1>
      <p className="mt-1 text-gray-500 text-sm">Paste a link (a recipe site or an Instagram video), use a photo, or type it in.</p>

      <div role="tablist" aria-label="Import method" className="mt-6 inline-flex rounded-lg border border-amber-200 bg-amber-50 p-1">
        {(["url", "photo", "manual"] as Mode[]).map((m) => (
          <button key={m} role="tab" aria-selected={mode === m} type="button" onClick={() => switchMode(m)} disabled={loading}
            className={`px-4 py-2 text-sm font-medium rounded-md transition ${mode === m ? "bg-white text-orange-700 shadow-sm" : "text-amber-700 hover:text-orange-700"}`}>
            {m === "url" ? "From URL" : m === "photo" ? "From Photo" : "Manual"}
          </button>
        ))}
      </div>

      {mode === "url" && (
        <form onSubmit={handleUrlSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="url" className="block text-sm font-medium text-gray-700 mb-1">Recipe URL</label>
            <Input id="url" type="url" placeholder="https://www.allrecipes.com/recipe/..." ref={urlRef} required disabled={loading} className="w-full" />
            <p className="mt-1.5 text-xs text-gray-500">Recipe sites import right away. Instagram, TikTok, YouTube and Facebook videos go to Claude, who watches the video and saves the recipe.</p>
          </div>
          {sentToIntake && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900" data-testid="recipe-sent-to-intake">
              Sent to Claude. It watches the video and saves the recipe here on its next run (every 2 hours, 7 am–11 pm), and answers in your <Link href="/capture" className="underline">Capture inbox</Link>.
            </div>
          )}
          {error && <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{error}</div>}
          {offerIntake && !loading && (
            <button type="button" onClick={() => void toIntake(offerIntake)} className="w-full rounded-lg border border-amber-300 px-4 py-2.5 text-sm text-amber-800" data-testid="recipe-offer-intake">
              Send it to Claude instead
            </button>
          )}
          <Button type="submit" disabled={loading} className="w-full">
            {loading ? <span className="flex items-center justify-center gap-2"><span className="animate-spin">⏳</span>Importing recipe…</span> : "Import Recipe"}
          </Button>
        </form>
      )}

      {mode === "photo" && (
        <form onSubmit={handlePhotoSubmit} className="mt-6 space-y-4">
          <div>
            <p className="block text-sm font-medium text-gray-700 mb-2">Recipe photos</p>
            {/* No capture attribute: with it, Android opens the camera only and old
                photos and screenshots can't be picked. Without it the phone offers
                camera or gallery. `multiple` lets several screenshots be picked at once. */}
            <input ref={fileInputRef} id="photo" type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={handlePhotoChange} disabled={loading} className="sr-only" />
            <div className={`grid gap-2 ${photos.length ? "grid-cols-3" : "grid-cols-1"}`}>
              {photos.map((p, i) => (
                <div key={p.url} className="relative aspect-[3/4] overflow-hidden rounded-xl border border-amber-200">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local preview, not a remote image */}
                  <img src={p.url} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
                  <span className="absolute left-1.5 top-1.5 rounded-full bg-black/60 px-2 text-xs text-white">{i + 1}</span>
                  <button type="button" onClick={() => removePhoto(i)} disabled={loading} aria-label={`Remove photo ${i + 1}`}
                    className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white">
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                </div>
              ))}
              {photos.length < MAX_RECIPE_IMAGES && (
                <label htmlFor="photo" data-testid="recipe-photo-pick"
                  className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-orange-400 p-4 text-center transition active:scale-[0.99] hover:border-orange-600 ${photos.length ? "aspect-[3/4]" : "min-h-36"}`}>
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-orange-600 text-white">
                    <ImagePlus className="h-6 w-6" aria-hidden />
                  </span>
                  <span className="text-sm font-medium text-gray-800">{photos.length ? "Add another" : "Add photos"}</span>
                  {!photos.length && <span className="text-xs text-gray-500">Take one, or pick screenshots from your gallery. Up to {MAX_RECIPE_IMAGES}, e.g. ingredients and steps.</span>}
                </label>
              )}
            </div>
          </div>
          {error && <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{error}</div>}
          <Button type="submit" disabled={loading || !photos.length} className="w-full">
            {loading ? <span className="flex items-center justify-center gap-2"><span className="animate-spin">⏳</span>Reading the recipe…</span> : photos.length > 1 ? `Import from ${photos.length} photos` : "Import from photo"}
          </Button>
        </form>
      )}

      {mode === "manual" && (
        <form onSubmit={handleManualSubmit} className="mt-6 space-y-5">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Title <span className="text-red-500">*</span></label>
            <input type="text" value={manualTitle} onChange={(e) => setManualTitle(e.target.value)} placeholder="e.g. Grandma&apos;s Chicken Soup" className={fieldCls("title")} disabled={loading} />
            {manualTouched && manualErrors.title && <p className="text-xs text-red-600 mt-1">{manualErrors.title}</p>}
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Servings <span className="text-red-500">*</span></label>
            <input type="number" min="1" max="20" step="1" value={manualServings} onChange={(e) => setManualServings(e.target.value)} className={`w-24 px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 ${manualTouched && manualErrors.servings ? "border-red-400" : "border-stone-200"}`} disabled={loading} />
            {manualTouched && manualErrors.servings && <p className="text-xs text-red-600 mt-1">{manualErrors.servings}</p>}
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Description <span className="text-xs text-stone-400">(optional)</span></label>
            <textarea value={manualDescription} onChange={(e) => setManualDescription(e.target.value)} rows={2} className="w-full px-3 py-2 border border-stone-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none" disabled={loading} />
          </div>
          <div className="flex gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Prep (min) <span className="text-xs text-stone-400">(optional)</span></label>
              <input type="number" min="0" value={manualPrepTime} onChange={(e) => setManualPrepTime(e.target.value)} className="w-20 px-3 py-2 border border-stone-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400" disabled={loading} />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Cook (min) <span className="text-xs text-stone-400">(optional)</span></label>
              <input type="number" min="0" value={manualCookTime} onChange={(e) => setManualCookTime(e.target.value)} className="w-20 px-3 py-2 border border-stone-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400" disabled={loading} />
            </div>
          </div>
          <div className="flex gap-4">
            <div className="flex-1">
              <label className="block text-sm font-medium text-gray-700 mb-1">Cuisine <span className="text-xs text-stone-400">(optional)</span></label>
              <input type="text" value={manualCuisine} onChange={(e) => setManualCuisine(e.target.value)} placeholder="e.g. Italian" className="w-full px-3 py-2 border border-stone-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400" disabled={loading} />
            </div>
            <div className="flex-1">
              <label className="block text-sm font-medium text-gray-700 mb-1">Tags <span className="text-xs text-stone-400">(comma-separated)</span></label>
              <input type="text" value={manualTags} onChange={(e) => setManualTags(e.target.value)} placeholder="e.g. soup, healthy" className="w-full px-3 py-2 border border-stone-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400" disabled={loading} />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Ingredients <span className="text-red-500">*</span> <span className="text-xs text-stone-400">(at least one complete row)</span>
            </label>
            <div className="space-y-2">
              {manualIngredients.map((row, i) => {
                const hint = descriptorHint(row.name);
                return (
                  <div key={i} className="flex gap-2 items-start">
                    <div className="flex-1 min-w-0">
                      <input type="text" value={row.name} onChange={(e) => updateIngredient(i, "name", e.target.value)} placeholder="Ingredient name" className="w-full px-2 py-1.5 border border-stone-200 rounded text-sm focus:outline-none focus:ring-1 focus:ring-amber-400" disabled={loading} />
                      {hint && <p className="text-xs text-teal-600 mt-0.5">{hint}</p>}
                    </div>
                    <input type="number" value={row.qty ?? ""} onChange={(e) => updateIngredient(i, "qty", e.target.value ? Number(e.target.value) : null)} placeholder="Qty" min="0" step="any" className="w-16 px-2 py-1.5 border border-stone-200 rounded text-sm focus:outline-none focus:ring-1 focus:ring-amber-400" disabled={loading} />
                    <input type="text" value={row.unit} onChange={(e) => updateIngredient(i, "unit", e.target.value)} placeholder="Unit" className="w-20 px-2 py-1.5 border border-stone-200 rounded text-sm focus:outline-none focus:ring-1 focus:ring-amber-400" disabled={loading} />
                    <input type="text" value={row.notes} onChange={(e) => updateIngredient(i, "notes", e.target.value)} placeholder="Notes" className="w-24 px-2 py-1.5 border border-stone-200 rounded text-sm focus:outline-none focus:ring-1 focus:ring-amber-400" disabled={loading} />
                    <button type="button" onClick={() => setManualIngredients((p) => p.filter((_, idx) => idx !== i))} disabled={manualIngredients.length <= 1 || loading} className="py-1.5 px-2 text-stone-300 hover:text-rose-400 disabled:opacity-30 text-lg leading-none" aria-label="Remove ingredient row">×</button>
                  </div>
                );
              })}
            </div>
            {manualTouched && manualErrors.ingredients && <p className="text-xs text-red-600 mt-1">{manualErrors.ingredients}</p>}
            <button type="button" onClick={() => setManualIngredients((p) => [...p, { ...EMPTY_ROW }])} disabled={loading} className="mt-2 text-sm text-orange-600 hover:text-orange-800 font-medium">+ Add ingredient</button>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Instructions <span className="text-xs text-stone-400">(optional)</span></label>
            <textarea value={manualInstructions} onChange={(e) => setManualInstructions(e.target.value)} rows={4} className="w-full px-3 py-2 border border-stone-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none" disabled={loading} />
          </div>
          {error && <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{error}</div>}
          <Button type="submit" disabled={loading || (manualTouched && !isManualValid())} className={`w-full ${manualTouched && !isManualValid() ? "opacity-50 cursor-not-allowed" : ""}`}>
            {loading ? <span className="flex items-center justify-center gap-2"><span className="animate-spin">⏳</span>Saving recipe…</span> : "Save Recipe"}
          </Button>
        </form>
      )}

      {loading && mode !== "manual" && (
        <div className="mt-6 rounded-xl bg-orange-50 border border-orange-100 p-4">
          <p className="text-sm text-orange-700 font-medium">{mode === "url" ? "Fetching and analyzing the recipe…" : "Extracting the recipe from your photo…"}</p>
          <p className="text-xs text-orange-500 mt-1">This takes 5–10 seconds.</p>
        </div>
      )}
    </div>
  );
}
