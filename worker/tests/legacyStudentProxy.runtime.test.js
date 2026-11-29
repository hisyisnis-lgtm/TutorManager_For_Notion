import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import * as miniflare from 'miniflare';

describe('legacy installed student proxy in native workerd', () => {
  it('streams the canonical UI and keeps guest-only host cookies/CSRF without browser redirects', async () => {
    const output = await build({ stdin: {
      sourcefile: 'legacy-student-proxy-runtime.js', resolveDir: fileURLToPath(new URL('../', import.meta.url)),
      contents: `import proxy from '../pwa/scripts/legacy-student-proxy.mjs';
        export default { fetch(request) { return proxy.fetch(request,{ASSETS:{fetch:async()=>new Response('teacher-static')}}); } };`,
    }, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022' });
    const calls = [];
    const options = { modules: true, script: output.outputFiles[0].text, compatibilityDate: '2026-04-27', cf: false,
      outboundService: async request => {
        const url = new URL(request.url);
        calls.push({ url: url.href, method: request.method, origin: request.headers.get('Origin'), cookie: request.headers.get('Cookie'),
          authorization: request.headers.get('Authorization'), csrf: request.headers.get('X-CSRF-Token'), body: await request.text() });
        if (url.href === 'https://tiantianchinese.com/personal/') return new Response('<html>canonical student</html>', { headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self'" } });
        if (url.href === 'https://tutor-manager-proxy.hisyisnis.workers.dev/api/site/student-app/avatar') {
          const headers = new Headers({ 'Content-Type': 'application/json' });
          headers.append('Set-Cookie', '__Host-hanul_student=runtime-guest; Path=/; Secure; HttpOnly; SameSite=Lax');
          headers.append('Set-Cookie', '__Host-hanul_student_mode=student-otp; Path=/; Secure; HttpOnly; SameSite=Lax');
          headers.append('Set-Cookie', '__Host-hanul_site=not-forwarded; Path=/; Secure; HttpOnly; SameSite=Lax');
          return Response.json({ ok: true }, { headers });
        }
        return new Response('External network forbidden', { status: 599 });
      },
    };
    const runtime = new miniflare.Miniflare(miniflare.convertV4MiniflareOptions ? miniflare.convertV4MiniflareOptions(options) : options);
    try {
      const document = await runtime.dispatchFetch('https://tiantian-chinese.pages.dev/personal/PRIVATE_CODE?token=private', {
        headers: { Cookie: '__Host-hanul_site=member', Authorization: 'Bearer not-forwarded' },
      });
      expect(document.status).toBe(200); expect(await document.text()).toBe('<html>canonical student</html>');
      expect(document.headers.get('Location')).toBeNull();
      expect(calls[0]).toMatchObject({ url: 'https://tiantianchinese.com/personal/', cookie: null, authorization: null });

      const photo = await runtime.dispatchFetch('https://tiantian-chinese.pages.dev/api/site/student-app/avatar', {
        method: 'PUT', headers: { Origin: 'https://tiantian-chinese.pages.dev', Cookie: '__Host-hanul_student=guest; __Host-hanul_site=member',
          Authorization: 'Bearer not-forwarded', 'Content-Type': 'image/jpeg', 'X-CSRF-Token': 'runtime-csrf', 'X-Student-App-Auth': 'student-otp' }, body: 'synthetic-jpeg',
      });
      expect(photo.status).toBe(200); expect(await photo.json()).toEqual({ ok: true });
      expect(calls[1]).toMatchObject({ origin: 'https://tiantianchinese.com', cookie: '__Host-hanul_student=guest', authorization: null, csrf: 'runtime-csrf', body: 'synthetic-jpeg' });
      expect(photo.headers.get('Set-Cookie')).toContain('__Host-hanul_student=runtime-guest');
      expect(photo.headers.get('Set-Cookie')).toContain('__Host-hanul_student_mode=student-otp');
      expect(photo.headers.get('Set-Cookie')).not.toContain('__Host-hanul_site');
      expect(photo.headers.get('Cache-Control')).toBe('private, no-store');

      const forbidden = await runtime.dispatchFetch('https://tiantian-chinese.pages.dev/api/site/student-app/avatar', {
        method: 'DELETE', headers: { Origin: 'https://attacker.invalid', 'X-CSRF-Token': 'runtime-csrf' },
      });
      expect(forbidden.status).toBe(403); expect(calls).toHaveLength(2);
      const teacher = await runtime.dispatchFetch('https://tiantian-chinese.pages.dev/#/home');
      expect(await teacher.text()).toBe('teacher-static'); expect(calls).toHaveLength(2);
    } finally { await runtime.dispose(); }
  }, 60000);
});
