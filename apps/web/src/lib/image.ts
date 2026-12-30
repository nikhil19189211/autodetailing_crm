export interface CompressedImage {
  blob: Blob;
  contentType: string;
  originalBytes: number;
  compressedBytes: number;
  previewUrl: string;
}

const MAX_DIMENSION = 1280;
const TARGET_MAX_BYTES = 300 * 1024;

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
      reject(new Error('Could not decode selected image'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

/**
 * Resizes and compresses shop photos on-device before upload to protect free storage quotas.
 */
export async function compressIssuePhoto(file: File): Promise<CompressedImage> {
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D unavailable');
  }
  ctx.drawImage(img, 0, 0, width, height);

  // Prefer WebP; fall back to JPEG if browser cannot encode WebP.
  let mime = 'image/webp';
  let blob = await canvasToBlob(canvas, mime, 0.78);
  if (!blob || blob.type !== 'image/webp') {
    mime = 'image/jpeg';
    blob = await canvasToBlob(canvas, mime, 0.8);
  }

  for (const q of [0.65, 0.5, 0.38]) {
    if (blob && blob.size <= TARGET_MAX_BYTES) break;
    const next = await canvasToBlob(canvas, mime, q);
    if (next) blob = next;
  }

  if (!blob) {
    throw new Error('Failed to compress photo');
  }

  return {
    blob,
    contentType: mime,
    originalBytes: file.size,
    compressedBytes: blob.size,
    previewUrl: URL.createObjectURL(blob),
  };
}
