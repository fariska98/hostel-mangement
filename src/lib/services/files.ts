import { ref, uploadBytes, getBlob, getDownloadURL, deleteObject } from "firebase/storage";
import { storage } from "../firebase";

export const MAX_DOC_BYTES = 5 * 1024 * 1024;
export const DOC_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/** Downscale and re-encode a photo to JPEG (max 800px, ~80% quality) before upload. */
export async function compressImage(file: File, maxSize = 800, quality = 0.8): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not process image."))), "image/jpeg", quality),
  );
}

export async function uploadPhoto(residentId: string, file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Please choose an image file.");
  const blob = await compressImage(file);
  const path = `residents/${residentId}/photo_${Date.now()}.jpg`;
  await uploadBytes(ref(storage, path), blob, { contentType: "image/jpeg" });
  return path;
}

export async function uploadDocument(residentId: string, file: File) {
  if (!DOC_TYPES.includes(file.type)) throw new Error("Allowed document types: PDF, JPG, PNG, WEBP.");
  let blob: Blob = file;
  let contentType = file.type;
  // Images are compressed (identity cards stay readable at 1600px); PDFs are uploaded as-is.
  if (file.type.startsWith("image/")) {
    blob = await compressImage(file, 1600, 0.85);
    contentType = "image/jpeg";
  }
  if (blob.size > MAX_DOC_BYTES) throw new Error("File is larger than 5 MB.");
  const id = String(Date.now());
  const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(0, 80);
  const path = `residents/${residentId}/documents/${id}_${safe}`;
  await uploadBytes(ref(storage, path), blob, { contentType });
  return { id, name: file.name, path, contentType, size: blob.size };
}

export async function deleteFile(path: string) {
  try {
    await deleteObject(ref(storage, path));
  } catch (e) {
    if ((e as { code?: string }).code !== "storage/object-not-found") throw e;
  }
}

const urlCache = new Map<string, string>();

/**
 * Get a short-lived local object URL for a private file. Files are downloaded with the admin's auth
 * token (getBlob), so no public link is ever stored. Falls back to a tokenised URL if the bucket
 * has no CORS configuration yet (see README → Storage CORS).
 */
export async function fileObjectURL(path: string): Promise<string> {
  const hit = urlCache.get(path);
  if (hit) return hit;
  let url: string;
  try {
    const blob = await getBlob(ref(storage, path));
    url = URL.createObjectURL(blob);
  } catch (e) {
    console.warn("getBlob failed, falling back to download URL (configure bucket CORS):", e);
    url = await getDownloadURL(ref(storage, path));
  }
  urlCache.set(path, url);
  return url;
}
