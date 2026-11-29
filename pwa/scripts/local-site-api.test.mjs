import assert from 'node:assert/strict';
import { createServer as httpServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createServer as viteServer } from 'vite';
import { localSiteApiOrigin, localSiteApiPlugin } from './local-site-api.mjs';

test('local API target is opt-in and permits loopback origins only', () => {
  for (const value of [undefined, null, '', '  ']) assert.equal(localSiteApiOrigin(value), null);
  for (const value of ['http://localhost:8787', 'http://127.0.0.1:8787/', 'https://[::1]:8787']) {
    assert.equal(localSiteApiOrigin(value), new URL(value).origin);
  }
  for (const value of ['https://example.com', 'http://0.0.0.0:8787', 'http://localhost.evil.test',
    'file:///localhost', 'http://private:secret@localhost:8787', 'http://localhost:8787/api',
    'http://localhost:8787/?secret=private', 'http://localhost:8787/#private', 'private']) {
    assert.throws(() => localSiteApiOrigin(value), error => !error.message.includes(value) && !error.message.includes('private'));
  }
});

test('dev proxy does not configure authentication or redirect rewrites', () => {
  const plugin = localSiteApiPlugin({ target: 'http://localhost:8787' });
  assert.equal(plugin.apply, 'serve');
  const options = Object.values(plugin.config().server.proxy)[0];
  assert.equal(options.changeOrigin, false);
  assert.equal(options.followRedirects, false);
  for (const name of ['rewrite', 'headers', 'cookieDomainRewrite', 'cookiePathRewrite', 'hostRewrite', 'autoRewrite', 'protocolRewrite']) {
    assert.equal(options[name], undefined);
  }
  assert.equal(localSiteApiPlugin().config(), undefined);
});

test('dev middleware leaves app/teacher routes alone and blocks same-port loops', () => {
  let middleware, next = 0, status, body;
  localSiteApiPlugin({ target: 'http://127.0.0.1:5180' }).configureServer({ middlewares: { use(fn) { middleware = fn; } } });
  const response = { writeHead(value) { status = value; }, end(value) { body = value; } };
  for (const url of ['/students', '/personal/', '/auth/login', '/api/sitex', '/v1/databases/id/query']) {
    middleware({ url }, response, () => { next++; });
  }
  assert.equal(next, 5);
  middleware({ url: '/api/site/session', socket: { localPort: 5180 }, resume() {} }, response, () => { next++; });
  assert.equal(status, 503);
  assert.equal(JSON.parse(body).code, 'local_site_api_unavailable');
  assert.equal(next, 5);
});

async function app(t, target) {
  const server = await viteServer({ configFile: false, envFile: false, publicDir: false, logLevel: 'silent',
    plugins: [localSiteApiPlugin({ target })], optimizeDeps: { noDiscovery: true, include: [] },
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: { ignored: ['**/*'] } },
  });
  t.after(() => server.close());
  await server.listen();
  return `http://127.0.0.1:${server.httpServer.address().port}`;
}

async function backend(t, handler) {
  const server = httpServer(handler);
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

test('unconfigured API GET/POST receive JSON 503 instead of SPA HTML', async t => {
  const origin = await app(t);
  for (const [path, method] of [['/api/site/student-app/context', 'GET'], ['/api/site/session?fresh=1', 'GET'], ['/api/site', 'POST']]) {
    const response = await fetch(`${origin}${path}`, { method, headers: { Connection: 'close' }, signal: AbortSignal.timeout(4000) });
    assert.equal(response.status, 503);
    assert.match(response.headers.get('content-type'), /^application\/json/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).code, 'local_site_api_unavailable');
  }
});

test('opt-in proxy preserves Origin/Cookie/Host/CSRF and Location/Set-Cookie', async t => {
  const seen = [];
  const target = await backend(t, (request, response) => {
    seen.push({ url: request.url, headers: request.headers });
    request.resume();
    response.writeHead(302, { Location: 'http://localhost:4330/personal/',
      'Set-Cookie': 'fixture_session=opaque; HttpOnly; Path=/; SameSite=Lax' });
    response.end();
  });
  const origin = await app(t, target.origin);
  for (const method of ['GET', 'POST']) {
    const response = await fetch(`${origin}/api/site/auth/email/login`, { method, redirect: 'manual',
      headers: { Connection: 'close', Cookie: 'fixture_session=opaque', ...(method === 'POST' ? { Origin: origin, 'X-CSRF-Token': 'fixture-csrf' } : {}) },
      signal: AbortSignal.timeout(4000) });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'http://localhost:4330/personal/');
    assert.equal(response.headers.get('set-cookie'), 'fixture_session=opaque; HttpOnly; Path=/; SameSite=Lax');
  }
  assert.equal(seen[0].headers.origin, undefined);
  assert.equal(seen[1].headers.origin, origin);
  for (const request of seen) {
    assert.equal(request.headers.cookie, 'fixture_session=opaque');
    assert.equal(request.headers.host, new URL(origin).host);
  }
  assert.equal(seen[1].headers['x-csrf-token'], 'fixture-csrf');
});

test('an unavailable opted-in backend returns JSON 503 without a success fallback', async t => {
  const target = await backend(t, (_request, response) => response.end());
  await new Promise(resolve => target.server.close(resolve));
  const origin = await app(t, target.origin);
  const response = await fetch(`${origin}/api/site/session`, { headers: { Connection: 'close' }, signal: AbortSignal.timeout(4000) });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.json()).code, 'local_site_api_unavailable');
});
