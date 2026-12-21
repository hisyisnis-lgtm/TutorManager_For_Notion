import { MAX_FILE_BYTES } from './upload.js';

export class RequestTooLarge extends Error {
  constructor() { super('요청 용량이 너무 큽니다.'); this.name = 'RequestTooLarge'; }
}

const REVIEW_ROOT = /^(?:\/reviews|\/api\/site\/(?:public-)?reviews)$/;
const REVIEW_UUID = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const REVIEW_EDIT = new RegExp(`^(?:/reviews|/api/site/(?:public-)?reviews)/${REVIEW_UUID}$`);
const ADMIN_REVIEW_PHOTO_EDIT = new RegExp(`^(?:/reviews/admin|/api/site/admin/reviews)/${REVIEW_UUID}/photos$`);
export function isReviewPhotoSubmission(path, method, contentType = '') {
  return /^multipart\/form-data;/i.test(contentType)
    && (method === 'POST' && REVIEW_ROOT.test(path) || method === 'PUT' && (REVIEW_EDIT.test(path) || ADMIN_REVIEW_PHOTO_EDIT.test(path)));
}

export function requestByteLimit(path, method = 'POST', contentType = '') {
  if (path === '/contact' || path === '/api/site/contact') return 16 * 1024;
  if (path === '/api/site/error-log') return 32 * 1024;
  if (path === '/api/site/student-app/homework/upload') return MAX_FILE_BYTES + 64 * 1024;
  if (method === 'POST' && /^\/api\/site\/admin\/products\/[a-z0-9][a-z0-9-]{0,79}\/file$/.test(path)) return MAX_FILE_BYTES + 64 * 1024;
  if (method === 'POST' && /^\/api\/site\/admin\/products\/[a-z0-9][a-z0-9-]{0,79}\/(thumbnail|images)$/.test(path)) return 2 * 1024 * 1024 + 64 * 1024;
  if (method === 'POST' && /^\/api\/site\/admin\/content\/[a-z0-9][a-z0-9-]{0,79}\/thumbnail$/.test(path)) return 2 * 1024 * 1024 + 64 * 1024;
  if (['POST','PUT'].includes(method) && /^\/api\/site\/admin\/products(?:\/[a-z0-9][a-z0-9-]{0,79})?$/.test(path)) return 64 * 1024;
  if (isReviewPhotoSubmission(path, method, contentType)) return 10 * 1024 * 1024 + 64 * 1024;
  if (path.startsWith('/api/site/')) return 128 * 1024;
  if (path === '/reviews' || path.startsWith('/reviews/')) return 128 * 1024;
  if (path === '/analytics/event' || path === '/game/analytics-session') return 2048;
  if (path === '/game/dashboard' || path === '/game/logout' || (path === '/game/me' && method === 'DELETE')) return 4 * 1024;
  if (path === '/homework/upload' || /^\/homework\/student-upload\/[^/]+$/.test(path)) return MAX_FILE_BYTES + 64 * 1024;
  if (path.startsWith('/personal/auth/') || path.startsWith('/game/auth/') || path.startsWith('/finder/auth/') || path === '/auth/login' || path === '/game/event') return 8 * 1024;
  if (path === '/finder/me') return 104 * 1024;
  if (path === '/consult' || path === '/error-log') return 32 * 1024;
  return 512 * 1024;
}

// Count actual bytes before JSON/multipart parsing; Content-Length alone is not trusted.
export async function boundedRequest(request) {
  if (!request.body || request.method === 'GET' || request.method === 'HEAD') return request;
  const limit = requestByteLimit(new URL(request.url).pathname, request.method, request.headers.get('Content-Type') || '');
  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > limit) throw new RequestTooLarge();
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw new RequestTooLarge();
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new Request(request, { body: bytes });
}

export function secureResponse(response) {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'private, no-store');
  if (!headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
