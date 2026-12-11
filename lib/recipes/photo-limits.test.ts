import { describe, expect, it } from "vitest";
import { MAX_RECIPE_IMAGES, MAX_RECIPE_IMAGES_TOTAL_BYTES, perPhotoBytes } from "./photo-limits";

describe("recipe photo limits", () => {
  it("any number of photos, each shrunk to its share, fits the upload limit together", () => {
    for (let n = 1; n <= MAX_RECIPE_IMAGES; n++) {
      expect(perPhotoBytes(n) * n).toBeLessThanOrEqual(MAX_RECIPE_IMAGES_TOTAL_BYTES);
    }
  });
  it("one photo keeps the usual 1.5 MB ceiling", () => {
    expect(perPhotoBytes(1)).toBe(1_500_000);
  });
});
