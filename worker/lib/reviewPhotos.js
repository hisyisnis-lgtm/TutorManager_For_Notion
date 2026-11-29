import { z } from 'zod';
import { boundedRequest, RequestTooLarge } from './httpSecurity.js';
import { reviewPhotoKey } from './reviewPhotoCleanup.js';
import { jpegWithoutMetadata, rasterImageInfo } from './siteImageValidation.js';

const MAX_PHOTOS = 5;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const THUMBNAIL_EDGE = 448;
export const REVIEW_PHOTO_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const photoIdsSchema = z.array(z.string().regex(REVIEW_PHOTO_ID).nullable()).max(MAX_PHOTOS).optional();

export class ReviewPhotoError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function readReviewSubmission(request) {
  try {
    const bounded = await boundedRequest(request);
    if (!/^multipart\/form-data;/i.test(bounded.headers.get('Content-Type') || '')) {
      return { data: await bounded.json(), files: [] };
    }
    const form = await bounded.formData();
    const reviews = form.getAll('review');
    const files = form.getAll('photos');
    if (reviews.length !== 1 || typeof reviews[0] !== 'string' || new TextEncoder().encode(reviews[0]).byteLength > 32 * 1024
      || files.length > MAX_PHOTOS || files.some(file => typeof file === 'string')
      || [...form.keys()].some(key => key !== 'review' && key !== 'photos')) {
      throw new ReviewPhotoError(400, '후기와 사진을 다시 선택해 주세요.');
    }
    return { data: JSON.parse(reviews[0]), files };
  } catch (error) {
    if (error instanceof ReviewPhotoError) throw error;
    if (error instanceof RequestTooLarge) throw new ReviewPhotoError(413, '첨부한 사진의 용량이 너무 큽니다.');
    throw new ReviewPhotoError(400, '후기 입력 내용을 확인해 주세요.');
  }
}

export async function prepareReviewPhotos({ photoIds, files }, currentContent) {
  const existing = currentContent?.photoIds || [];
  if (photoIds === undefined && files.length === 0) {
    return { slots: existing.length ? existing : undefined };
  }
  const ids = photoIds || [];
  const retained = ids.filter(id => id !== null);
  if (ids.length - retained.length !== files.length || new Set(retained).size !== retained.length
    || retained.some(id => !existing.includes(id))) {
    throw new ReviewPhotoError(400, '첨부한 사진을 다시 선택해 주세요.');
  }
  const slots = [], fingerprint = [];
  let fileIndex = 0;
  for (const id of ids) {
    if (id !== null) {
      slots.push(id);
      fingerprint.push(id);
      continue;
    }
    const file = files[fileIndex++];
    if (file.size > MAX_PHOTO_BYTES) throw new ReviewPhotoError(413, '사진 한 장은 2MB 이하로 첨부해 주세요.');
    const original = new Uint8Array(await file.arrayBuffer());
    if (rasterImageInfo(original)?.type !== 'image/jpeg') {
      throw new ReviewPhotoError(400, '사진을 읽을 수 없어요. 다른 사진을 선택해 주세요.');
    }
    const bytes = jpegWithoutMetadata(original);
    if (!bytes) throw new ReviewPhotoError(400, '사진을 읽을 수 없어요. 다른 사진을 선택해 주세요.');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    slots.push(bytes);
    fingerprint.push(Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join(''));
  }
  return { slots, fingerprint: fingerprint.length ? fingerprint : undefined };
}

export async function storeReviewPhotos(env, reviewId, { slots }) {
  if (!slots) return undefined;
  const uploads = [];
  const photoIds = slots.map(slot => {
    if (typeof slot === 'string') return slot;
    const id = crypto.randomUUID();
    uploads.push({ id, bytes: slot });
    return id;
  });
  if (!uploads.length) return photoIds;
  if (!env.SITE_SHOP_FILES?.put) throw new ReviewPhotoError(503, '사진을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
  await env.GAME_DB.batch(uploads.map(({ id }) => env.GAME_DB
    .prepare('INSERT INTO review_photos(id, review_id, expires_at) VALUES (?1, ?2, unixepoch() + 86400)').bind(id, reviewId)));
  for (const { id, bytes } of uploads) {
    const result = await env.SITE_SHOP_FILES.put(reviewPhotoKey(reviewId, id), bytes,
      { httpMetadata: { contentType: 'image/jpeg', cacheControl: 'private, no-store' } });
    if (!result) throw new ReviewPhotoError(503, '사진을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  return photoIds;
}

function canViewPhoto(row, photoId, publishedOnly) {
  if (!row || row.status === 'deleted' || publishedOnly && row.status !== 'published') return false;
  const hasPhoto = snapshot => {
    try {
      const ids = JSON.parse(snapshot)?.photoIds;
      return Array.isArray(ids) && ids.includes(photoId);
    } catch { return false; }
  };
  return hasPhoto(row.published_content) || !publishedOnly && hasPhoto(row.latest_content);
}

function discardStream(body) {
  if (body && !body.locked) void body.cancel().catch(() => {});
}

async function thumbnailOrOriginal(photo, images) {
  const original = { body: photo.body, type: 'image/jpeg' };
  if (typeof images?.input !== 'function' || photo.size > MAX_PHOTO_BYTES) return original;

  // Review uploads are bounded. Keep the second branch available if conversion fails.
  const [input, fallback] = photo.body.tee();
  try {
    const result = await images.input(input)
      .transform({ width: THUMBNAIL_EDGE, height: THUMBNAIL_EDGE, fit: 'scale-down' })
      .output({ format: 'image/webp', quality: 76 });
    const response = result.response();
    if (response.ok && response.body && response.headers.get('Content-Type') === 'image/webp') {
      discardStream(fallback);
      return { body: response.body, type: 'image/webp' };
    }
    discardStream(response.body);
  } catch {
    // A missing or unavailable transformation service still leaves a readable photo.
  }
  discardStream(input);
  return { body: fallback, type: original.type };
}

export async function serveReviewPhoto(env, row, photoId, { publishedOnly = false, thumbnail = false, cors = {} } = {}) {
  const headers = { ...cors, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
  const missing = () => Response.json({ error: '사진을 찾을 수 없어요.' }, { status: 404, headers });
  if (!REVIEW_PHOTO_ID.test(photoId) || !canViewPhoto(row, photoId, publishedOnly)) return missing();
  const photo = await env.SITE_SHOP_FILES?.get(reviewPhotoKey(row.id, photoId));
  if (!photo?.body) return missing();
  const output = thumbnail ? await thumbnailOrOriginal(photo, env.REVIEW_IMAGES) : { body: photo.body, type: 'image/jpeg' };
  const current = await env.GAME_DB.prepare('SELECT status, latest_content, published_content FROM reviews WHERE id=?1').bind(row.id).first()
    .catch(error => { discardStream(output.body); throw error; });
  if (!canViewPhoto(current, photoId, publishedOnly)) {
    discardStream(output.body);
    return missing();
  }
  return new Response(output.body, { headers: {
    ...headers, 'Content-Type': output.type, 'Content-Disposition': 'inline',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  } });
}
