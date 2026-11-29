// Keep existing Home Screen installations on their original origin. The
// canonical student build remains the single source of UI/assets and data.
const STUDENT_ORIGIN = 'https://tiantianchinese.com';
const API_ORIGIN = 'https://tutor-manager-proxy.hisyisnis.workers.dev';
const LEGACY_ORIGIN = 'https://tiantian-chinese.pages.dev';
const UUID = '(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})';
const guestCookie = /^__Host-hanul_student(?:_[a-z_]+)?$/;
const legacyGame = /^\/(?:personal|student)\/[^/]+\/game\/tone\/?$/;
const studentStatic = /^\/personal\/(?:(?:assets|panda|logo|fonts|icons)\/[A-Za-z0-9_./-]+\.(?:m?js|css|png|svg|webp|jpe?g|ico|woff2?|json|mp3|wav|ogg|m4a|mp4|webm)|(?:sw|registerSW|workbox-[A-Za-z0-9_-]+)\.js|manifest\.webmanifest|(?:pwa-\d+x\d+|maskable-icon-\d+x\d+|apple-touch-icon-\d+x\d+|symbol-red|logo-white|game-og-v3|review-thumbnail)\.png|(?:favicon(?:-game)?|icon)\.(?:png|svg|ico))$/;
const staticMime = Object.freeze({
  js: ['application/javascript', 'text/javascript', 'application/ecmascript', 'text/ecmascript'],
  mjs: ['application/javascript', 'text/javascript'], css: ['text/css'],
  json: ['application/json'], webmanifest: ['application/manifest+json', 'application/json'],
  png: ['image/png'], svg: ['image/svg+xml'], webp: ['image/webp'], jpg: ['image/jpeg'], jpeg: ['image/jpeg'],
  ico: ['image/x-icon', 'image/vnd.microsoft.icon'], woff: ['font/woff', 'application/font-woff'],
  woff2: ['font/woff2', 'application/font-woff2'], mp3: ['audio/mpeg', 'audio/mp3'],
  wav: ['audio/wav', 'audio/x-wav'], ogg: ['audio/ogg', 'application/ogg'],
  m4a: ['audio/mp4', 'audio/x-m4a'], mp4: ['video/mp4'], webm: ['video/webm'],
});

export const LEGACY_STUDENT_PROXY_ROUTES = {
  version: 1,
  include: ['/personal', '/personal/*', '/student', '/student/*', '/api/site/student-app/*', '/api/site/calendar/holidays', '/api/site/error-log'],
  exclude: [],
};

function error(status, message) {
  return Response.json({ error: message }, { status, headers: {
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  } });
}
function supportedApi(path, method) {
  if (path === '/api/site/calendar/holidays') return method === 'GET';
  if (path === '/api/site/error-log') return method === 'POST';
  if (path === '/api/site/student-app/avatar') return ['GET', 'PUT', 'DELETE'].includes(method);
  if (method === 'GET') return new RegExp(`^/api/site/student-app/(?:context|session|student|classes|homework|notices|consent|panda|homework/${UUID}/(?:file|file-sizes))$`, 'i').test(path);
  return method === 'POST' && new RegExp(`^/api/site/student-app/(?:auth/(?:request-otp|verify-otp|handoff/(?:start|complete))|logout|homework/(?:upload|feedback-seen|${UUID}/submit)|panda/action)$`, 'i').test(path);
}
function cookies(value) {
  return (value || '').split(';').map(part => part.trim()).filter(part => {
    const equals = part.indexOf('=');
    return equals > 0 && guestCookie.test(part.slice(0, equals));
  }).join('; ');
}
function copyGuestCookies(upstream, output) {
  const combined = upstream.headers.get('Set-Cookie');
  const values = upstream.headers.getSetCookie?.() || upstream.headers.getAll?.('Set-Cookie')
    || (combined ? combined.split(/,(?=\s*__Host-hanul_student(?:_|=))/) : []);
  for (const value of values) {
    if (!guestCookie.test(value.slice(0, value.indexOf('='))) || /;\s*Domain=/i.test(value)) continue;
    // These cookies retain the __Host contract on the installation's origin.
    if (/;\s*Path=\/(?:;|$)/i.test(value) && /;\s*Secure(?:;|$)/i.test(value) && /;\s*HttpOnly(?:;|$)/i.test(value)) output.append('Set-Cookie', value);
  }
}
function responseHeaders(upstream, privateResponse) {
  const headers = new Headers(upstream.headers);
  headers.delete('Set-Cookie'); headers.delete('Location');
  for (const name of ['Access-Control-Allow-Origin', 'Access-Control-Allow-Credentials', 'Access-Control-Allow-Headers', 'Access-Control-Allow-Methods']) headers.delete(name);
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('Permissions-Policy', 'geolocation=(), microphone=(self), camera=(), payment=(), usb=()');
  if (privateResponse) { headers.set('Cache-Control', 'private, no-store'); headers.set('Pragma', 'no-cache'); }
  return headers;
}

export function createLegacyStudentProxy({ fetch: fetcher = (...args) => globalThis.fetch(...args), localOrigin } = {}) {
  if (localOrigin && !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(localOrigin)) throw new Error('Only localhost QA origins are supported');
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const studentDocument = /^\/(?:personal|student)(?:\/|$)/.test(url.pathname);
      const api = url.pathname.startsWith('/api/site/');
      if ((!studentDocument && !api) || legacyGame.test(url.pathname)) return env.ASSETS.fetch(request);
      const ownedHost = url.origin === LEGACY_ORIGIN || /^https:\/\/[a-z0-9-]+\.tiantian-chinese\.pages\.dev$/.test(url.origin) || url.origin === localOrigin;
      if (!ownedHost || /%(?:2f|5c|00|2e)/i.test(url.pathname) || url.pathname.includes('\\')) return error(404, '요청한 주소를 찾을 수 없어요.');
      if (!api && !['GET', 'HEAD'].includes(request.method)) return error(405, '읽기 요청만 지원합니다.');
      if (api && !supportedApi(url.pathname, request.method)) return error(404, '지원하지 않는 요청입니다.');
      const staticAsset = !api && studentStatic.test(url.pathname);
      if (!api && !staticAsset && (/^\/personal\/(?:assets|panda|logo|fonts|icons)\//.test(url.pathname)
        || /\.[A-Za-z0-9]+$/.test(url.pathname))) return error(404, '요청한 자산을 찾을 수 없어요.');

      let target, options;
      if (api) {
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin || request.headers.get('Sec-Fetch-Site') === 'cross-site'
          || request.method !== 'GET' && !origin) return error(403, '학생앱에서 다시 요청해 주세요.');
        if (request.method !== 'GET' && url.pathname !== '/api/site/error-log' && !request.headers.get('X-CSRF-Token')) return error(403, '요청 확인 정보가 부족합니다.');
        const headers = new Headers({ Origin: STUDENT_ORIGIN, Accept: request.headers.get('Accept') || 'application/json' });
        for (const name of ['Content-Type', 'X-CSRF-Token', 'X-Student-App-Auth', 'CF-Connecting-IP', 'User-Agent', 'Range']) {
          const value = request.headers.get(name); if (value) headers.set(name, value);
        }
        if (url.pathname !== '/api/site/error-log' && url.pathname !== '/api/site/calendar/holidays') {
          const value = cookies(request.headers.get('Cookie')); if (value) headers.set('Cookie', value);
        } else { headers.delete('X-CSRF-Token'); headers.delete('X-Student-App-Auth'); }
        target = `${API_ORIGIN}${url.pathname}${url.search}`;
        options = { method: request.method, headers, ...(request.method === 'GET' ? {} : { body: request.body, duplex: 'half' }), cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(60_000) };
      } else {
        // Never transmit the old student code, browser query, credentials or
        // referrer to the public UI asset host.
        target = `${STUDENT_ORIGIN}${staticAsset ? url.pathname : '/personal/'}`;
        options = { method: request.method, redirect: 'manual', signal: AbortSignal.timeout(25_000) };
      }
      let upstream;
      try { upstream = await fetcher(target, options); }
      catch { return error(503, '학생앱에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'); }
      if (upstream.status >= 300 && upstream.status < 400) {
        await upstream.body?.cancel().catch(() => {});
        return error(502, '학생앱 응답을 확인하지 못했어요.');
      }
      if (staticAsset && upstream.ok) {
        const extension = url.pathname.split('.').pop();
        const type = (upstream.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        if (!staticMime[extension]?.includes(type)) {
          await upstream.body?.cancel().catch(() => {});
          return error(502, '학생앱 자산을 확인하지 못했어요.');
        }
      }
      const headers = responseHeaders(upstream, api || !staticAsset);
      if (api) copyGuestCookies(upstream, headers);
      return new Response(request.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers });
    },
  };
}

export default createLegacyStudentProxy();
