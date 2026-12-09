import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { NotificationDeliveryError } from './notion_utils.mjs';

const ENDPOINT = 'https://tutor-manager-proxy.hisyisnis.workers.dev/notion-webhook/jobs';
const JOBS = new Set(['conflict-check', 'session-shortage-check']);
const ALERT_STATES = new Set(['pending', 'sending', 'delivered', 'unknown']);
const ALERT_COUNT_LIMIT = 100000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readJob(expectedJob, env, readEvent) {
  if (env.GITHUB_EVENT_NAME !== 'repository_dispatch') return null;
  let payload;
  try { payload = JSON.parse(await readEvent(env.GITHUB_EVENT_PATH, 'utf8'))?.client_payload; }
  catch { throw new Error('웹훅 실행 이벤트를 확인할 수 없습니다.'); }
  if (!payload || !Object.hasOwn(payload, 'notion_job')) return null;
  const { eventId, job, ticket } = payload.notion_job ?? {};
  if (job !== expectedJob || typeof eventId !== 'string' || !UUID.test(eventId)
    || typeof ticket !== 'string' || !/^[1-9]\d{0,14}\.[0-9a-f]{64}$/.test(ticket)
    || !/^[1-9]\d{0,19}$/.test(env.GITHUB_RUN_ID ?? '') || !/^[1-9]\d{0,4}$/.test(env.GITHUB_RUN_ATTEMPT ?? '')) {
    throw new Error('웹훅 실행 정보가 올바르지 않습니다.');
  }
  return { eventId, job, ticket, runId: `${env.GITHUB_RUN_ID}:${env.GITHUB_RUN_ATTEMPT}` };
}

async function requestJob(identity, action, count, fetchImpl, pause) {
  const body = JSON.stringify({ ...identity, action, ...(count === undefined ? {} : { count }) });
  for (let attempt = 0; attempt < 3; attempt++) {
    let response;
    try {
      response = await fetchImpl(ENDPOINT, {
        method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' },
      });
    } catch { /* Keep connection diagnostics free of the job ticket. */ }

    if (response?.ok) {
      const state = await response.json().catch(() => null);
      if (state && (action === 'claim' ? typeof state.claimed === 'boolean' : state.ok === true)
        && Number.isSafeInteger(state.alertCount) && state.alertCount >= 0 && state.alertCount <= ALERT_COUNT_LIMIT
        && ALERT_STATES.has(state.alertState)) return state;
    } else {
      await response?.body?.cancel().catch(() => {});
      if (response && response.status < 500 && response.status !== 408 && response.status !== 429) break;
    }

    if (attempt < 2) await pause((attempt + 1) * 500);
  }
  throw new Error(`웹훅 작업 상태를 확인할 수 없습니다 (${action}).`);
}

/**
 * Only the job runner that acquires a Notion delivery may apply side effects.
 * Manual, scheduled, and old payload-free dispatch runs keep their original path.
 */
export async function runNotionWebhookJob(expectedJob, handle, {
  env = process.env, fetchImpl = fetch, readEvent = readFile, pause = wait, log = console.warn,
} = {}) {
  if (!JOBS.has(expectedJob)) throw new Error('지원하지 않는 웹훅 작업입니다.');
  const identity = await readJob(expectedJob, env, readEvent);
  if (!identity) return handle(null);

  let progress = await requestJob(identity, 'claim', undefined, fetchImpl, pause);
  if (!progress.claimed) return;
  const update = async (action, count) => {
    progress = await requestJob(identity, action, count, fetchImpl, pause);
  };
  let noticeUnclear = progress.alertState === 'unknown';
  const job = {
    async plan(count) {
      if (count > 0 && progress.alertCount === 0) await update('plan', count);
    },
    async sendNotice(publish) {
      if (progress.alertState === 'sending') {
        await update('notice-unknown');
        noticeUnclear = true;
      }
      if (!progress.alertCount || progress.alertState !== 'pending') return;

      try {
        await update('notice-start');
      } catch (error) {
        // The provider was never called. Restore the pending intent if the
        // Worker recorded the start but its response was lost.
        await update('notice-rejected').catch(() => {});
        throw error;
      }
      try {
        await publish(progress.alertCount);
      } catch (error) {
        if (error instanceof NotificationDeliveryError && error.result?.state === 'failed') {
          await update('notice-rejected');
          throw error;
        }
        await update('notice-unknown');
        noticeUnclear = true;
        return;
      }
      await update('notice-delivered');
    },
  };

  try { await handle(job); }
  catch (error) {
    try { await update('fail'); }
    catch { log('[notion-webhook] 실패 상태 확인 지연. 실행 임대 만료 후 복구합니다.'); }
    throw error;
  }
  // A lost completion response must not undo completed work by sending fail.
  await update('complete');
  if (noticeUnclear) throw new Error('수업 충돌 알림의 접수를 확인하지 못했습니다. 수업 상태는 반영됐습니다.');
}
