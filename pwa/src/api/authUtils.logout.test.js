import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAuth, getToken, logoutTeacher, setAuth } from './authUtils.js';
import { fixtureSession } from './authFixtures.js';

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); clearAuth(); });
afterEach(() => { clearAuth(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('server-confirmed teacher sign-out', () => {
  it('keeps the session until server revocation succeeds', async () => {
    const token = fixtureSession(); setAuth(token);
    let finish;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { finish = resolve; })));
    const pending = logoutTeacher();
    expect(getToken()).toBe(token);
    finish(Response.json({ ok: true })); await pending;
    expect(getToken()).toBe('');
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/auth\/logout$/), expect.objectContaining({
      method: 'POST', credentials: 'omit', redirect: 'error', headers: { Authorization: `Bearer ${token}` },
    }));
  });
  it('retains local authentication after a network or storage failure so revocation can be retried', async () => {
    const token = fixtureSession(); setAuth(token);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'unavailable' }, { status: 503 })));
    await expect(logoutTeacher()).rejects.toThrow('로그아웃하지 못했어요');
    expect(getToken()).toBe(token);
  });
  it('clears an already expired/revoked server session and leaves a newer login untouched', async () => {
    const token = fixtureSession(); setAuth(token);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
    await logoutTeacher(); expect(getToken()).toBe('');
    setAuth(token); let finish;
    fetch.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = logoutTeacher();
    const newer = fixtureSession('teacher', 'teacher', { sid: 'newer-browser-login' }); setAuth(newer);
    finish(Response.json({ ok: true })); await pending;
    expect(getToken()).toBe(newer);
  });
});
