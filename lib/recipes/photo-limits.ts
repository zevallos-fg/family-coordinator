/**
 * Photos for one recipe import, shared by the page (which shrinks to fit) and
 * the route (which checks). The total stays under Vercel's 4.5 MB request limit.
 */
export const MAX_RECIPE_IMAGES = 4;
export const MAX_RECIPE_IMAGES_TOTAL_BYTES = 4 * 1024 * 1024;
/** Per-photo target when shrinking n photos: an equal share of the total, at most 1.5 MB. */
export function perPhotoBytes(n: number): number {
  return Math.min(1_500_000, Math.floor((MAX_RECIPE_IMAGES_TOTAL_BYTES * 0.9) / Math.max(1, n)));
}
