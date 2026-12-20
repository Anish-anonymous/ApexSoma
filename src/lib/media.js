/**
 * Client-side image validation and canvas compression for contest entries and Hall of Fame photos.
 */

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_STORED_BYTES = 3 * 1024 * 1024;

export function validateImageFile(file) {
  if (!file || typeof file !== 'object') {
    return { ok: false, error: 'Choose an image file first.' };
  }
  const type = String(file.type || '').toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(type)) {
    return { ok: false, error: 'Only JPEG, PNG, and WebP images are supported.' };
  }
  const size = Number(file.size || 0);
  if (!Number.isFinite(size) || size <= 0 || size > MAX_SOURCE_BYTES) {
    return { ok: false, error: 'Image must be smaller than 10 MB.' };
  }
  return { ok: true, error: null };
}

export async function compressContestImage(file, maxDim = 1200) {
  const check = validateImageFile(file);
  if (!check.ok) throw new Error(check.error);

  const img = new Image();
  const objectUrl = URL.createObjectURL(file);
  try {
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Could not read the selected image.'));
      img.src = objectUrl;
    });
    const longest = Math.max(img.width || 1, img.height || 1);
    const scale = longest > maxDim ? maxDim / longest : 1;
    const width = Math.max(1, Math.round((img.width || 1) * scale));
    const height = Math.max(1, Math.round((img.height || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas image compression is unavailable.');
    ctx.drawImage(img, 0, 0, width, height);

    const preferWebp = typeof canvas.toDataURL === 'function'
      && canvas.toDataURL('image/webp').startsWith('data:image/webp');
    const contentType = preferWebp ? 'image/webp' : 'image/jpeg';

    let blob = await new Promise((resolve) => canvas.toBlob(resolve, contentType, 0.82));
    if (!blob && contentType === 'image/webp') {
      blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    }
    if (!blob) throw new Error('Could not encode compressed image.');
    if (blob.size > MAX_STORED_BYTES) {
      blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.68));
    }
    if (!blob || blob.size > MAX_STORED_BYTES) {
      throw new Error('Compressed image still exceeds 3 MB. Choose a smaller photo.');
    }
    return {
      blob,
      ext: blob.type === 'image/webp' ? 'webp' : 'jpg',
      contentType: blob.type || 'image/jpeg'
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}