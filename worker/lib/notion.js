// Notion API 호출 헬퍼 — 일시적 실패를 흡수하고, 끝내 실패하면 원인을 그대로 드러낸다.

// 재시도 간격. 총 3회 시도, 최악의 경우 1.1초만 더 기다린다.
// 학생이 화면 앞에서 대기하는 요청이라 더 길게 끌지 않는다.
export const NOTION_BACKOFF_MS = [300, 800];

// 공지·예약의 실패를 정상 데이터로 처리하지 않도록 원문 없이 구분한다.
export class NotionResponseError extends Error {
  constructor(status) {
    super('요청을 완료하지 못했습니다. 잠시 후 다시 시도해주세요.');
    this.name = 'NotionResponseError';
    this.status = status;
  }
}

// 긴 제한은 이 요청 안에서 기다리지 않고 호출자에게 정확한 대기시간을 전달한다.
// Retry-After를 짧게 잘라 재전송하면 연결의 분당 예산을 다시 소모한다.
export class NotionRateLimitError extends NotionResponseError {
  constructor(retryAfter, reason = '') {
    super(429);
    this.name = 'NotionRateLimitError';
    this.retryAfter = retryAfter;
    this.retryable = reason !== 'public_api_request_blocked';
    this.message = this.retryable ? '조회 요청이 잠시 많아졌어요. 잠시 후 다시 시도해주세요.' : 'Notion 연결 접근이 제한되었습니다. 연결 상태를 확인해주세요.';
  }
}

export function notionRetryAfterSeconds(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null;
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : null;
}

export async function readNotionRateLimitInfo(response) {
  const headerSeconds = notionRetryAfterSeconds(response.headers.get('Retry-After'));
  const reader = response.body?.getReader();
  const chunks = []; let size = 0, data;
  try {
    if (reader) for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > 8192) { void reader.cancel().catch(() => {}); break; }
      chunks.push(part.value);
    }
    if (size <= 8192) {
      const bytes = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      data = JSON.parse(new TextDecoder().decode(bytes));
    }
  } catch { /* A valid response header remains usable without an error body. */ }
  finally { reader?.releaseLock(); }
  return { seconds: headerSeconds ?? notionRetryAfterSeconds(data?.additional_data?.retry_after), reason: data?.additional_data?.rate_limit_reason || '' };
}

/**
 * Notion API fetch 헬퍼 팩토리 — 토큰을 한 번만 바인딩
 * 반환된 함수: (method, path, body?) → Promise<JSON>
 *
 * 재시도·상태 코드 확인이 필요한 이유 (2026-08-06 장애):
 * api.notion.com은 Cloudflare 뒤에 있어 오리진이 흔들리면 JSON이 아니라 평문
 * 에러 페이지("error code: 525")를 반환한다. 이전 구현은 상태 코드를 보지 않고
 * 곧바로 r.json()을 호출했고, 그 결과 08:56~08:59 3분간
 *   ① 잠시 뒤 다시 시도했으면 성공했을 학생 요청이 그대로 500으로 실패했고
 *   ② 에러가 "SyntaxError: Unexpected token 'e'"로 둔갑해 알림만 보고는
 *      원인이 Notion 장애라는 걸 알 수 없었다.
 * 이제 일시적 실패는 흡수하고, 끝내 실패하면 실제 상태 코드를 담아 던진다.
 *
 * @param {string} notionToken
 * @param {{ backoffMs?: number[], strict?: boolean, beforeRequest?: Function, maxRetryWaitMs?: number }} [opts] 짧은 재시도만 인라인 대기하고 긴 429는 호출자에게 전달한다.
 */
export function makeNotion(notionToken, { backoffMs = NOTION_BACKOFF_MS, strict = false, beforeRequest, maxRetryWaitMs = 5000 } = {}) {
  return async (method, path, body) => {
    for (let attempt = 0; ; attempt++) {
      const isLastAttempt = attempt >= backoffMs.length;
      let res;
      // Recheck authorization after backoff; a revoked write cannot be retried.
      await beforeRequest?.();
      try {
        res = await fetch(`https://api.notion.com/v1${path}`, {
          method,
          redirect: 'manual',
          headers: {
            Authorization: `Bearer ${notionToken}`,
            'Notion-Version': '2022-06-28',
            'Content-Type': 'application/json',
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (e) {
        // 네트워크 계층 실패(연결 끊김·타임아웃) — 응답 자체가 없어 아래 상태 코드
        // 분기를 탈 수 없으므로 여기서 따로 재시도한다.
        if (isLastAttempt) {
          if (strict) throw new NotionResponseError(0);
          throw new Error(
            `Notion 연결 실패 (${method} ${path}, ${attempt + 1}회 시도): ${e.message}`
          );
        }
        await new Promise(r => setTimeout(r, backoffMs[attempt]));
        continue;
      }

      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => {});
        throw new NotionResponseError(502);
      }

      if (res.status === 429) {
        const info = await readNotionRateLimitInfo(res);
        const waitMs = info.seconds === null ? backoffMs[attempt] ?? 1000 : info.seconds * 1000;
        const error = new NotionRateLimitError(info.seconds ?? Math.max(1, Math.ceil(waitMs / 1000)), info.reason);
        if (isLastAttempt || !error.retryable || waitMs > maxRetryWaitMs) throw error;
        await new Promise(resolve => setTimeout(resolve, waitMs));
        continue;
      }

      // 기존 5xx·연결 오류 정책은 유지한다.
      if (res.status >= 500) {
        if (!isLastAttempt) {
          await new Promise(r => setTimeout(r, backoffMs[attempt]));
          continue;
        }
        if (strict) throw new NotionResponseError(res.status);
        const text = await res.text().catch(() => '');
        throw new Error(
          `Notion ${res.status} (${method} ${path}, ${attempt + 1}회 시도): ${text.slice(0, 200).trim()}`
        );
      }

      // 기본 호출부는 4xx JSON 형태에 의존한다. 공지·예약만 엄격 모드를 사용한다.
      if (strict && !res.ok) throw new NotionResponseError(res.status);
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        if (strict) throw new NotionResponseError(res.status);
        throw new Error(
          `Notion ${res.status} 응답이 JSON이 아님 (${method} ${path}): ${text.slice(0, 200).trim()}`
        );
      }
      if (strict && data?.object === 'error') throw new NotionResponseError(res.status);
      return data;
    }
  };
}
