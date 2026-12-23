/**
 * Shrinks a photo in the browser before it is uploaded.
 *
 * Vercel refuses request bodies over 4.5 MB before our code runs, and most phone photos are
 * bigger than that. A 2000px JPEG is plenty for the site and is usually well under 1 MB.
 * If the browser can't read the image (HEIC on some browsers), the original file is returned.
 */
const MAX_EDGE = 2000;
const QUALITY = 0.82;
/** Smaller than this and already a JPEG/WebP: leave it alone. */
const SKIP_BELOW_BYTES = 1.5 * 1024 * 1024;

/** Largest body we send. Vercel's limit is 4.5 MB; leave room for the form fields. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export async function shrinkImage(file: File): Promise<File> {
  if (file.size <= SKIP_BELOW_BYTES && /^image\/(jpeg|webp)$/.test(file.type)) return file;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }

  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    // JPEG has no transparency: paint white under PNGs so clear areas don't turn black.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
    if (!blob || blob.size >= file.size) return file;
    const name = `${file.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`;
    return new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified });
  } finally {
    bitmap.close();
  }
}
