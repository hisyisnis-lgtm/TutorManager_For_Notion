const LOCAL_JOBS = new Set(['class-title', 'student-titles']);
const REMOTE_JOBS = new Set(['session-shortage-check', 'conflict-check']);
const ALERT_ACTIONS = new Set(['plan', 'notice-start', 'notice-delivered', 'notice-rejected', 'notice-unknown']);
const BASE_ACTIONS = new Set(['claim', 'complete', 'fail']);
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const TICKET = /^([1-9]\d{0,14})\.([a-f0-9]{64})$/;
const RUN_ID = /^[1-9]\d{0,19}:[1-9]\d{0,4}$/;
const SIGNING_DOMAIN = 'tutor-notion-webhook-job/v1';
const REMOTE_LEASE_SECONDS = 45 * 60;
const MAX_CALLBACK_BYTES = 2048;
const MAX_ALERT_COUNT = 100000;
const encoder = new TextEncoder();

const seconds = () => Math.floor(Date.now() / 1000);
const isUuid = (value) => typeof value === 'string' && UUID.test(value);
const delay = (attempt, base) => Math.min(3600, base * 2 ** Math.min(Math.max(0, attempt - 1), 4));
const hmacKey = (secret, usage) =>
  crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
const ticketMessage = (eventId, job, generation) =>
  encoder.encode(`${SIGNING_DOMAIN}\n${eventId}\n${job}\n${generation}`);

async function signJobTicket(secret, row) {
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'),
    ticketMessage(row.event_id, row.job, row.generation));
  const hex = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('');
  return `${row.generation}.${hex}`;
}

async function isValidJobTicket(secret, eventId, job, generation, hex) {
  if (!secret) return false;
  const bytes = Uint8Array.from(hex.match(/../g), pair => Number.parseInt(pair, 16));
  return crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), bytes,
    ticketMessage(eventId, job, generation));
}

// One transaction stores all tasks before Notion is acknowledged. Completed
// event keys are kept to suppress redelivery, while the page ID is cleared.
export async function enqueueNotionJobs(env, { eventId, tasks }) {
  if (!isUuid(eventId) || !Array.isArray(tasks) || tasks.length > 4) throw new Error('invalid_notion_job');
  if (!tasks.length) return 0;
  const db = env.GAME_DB;
  const at = seconds();
  const statements = tasks.map(({ job, pageId }) => {
    if (LOCAL_JOBS.has(job) ? !isUuid(pageId) : !REMOTE_JOBS.has(job) || pageId != null) {
      throw new Error('invalid_notion_job');
    }
    return db.prepare(`INSERT INTO notion_webhook_jobs (event_id, job, page_id, due_at)
      VALUES (?1, ?2, ?3, ?4) ON CONFLICT(event_id, job) DO NOTHING`)
      .bind(eventId.toLowerCase(), job, pageId?.toLowerCase() ?? null, at);
  });
  const results = await db.batch(statements);
  if (results.some(result => !result.success)) throw new Error('notion_job_enqueue_failed');
  return results.reduce((count, result) => count + result.meta.changes, 0);
}

function reserve(db, candidate) {
  const now = seconds();
  const isRemote = REMOTE_JOBS.has(candidate.job);
  // A remote reservation waits for GitHub to start. A runner that claims it
  // gets a separate lease exceeding the workflow's execution timeout.
  const lease = isRemote ? delay(candidate.attempts + 1, 600)
    : candidate.job === 'student-titles' ? 16 * 60 : 2 * 60;
  return db.prepare(`UPDATE notion_webhook_jobs SET
      state=?4, due_at=?5, generation=generation+1, attempts=attempts+1, run_id=NULL,
      alert_state=CASE WHEN alert_state='sending' THEN 'unknown' ELSE alert_state END
    WHERE event_id=?1 AND job=?2 AND generation=?3 AND state<>'done' AND due_at<=?6
    RETURNING *`)
    .bind(candidate.event_id, candidate.job, candidate.generation,
      isRemote ? 'dispatching' : 'running', now + lease, now).first();
}

async function runJob(env, candidate, { handlers, dispatch }) {
  const db = env.GAME_DB;
  const row = await reserve(db, candidate);
  if (!row) return 'skipped';
  const isRemote = REMOTE_JOBS.has(row.job);
  try {
    if (isRemote) {
      if (!env.NOTION_WEBHOOK_SECRET) throw new Error('notion_job_signing_unavailable');
      const ticket = await signJobTicket(env.NOTION_WEBHOOK_SECRET, row);
      const response = await dispatch(row.job, { notion_job: { eventId: row.event_id, job: row.job, ticket } });
      if (!response?.ok) throw new Error('notion_job_dispatch_unconfirmed');
      return 'dispatched';
    }
    await handlers[row.job](row.page_id);
  } catch {
    // Keep the remote ticket claimable until the next generation. The request
    // may have reached GitHub despite an error reaching the Worker.
    const result = await db.prepare(`UPDATE notion_webhook_jobs SET state=?4, due_at=?5
      WHERE event_id=?1 AND job=?2 AND generation=?3 AND state=?6`)
      .bind(row.event_id, row.job, row.generation, isRemote ? 'dispatching' : 'pending',
        seconds() + delay(row.attempts, 300), isRemote ? 'dispatching' : 'running').run();
    if (!result.success) throw new Error('notion_job_retry_update_failed');
    return result.meta.changes ? 'failed' : 'skipped';
  }
  const result = await db.prepare(`UPDATE notion_webhook_jobs SET state='done', due_at=0, page_id=NULL
    WHERE event_id=?1 AND job=?2 AND generation=?3 AND state='running'`)
    .bind(row.event_id, row.job, row.generation).run();
  if (!result.success) throw new Error('notion_job_completion_update_failed');
  return result.meta.changes ? 'processed' : 'skipped';
}

export async function runNotionJobs(env, { handlers, dispatch, inlineEventId } = {}) {
  const db = env.GAME_DB;
  const now = seconds();
  const ready = inlineEventId
    ? await db.prepare(`SELECT event_id,job,attempts,generation FROM notion_webhook_jobs
      WHERE event_id=?1 AND state<>'done' AND due_at<=?2 AND job<>'student-titles'`)
      .bind(inlineEventId.toLowerCase(), now).all()
    : await db.prepare(`SELECT event_id,job,attempts,generation FROM notion_webhook_jobs
      WHERE state<>'done' AND due_at<=?1 ORDER BY due_at,event_id,job LIMIT 12`).bind(now).all();
  if (!ready.success) throw new Error('notion_job_read_failed');
  const summary = { scanned: ready.results.length, processed: 0, dispatched: 0, failed: 0, skipped: 0, attention: 0 };
  const run = async (row) => { summary[await runJob(env, row, { handlers, dispatch })]++; };
  if (inlineEventId) await Promise.all(ready.results.map(run));
  else {
    for (const row of ready.results) await run(row);
    const attention = await db.prepare(`SELECT COUNT(*) AS count FROM notion_webhook_jobs
      WHERE alert_state='unknown' OR (state<>'done' AND attempts>=8)`).first();
    summary.attention = Number(attention?.count ?? 0);
  }
  return summary;
}

function answer(status, body) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readCallback(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) return null;
  if (!request.body || Number(request.headers.get('Content-Length')) > MAX_CALLBACK_BYTES) return null;
  const reader = request.body.getReader();
  let bytes = 0, raw = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(raw + decoder.decode());
      bytes += value.byteLength;
      if (bytes > MAX_CALLBACK_BYTES) return null;
      raw += decoder.decode(value, { stream: true });
    }
  } catch { return null; }
  finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function callbackInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['job', 'eventId', 'ticket', 'runId', 'action', 'count'].includes(key))) return null;
  const { job, eventId, ticket, runId, action, count } = input;
  if (!REMOTE_JOBS.has(job) || !isUuid(eventId)
    || typeof runId !== 'string' || !RUN_ID.test(runId)
    || !(BASE_ACTIONS.has(action) || (job === 'conflict-check' && ALERT_ACTIONS.has(action)))) return null;
  if (action === 'plan' ? (!Number.isInteger(count) || count < 0 || count > MAX_ALERT_COUNT) : Object.hasOwn(input, 'count')) return null;
  const parts = typeof ticket === 'string' && ticket.match(TICKET);
  return parts ? { job, eventId: eventId.toLowerCase(), runId, action, count, generation: Number(parts[1]), mac: parts[2] } : null;
}

function alertResult(row) {
  return { alertCount: row?.alert_count ?? 0, alertState: row?.alert_state ?? 'pending' };
}

async function claimRemoteJob(db, args, now) {
  const { eventId, job, generation, runId } = args;
  const row = await db.prepare(`UPDATE notion_webhook_jobs SET
      state='running', run_id=?4, due_at=CASE WHEN state='dispatching' THEN ?6 ELSE due_at END
    WHERE event_id=?1 AND job=?2 AND generation=?3
      AND (state='dispatching' OR (state='running' AND run_id=?4 AND due_at>?5))
    RETURNING alert_count,alert_state`)
    .bind(eventId, job, generation, runId, now, now + REMOTE_LEASE_SECONDS).first();
  return answer(200, { claimed: !!row, ...alertResult(row) });
}

const ALERT_UPDATES = {
  'notice-start': { value: 'sending', previous: 'pending' },
  'notice-delivered': { value: 'delivered', previous: 'sending' },
  'notice-rejected': { value: 'pending', previous: 'sending' },
  'notice-unknown': { value: 'unknown', previous: 'sending' },
};

async function updateRemoteJob(db, args, now) {
  const { eventId, job, generation, runId, action, count } = args;
  const values = [eventId, job, generation, runId, now];
  let change, condition = '', acknowledgedState;
  if (action === 'complete') {
    change = "state='done', due_at=0";
    condition = " AND (COALESCE(alert_count,0)=0 OR alert_state IN ('delivered','unknown'))";
    acknowledgedState = 'done';
  } else if (action === 'fail') {
    const row = await db.prepare(`SELECT attempts FROM notion_webhook_jobs
      WHERE event_id=?1 AND job=?2 AND generation=?3 AND run_id=?4`).bind(eventId, job, generation, runId).first();
    if (!row) return null;
    change = "state='pending', due_at=?6, alert_state=CASE WHEN alert_state='sending' THEN 'unknown' ELSE alert_state END";
    values.push(now + delay(row.attempts, 300));
    acknowledgedState = 'pending';
  } else if (action === 'plan') {
    change = 'alert_count=COALESCE(alert_count,?6)';
    values.push(count);
  } else {
    const { value, previous } = ALERT_UPDATES[action];
    change = 'alert_state=?6';
    condition = ' AND alert_count>0 AND alert_state IN (?6,?7)';
    values.push(value, previous);
  }
  const updated = await db.prepare(`UPDATE notion_webhook_jobs SET ${change}
    WHERE event_id=?1 AND job=?2 AND generation=?3 AND run_id=?4 AND state='running' AND due_at>?5${condition}
    RETURNING alert_count,alert_state`).bind(...values).first();
  if (updated || !acknowledgedState) return updated;
  // The runner can safely repeat a terminal callback when its response was lost.
  return db.prepare(`SELECT alert_count,alert_state FROM notion_webhook_jobs
    WHERE event_id=?1 AND job=?2 AND generation=?3 AND run_id=?4 AND state=?5`)
    .bind(eventId, job, generation, runId, acknowledgedState).first();
}

export async function handleNotionJobCallback(request, env) {
  if (request.method !== 'POST') return answer(405, { error: '허용되지 않은 요청입니다.' });
  const args = callbackInput(await readCallback(request));
  if (!args) return answer(400, { error: '잘못된 작업 요청입니다.' });
  try {
    if (!await isValidJobTicket(env.NOTION_WEBHOOK_SECRET, args.eventId, args.job, args.generation, args.mac)) {
      return answer(401, { error: '작업 인증을 확인할 수 없습니다.' });
    }
    const now = seconds();
    if (args.action === 'claim') return await claimRemoteJob(env.GAME_DB, args, now);
    const row = await updateRemoteJob(env.GAME_DB, args, now);
    return row ? answer(200, { ok: true, ...alertResult(row) }) : answer(409, { error: '작업 상태가 변경되었습니다.' });
  } catch {
    return answer(503, { error: '작업 상태를 확인할 수 없습니다.' });
  }
}
