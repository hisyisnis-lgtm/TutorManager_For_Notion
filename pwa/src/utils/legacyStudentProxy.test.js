// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createLegacyStudentProxy, LEGACY_STUDENT_PROXY_ROUTES } from '../../scripts/legacy-student-proxy.mjs';

const origin = 'https://tiantian-chinese.pages.dev';
const apiOrigin = 'https://tutor-manager-proxy.hisyisnis.workers.dev';
const canonical = 'https://tiantianchinese.com';
const assets = { fetch: vi.fn(async () => new Response('existing-static')) };
const request = (path, options) => new globalThis.Request(origin + path, options);
function proxy(response = () => Response.json({ ok: true })) {
  const fetch = vi.fn(async (...args) => response(...args));
  return { fetch, app: createLegacyStudentProxy({ fetch }) };
}
const assetMime = path => ({ js: 'application/javascript', woff2: 'font/woff2', webp: 'image/webp', webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png' })[path.split('.').pop()];
describe('기존 설치 학생앱 origin의 제한된 호환 프록시', () => {
  it('학생 HTML은 old code/query/credential 없이 같은 최신 정본 문서를 읽는다', async () => {
    const { app, fetch } = proxy(() => new Response('<html>student</html>', { headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self'" } }));
    const response = await app.fetch(request('/personal/PRIVATE_CODE?token=private', { headers: { Cookie: '__Host-hanul_site=member', Authorization: 'Bearer teacher', Referer: origin + '/personal/PRIVATE_CODE' } }), { ASSETS: assets });
    expect(fetch).toHaveBeenCalledWith(canonical + '/personal/', expect.objectContaining({ method: 'GET', redirect: 'manual' }));
    expect(fetch.mock.calls[0][1].headers).toBeUndefined();
    expect(response.headers.get('Location')).toBeNull();
    expect(response.headers.get('Content-Security-Policy')).toBe("default-src 'self'");
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).toBe('<html>student</html>');
  });
  it.each(['/personal/assets/entry-abc.js', '/personal/fonts/Pretendard.woff2', '/personal/panda/body.webp', '/personal/manifest.webmanifest', '/personal/sw.js', '/personal/icon.svg', '/personal/apple-touch-icon-180x180.png'])('학생 자산 %s만 고정 정본 경로로 제공한다', async path => {
    const { app, fetch } = proxy(() => new Response('asset', { headers: { 'Content-Type': assetMime(path) } }));
    const response = await app.fetch(request(path + '?next=https://attacker.invalid'), { ASSETS: assets });
    expect(fetch.mock.calls[0][0]).toBe(canonical + path);
    expect(response.status).toBe(200); expect(response.headers.get('Content-Type')).toBe(assetMime(path));
    expect(await response.text()).toBe('asset');
  });
  it.each(['/personal/icon.svg', '/personal/assets/entry-abc.js', '/personal/manifest.webmanifest', '/personal/fonts/Pretendard.woff2'])('정적 자산 %s에 HTML이 와도 성공 응답으로 캐시하지 않는다', async path => {
    const { app } = proxy(() => new Response('<html>unexpected fallback</html>', { headers: { 'Content-Type': 'text/html' } }));
    const response = await app.fetch(request(path), { ASSETS: assets });
    expect(response.status).toBe(502); expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).not.toContain('<html>');
  });
  it('허용하지 않은 정적 확장자를 앱 HTML로 대체하지 않는다', async () => {
    const { app, fetch } = proxy();
    expect((await app.fetch(request('/personal/assets/unknown.html'), { ASSETS: assets })).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(['/', '/assets/teacher.js', '/student-session-transfer', '/personal/OLD/game/tone', '/student/OLD/game/tone'])('기존 강사/게임/이관 경로 %s는 ASSETS로 그대로 보낸다', async path => {
    const { app, fetch } = proxy();
    const original = request(path);
    const response = await app.fetch(original, { ASSETS: assets });
    expect(await response.text()).toBe('existing-static'); expect(fetch).not.toHaveBeenCalled();
    expect(assets.fetch).toHaveBeenLastCalledWith(original);
  });
  it('학생 API에는 guest cookie와 CSRF만 전달하고 host-only guest cookie만 반환한다', async () => {
    const headers = new globalThis.Headers({ 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': canonical });
    headers.append('Set-Cookie', '__Host-hanul_student=guest-session; Path=/; Secure; HttpOnly; SameSite=Lax');
    headers.append('Set-Cookie', '__Host-hanul_student_mode=student-otp; Path=/; Secure; HttpOnly; SameSite=Lax');
    headers.append('Set-Cookie', '__Host-hanul_site=member-session; Path=/; Secure; HttpOnly');
    const { app, fetch } = proxy(() => Response.json({ ok: true }, { headers }));
    const response = await app.fetch(request('/api/site/student-app/avatar', { method: 'PUT', headers: {
      Origin: origin, Cookie: '__Host-hanul_site=website; teacher=admin; __Host-hanul_student=opaque; __Host-hanul_student_mode=student-otp',
      Authorization: 'Bearer teacher', 'X-CSRF-Token': 'opaque-csrf', 'Content-Type': 'image/jpeg', 'X-Student-App-Auth': 'student-otp',
    }, body: 'image' }), { ASSETS: assets });
    const [target, options] = fetch.mock.calls[0];
    expect(target).toBe(apiOrigin + '/api/site/student-app/avatar');
    expect(options.headers.get('Origin')).toBe(canonical);
    expect(options.headers.get('Authorization')).toBeNull();
    expect(options.headers.get('Cookie')).toBe('__Host-hanul_student=opaque; __Host-hanul_student_mode=student-otp');
    expect(options.headers.get('X-CSRF-Token')).toBe('opaque-csrf');
    expect(await new Response(options.body).text()).toBe('image');
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(response.headers.get('Set-Cookie')).not.toContain('__Host-hanul_site');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });
  it.each([
    ['cross-origin', { Origin: 'https://attacker.invalid', 'X-CSRF-Token': 'csrf' }],
    ['missing-origin', { 'X-CSRF-Token': 'csrf' }],
    ['missing-csrf', { Origin: origin }],
    ['cross-site', { Origin: origin, 'Sec-Fetch-Site': 'cross-site', 'X-CSRF-Token': 'csrf' }],
  ])('%s 변경 요청은 상류에 보내지 않는다', async (_state, headers) => {
    const { app, fetch } = proxy();
    const response = await app.fetch(request('/api/site/student-app/logout', { method: 'POST', headers, body: '{}' }), { ASSETS: assets });
    expect(response.status).toBe(403); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(['/api/site/me', '/api/site/admin/members', '/api/site/student-app/unknown', '/personal/assets/%2fsecret.js'])('회원/관리자/잘못된 요청 %s는 공개 프록시가 되지 않는다', async path => {
    const { app, fetch } = proxy();
    expect((await app.fetch(request(path), { ASSETS: assets })).status).toBe(404); expect(fetch).not.toHaveBeenCalled();
  });
  it('로그인/데이터/자산의 외부 redirect를 따라가거나 브라우저에 넘기지 않는다', async () => {
    const { app } = proxy(() => Response.redirect('https://attacker.invalid', 302));
    const response = await app.fetch(request('/personal/'), { ASSETS: assets });
    expect(response.status).toBe(502); expect(response.headers.get('Location')).toBeNull();
  });
  it('라우팅은 학생 경로만 포함하고 상류는 사용자 입력을 받지 않는다', () => {
    expect(LEGACY_STUDENT_PROXY_ROUTES.include).not.toContain('/*');
    expect(() => createLegacyStudentProxy({ localOrigin: 'https://attacker.invalid' })).toThrow();
  });
});
