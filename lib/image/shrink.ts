"use client";

/**
 * Shrink a phone photo before it is sent to the server. A phone photo is
 * 2-6 MB; a Server Action accepts a few MB at most, and a request over the
 * limit kills the function before the page hears back (2026-12-08: the
 * work-calendar photo sat on "Reading…" for exactly this reason). A calendar
 * stays legible at 2000 px on the long side.
 */
export const MAX_UPLOAD_BYTES = 1_500_000;
const MAX_SIDE = 2000;

export async function shrinkImage(file: File, maxBytes = MAX_UPLOAD_BYTES): Promise<File> {
  if (file.size <= maxBytes && file.type !== "image/heic" && file.type !== "image/heif") return file;
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't resize images.");
  ctx.fillStyle = "#fff"; // transparent PNGs become white, not black, as JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.85, 0.75, 0.65, 0.5]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
    if (blob && blob.size <= maxBytes) return new File([blob], "calendar.jpg", { type: "image/jpeg" });
  }
  throw new Error("That photo is too large even after shrinking. A screenshot works best.");
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Couldn't open that image. Try a screenshot."));
    };
    img.src = url;
  });
}
