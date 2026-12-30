import { Hono } from 'hono';
import type { UploadPhotoResponse } from '@crm/shared';
import { generateToken } from '../lib/crypto';
import { requireAuth } from '../middleware/auth';
import type { AppVariables, Env } from '../types';

const MAX_PHOTO_BYTES = 500 * 1024; // 500 KB max after client-side WebP/JPEG compression
const ALLOWED_MIME = new Map<string, string>([
  ['image/webp', 'webp'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
]);

function detectImageMime(bytes: Uint8Array): string | null {
  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export const uploadRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

uploadRoutes.post('/photo', requireAuth, async (c) => {
  const { business } = c.get('auth');
  const contentTypeHeader = c.req.header('Content-Type') ?? '';
  const contentLength = Number(c.req.header('Content-Length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_PHOTO_BYTES + 16_384) {
    return c.json({ error: 'Compressed photo must be 500 KB or smaller' }, 413);
  }

  let rawBytes: Uint8Array;
  let declaredMime = '';

  if (contentTypeHeader.includes('multipart/form-data')) {
    const form = await c.req.formData();
    const entry = form.get('file') as unknown as {
      type?: string;
      arrayBuffer?: () => Promise<ArrayBuffer>;
    } | null;
    if (!entry || typeof entry === 'string' || typeof entry.arrayBuffer !== 'function') {
      return c.json({ error: 'Photo file is required' }, 400);
    }
    declaredMime = (entry.type ?? '').toLowerCase();
    rawBytes = new Uint8Array(await entry.arrayBuffer());
  } else {
    declaredMime = contentTypeHeader.split(';')[0].trim().toLowerCase();
    rawBytes = new Uint8Array(await c.req.arrayBuffer());
  }

  if (rawBytes.byteLength === 0) {
    return c.json({ error: 'Empty file upload' }, 400);
  }
  if (rawBytes.byteLength > MAX_PHOTO_BYTES) {
    return c.json({ error: 'Compressed photo must be 500 KB or smaller' }, 413);
  }

  const sniffedMime = detectImageMime(rawBytes);
  if (!sniffedMime || !ALLOWED_MIME.has(sniffedMime)) {
    return c.json({ error: 'Only WebP, JPEG, and PNG images are allowed' }, 400);
  }
  if (declaredMime && ALLOWED_MIME.has(declaredMime) && declaredMime !== sniffedMime) {
    return c.json({ error: 'Image content does not match declared MIME type' }, 400);
  }

  const ext = ALLOWED_MIME.get(sniffedMime)!;
  const mediaId = `med_${generateToken(14)}`;

  // Optional Supabase Storage free-tier upload when configured
  if (c.env.SUPABASE_URL && c.env.SUPABASE_SERVICE_KEY) {
    const bucket = c.env.SUPABASE_BUCKET || 'crm-photos';
    const objectPath = `${business.id}/${mediaId}.${ext}`;
    const uploadUrl = `${c.env.SUPABASE_URL.replace(/\/+$/, '')}/storage/v1/object/${bucket}/${objectPath}`;
    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${c.env.SUPABASE_SERVICE_KEY}`,
        'Content-Type': sniffedMime,
        'x-upsert': 'true',
      },
      body: rawBytes,
    });
    if (!res.ok) {
      return c.json({ error: 'Cloud photo upload failed' }, 502);
    }
    const publicUrl = `${c.env.SUPABASE_URL.replace(/\/+$/, '')}/storage/v1/object/public/${bucket}/${objectPath}`;
    const payload: UploadPhotoResponse = {
      photo_url: publicUrl,
      size_bytes: rawBytes.byteLength,
      content_type: sniffedMime,
    };
    return c.json(payload, 201);
  }

  // Zero-config D1 fallback (works locally & on free tier without external keys)
  await c.env.DB.prepare(
    `INSERT INTO media_uploads (id, business_id, content_type, size_bytes, data)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(mediaId, business.id, sniffedMime, rawBytes.byteLength, rawBytes)
    .run();

  const payload: UploadPhotoResponse = {
    photo_url: `/api/public/media/${mediaId}`,
    size_bytes: rawBytes.byteLength,
    content_type: sniffedMime,
  };
  return c.json(payload, 201);
});
