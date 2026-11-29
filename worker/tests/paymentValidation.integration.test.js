import { teacherSession } from './helpers/teacherSessionFixture.js';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { signTypedToken } from '../lib/auth.js';
import { authorizeNotionRequest } from '../lib/notionScope.js';

const schema = JSON.parse(readFileSync(new URL('../../03_data/notion_schema/수강료_결제_내역.json', import.meta.url), 'utf8'));
const DB = schema.id;
const PAGE = '11111111-1111-1111-1111-111111111111';
const SECRET = 'isolated-payment-validation-secret';
const AMOUNT = '실제 결제 금액', REFUND = '환불 금액', HOURS = '시간 회차';
const env = { JWT_SECRET: SECRET, NOTION_TOKEN: 'synthetic-payment-validation' };
const ctx = { waitUntil: promise => promise.catch(() => {}) };
let token, page, writes;
const property = (name, number) => ({ ...schema.properties[name], number });
const properties = (amount = 100000, refund = null, hours = 2) => ({
  [AMOUNT]: property(AMOUNT, amount), [REFUND]: property(REFUND, refund), [HOURS]: property(HOURS, hours),
  타이틀: { id: 'title', type: 'title', title: [] }, 메모: { id: '%3EF%3Ek', type: 'rich_text', rich_text: [] },
});
const send = (changes, { method = 'PATCH', bearer = token, extra = {} } = {}) => worker.fetch(new Request(
  `https://fixture.invalid/v1/pages${method === 'POST' ? '' : '/' + PAGE}`, {
    method, headers: { Origin: 'http://localhost:5173', Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...(method === 'POST' ? { parent: { database_id: DB } } : {}), properties: changes, ...extra }),
  }), env, ctx);

beforeEach(async () => {
  token = await teacherSession(env, 600);
  page = { object: 'page', id: PAGE, parent: { database_id: DB }, properties: properties() };
  writes = [];
  vi.stubGlobal('fetch', vi.fn(async (raw, init = {}) => {
    const url = new URL(raw), method = init.method || 'GET';
    if (url.origin !== 'https://api.notion.com') throw new Error('Unmocked network denied');
    if (method === 'GET' && url.pathname === `/v1/databases/${DB}`) return Response.json(schema);
    if (method === 'GET' && url.pathname === `/v1/pages/${PAGE}`) return Response.json(page);
    if (['POST', 'PATCH'].includes(method) && url.pathname.startsWith('/v1/pages')) {
      const body = JSON.parse(init.body); writes.push(body);
      return Response.json({ ...page, properties: { ...page.properties, ...body.properties } });
    }
    throw new Error('Unexpected mocked Notion request');
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('server-side manual payment validation', () => {
  it.each(['POST', 'PATCH'])('requires a teacher session for %s without reading Notion', async method => {
    const student = await signTypedToken(SECRET, 'student', 'personal:ABCDEF123456', 600);
    expect((await send({ [AMOUNT]: { number: -1 } }, { method, bearer: student })).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [AMOUNT, -1], [AMOUNT, 0.5], [AMOUNT, 1_000_000_001], [AMOUNT, '50000'],
    [REFUND, -1], [REFUND, 0.5], [REFUND, 1e30], [REFUND, 100001],
    [HOURS, -0.5], [HOURS, 1000.5], [HOURS, '1.5'],
  ])('rejects %s=%j in both creation and updates before any upstream write', async (name, value) => {
    for (const method of ['POST', 'PATCH']) {
      const changed = method === 'POST' ? { [AMOUNT]: { number: 100000 }, [HOURS]: { number: 2 } } : {};
      changed[name] = { number: value };
      const response = await send(changed, { method });
      expect(response.status).toBe(400);
      expect(await response.json()).toHaveProperty('error');
    }
    expect(writes).toEqual([]);
  });

  it.each([0, 1.5, 1000])('preserves valid fractional/group lesson hours %s and unpaid records', async hours => {
    const response = await send({ [AMOUNT]: { number: 0 }, [HOURS]: { number: hours } }, { method: 'POST' });
    expect(response.status).toBe(200);
    expect(writes[0].properties).toMatchObject({ [AMOUNT]: { number: 0 }, [REFUND]: { number: null }, [HOURS]: { number: hours } });
  });

  it('preserves full/partial refunds and clearing a refund', async () => {
    for (const value of [25000, 100000, null, 0]) {
      expect((await send({ [REFUND]: { number: value } })).status).toBe(200);
      expect(writes.at(-1).properties).toMatchObject({ [AMOUNT]: { number: 100000 }, [REFUND]: { number: value }, [HOURS]: { number: 2 } });
    }
  });

  it('validates a changed amount against the stored refund and permits a joint correction', async () => {
    page.properties[REFUND].number = 30000;
    expect((await send({ [AMOUNT]: { number: 20000 } })).status).toBe(400);
    expect(writes).toEqual([]);
    expect((await send({ [AMOUNT]: { number: 20000 }, [REFUND]: { number: 10000 } })).status).toBe(200);
    expect(writes[0].properties[REFUND]).toEqual({ number: 10000 });
  });

  it.each(['A%5C~%5D', 'A\\~]', 'A%5c~%5d', 'A%255C~%255D', encodeURIComponent(AMOUNT)])(
    'validates the payment property alias %s against the real Notion schema', async alias => {
      expect((await send({ [alias]: { number: -1 } })).status).toBe(400);
      expect((await send({ [alias]: { type: 'number', number: 75000 } }, { method: 'POST', extra: {
        properties: { [alias]: { type: 'number', number: 75000 }, CmmQ: { number: 1.5 } },
      } })).status).toBe(200);
      expect(writes[0].properties[AMOUNT]).toEqual({ number: 75000 });
      expect(writes[0].properties).not.toHaveProperty(alias === AMOUNT ? 'unused' : alias);
    });

  it('rejects duplicate and disguised financial fields, malformed types and missing numbers', async () => {
    for (const changed of [
      { [AMOUNT]: { number: 50000 }, 'A%5C~%5D': { number: 100000 } },
      { innocent: { id: 'A%5C~%5D', number: -1 } },
      { [AMOUNT]: { id: 'BnUi', number: 50000 } },
      { [AMOUNT]: { type: 'rich_text', number: 50000 } },
      { [AMOUNT]: { number: 50000, rich_text: [] } },
      { [AMOUNT]: {} }, { [AMOUNT]: [] }, { [AMOUNT]: null },
    ]) expect((await send(changed)).status).toBe(400);
    expect(writes).toEqual([]);
  });

  it('rejects excessive encoding and amount clearing that would leave an existing refund unpaid', async () => {
    let alias = AMOUNT;
    for (let depth = 0; depth < 10; depth++) alias = encodeURIComponent(alias);
    expect((await send({ [alias]: { number: -1 } })).status).toBe(400);
    page.properties[REFUND].number = 25000;
    expect((await send({ [AMOUNT]: { number: null } })).status).toBe(400);
    expect(writes).toEqual([]);
  });

  it('fails closed on missing financial property metadata and non-finite JSON numbers', async () => {
    delete page.properties[HOURS];
    expect((await send({ [AMOUNT]: { number: 10000 } })).status).toBe(502);
    page.properties = properties();
    const url = new URL(`https://fixture.invalid/v1/pages/${PAGE}`);
    const body = `{"properties":{"실제 결제 금액":{"number":1e400}}}`;
    const result = await authorizeNotionRequest(new Request(url, { method: 'PATCH', body }), url,
      vi.fn().mockResolvedValue(page), new Set([DB.replaceAll('-', '')]));
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(writes).toEqual([]);
  });

  it('keeps website financial rows locked and ordinary memos/archival usable', async () => {
    page.properties['웹 주문 항목 ID'] = { id: 'webtrace', rich_text: [{ text: { content: 'synthetic-order-item' } }] };
    expect((await send({ [AMOUNT]: { number: 90000 } })).status).toBe(403);
    expect((await send({ [REFUND]: { number: 1000 } })).status).toBe(403);
    expect((await send({ 메모: { rich_text: [] } })).status).toBe(200);
    page.properties['웹 주문 항목 ID'].rich_text = [];
    expect((await send({ 메모: { rich_text: [] } }, { extra: { archived: true } })).status).toBe(200);
  });

  it('writes a complete validated tuple so concurrent partial updates cannot mix incompatible snapshots', async () => {
    const notion = vi.fn().mockResolvedValue(structuredClone(page));
    const changes = [{ [AMOUNT]: { number: 20000 } }, { [REFUND]: { number: 90000 } }];
    const results = await Promise.all(changes.map(properties => {
      const url = new URL(`https://fixture.invalid/v1/pages/${PAGE}`);
      return authorizeNotionRequest(new Request(url, { method: 'PATCH', body: JSON.stringify({ properties }) }),
        url, notion, new Set([DB.replaceAll('-', '')]));
    }));
    expect(results.every(result => result.ok)).toBe(true);
    for (const order of [results, [...results].reverse()]) {
      const saved = { ...page.properties };
      for (const result of order) Object.assign(saved, result.body.properties);
      expect(saved[REFUND].number ?? 0).toBeLessThanOrEqual(saved[AMOUNT].number);
    }
  });
});
