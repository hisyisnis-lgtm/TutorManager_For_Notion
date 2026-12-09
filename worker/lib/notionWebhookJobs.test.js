import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enqueueNotionJobs, handleNotionJobCallback, runNotionJobs } from './notionWebhookJobs.js';
import { localD1 } from '../tests/helpers/localD1.js';

const EVENT = 'aa7b0702-8bdb-45da-89e3-44c818421330';
const PAGE = '5c983401-c03a-422d-ae2b-c8db4595418a';
const AT = new Date('2026-12-09T12:00:00Z');
const RUN_ONE = '8001:1';
const RUN_TWO = '8002:1';
const migration = readFileSync(new URL('../migrations/0047_notion_webhook_jobs.sql', import.meta.url), 'utf8');

let local, env, handlers, dispatch, tickets;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AT);
  local = localD1();
  local.sqlite.exec(migration);
  env = { GAME_DB: local.db, NOTION_WEBHOOK_SECRET: 'notion-webhook-fictional-test-secret' };
  handlers = { 'class-title': vi.fn(async () => {}), 'student-titles': vi.fn(async () => {}) };
  tickets = [];
  dispatch = vi.fn(async (job, { notion_job: spec }) => {
    expect(spec).toEqual({ eventId: EVENT, job, ticket: expect.any(String) });
    tickets.push(spec);
    return { ok: true };
  });
});

afterEach(() => {
  local.close();
  vi.useRealTimers();
});

function after(seconds) {
  vi.setSystemTime(new Date(AT.getTime() + seconds * 1000));
}

function queue(...tasks) {
  return enqueueNotionJobs(env, { eventId: EVENT, tasks });
}

function drain(inlineEventId) {
  return runNotionJobs(env, { handlers, dispatch, ...(inlineEventId ? { inlineEventId } : {}) });
}

async function callback(spec, action, runId = RUN_ONE, extra = {}) {
  const response = await handleNotionJobCallback(new Request('https://fixture.invalid/notion-webhook/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...spec, action, runId, ...extra }),
  }), env);
  return { status: response.status, body: await response.json() };
}

describe('durable Notion webhook jobs', () => {
  it('enqueues unique work atomically and suppresses duplicate concurrent callbacks', async () => {
    const jobs = [{ job: 'class-title', pageId: PAGE }, { job: 'conflict-check' }, { job: 'session-shortage-check' }];
    await Promise.all([queue(...jobs), queue(...jobs)]);
    await Promise.all([drain(EVENT), drain(EVENT), drain()]);
    expect(handlers['class-title']).toHaveBeenCalledExactlyOnceWith(PAGE);
    expect(dispatch.mock.calls.map(([job]) => job).sort()).toEqual(['conflict-check', 'session-shortage-check']);
    const row = local.sqlite.prepare("SELECT state,page_id FROM notion_webhook_jobs WHERE job='class-title'").get();
    expect(row).toEqual({ state: 'done', page_id: null });
    await queue(...jobs);
    await drain(EVENT);
    expect(handlers['class-title']).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it('runs a long local cascade from the scheduled drain and retries only failed work', async () => {
    handlers['class-title'].mockRejectedValueOnce(new Error('mocked upstream unavailable'));
    await queue({ job: 'class-title', pageId: PAGE }, { job: 'student-titles', pageId: PAGE }, { job: 'conflict-check' });
    const inline = await drain(EVENT);
    expect(inline).toMatchObject({ scanned: 2, dispatched: 1, failed: 1 });
    expect(handlers['student-titles']).not.toHaveBeenCalled();
    await drain();
    expect(handlers['student-titles']).toHaveBeenCalledExactlyOnceWith(PAGE);
    after(300);
    expect(await drain()).toMatchObject({ scanned: 1, processed: 1 });
    expect(handlers['class-title']).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('waits for the authenticated runner and completion, even when dispatch returned success', async () => {
    await queue({ job: 'session-shortage-check' });
    await drain(EVENT);
    const first = tickets[0];
    after(599);
    expect((await drain()).scanned).toBe(0);
    after(600);
    expect((await drain()).dispatched).toBe(1);
    const current = tickets[1];
    expect(await callback(first, 'claim')).toMatchObject({ status: 200, body: { claimed: false } });
    expect(await callback(current, 'claim')).toMatchObject({ status: 200, body: { claimed: true } });
    expect(await callback(current, 'claim')).toMatchObject({ status: 200, body: { claimed: true } });
    expect(await callback(current, 'claim', RUN_TWO)).toMatchObject({ status: 200, body: { claimed: false } });
    after(1800);
    expect((await drain()).scanned).toBe(0);
    const completions = await Promise.all([callback(current, 'complete'), callback(current, 'complete')]);
    expect(completions.map(({ status, body }) => [status, body.ok])).toEqual([[200, true], [200, true]]);
    after(5000);
    await queue({ job: 'session-shortage-check' });
    expect((await drain()).scanned).toBe(0);
    expect(await callback(current, 'claim', RUN_TWO)).toMatchObject({ status: 200, body: { claimed: false } });
  });

  it('can accept a delayed runner after the dispatch acknowledgement is lost', async () => {
    dispatch.mockImplementationOnce(async (_job, { notion_job: ticket }) => {
      tickets.push(ticket);
      return { ok: false, state: 'unknown' };
    });
    await queue({ job: 'session-shortage-check' });
    expect((await drain(EVENT)).failed).toBe(1);
    after(90);
    expect(await callback(tickets[0], 'claim')).toMatchObject({ status: 200, body: { claimed: true } });
    expect(await callback(tickets[0], 'complete')).toMatchObject({ status: 200, body: { ok: true } });
    after(300);
    expect((await drain()).scanned).toBe(0);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('retries failed conflict work without forgetting a planned alert or redoing a completed job', async () => {
    await queue({ job: 'session-shortage-check' }, { job: 'conflict-check' });
    await drain(EVENT);
    const shortage = tickets.find(({ job }) => job === 'session-shortage-check');
    const conflict = tickets.find(({ job }) => job === 'conflict-check');
    await callback(shortage, 'claim');
    await callback(shortage, 'complete');
    await callback(conflict, 'claim');
    expect(await callback(conflict, 'plan', RUN_ONE, { count: 2 })).toMatchObject({ status: 200, body: { alertCount: 2 } });
    expect(await callback(conflict, 'complete')).toMatchObject({ status: 409 });
    expect(await callback(conflict, 'notice-start')).toMatchObject({ status: 200, body: { alertState: 'sending' } });
    expect(await callback(conflict, 'notice-rejected')).toMatchObject({ status: 200, body: { alertState: 'pending' } });
    const failures = await Promise.all([callback(conflict, 'fail'), callback(conflict, 'fail')]);
    expect(failures.map(({ status, body }) => [status, body.ok])).toEqual([[200, true], [200, true]]);
    after(300);
    expect((await drain()).dispatched).toBe(1);
    const retry = tickets[2];
    expect(retry.job).toBe('conflict-check');
    expect(await callback(retry, 'claim', RUN_TWO)).toMatchObject({ body: { claimed: true, alertCount: 2, alertState: 'pending' } });
    expect(await callback(retry, 'plan', RUN_TWO, { count: 0 })).toMatchObject({ body: { alertCount: 2 } });
    await callback(retry, 'notice-start', RUN_TWO);
    await callback(retry, 'notice-delivered', RUN_TWO);
    expect(await callback(retry, 'notice-delivered', RUN_TWO)).toMatchObject({ status: 200, body: { alertState: 'delivered' } });
    expect(await callback(retry, 'complete', RUN_TWO)).toMatchObject({ status: 200, body: { ok: true } });
    after(6000);
    expect(await drain()).toMatchObject({ scanned: 0, attention: 0 });
  });

  it('keeps an interrupted notification visible without opening a second send', async () => {
    await queue({ job: 'conflict-check' });
    await drain(EVENT);
    const first = tickets[0];
    await callback(first, 'claim');
    await callback(first, 'plan', RUN_ONE, { count: 1 });
    await callback(first, 'notice-start');
    after(2700);
    expect(await drain()).toMatchObject({ dispatched: 1, attention: 1 });
    const current = tickets[1];
    expect(await callback(first, 'notice-delivered')).toMatchObject({ status: 409 });
    expect(await callback(current, 'claim', RUN_TWO)).toMatchObject({ body: { claimed: true, alertCount: 1, alertState: 'unknown' } });
    expect(await callback(current, 'notice-start', RUN_TWO)).toMatchObject({ status: 409 });
    expect(await callback(current, 'complete', RUN_TWO)).toMatchObject({ status: 200, body: { alertState: 'unknown' } });
    expect(await drain()).toMatchObject({ scanned: 0, attention: 1 });
  });

  it('returns an operations count for repeated failures while retaining the job', async () => {
    dispatch.mockResolvedValue({ ok: false });
    await queue({ job: 'session-shortage-check' });
    for (let attempt = 1; attempt <= 8; attempt++) {
      after(attempt * 3600);
      expect(await drain()).toMatchObject({ failed: 1, attention: attempt === 8 ? 1 : 0 });
    }
    after(9 * 3600);
    expect(await drain()).toMatchObject({ failed: 1, attention: 1 });
  });

  it('rejects a job callback for a different signed scope or invalid fields', async () => {
    await queue({ job: 'conflict-check' });
    await drain(EVENT);
    const request = tickets[0];
    expect(await callback({ ...request, job: 'session-shortage-check' }, 'claim')).toMatchObject({ status: 401 });
    expect(await callback(request, 'claim', RUN_ONE, { unexpected: 1 })).toMatchObject({ status: 400 });
    expect(await callback(request, 'plan', RUN_ONE, { count: -1 })).toMatchObject({ status: 400 });
    expect(await callback(request, 'claim')).toMatchObject({ status: 200, body: { claimed: true } });
  });
});
