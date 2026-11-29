import { WORKER_URL } from '../config.js';
import { getToken, handleTeacherAuthExpiry } from './authUtils.js';
import { getAuthRevision, subscribeAuthChanges } from './authState.js';

// ── Notion 요청 레이트 리미터 (토큰버킷) ──────────────────────────────
// Notion API는 통합 토큰당 평균 초당 ~3회 제한이 있다. 강사앱은 화면 진입 시
// 여러 쿼리를 동시에 쏘고(DataContext 3개 병렬, queryAll 페이지네이션,
// TomorrowPrepPage의 학생 수만큼 병렬 조회 등) 버스트로 한도를 넘겨 429를 받았다.
// 모든 Notion 호출을 notionFetch에서 페이싱한다. 다른 세션과 공유하는 분당 예산도
// 있으므로 429를 받으면 Retry-After 동안 이 앱의 후속 요청까지 함께 멈춘다.
//
// 토큰버킷: 용량만큼은 즉시 통과(평소 ≤3개 화면은 지연 0), 소진되면 ~REFILL마다
// 1개씩 충전되는 속도로 페이싱. 워커측 Retry-After backoff는 다른 세션·자동알림
// 스크립트와 토큰을 공유해 생기는 충돌을 막는 사후 방어선으로 그대로 둔다.
const BUCKET_CAPACITY = 3;
const REFILL_INTERVAL_MS = 350; // ≈ 2.8 req/s — Notion 평균 3/s 한도 아래 안전마진
const INLINE_RETRY_LIMIT_MS = 5000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const MAX_ERROR_BODY_BYTES = 8192;

// 단일 요청이 이보다 오래 매달리면 중단한다. 네트워크가 끊기거나 Notion이 연결을
// 물고 놓지 않을 때 스피너가 몇 분씩 도는 것을 막는 안전망. 워커측 429 backoff가
// 최악 ~20초까지 정상적으로 걸릴 수 있으므로, 그보다 넉넉히 잡아 정상 지연을
// 오탐하지 않으면서 '무한 매달림'만 잘라낸다.
const REQUEST_TIMEOUT_MS = 25000;

let tokens = BUCKET_CAPACITY;
let lastRefill = Date.now();
let cooldownUntil = 0;
const waiters = [];
let pumpTimer = null;

function refillTokens() {
  const elapsed = Date.now() - lastRefill;
  if (elapsed >= REFILL_INTERVAL_MS) {
    const added = Math.floor(elapsed / REFILL_INTERVAL_MS);
    tokens = Math.min(BUCKET_CAPACITY, tokens + added);
    lastRefill += added * REFILL_INTERVAL_MS;
  }
}

function pump() {
  if (pumpTimer !== null) clearTimeout(pumpTimer);
  pumpTimer = null;
  refillTokens();
  const cooldownMs = cooldownUntil - Date.now();
  if (cooldownMs > 0) {
    if (waiters.length > 0) pumpTimer = setTimeout(pump, Math.min(cooldownMs, MAX_TIMER_DELAY_MS));
    return;
  }
  while (tokens >= 1 && waiters.length > 0) {
    tokens -= 1;
    waiters.shift().resolve();
  }
  if (waiters.length > 0 && pumpTimer === null) {
    const wait = Math.max(0, REFILL_INTERVAL_MS - (Date.now() - lastRefill)) + 1;
    pumpTimer = setTimeout(pump, wait);
  }
}

function applyCooldown(waitMs) {
  cooldownUntil = Math.max(cooldownUntil, Date.now() + waitMs);
  if (cooldownUntil - Date.now() > INLINE_RETRY_LIMIT_MS) {
    // 다른 요청이 제한을 연장하면 이미 대기 중인 자동 재시도도 오래 매달리지 않는다.
    for (let index = 0; index < waiters.length;) {
      if (waiters[index].automaticRetry) waiters.splice(index, 1)[0].reject(rateLimitError());
      else index += 1;
    }
  }
  // 대기 중인 요청만 타이머를 유지한다. 다음 요청도 acquireToken에서 이 시각을 확인한다.
  pump();
}

function rateLimitError() {
  const error = new Error('요청이 많아 잠시 후 다시 시도해 주세요.');
  error.status = 429;
  error.retryAfter = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
  return error;
}

async function readRateLimitData(res) {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const decoder = new globalThis.TextDecoder();
  let bytes = 0, text = '', timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    reader.cancel().catch(() => {});
  }, INLINE_RETRY_LIMIT_MS);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_ERROR_BODY_BYTES) {
        reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    if (timedOut) return null;
    const data = JSON.parse(text + decoder.decode());
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

/** 토큰 1개를 확보할 때까지 대기 (FIFO). 토큰이 있으면 즉시 resolve. */
function acquireToken(automaticRetry = false) {
  return new Promise((resolve, reject) => {
    if (automaticRetry && cooldownUntil - Date.now() > INLINE_RETRY_LIMIT_MS) {
      reject(rateLimitError());
      return;
    }
    waiters.push({ resolve, reject, automaticRetry });
    pump();
  });
}
// ──────────────────────────────────────────────────────────────────

// 진행 중인 동일 읽기만 함께 기다린다. 완료 응답을 보관하지 않으므로 다음 조회는
// 항상 서버로 가며, 쓰기 시작·완료나 인증 변경을 넘어서 이전 요청을 재사용하지 않는다.
const pendingReads = new Map();
let readGeneration = 0;
const captureNotionAuth = () => ({ bearer: getToken(), revision: getAuthRevision() });

function invalidatePendingReads() {
  readGeneration += 1;
  pendingReads.clear();
}
subscribeAuthChanges(invalidatePendingReads);

function sharePendingRead(key, fetcher) {
  if (pendingReads.has(key)) return pendingReads.get(key);
  const pending = fetcher().finally(() => {
    if (pendingReads.get(key) === pending) pendingReads.delete(key);
  });
  pendingReads.set(key, pending);
  return pending;
}

function assertCurrentAuth({ bearer, revision }) {
  if (revision !== getAuthRevision() || bearer !== getToken()) {
    const error = new Error('인증 상태가 바뀌었습니다. 다시 로그인해 주세요.');
    error.status = 401;
    throw error;
  }
}

function notionFetch(method, path, body, auth = captureNotionAuth(), generation = readGeneration) {
  const bodyText = body ? JSON.stringify(body) : undefined;
  const readOnly = method === 'GET' || (method === 'POST' && /\/query(?:\?|$)/.test(path));
  if (readOnly) {
    const key = JSON.stringify([auth.revision, auth.bearer, generation, method, path, bodyText]);
    return sharePendingRead(key, () => performNotionFetch(method, path, bodyText, 0, auth, true));
  }
  invalidatePendingReads();
  return performNotionFetch(method, path, bodyText, 0, auth, false).finally(invalidatePendingReads);
}

async function performNotionFetch(method, path, bodyText, attempt, auth, readOnly) {
  const { bearer, revision } = auth;
  try {
    await acquireToken(attempt > 0);
  } catch (error) {
    assertCurrentAuth(auth);
    throw error;
  }
  assertCurrentAuth({ bearer, revision });

  // 타임아웃: 요청이 REQUEST_TIMEOUT_MS를 넘기면 abort. 쓰기(POST/PATCH)는 서버에
  // 이미 도달했을 수 있어 자동 재시도하지 않고 명확한 오류로 던진다(이중 쓰기 방지).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${WORKER_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: bodyText,
      signal: controller.signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') {
      throw new Error('요청 시간이 초과됐어요. 네트워크를 확인하고 잠시 후 다시 시도해주세요.');
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
  // Retry-After는 분당 예산 초기화까지 5초보다 길 수 있다. 전체 값을 큐에 반영하고
  // 짧은 읽기만 최대 2회 재시도한다. 쓰기와 긴 대기는 즉시 오류로 안내한다.
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('Retry-After'));
    const waitMs = Math.ceil((Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 2 ** attempt) * 1000);
    applyCooldown(waitMs);
    assertCurrentAuth(auth);
    // 오류 메타데이터만 한 번, 최대 8KB 읽는다. 제한된 연결은 기다려도 복구되지 않는다.
    const data = await readRateLimitData(res);
    assertCurrentAuth(auth);
    if (data?.retryable === false || data?.additional_data?.rate_limit_reason === 'public_api_request_blocked') {
      const error = new Error('Notion API 접근이 제한되었어요. 관리자에게 문의해 주세요.');
      error.status = 429;
      error.retryable = false;
      throw error;
    }
    const cooldownMs = cooldownUntil - Date.now();
    if (data && readOnly && attempt < 2 && cooldownMs <= INLINE_RETRY_LIMIT_MS) {
      return performNotionFetch(method, path, bodyText, attempt + 1, auth, readOnly);
    }
    throw rateLimitError();
  }
  assertCurrentAuth(auth);

  if (res.status === 401) {
    handleTeacherAuthExpiry(bearer);
    const error = new Error('인증이 만료되었습니다. 다시 로그인해 주세요.');
    error.status = 401;
    throw error;
  }

  const data = await res.json().catch(() => ({}));
  assertCurrentAuth(auth);

  if (!res.ok) {
    const message = data?.message || data?.error || `HTTP ${res.status}`;
    const error = new Error(`Notion API 오류: ${message}`);
    error.status = res.status;
    throw error;
  }

  return data;
}

/** 페이지네이션을 자동 처리해 전체 결과 수집 */
export function queryAll(databaseId, filter, sorts, options) {
  const auth = captureNotionAuth();
  const generation = readGeneration;
  let path = `/v1/databases/${databaseId}/query`;
  if (options?.filterProperties?.length) {
    const params = new URLSearchParams();
    for (const propertyId of options.filterProperties) {
      // Notion이 돌려주는 속성 ID는 이미 percent-encoded일 수 있다.
      params.append('filter_properties', decodeURIComponent(propertyId));
    }
    path += `?${params}`;
  }
  const key = JSON.stringify([auth.revision, auth.bearer, generation, 'queryAll', path, filter, sorts]);
  return sharePendingRead(key, () => queryAllPages(path, filter, sorts, auth, generation));
}

async function queryAllPages(path, filter, sorts, auth, generation) {
  const results = [];
  let cursor;

  do {
    const body = { page_size: 100 };
    if (filter) body.filter = filter;
    if (sorts) body.sorts = sorts;
    if (cursor) body.start_cursor = cursor;

    const data = await notionFetch('POST', path, body, auth, generation);
    results.push(...data.results);
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor);

  return results;
}

/** 단일 페이지 조회 (UI 목록 표시용, page_size 기본 30) */
export async function queryPage(databaseId, filter, sorts, cursor, pageSize = 30) {
  const body = { page_size: pageSize };
  if (filter) body.filter = filter;
  if (sorts) body.sorts = sorts;
  if (cursor) body.start_cursor = cursor;

  return notionFetch('POST', `/v1/databases/${databaseId}/query`, body);
}

export async function getPage(pageId) {
  return notionFetch('GET', `/v1/pages/${pageId}`);
}

/** Read-only schema inspection for features that require prepared ledger formulas. */
export async function getDatabase(databaseId) {
  return notionFetch('GET', `/v1/databases/${databaseId}`);
}

export async function createPage(databaseId, properties) {
  return notionFetch('POST', '/v1/pages', {
    parent: { database_id: databaseId },
    properties,
  });
}

export async function updatePage(pageId, properties) {
  return notionFetch('PATCH', `/v1/pages/${pageId}`, { properties });
}

export async function deletePage(pageId) {
  return notionFetch('PATCH', `/v1/pages/${pageId}`, { archived: true });
}
