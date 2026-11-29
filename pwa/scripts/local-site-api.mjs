const API_PATH = '^/api/site(?:/|\\?|$)';
const apiPath = new RegExp(API_PATH);
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

export function localSiteApiOrigin(value) {
  if (value === undefined || value === null || value.trim() === '') return null;
  let url;
  try { url = new URL(value); } catch { /* Return one safe configuration error below. */ }
  if (!url || !['http:', 'https:'].includes(url.protocol) || !loopback.has(url.hostname)
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('DEV_SITE_API_ORIGIN은 경로와 인증 정보가 없는 루프백 HTTP(S) origin이어야 합니다.');
  }
  return url.origin;
}

function unavailable(response) {
  if (!response || response.headersSent || response.writableEnded || response.destroyed) return;
  response.writeHead(503, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify({ code: 'local_site_api_unavailable', error: '학생 계정 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.' }));
}

/** Dev only. Keep the teacher API target and production/student builds unchanged. */
export function localSiteApiPlugin({ target } = {}) {
  const origin = localSiteApiOrigin(target);
  const targetPort = origin ? Number(new URL(origin).port || (origin.startsWith('https:') ? 443 : 80)) : null;
  return {
    name: 'local-site-api', apply: 'serve',
    config() {
      if (!origin) return;
      return { server: { proxy: { [API_PATH]: {
        target: origin, changeOrigin: false, followRedirects: false, ws: false,
        configure(proxy) { proxy.on('error', (_error, _request, response) => unavailable(response)); },
      } } } };
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!apiPath.test(request.url || '')) return next();
        // No automatic backend selection; also stop a same-port proxy loop.
        if (!origin || request.socket?.localPort === targetPort) {
          request.resume();
          return unavailable(response);
        }
        // Preserve Origin, Cookie, Host, CSRF and response Location as supplied.
        next();
      });
    },
  };
}
