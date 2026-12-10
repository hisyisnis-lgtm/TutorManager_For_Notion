import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchPandaProfile, performPandaAction } from './pandaApi.js';
import { fixtureSession } from './authFixtures.js';
import { setStudentSession, clearStudentSession, getStudentSession } from './studentAuth.js';
import { setStudentAppContext } from './studentAppState.js';
import { createPandaFixtureApi } from '../../../02_devtools/fixtures/panda-api.js';

const code = 'QAABCD123456';
const snapshot = { profile: { fedTotal: 112, spentFood: 0, refundFood: 0, owned: [], equipped: { hat: null, costume: null, neck: null, hand: null }, nickname: '', namingPromptSeen: false, revision: 1 }, earnedTotal: 200, availableFood: 88,
  transition: { version: 1, initializedAt: '2026-09-30T00:00:00.000Z', startingFood: 200, noticeSeen: true } };
const action = { requestId: 'request-fixture-123456', expectedRevision: 1, type: 'buy', itemId: 'gardener:hat' };
beforeEach(() => {
  localStorage.clear();
  setStudentSession(code, fixtureSession('student', `personal:${code}`));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(snapshot)));
});
afterEach(() => { vi.unstubAllGlobals(); setStudentAppContext(null); localStorage.clear(); });

describe('판다 서버 저장 API', () => {
  it('본인 세션·no-store를 쓰며 GET 응답으로 로컬 기록을 직접 바꾸지 않는다', async () => {
    const before = JSON.stringify(localStorage);
    expect(await fetchPandaProfile(code)).toEqual(snapshot);
    expect(fetch.mock.calls[0][0]).toContain(`/personal/student/${code}/panda?wardrobeVersion=2`);
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', cache: 'no-store', headers: { Authorization: `Bearer ${getStudentSession(code)}` } });
    expect(JSON.stringify(localStorage)).toBe(before);
  });

  it('액션 ID와 서버 확인 응답을 보존하며 실패를 로컬 성공으로 대체하지 않는다', async () => {
    const response = { ...snapshot, ok: true, action: { requestId: action.requestId, type: action.type } };
    fetch.mockResolvedValueOnce(Response.json(response));
    expect(await performPandaAction(code, action)).toEqual(response);
    expect(fetch.mock.calls[0][0]).toContain(`/personal/student/${code}/panda/action?wardrobeVersion=2`);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(action);
    const before = JSON.stringify(localStorage);
    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(performPandaAction(code, action)).rejects.toThrow('Failed to fetch');
    expect(JSON.stringify(localStorage)).toBe(before);
    fetch.mockResolvedValueOnce(Response.json({ ...response, action: { ...response.action, requestId: 'another-request' } }));
    await expect(performPandaAction(code, action)).rejects.toThrow('응답');
  });

  it('학생 앱은 조회와 거래에 옷장 버전을 보내고 이전 서버와 표정 포함 서버 응답을 모두 읽는다', async () => {
    const scope = 'app-panda-fixture';
    const studentScope = 'panda-test';
    setStudentAppContext({ allowed: true, scope, authKind: 'member', studentScope });
    const face = 'expr-wink:face';
    const equip = { ...action, type: 'equip', slot: 'face', itemId: face };
    const updated = { ...snapshot, profile: { ...snapshot.profile, spentFood: 4, owned: [face],
      equipped: { ...snapshot.profile.equipped, face }, revision: 2 }, availableFood: 84,
    ok: true, action: { requestId: equip.requestId, type: equip.type } };
    fetch.mockResolvedValueOnce(Response.json(snapshot))
      .mockResolvedValueOnce(Response.json({ authKind: 'member', studentScope, csrfToken: 'fixture-panda-csrf' }))
      .mockResolvedValueOnce(Response.json(updated));
    expect(await fetchPandaProfile(scope)).toEqual(snapshot);
    expect(await performPandaAction(scope, equip)).toEqual(updated);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/site/student-app/panda?wardrobeVersion=2',
      '/api/site/student-app/session',
      '/api/site/student-app/panda/action?wardrobeVersion=2',
    ]);
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual(equip);
  });

  it('409에서는 최신 스냅샷을 오류에 포함하고 401에서는 해당 세션만 만료 처리한다', async () => {
    fetch.mockResolvedValueOnce(Response.json({ ...snapshot, error: '최신 기록', code: 'revision_conflict' }, { status: 409 }));
    await expect(performPandaAction(code, action)).rejects.toMatchObject({ status: 409, code: 'revision_conflict', profile: snapshot.profile, snapshot });
    fetch.mockResolvedValueOnce(Response.json({ error: 'expired' }, { status: 401 }));
    await expect(fetchPandaProfile(code)).rejects.toMatchObject({ status: 401 });
    expect(getStudentSession(code)).toBe('');
  });

  it('인증 변경 뒤 도착한 응답과 손상된 성공 응답은 적용하지 않는다', async () => {
    let resolve;
    fetch.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const pending = fetchPandaProfile(code);
    clearStudentSession(code); resolve(Response.json(snapshot));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    setStudentSession(code, fixtureSession('student', `personal:${code}`));
    fetch.mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(fetchPandaProfile(code)).rejects.toThrow('응답');
    fetch.mockResolvedValueOnce(new Response('<html>error</html>'));
    await expect(fetchPandaProfile(code)).rejects.toThrow('응답');
  });
  it.each([
    { availableFood: 999 },
    { transition: undefined },
    { transition: { ...snapshot.transition, startingFood: 201 } },
    { transition: { ...snapshot.transition, initializedAt: 'invalid' } },
    { profile: { ...snapshot.profile, refundFood: 10 } },
    { profile: { ...snapshot.profile, owned: ['removed:hat'] } },
    { profile: { ...snapshot.profile, equipped: { ...snapshot.profile.equipped, hat: 'gardener:hat' } } },
  ])('경제·소유권이 손상된 응답 %j는 캐시할 성공 스냅샷으로 인정하지 않는다', async fields => {
    fetch.mockResolvedValueOnce(Response.json({ ...snapshot, ...fields }));
    await expect(fetchPandaProfile(code)).rejects.toThrow('응답');
    fetch.mockResolvedValueOnce(Response.json({ ...snapshot, ...fields, error: 'conflict' }, { status: 409 }));
    await expect(fetchPandaProfile(code)).rejects.not.toHaveProperty('snapshot');
  });
});

it('검수 서버는 옛 착장을 읽고 표정 구매 응답이 유실되어도 한 번만 차감한다', async () => {
  const storageKey = 'panda-expression-preview';
  localStorage.setItem(`${storageKey}_fixture_server`, JSON.stringify(snapshot.profile));
  const fixture = createPandaFixtureApi({ storageKey, query: new URLSearchParams('fed=112&available=88&failure=lost-once&failureAction=buy') });
  expect((await fixture.fetchPandaProfile()).profile.equipped.face).toBeNull();
  const face = 'expr-wink:face';
  const buy = { ...action, itemId: face };
  await expect(fixture.performPandaAction(code, buy)).rejects.toThrow('유실');
  expect(await fixture.performPandaAction(code, buy)).toMatchObject({ replayed: true, availableFood: 84, profile: { owned: [face], spentFood: 4, revision: 2 } });
  const equip = { requestId: 'fixture-face-equip-123', expectedRevision: 2, type: 'equip', itemId: face, slot: 'face' };
  await expect(fixture.performPandaAction(code, { ...equip, slot: 'hat' })).rejects.toMatchObject({ code: 'slot_mismatch', snapshot: { availableFood: 84, profile: { revision: 2 } } });
  expect(await fixture.performPandaAction(code, equip)).toMatchObject({ profile: { equipped: { face }, revision: 3 } });
  expect(await fixture.performPandaAction(code, { requestId: 'fixture-face-sell-123', expectedRevision: 3, type: 'sell', itemId: face }))
    .toMatchObject({ availableFood: 86, profile: { owned: [], equipped: { face: null }, refundFood: 2, revision: 4 } });
});
