import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import * as miniflare from 'miniflare';
import { buildSiteEmail, sendSiteEmail, siteEmailReady } from '../lib/siteEmail.js';

const settings = { SITE_EMAIL_FROM: 'no-reply@tiantianchinese.com' };
const recipient = 'member@example.invalid';
const resetUrl = `https://tiantianchinese.com/password/reset/?token=${'a'.repeat(43)}`;

describe('transactional site email', () => {
  it('builds brand-consistent text and self-contained HTML without tracking or external assets', () => {
    const message = buildSiteEmail(settings, recipient, { code: '123456' });
    expect(message.from.name).toBe('하늘하늘중국어');
    expect(message.subject).toBe('[하늘하늘중국어] 이메일 인증번호');
    expect(message.text).toMatch(/123456.*5분/);
    expect(message.html).toContain('lang="ko"');
    expect(message.html).toContain('직접 요청하지 않았다면');
    expect(message.html).not.toMatch(/<script|<iframe|<img|https?:/);
  });
  it('sends only the exact site reset path and one opaque token in text and HTML', () => {
    const message = buildSiteEmail(settings, recipient, { resetUrl });
    expect(message.text).toContain(resetUrl);
    expect(message.html).toContain(`href="${resetUrl}"`);
    expect(message.text).toContain('15분');
    for (const invalid of [resetUrl.replace('tiantianchinese.com', 'evil.example'), resetUrl.replace('/password/reset/', '/login/'), `${resetUrl}&next=evil`, `${resetUrl}&token=second`, `${resetUrl}#private`, resetUrl.replace('https:', 'http:'), resetUrl.replace('/password/', ':password@evil.example/password/')]) {
      expect(() => buildSiteEmail(settings, recipient, { resetUrl: invalid })).toThrow('invalid_site_email_content');
    }
  });
  it('permits local reset URLs only with the matching explicit development origin', () => {
    const localUrl = resetUrl.replace('https://tiantianchinese.com', 'http://localhost:4330');
    expect(() => buildSiteEmail({ ...settings, SITE_ORIGIN: 'http://localhost:4330' }, recipient, { resetUrl: localUrl })).toThrow();
    expect(buildSiteEmail({ ...settings, SITE_ORIGIN: 'http://localhost:4330', SITE_ENVIRONMENT: 'development' }, recipient, { resetUrl: localUrl }).text).toContain(localUrl);
  });
  it('rejects malformed recipients, sender headers and ambiguous or invalid authentication payloads before transport', async () => {
    const send = vi.fn();
    for (const payload of [{}, { code: '123456', resetUrl }, { code: '<b>123456</b>' }, { code: 123456 }, { code: '12345' }, { resetUrl: 'javascript:alert(1)' }]) {
      await expect(sendSiteEmail({ ...settings, SITE_EMAIL: { send } }, recipient, payload)).rejects.toThrow('invalid_site_email_content');
    }
    expect(() => buildSiteEmail(settings, 'member@example.invalid\r\nBcc: other@example.invalid', { code: '123456' })).toThrow('invalid_site_email_address');
    expect(siteEmailReady({ SITE_EMAIL_FROM: 'Name <sender@example.com>', SITE_EMAIL: { send } })).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
  it('keeps the selected binding and requires a provider acceptance receipt', async () => {
    const primary = vi.fn(async () => ({ messageId: 'accepted' })), fallback = vi.fn();
    await sendSiteEmail({ ...settings, SITE_EMAIL: { send: primary }, EMAIL: { send: fallback } }, recipient, { code: '123456' });
    expect(primary).toHaveBeenCalledOnce(); expect(fallback).not.toHaveBeenCalled();
    for (const result of [undefined, {}, { messageId: '' }, { messageId: ' ' }]) {
      await expect(sendSiteEmail({ ...settings, EMAIL: { send: async () => result } }, recipient, { code: '123456' })).rejects.toThrow('site_email_unconfirmed');
    }
  });
  it('does not expose a provider error containing recipient or authentication contents', async () => {
    await expect(sendSiteEmail({ ...settings, SITE_EMAIL: { send: async () => { throw new Error(`private ${recipient} ${resetUrl}`); } } }, recipient, { code: '123456' })).rejects.toThrow(/^site_email_delivery_failed$/);
  });
});

describe('Resend transactional transport', () => {
  const apiKey = 'fixture-resend-key-for-unit-tests';
  const env = { ...settings, SITE_EMAIL_PROVIDER: 'resend', RESEND_API_KEY: apiKey };
  const accepted = () => Response.json({ id: 'fixture-provider-receipt' });
  beforeEach(() => { for (const level of ['warn', 'error', 'log']) vi.spyOn(console, level).mockImplementation(() => {}); });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('requires an explicit complete Resend configuration and fails closed for unknown providers', () => {
    const binding = { send: vi.fn() };
    expect(siteEmailReady(env)).toBe(true);
    expect(siteEmailReady({ ...settings, SITE_EMAIL: binding })).toBe(true);
    expect(siteEmailReady({ ...settings, SITE_EMAIL_PROVIDER: 'cloudflare', SITE_EMAIL: binding })).toBe(true);
    expect(siteEmailReady({ ...settings, RESEND_API_KEY: apiKey })).toBe(false);
    for (const key of [undefined, '', ' ', 'invalid\r\nheader', 'x'.repeat(513)]) {
      expect(siteEmailReady({ ...env, RESEND_API_KEY: key, SITE_EMAIL: binding })).toBe(false);
    }
    for (const selected of ['', 'unknown', 'Resend', null]) {
      expect(siteEmailReady({ ...env, SITE_EMAIL_PROVIDER: selected, SITE_EMAIL: binding })).toBe(false);
    }
    expect(siteEmailReady({ ...env, SITE_EMAIL_FROM: 'Name <sender@example.invalid>' })).toBe(false);
  });

  it('sends the same validated text and HTML to the fixed HTTPS endpoint without using native bindings', async () => {
    const native = vi.fn(), fetcher = vi.fn(async () => accepted());
    vi.stubGlobal('fetch', fetcher);
    await sendSiteEmail({ ...env, SITE_EMAIL: { send: native }, RESEND_API_BASE: 'https://untrusted.example.invalid' }, recipient, { code: '123456' });
    expect(fetcher).toHaveBeenCalledOnce(); expect(native).not.toHaveBeenCalled();
    const [endpoint, options] = fetcher.mock.calls[0], message = buildSiteEmail(settings, recipient, { code: '123456' });
    expect(endpoint).toBe('https://api.resend.com/emails');
    expect(options).toMatchObject({ method: 'POST', redirect: 'manual', cache: 'no-store', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' } });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(options.body)).toEqual({ from: `하늘하늘중국어 <${settings.SITE_EMAIL_FROM}>`, to: [recipient], subject: message.subject, text: message.text, html: message.html });
    expect(console.warn).not.toHaveBeenCalled(); expect(console.error).not.toHaveBeenCalled(); expect(console.log).not.toHaveBeenCalled();
  });

  it('preserves reset-link validation before issuing any HTTP request', async () => {
    const fetcher = vi.fn(async () => accepted()); vi.stubGlobal('fetch', fetcher);
    for (const content of [{ code: '12345' }, { code: '123456', resetUrl }, { resetUrl: `${resetUrl}&next=private` }, { resetUrl: resetUrl.replace('tiantianchinese.com', 'untrusted.example.invalid') }]) {
      await expect(sendSiteEmail(env, recipient, content)).rejects.toThrow('invalid_site_email_content');
    }
    await expect(sendSiteEmail(env, 'member@example.invalid\r\nBcc: other@example.invalid', { code: '123456' })).rejects.toThrow('invalid_site_email_address');
    expect(fetcher).not.toHaveBeenCalled();
    await sendSiteEmail(env, recipient, { resetUrl });
    expect(JSON.parse(fetcher.mock.calls[0][1].body).text).toContain(resetUrl);
  });

  it('never silently falls back or retries on provider rejection or network failure', async () => {
    const native = vi.fn();
    for (const status of [400, 401, 403, 429, 500, 503]) {
      const fetcher = vi.fn(async () => Response.json({ error: `private ${recipient} ${resetUrl}` }, { status }));
      vi.stubGlobal('fetch', fetcher);
      await expect(sendSiteEmail({ ...env, SITE_EMAIL: { send: native } }, recipient, { code: '123456' })).rejects.toThrow(/^site_email_delivery_failed$/);
      expect(fetcher).toHaveBeenCalledOnce();
      expect(console.warn).toHaveBeenLastCalledWith('site_email_delivery_failed', { stage: 'provider_http', status });
    }
    const rejected = vi.fn(async () => { throw new Error(`private ${recipient} ${resetUrl}`); });
    vi.stubGlobal('fetch', rejected);
    await expect(sendSiteEmail({ ...env, EMAIL: { send: native } }, recipient, { code: '123456' })).rejects.toThrow(/^site_email_delivery_failed$/);
    expect(rejected).toHaveBeenCalledOnce(); expect(native).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenLastCalledWith('site_email_delivery_failed', { stage: 'network' });
  });

  it('requires the Resend id receipt even after a successful HTTP response', async () => {
    for (const value of [{}, null, [], { id: null }, { id: '' }, { id: ' ' }, { messageId: 'native-receipt' }]) {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json(value)));
      await expect(sendSiteEmail(env, recipient, { code: '123456' })).rejects.toThrow(/^site_email_unconfirmed$/);
      expect(console.warn).toHaveBeenLastCalledWith('site_email_delivery_failed', { stage: 'unconfirmed' });
    }
  });

  it('rejects redirected or malformed success responses without exposing their contents', async () => {
    const redirected = new Response('{}'); Object.defineProperty(redirected, 'redirected', { value: true });
    for (const [response, expected] of [[redirected, { stage: 'redirect' }], [new Response(null, { status: 302 }), { stage: 'redirect', status: 302 }],
      [new Response(`private ${recipient} ${resetUrl}`), { stage: 'invalid_response' }], [new Response(new Uint8Array([0xff, 0xfe])), { stage: 'invalid_response' }]]) {
      vi.stubGlobal('fetch', vi.fn(async () => response));
      await expect(sendSiteEmail(env, recipient, { code: '123456' })).rejects.toThrow(/^site_email_delivery_failed$/);
      expect(console.warn).toHaveBeenLastCalledWith('site_email_delivery_failed', expected);
    }
  });

  it('cancels advertised and chunked oversized receipts instead of buffering an unlimited provider body', async () => {
    for (const advertised of [true, false]) {
      const cancel = vi.fn(), body = new ReadableStream({ start(controller) { if (!advertised) controller.enqueue(new Uint8Array(8193)); }, cancel });
      const response = new Response(body, { headers: advertised ? { 'Content-Length': '8193' } : {} });
      const fetcher = vi.fn(async () => response); vi.stubGlobal('fetch', fetcher);
      await expect(sendSiteEmail(env, recipient, { code: '123456' })).rejects.toThrow(/^site_email_delivery_failed$/);
      expect(cancel).toHaveBeenCalledOnce(); expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
      expect(console.warn).toHaveBeenLastCalledWith('site_email_delivery_failed', { stage: 'invalid_response' });
    }
    const receipt = JSON.stringify({ id: 'within-bound' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(receipt + ' '.repeat(8192 - receipt.length))));
    await expect(sendSiteEmail(env, recipient, { code: '123456' })).resolves.toBeUndefined();
  });

  it('aborts a stalled network request, clears its timer and never resends', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn((_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error(`private ${recipient}`)), { once: true });
    }));
    vi.stubGlobal('fetch', fetcher);
    const result = sendSiteEmail(env, recipient, { code: '123456' }).catch(error => error);
    await vi.advanceTimersByTimeAsync(10000);
    expect((await result).message).toBe('site_email_delivery_failed');
    expect(fetcher).toHaveBeenCalledOnce(); expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(console.warn).toHaveBeenCalledExactlyOnceWith('site_email_delivery_failed', { stage: 'timeout' });
  });

  it('keeps the same deadline while reading a stalled response body', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async (_url, options) => new Response(new ReadableStream({ start(controller) {
      options.signal.addEventListener('abort', () => controller.error(new Error('private response failure')), { once: true });
    } })));
    vi.stubGlobal('fetch', fetcher);
    const result = sendSiteEmail(env, recipient, { code: '123456' }).catch(error => error);
    await vi.advanceTimersByTimeAsync(10000);
    expect((await result).message).toBe('site_email_delivery_failed');
    expect(fetcher).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
    expect(console.warn).toHaveBeenCalledExactlyOnceWith('site_email_delivery_failed', { stage: 'timeout' });
  });

  it('cleans up the deadline after an accepted response', async () => {
    vi.useFakeTimers(); vi.stubGlobal('fetch', vi.fn(async () => accepted()));
    await sendSiteEmail(env, recipient, { code: '123456' });
    expect(vi.getTimerCount()).toBe(0);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('logs only fixed stages and HTTP numbers when provider errors contain secrets or authentication data', async () => {
    const privateDetails = [apiKey, recipient, settings.SITE_EMAIL_FROM, resetUrl, '123456', 'private-provider-reason'];
    for (const status of [401, 403, 429]) {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: privateDetails.join(' ') }, { status })));
      await expect(sendSiteEmail(env, recipient, { code: '123456' })).rejects.toThrow(/^site_email_delivery_failed$/);
    }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error(privateDetails.join(' ')); }));
    await expect(sendSiteEmail(env, recipient, { resetUrl })).rejects.toThrow(/^site_email_delivery_failed$/);
    expect(console.warn.mock.calls).toEqual([
      ['site_email_delivery_failed', { stage: 'provider_http', status: 401 }],
      ['site_email_delivery_failed', { stage: 'provider_http', status: 403 }],
      ['site_email_delivery_failed', { stage: 'provider_http', status: 429 }],
      ['site_email_delivery_failed', { stage: 'network' }],
    ]);
    const logged = JSON.stringify(console.warn.mock.calls);
    for (const detail of [...privateDetails, 'https://api.resend.com/emails']) expect(logged).not.toContain(detail);
    expect(console.error).not.toHaveBeenCalled(); expect(console.log).not.toHaveBeenCalled();
  });

  it('preserves sanitized delivery and missing-receipt errors even if diagnostic logging fails', async () => {
    console.warn.mockImplementation(() => { throw new Error(`private logger ${recipient} ${apiKey}`); });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'denied' }, { status: 403 })));
    await expect(sendSiteEmail(env, recipient, { code: '123456' })).rejects.toThrow(/^site_email_delivery_failed$/);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
    await expect(sendSiteEmail(env, recipient, { code: '123456' })).rejects.toThrow(/^site_email_unconfirmed$/);
  });
});

describe('Resend transport in actual workerd', () => {
  async function fixture({ formerRedirect = false, status = 200 } = {}) {
    const source = await readFile(new URL('../lib/siteEmail.js', import.meta.url), 'utf8');
    const option = /redirect: '(?:manual|error)'/g;
    expect([...source.matchAll(option)]).toHaveLength(1);
    const output = await build({ stdin: { sourcefile: 'email-runtime-fixture.js', contents:
      (formerRedirect ? source.replace(option, "redirect: 'error'") : source) + `
        export default { async fetch(request) {
          if (new URL(request.url).pathname === '/request-options') {
            try {
              new Request('https://api.resend.com/emails', { method: 'POST', redirect: 'error',
                cache: 'no-store', signal: new AbortController().signal, body: '{}' });
              return Response.json({ errorType: null });
            } catch (error) { return Response.json({ errorType: error.name }); }
          }
          try {
            await sendSiteEmail({ SITE_EMAIL_PROVIDER: 'resend',
              RESEND_API_KEY: 'runtime-synthetic-resend-key', SITE_EMAIL_FROM: 'sender@fixture.invalid' },
              'recipient@fixture.invalid', { code: '123456' });
            return Response.json({ ok: true });
          } catch (error) { return Response.json({ ok: false, error: error.message }, { status: 503 }); }
        }};` }, bundle: true, write: false, format: 'esm', platform: 'neutral', target: 'es2022', logLevel: 'silent' });
    const calls = [];
    const options = { cf: false, modules: true, script: output.outputFiles[0].text,
      compatibilityDate: '2026-04-27', log: new miniflare.Log(miniflare.LogLevel.NONE),
      outboundService: async request => {
        calls.push({ url: request.url, method: request.method, authorization: request.headers.get('Authorization') });
        // Every destination terminates here; this fixture never makes a real outbound request.
        if (request.url !== 'https://api.resend.com/emails' || request.method !== 'POST') return new Response(null, { status: 599 });
        await request.arrayBuffer();
        return status === 200 ? Response.json({ id: 'runtime-synthetic-receipt' })
          : new Response(null, { status, headers: { Location: 'https://blocked.fixture.invalid/do-not-forward' } });
      } };
    const runtime = new miniflare.Miniflare(miniflare.convertV4MiniflareOptions ? miniflare.convertV4MiniflareOptions(options) : options);
    return { runtime, calls };
  }

  it('reproduces redirect:error failing before any outbound request under the production compatibility date', async () => {
    const { runtime, calls } = await fixture({ formerRedirect: true });
    try {
      expect(await (await runtime.dispatchFetch('http://email-runtime.fixture.invalid/request-options')).json()).toEqual({ errorType: 'TypeError' });
      const response = await runtime.dispatchFetch('http://email-runtime.fixture.invalid/');
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ ok: false, error: 'site_email_delivery_failed' });
      expect(calls).toEqual([]);
    } finally { await runtime.dispose(); }
  }, 30000);

  it('accepts a POST receipt with the unchanged cache and abort options in native workerd', async () => {
    const { runtime, calls } = await fixture();
    try {
      const response = await runtime.dispatchFetch('http://email-runtime.fixture.invalid/');
      expect(response.status).toBe(200); expect(await response.json()).toEqual({ ok: true });
      expect(calls).toEqual([{ url: 'https://api.resend.com/emails', method: 'POST', authorization: 'Bearer runtime-synthetic-resend-key' }]);
    } finally { await runtime.dispose(); }
  }, 30000);

  it('rejects a provider redirect without contacting its target or forwarding authorization', async () => {
    const { runtime, calls } = await fixture({ status: 307 });
    try {
      const response = await runtime.dispatchFetch('http://email-runtime.fixture.invalid/');
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ ok: false, error: 'site_email_delivery_failed' });
      expect(calls).toEqual([{ url: 'https://api.resend.com/emails', method: 'POST', authorization: 'Bearer runtime-synthetic-resend-key' }]);
    } finally { await runtime.dispose(); }
  }, 30000);
});
