import { describe, it, expect, vi } from 'vitest';
import { independentGameTarget, readIndependentGameTarget, claimGameNavigation } from './independentGameRoute.js';
import { serviceNavigationDenylist } from '../../scripts/service-navigation.mjs';
const config = { schema: 1, services: { attic: { enabled: true, path: '/game/tone' }, finder: { enabled: false, path: '/game/tone-finder' } } };
const here = (pathname = '/game/tone', extra = {}) => ({ pathname, search: '', hash: '', ...extra });

describe('same-origin independent game handoff', () => {
  it('keeps the exact callback path, slash, query and hash', () => {
    expect(independentGameTarget('attic', config, here('/game/tone/', { search: '?from=qr', hash: '#login_code=code&login_tx=tx' }))).toBe('/game/tone/?from=qr#login_code=code&login_tx=tx');
  });
  it('canonicalizes a gated student entry without including the student token', () => {
    expect(independentGameTarget('attic', config, here('/personal/student-id/game/tone', { search: '?from=student' }))).toBe('/game/tone?from=student');
  });
  it.each(['#login_code=code&login_tx=tx', '#token=old', '#other=1&login_tx=tx'])('lets the old path finish a pending OAuth callback: %s', hash => {
    expect(independentGameTarget('attic', config, here('/personal/student-id/game/tone', { hash }))).toBeNull();
  });
  it.each(['/personal/preview/game/tone', '/personal/preview/game/tone/', '/personal/student-id/panda', '/game/tone/other', '/'])('does not redirect previews or unrelated routes: %s', pathname => {
    expect(independentGameTarget('attic', config, here(pathname))).toBeNull();
  });
  it('does not activate disabled, unknown or malformed routes', () => {
    expect(independentGameTarget('finder', config, here('/game/tone-finder'))).toBeNull();
    expect(independentGameTarget('attic', { ...config, schema: 2 }, here())).toBeNull();
    expect(independentGameTarget('attic', { schema: 1, services: { attic: { enabled: true, path: 'https://foreign.test/game/tone' } } }, here())).toBeNull();
  });
  it('treats Pages HTML fallback and failed lookup as legacy', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('<html>fallback</html>', { headers: { 'content-type': 'text/html' } }));
    expect(await readIndependentGameTarget('attic', here(), { fetcher })).toBeNull();
    fetcher.mockRejectedValue(new Error('offline'));
    expect(await readIndependentGameTarget('attic', here(), { fetcher })).toBeNull();
  });
  it('reads only no-store metadata and forwards no credentials', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(config), { headers: { 'content-type': 'application/json; charset=utf-8' } }));
    expect(await readIndependentGameTarget('attic', here(), { fetcher })).toBe('/game/tone');
    expect(fetcher).toHaveBeenCalledWith('/_apps/routes.json', expect.objectContaining({ cache: 'no-store', credentials: 'omit' }));
  });
  it('bounds reload loops and never stores a callback code', () => {
    const values = new Map(); const storage = { getItem: k => values.get(k), setItem: (k,v) => values.set(k,v) };
    expect(claimGameNavigation('/game/tone#login_code=secret', storage, 1000)).toBe(true);
    expect(claimGameNavigation('/game/tone', storage, 1001)).toBe(false);
    expect(JSON.stringify([...values])).not.toContain('secret');
    expect(claimGameNavigation('/game/tone', storage, 31001)).toBe(true);
  });
  it('keeps the legacy renderer if session storage cannot protect against loops', () => {
    expect(claimGameNavigation('/game/tone', { getItem: () => { throw new Error('denied'); } })).toBe(false);
  });
  it('excludes only enabled game documents from the academic SW fallback', () => {
    const service = enabled => ({ enabled, origin: enabled ? 'https://attic.pages.dev' : null, allowedOrigins: enabled ? ['https://attic.pages.dev'] : [] });
    const rules = serviceNavigationDenylist({ schema: 1, services: { attic: service(true), finder: service(false) } });
    for (const route of ['/game/tone', '/game/tone/', '/game/tone?from=old']) expect(rules.some(rule => rule.test(route))).toBe(true);
    for (const route of ['/game/tone-finder', '/game/tone/asset.js', '/personal/token/game/tone', '/personal/token/panda', '/']) expect(rules.some(rule => rule.test(route))).toBe(false);
    expect(serviceNavigationDenylist({ schema: 1, services: { attic: service(false), finder: service(false) } })).toEqual([]);
  });
});
