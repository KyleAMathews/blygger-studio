// Images resized in the browser before upload (ROADMAP row 10). A phone photo
// is often 4000 pixels wide and several megabytes, past what a page needs and
// near the 5 MB the media route takes (src/api.ts). Before an upload, a JPEG,
// PNG or WebP whose longest side is over MAX_EDGE, or whose bytes are over the
// limit, is drawn smaller on a canvas and encoded again. No dependency: the
// browser decodes and encodes.
//
// GIF (animation) and SVG (vector) go up as they are, and so does anything
// this cannot improve: a re-encode that comes out larger is dropped, and any
// failure uploads the original, which the server still checks.

/** The longest side kept: sharp on a 2x screen at 1200 CSS pixels. */
export const MAX_EDGE = 2400;
/** The media route's limit (src/api.ts MEDIA_MAX_BYTES). */
export const UPLOAD_LIMIT = 5 * 1024 * 1024;

const RESIZABLE = new Set(['image/jpeg', 'image/png', 'image/webp']);

export type ShrinkPlan = { width: number; height: number; type: string; quality?: number };

/**
 * What to draw, or null to upload as is. Lossy formats keep their type at 0.85;
 * PNG stays PNG, keeping transparency, and is the caller's to retry as WebP when
 * still over the limit.
 */
export function shrinkPlan(file: { type: string; size: number }, width: number, height: number): ShrinkPlan | null {
  if (!RESIZABLE.has(file.type) || !(width > 0 && height > 0)) return null;
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  if (scale === 1 && file.size <= UPLOAD_LIMIT) return null;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    type: file.type,
    ...(file.type === 'image/png' ? {} : { quality: 0.85 }),
  };
}

/** The file name with the extension its new type carries. */
export function renamed(name: string, type: string): string {
  const ext = type === 'image/jpeg' ? 'jpg' : type.slice('image/'.length);
  const base = name.replace(/\.[^./]*$/, '') || 'image';
  return `${base}.${ext}`;
}

async function encode(bitmap: ImageBitmap, plan: ShrinkPlan): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, plan.width, plan.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, plan.type, plan.quality));
  // A browser that cannot encode the type hands back PNG; only the asked type counts.
  return blob && blob.type === plan.type ? blob : null;
}

/** The file to upload: `file` itself, or a smaller copy. Never throws. */
export async function shrinkImage(file: File): Promise<File> {
  if (!RESIZABLE.has(file.type) || typeof createImageBitmap !== 'function') return file;
  let bitmap: ImageBitmap | undefined;
  try {
    // The default orientation applies the photo's EXIF rotation, so the copy stands the right way up.
    bitmap = await createImageBitmap(file);
    const plan = shrinkPlan(file, bitmap.width, bitmap.height);
    if (!plan) return file;
    let blob = await encode(bitmap, plan);
    if (blob && blob.size > UPLOAD_LIMIT && plan.type === 'image/png') blob = await encode(bitmap, { ...plan, type: 'image/webp', quality: 0.9 });
    if (!blob || (blob.size >= file.size && file.size <= UPLOAD_LIMIT)) return file;
    return new File([blob], renamed(file.name || 'image', blob.type), { type: blob.type, lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
