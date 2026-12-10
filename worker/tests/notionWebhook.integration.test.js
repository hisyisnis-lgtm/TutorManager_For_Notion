import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { localD1 } from './helpers/localD1.js';

const classDb = '314838fa-f2a6-81bc-8b67-d9e1c8fb7ecb';
const classId = '11111111-1111-4111-8111-111111111111';
const studentId = '22222222-2222-4222-8222-222222222222';
const eventId = '33333333-3333-4333-8333-333333333333';
const nextEventId = '44444444-4444-4444-8444-444444444444';
const sharedSecret = 'isolated-notion-webhook-signing-key';
let clock, local, env, work, dispatches, title, titleWrites, conflictAttempts, firstConflictStatus;

beforeEach(() => {
  clock = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  local = localD1();
  local.sqlite.exec(readFileSync(new URL('../migrations/0047_notion_webhook_jobs.sql', import.meta.url), 'utf8'));
  env = { GAME_DB: local.db, NOTION_WEBHOOK_SECRET: sharedSecret, NOTION_TOKEN: 'fixture-notion', GITHUB_PAT: 'fixture-github' };
  work = []; dispatches = []; title = ''; titleWrites = 0; conflictAttempts = 0; firstConflictStatus = 204;
  vi.stubGlobal('fetch', vi.fn(async (resource, options) => {
    const url = new URL(resource instanceof Request ? resource.url : resource);
    if (url.origin === 'https://api.github.com' && url.pathname.endsWith('/dispatches')) {
      const payload = JSON.parse(options.body);
      dispatches.push(payload);
      if (payload.event_type === 'conflict-check' && ++conflictAttempts === 1) return new Response(null, { status: firstConflictStatus });
      return new Response(null, { status: 204 });
    }
    if (url.origin !== 'https://api.notion.com') throw new Error('Unsupported network in integration fixture');
    if (url.pathname === '/v1/pages/' + studentId) {
      return Response.json({ properties: { 이름: { title: [{ plain_text: '합성 학생' }] } } });
    }
    if (url.pathname === '/v1/pages/' + classId) {
      if (options.method === 'PATCH') {
        title = JSON.parse(options.body).properties.제목.title[0].text.content;
        titleWrites++;
      }
      return Response.json({ id: classId, properties: { 학생: { relation: [{ id: studentId }] },
        제목: { title: [{ plain_text: title }] } } });
    }
    throw new Error('Unsupported Notion route in integration fixture');
  }));
});

afterEach(async () => {
  await Promise.allSettled(work);
  local.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function sendNotion({ id = eventId, attempt = 1, prefix = 'sha256=', alterBody = false } = {}) {
  const body = JSON.stringify({
    id, type: 'page.properties_updated', api_version: '2025-09-03', attempt_number: attempt,
    workspace_name: '합성 워크스페이스',
    data: { parent: { id: classDb, type: 'database', data_source_id: '55555555-5555-4555-8555-555555555555' } },
    entity: { id: classId, type: 'page' },
  }, null, 2);
  const signature = createHmac('sha256', sharedSecret).update(body).digest('hex');
  return worker.fetch(new Request('https://fixture.invalid/notion-webhook', {
    method: 'POST', body: alterBody ? body + '\n' : body,
    headers: { 'Content-Type': 'application/json', 'X-Notion-Signature': prefix + signature },
  }), env, { waitUntil: promise => work.push(promise) });
}

function report(job, runId, action) {
  return worker.fetch(new Request('https://fixture.invalid/notion-webhook/jobs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...job, runId, action }),
  }), env, { waitUntil: promise => work.push(promise) });
}

it('records signed retries with one stable identity, and skips an unchanged title on a later event', async () => {
  const observations = vi.spyOn(console, 'log');
  const responses = await Promise.all([sendNotion(), sendNotion({ attempt: 2 })]);
  expect(responses.map(response => response.status)).toEqual([200, 200]);
  await Promise.all(work);
  const receipts = observations.mock.calls.filter(([message]) => message === '[webhook] Notion 이벤트 접수');
  expect(receipts.map(([, receipt]) => receipt.queued).sort()).toEqual([0, 3]);
  expect(receipts.map(([, receipt]) => receipt.existing).sort()).toEqual([0, 3]);
  expect(receipts.filter(([, receipt]) => receipt.redelivery)).toHaveLength(1);
  expect(titleWrites).toBe(1);
  expect(dispatches.map(item => item.event_type).sort()).toEqual(['conflict-check', 'session-shortage-check']);
  expect(local.sqlite.prepare('SELECT COUNT(*) AS count FROM notion_webhook_jobs WHERE event_id = ?').get(eventId).count).toBe(3);
  expect((await sendNotion({ id: nextEventId })).status).toBe(200);
  await Promise.all(work);
  expect(titleWrites).toBe(1);
  expect(dispatches).toHaveLength(4);
});

it('rejects the legacy prefix and changes to the original body before enqueueing', async () => {
  expect((await sendNotion({ prefix: 'v0=' })).status).toBe(401);
  expect((await sendNotion({ alterBody: true })).status).toBe(401);
  expect(local.sqlite.prepare('SELECT COUNT(*) AS count FROM notion_webhook_jobs').get().count).toBe(0);
  expect(work).toHaveLength(0);
});

it('retries failed GitHub submission from the scheduled drain while completed work stays done', async () => {
  firstConflictStatus = 429;
  expect((await sendNotion()).status).toBe(200);
  await Promise.all(work);
  const shortage = dispatches.find(item => item.event_type === 'session-shortage-check').client_payload.notion_job;
  const claimed = await report(shortage, '2001:1', 'claim');
  expect(claimed.status).toBe(200);
  expect(await claimed.json()).toMatchObject({ claimed: true });
  expect((await report(shortage, '2001:1', 'complete')).status).toBe(200);
  clock += 20 * 60 * 1000;
  await worker.scheduled({ cron: '*/5 * * * *', scheduledTime: clock }, env, { waitUntil: promise => work.push(promise) });
  await Promise.all(work);
  expect(dispatches.filter(item => item.event_type === 'session-shortage-check')).toHaveLength(1);
  const conflict = dispatches.filter(item => item.event_type === 'conflict-check');
  expect(conflict).toHaveLength(2);
  expect(conflict[0].client_payload.notion_job.ticket).not.toEqual(conflict[1].client_payload.notion_job.ticket);
  expect(titleWrites).toBe(1);
});

it('returns a retryable response if the event cannot be recorded durably', async () => {
  env.GAME_DB = undefined;
  expect((await sendNotion()).status).toBe(503);
  expect(work).toHaveLength(0);
  expect(dispatches).toHaveLength(0);
});
