import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkConflicts } from './check_conflicts.mjs';
import { createNtfyClient } from './notion_utils.mjs';
import { runNotionWebhookJob } from './notion_webhook_job.mjs';

const ENDPOINT = 'https://tutor-manager-proxy.hisyisnis.workers.dev/notion-webhook/jobs';
const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const TICKET = '1.' + 'a'.repeat(64);
const KIND = 'conflict-check';
const fakePause = async () => {};

function options({ attempt = '1', job = KIND, fetchImpl, eventName = 'repository_dispatch', payload } = {}) {
  return {
    env: {
      GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH: 'isolated.json',
      GITHUB_RUN_ID: '123456789', GITHUB_RUN_ATTEMPT: attempt,
    },
    readEvent: async () => JSON.stringify({
      client_payload: payload ?? { notion_job: { eventId: EVENT_ID, job, ticket: TICKET } },
    }),
    fetchImpl,
    pause: fakePause,
    log: () => {},
  };
}

function ledger({ alertCount = 0, alertState = 'pending' } = {}) {
  const requests = [];
  let closed = false;
  const fetchImpl = async (url, request) => {
    assert.equal(url, ENDPOINT);
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'manual');
    const body = JSON.parse(request.body);
    assert.equal(body.eventId, EVENT_ID);
    assert.equal(body.ticket, TICKET);
    requests.push(body);
    switch (body.action) {
      case 'claim': return Response.json({ claimed: !closed, alertCount, alertState });
      case 'plan':
        assert.equal(alertCount, 0);
        alertCount = body.count;
        break;
      case 'notice-start':
        assert.ok(alertState === 'pending' || alertState === 'sending');
        alertState = 'sending';
        break;
      case 'notice-rejected':
        assert.ok(alertState === 'sending' || alertState === 'pending');
        alertState = 'pending';
        break;
      case 'notice-delivered':
        assert.equal(alertState, 'sending');
        alertState = 'delivered';
        break;
      case 'notice-unknown':
        assert.equal(alertState, 'sending');
        alertState = 'unknown';
        break;
      case 'complete':
        assert.ok(alertCount === 0 || alertState === 'delivered' || alertState === 'unknown');
        closed = true;
        break;
      case 'fail':
        if (alertState === 'sending') alertState = 'unknown';
        break;
      default: assert.fail('Unexpected test action');
    }
    return Response.json({ ok: true, alertCount, alertState });
  };
  return { fetchImpl, requests };
}

function schedule() {
  const ids = ['first', 'second'];
  const flags = new Map(ids.map(id => [id, false]));
  const patches = [];
  return {
    patches,
    async notion(method, path, body) {
      if (method === 'POST') return {
        has_more: false, results: ids.map((id, index) => ({
          id, properties: {
            '수업 일시': { date: { start: `2026-12-10T10:${index ? '30' : '00'}:00+09:00` } },
            '수업 시간(분)': { select: { name: '60' } },
            '충돌_감지': { checkbox: flags.get(id) },
          },
        })),
      };
      assert.equal(method, 'PATCH');
      const id = path.split('/').at(-1);
      flags.set(id, body.properties['충돌_감지'].checkbox);
      patches.push(id);
    },
  };
}

test('runs manual, scheduled, and old payload-free dispatches without a callback', async () => {
  for (const eventName of ['schedule', 'workflow_dispatch', 'repository_dispatch']) {
    let executions = 0;
    const run = options({
      eventName, payload: {}, fetchImpl: () => assert.fail('Legacy path should not send a callback'),
    });
    if (eventName !== 'repository_dispatch') run.readEvent = () => assert.fail('Do not read scheduled/manual payloads');
    await runNotionWebhookJob(KIND, job => {
      assert.equal(job, null);
      executions++;
    }, run);
    assert.equal(executions, 1);
  }
});

test('does not run a duplicate job whose execution gate returns claimed false', async () => {
  const { fetchImpl, requests } = ledger();
  await runNotionWebhookJob(KIND, () => {}, options({ fetchImpl }));
  await runNotionWebhookJob(KIND, () => assert.fail('Duplicate work'), options({ attempt: '2', fetchImpl }));
  assert.deepEqual(requests.map(({ action }) => action), ['claim', 'complete', 'claim']);
});

test('does not fall through to legacy execution when a managed payload fails validation', async () => {
  await assert.rejects(runNotionWebhookJob(KIND, () => assert.fail('Invalid managed payload'), options({
    payload: { notion_job: { eventId: EVENT_ID, job: 'session-shortage-check', ticket: TICKET } },
    fetchImpl: () => assert.fail('Invalid payload should not send a callback'),
  })), /웹훅 실행 정보/);
});

test('retries an uncertain claim with the same run identity and fails closed if it cannot be confirmed', async () => {
  const { fetchImpl, requests } = ledger();
  let initial = true;
  const endpoint = async (url, request) => {
    const result = await fetchImpl(url, request);
    if (initial) {
      initial = false;
      throw new Error('isolated connection reset');
    }
    return result;
  };
  let executions = 0;
  await runNotionWebhookJob(KIND, () => { executions++; }, options({ fetchImpl: endpoint }));
  assert.equal(executions, 1);
  assert.deepEqual(requests.map(({ runId, action }) => [runId, action]), [
    ['123456789:1', 'claim'], ['123456789:1', 'claim'], ['123456789:1', 'complete'],
  ]);
  await assert.rejects(runNotionWebhookJob(KIND, () => assert.fail('Unconfirmed execution'), options({
    fetchImpl: () => Response.json({ claimed: true }),
  })), /claim/);
});

test('keeps a failed conflict alert pending after flags change and sends it once on retry', async () => {
  const { fetchImpl, requests } = ledger();
  const { notion, patches } = schedule();
  const notices = [];
  const sendNtfy = createNtfyClient('isolated-topic', 'synthetic-token', {
    classifyDelivery: true, fetchImpl: async (url, { body }) => {
      assert.equal(url, 'https://ntfy.sh');
      const { title, message } = JSON.parse(body);
      notices.push([title, message]);
      return new Response(null, { status: notices.length === 1 ? 429 : 200 });
    },
  });
  const handle = job => checkConflicts(job, {
    notion: (...args) => {
      if (args[0] === 'PATCH' && patches.length === 0) assert.equal(requests.at(-1).action, 'plan');
      return notion(...args);
    },
    sendNtfy, pause: fakePause,
  });
  await assert.rejects(runNotionWebhookJob(KIND, handle, options({ fetchImpl })), /ntfy_publish_failed/);
  assert.deepEqual(patches, ['first', 'second']);
  await runNotionWebhookJob(KIND, handle, options({ attempt: '2', fetchImpl }));
  await runNotionWebhookJob(KIND, () => assert.fail('Already complete'), options({ attempt: '3', fetchImpl }));
  assert.deepEqual(patches, ['first', 'second']);
  assert.deepEqual(notices, Array(2).fill(['⚠️ 수업 충돌 감지', '충돌 수업 2건이 새로 발견되었습니다.\n노션에서 확인해 주세요.']));
  assert.deepEqual(requests.map(({ action }) => action), [
    'claim', 'plan', 'notice-start', 'notice-rejected', 'fail',
    'claim', 'notice-start', 'notice-delivered', 'complete', 'claim',
  ]);
});

test('does not re-send when conflict notification delivery became uncertain', async () => {
  for (const status of [null, 408, 503]) {
    const { fetchImpl, requests } = ledger();
    const { notion, patches } = schedule();
    let sends = 0;
    const sendNtfy = createNtfyClient('isolated-topic', 'synthetic-token', {
      classifyDelivery: true, fetchImpl: async () => {
        sends++;
        if (!status) throw new Error('isolated timeout');
        return new Response(null, { status });
      },
    });
    const handle = job => checkConflicts(job, { notion, pause: fakePause, sendNtfy });
    await assert.rejects(runNotionWebhookJob(KIND, handle, options({ fetchImpl })), /수업 상태는 반영됐습니다/);
    await runNotionWebhookJob(KIND, handle, options({ attempt: '2', fetchImpl }));
    assert.equal(sends, 1);
    assert.deepEqual(patches, ['first', 'second']);
    assert.deepEqual(requests.map(({ action }) => action), [
      'claim', 'plan', 'notice-start', 'notice-unknown', 'complete', 'claim',
    ]);
  }
});

test('keeps a notice pending when the start acknowledgement is lost before the provider is called', async () => {
  const { fetchImpl, requests } = ledger({ alertCount: 2 });
  let sends = 0;
  const handle = job => job.sendNotice(() => { sends++; });
  await assert.rejects(runNotionWebhookJob(KIND, handle, options({ fetchImpl: async (url, request) => {
    const result = await fetchImpl(url, request);
    if (JSON.parse(request.body).action === 'notice-start') throw new Error('isolated lost response');
    return result;
  } })), /notice-start/);
  assert.equal(sends, 0);
  await runNotionWebhookJob(KIND, handle, options({ attempt: '2', fetchImpl }));
  assert.equal(sends, 1);
  assert.deepEqual(requests.map(({ action }) => action), [
    'claim', 'notice-start', 'notice-start', 'notice-start', 'notice-rejected', 'fail',
    'claim', 'notice-start', 'notice-delivered', 'complete',
  ]);
});

test('retains a previously delivered notice and recovers an interrupted sending state without resending', async () => {
  for (const alertState of ['delivered', 'sending', 'unknown']) {
    const { fetchImpl, requests } = ledger({ alertCount: 2, alertState });
    const task = runNotionWebhookJob(KIND, async job => {
      await job.plan(1);
      await job.sendNotice(() => assert.fail('Do not repeat the notice'));
    }, options({ fetchImpl }));
    if (alertState === 'delivered') await task;
    else await assert.rejects(task, /수업 상태는 반영됐습니다/);
    assert.deepEqual(requests.map(({ action }) => action), alertState === 'sending'
      ? ['claim', 'notice-unknown', 'complete'] : ['claim', 'complete']);
  }
});

test('does not turn a completed workload into a failure on a lost completion response', async () => {
  const { fetchImpl, requests } = ledger();
  await assert.rejects(runNotionWebhookJob(KIND, () => {}, options({ fetchImpl: async (url, request) => {
    const result = await fetchImpl(url, request);
    if (JSON.parse(request.body).action === 'complete') throw new Error('isolated lost response');
    return result;
  } })), /complete/);
  assert.deepEqual(requests.map(({ action }) => action), ['claim', 'complete', 'complete', 'complete']);
});

test('runs a claimed shortage job and puts a failed check back into the queue', async () => {
  const { fetchImpl, requests } = ledger();
  await assert.rejects(runNotionWebhookJob('session-shortage-check', async () => {
    throw new Error('isolated Notion update failed');
  }, options({ job: 'session-shortage-check', fetchImpl })), /isolated Notion/);
  await runNotionWebhookJob('session-shortage-check', () => {}, options({
    job: 'session-shortage-check', attempt: '2', fetchImpl,
  }));
  assert.deepEqual(requests.map(({ action }) => action), ['claim', 'fail', 'claim', 'complete']);
});
