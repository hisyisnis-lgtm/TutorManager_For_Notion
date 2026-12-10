import { afterEach, expect, it, vi } from 'vitest';
import { createPandaFixtureApi } from '../../02_devtools/fixtures/panda-api.js';

afterEach(() => { vi.unstubAllGlobals(); });

it('검수 서버는 옛 착장을 읽고 표정 구매 응답이 유실되어도 한 번만 차감한다', async () => {
  const values = new Map();
  vi.stubGlobal('localStorage', {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  });
  const storageKey = 'panda-expression-preview';
  localStorage.setItem(storageKey + '_fixture_server', JSON.stringify({
    fedTotal: 112, owned: [], equipped: { hat: null, costume: null, neck: null, hand: null }, revision: 1,
  }));
  const query = new URLSearchParams('fed=112&available=88&failure=lost-once&failureAction=buy');
  const fixture = createPandaFixtureApi({ storageKey, query });
  expect((await fixture.fetchPandaProfile()).profile.equipped.face).toBeNull();
  const face = 'expr-wink:face';
  const buy = { requestId: 'fixture-face-buy-1234', expectedRevision: 1, type: 'buy', itemId: face };
  await expect(fixture.performPandaAction(null, buy)).rejects.toThrow('유실');
  await expect(fixture.performPandaAction(null, buy)).resolves
    .toMatchObject({ replayed: true, availableFood: 84, profile: { owned: [face], spentFood: 4, revision: 2 } });
  const equip = { requestId: 'fixture-face-equip-123', expectedRevision: 2, type: 'equip', itemId: face, slot: 'face' };
  await expect(fixture.performPandaAction(null, { ...equip, slot: 'hat' }))
    .rejects.toMatchObject({ code: 'slot_mismatch', snapshot: { availableFood: 84, profile: { revision: 2 } } });
  await expect(fixture.performPandaAction(null, equip)).resolves.toMatchObject({ profile: { equipped: { face }, revision: 3 } });
  await expect(fixture.performPandaAction(null, { requestId: 'fixture-face-sell-123', expectedRevision: 3, type: 'sell', itemId: face })).resolves
    .toMatchObject({ availableFood: 86, profile: { owned: [], equipped: { face: null }, refundFood: 2, revision: 4 } });
});
