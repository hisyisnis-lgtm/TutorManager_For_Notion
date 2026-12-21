import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { localD1 } from './helpers/localD1.js';
import { signTypedToken } from '../lib/auth.js';
import { createGameSession } from '../lib/gameSessions.js';
import { pkceChallenge, verifyAuthState } from '../lib/oauth.js';
import { putChallenge } from '../lib/securityStore.js';

const origin = 'https://tiantianchinese.com';
const ctx = { waitUntil: p => p.catch(() => {}) };
let db, env, token;

async function send(path, { method = 'GET', bearer = token, body, headers = {} } = {}) {
  return worker.fetch(new Request('https://worker.test' + path, {
    method, headers: { Origin: origin, ...(bearer && { Authorization: 'Bearer ' + bearer }), 'Content-Type': 'application/json', ...headers },
    body: body && JSON.stringify(body),
  }), env, ctx);
}

async function deletionExchange(userId, bearer = token) {
  const code = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '');
  const verifier = 'v'.repeat(43), transaction = 't'.repeat(43);
  await putChallenge(env, 'delete-oauth-code', code, await pkceChallenge(verifier),
    { intent: 'delete', sub: userId, transaction, redirect: origin + '/game/tone' }, 90);
  return send('/game/auth/exchange', { method: 'POST', bearer, body: { intent: 'delete', code, verifier, transaction } });
}

// Exercise the actual start, callback and exchange handlers. Only the provider's response is synthetic.
async function googleCode(sub, intent) {
  env.GAME_GOOGLE_CLIENT_ID = 'fixture-client';
  const verifier = 'v'.repeat(43), transaction = crypto.randomUUID();
  const params = new URLSearchParams({
    redirect: origin + '/game/tone', transaction, code_challenge: await pkceChallenge(verifier),
  });
  if (intent) params.set('intent', intent);
  const start = await send('/game/auth/google/start?' + params, { bearer: '' });
  expect(start.status).toBe(302);
  const auth = new URL(start.headers.get('Location')).searchParams;
  expect(auth.get('prompt')).toBe(intent ? 'select_account' : null);
  const state = auth.get('state');
  expect((await verifyAuthState(env.JWT_SECRET, state)).intent).toBe(intent);
  fetch.mockImplementationOnce(async url => {
    expect(url).toBe('https://oauth2.googleapis.com/token');
    const claims = { sub, name: 'Fixture', nonce: transaction, iss: 'https://accounts.google.com',
      aud: env.GAME_GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600 };
    return Response.json({ id_token: 'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature' });
  });
  const path = '/game/auth/google/callback?' + new URLSearchParams({ code: 'fixture', state });
  const callback = await send(path, { bearer: '' });
  expect(callback.status).toBe(302);
  expect((await send(path, { bearer: '' })).status).toBe(400);
  const hash = new URL(callback.headers.get('Location')).hash;
  const code = new URLSearchParams(hash.slice(1)).get('login_code');
  return { code, verifier, transaction };
}

function remove(deleteToken, bearer = token) {
  return send('/game/me', { method: 'DELETE', bearer, body: { deleteToken } });
}

beforeEach(async () => {
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected network request'); }));
  db = localD1();
  env = { GAME_DB: db.db, JWT_SECRET: crypto.randomUUID() };
  for (const id of ['one', 'two']) db.sqlite.prepare(
    "INSERT INTO game_users(id,provider,social_id,game_data) VALUES (?1,'google',?1,'{}')",
  ).run(id);
  token = await createGameSession(env, 'one');
});

afterEach(() => {
  db.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('attic session and account deletion', () => {
  it('binds each one-time OAuth code to its signed purpose', async () => {
    const exchange = body => send('/game/auth/exchange', { method: 'POST', body });
    const normal = await googleCode('one');
    expect((await exchange({ ...normal, intent: 'delete' })).status).toBe(401);
    const login = await (await exchange(normal)).json();
    expect(login).toMatchObject({ token: expect.any(String), user: { id: 'one' } });
    expect(login).not.toHaveProperty('deleteToken');
    const deletion = await googleCode('one', 'delete');
    expect((await exchange(deletion)).status).toBe(401);
    const proof = await (await exchange({ ...deletion, intent: 'delete' })).json();
    expect(proof).toEqual({ deleteToken: expect.any(String) });
    expect((await exchange({ ...deletion, intent: 'delete' })).status).toBe(401);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('neither creates nor updates a user during a mismatched deletion check', async () => {
    const profiles = () => db.sqlite.prepare('SELECT * FROM game_users ORDER BY id').all();
    const original = profiles();
    for (const sub of ['two', 'not-registered']) {
      const login = await googleCode(sub, 'delete');
      const reply = await send('/game/auth/exchange', { method: 'POST', body: { ...login, intent: 'delete' } });
      expect(reply.status).toBe(403);
      expect(await reply.json()).toMatchObject({ code: 'ACCOUNT_MISMATCH' });
      expect(profiles()).toEqual(original);
    }
  });

  it('rejects ambiguous purposes and reserves deletion for the attic only', async () => {
    env.GAME_KAKAO_REST_KEY = 'fixture-client';
    const start = (suffix, app = 'game') => {
      const params = new URLSearchParams({ transaction: crypto.randomUUID(), code_challenge: 'v'.repeat(43),
        redirect: origin + (app === 'game' ? '/game/tone' : '/game/tone-finder') });
      return send('/' + app + '/auth/kakao/start?' + params + suffix, { bearer: '' });
    };
    for (const suffix of ['&intent=', '&intent=unknown', '&intent=delete&intent=delete']) {
      expect((await start(suffix)).status).toBe(400);
    }
    expect((await start('&intent=delete', 'finder')).status).toBe(400);
    const prompt = async (...args) => new URL((await start(...args)).headers.get('Location')).searchParams.get('prompt');
    expect(await prompt('')).toBeNull();
    expect(await prompt('', 'finder')).toBeNull();
    expect(await prompt('&intent=delete')).toBe('login');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects stateless tokens and revokes only the current device on logout', async () => {
    const old = await signTypedToken(env.JWT_SECRET, 'game', 'one', 60 * 86400);
    expect((await send('/game/me', { bearer: old })).status).toBe(401);
    const other = await createGameSession(env, 'one');
    expect((await send('/game/me')).status).toBe(200);
    expect((await send('/game/logout', { method: 'POST' })).status).toBe(200);
    expect((await send('/game/me')).status).toBe(401);
    expect((await send('/game/me', { method: 'PUT', body: { gameData: { xp: 200 } } })).status).toBe(401);
    expect((await send('/game/me', { bearer: other })).status).toBe(200);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 86400000);
    expect((await send('/game/me', { bearer: other })).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('requires a second matching account login and never returns a second session', async () => {
    const missing = await send('/game/me', { method: 'DELETE' });
    expect(missing.status).toBe(403);
    expect(await missing.json()).toMatchObject({ code: 'REAUTH_REQUIRED' });
    expect((await deletionExchange('one', '')).status).toBe(401);
    const other = await deletionExchange('two');
    expect(other.status).toBe(403);
    expect(await other.json()).toMatchObject({ code: 'ACCOUNT_MISMATCH' });
    const proof = await deletionExchange('one');
    expect(proof.status).toBe(200);
    const data = await proof.json();
    expect(data).toEqual({ deleteToken: expect.any(String) });
    expect((await remove(data.deleteToken, await createGameSession(env, 'one'))).status).toBe(403);
    expect((await remove(data.deleteToken, await createGameSession(env, 'two'))).status).toBe(403);
    const deletes = await Promise.all([remove(data.deleteToken), remove(data.deleteToken)]);
    expect(deletes.filter(r => r.status === 200)).toHaveLength(1);
    expect(deletes.every(r => [200, 401, 403].includes(r.status))).toBe(true);
    expect((await remove(data.deleteToken)).status).toBe(401);
    expect(db.sqlite.prepare('SELECT id FROM game_users').all()).toEqual([{ id: 'two' }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('expires a proof after five minutes and supersedes previous confirmations', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = await (await deletionExchange('one')).json();
    const second = await (await deletionExchange('one')).json();
    expect((await remove(first.deleteToken)).status).toBe(403);
    vi.setSystemTime(Date.now() + 300000);
    expect((await remove(second.deleteToken)).status).toBe(403);
    expect((await send('/game/me')).status).toBe(200);
    const third = await (await deletionExchange('one')).json();
    expect((await send('/game/logout', { method: 'POST' })).status).toBe(200);
    expect((await remove(third.deleteToken)).status).toBe(401);
    expect(db.sqlite.prepare('SELECT COUNT(*) AS total FROM game_users').get().total).toBe(2);
  });

  it('uses separate event and game quotas and honors browser privacy headers', async () => {
    env.GAME_AE = { writeDataPoint: vi.fn() };
    const record = (headers = {}) => send('/game/event', { method: 'POST', bearer: '', body: { e: 'enter' }, headers });
    for (const headers of [{ DNT: '1' }, { 'Sec-GPC': '1' }]) expect((await record(headers)).status).toBe(204);
    expect(env.GAME_AE.writeDataPoint).not.toHaveBeenCalled();
    for (let i = 0; i < 58; i++) expect((await record()).status).toBe(200);
    expect((await record()).status).toBe(429);
    expect((await send('/game/me', { method: 'PUT', body: { gameData: { xp: 20 } } })).status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
  });
});
