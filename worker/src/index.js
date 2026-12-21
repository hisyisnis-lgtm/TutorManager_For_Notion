// 순수 함수는 lib/로 분리되어 단위 테스트 대상.
// 새 순수 함수 추가 시 lib/ 안에 두고 여기서 import.
import { stripEmoji, normalizeId, normalizePhone } from '../lib/string.js';
import { dashboardAccess } from '../lib/gameDashboardAccess.js';
import { makeNotion, NotionResponseError, NotionRateLimitError, notionRetryAfterSeconds, readNotionRateLimitInfo } from '../lib/notion.js';
import { enqueueNotionJobs, handleNotionJobCallback, runNotionJobs } from '../lib/notionWebhookJobs.js';
import { runLessonLogAutomation, handleLessonLogRequest } from '../lib/lessonLogs.js';
import { collectBusinessEvent, queryBusinessAnalytics, queryRows } from '../lib/businessAnalytics.js';
import { queryToneAnalytics } from '../lib/toneAnalytics.js';
import { queryDashboardMembers, queryToneAnalyticsDetails } from '../lib/toneAnalyticsDetails.js';
import { isToneEngagementOrigin, pruneToneEngagement, recordToneEngagement, ToneEngagementValidationError } from '../lib/toneEngagement.js';
import { queryOperationalAnalytics } from '../lib/operationalAnalytics.js';
import { isSafeExternalUrl, maskToken, reviewPreviewUrl, sanitizePath } from '../lib/security.js';
import { validateFileUpload, validateFileContent, isNotionUploadUrl, resolveFileMime, dedupeFileNames, MAX_HOMEWORK_FILES, HomeworkFileLimitError, readHomeworkFileSizes, validateHomeworkFileTotals, validateHomeworkPropertyFiles } from '../lib/upload.js';
import { boundedRequest, isReviewPhotoSubmission, RequestTooLarge, secureResponse } from '../lib/httpSecurity.js';
import { authorizeNotionRequest, pageInDatabase } from '../lib/notionScope.js';
import { handleConsentTerms } from '../lib/consentTerms.js';
import { handlePandaRoutes } from '../lib/pandaRoutes.js';
import { handleReviewRoutes, isGuestReviewPath } from '../lib/reviews.js';
import { cleanupReviewPhotos } from '../lib/reviewPhotoCleanup.js';
import { handleSiteAuthRoutes, siteOrigin, checkSiteOrigin, cleanupSiteAuthState } from '../lib/siteAuth.js';
import { handleSiteMemberAvatarRoutes, SITE_MEMBER_AVATAR_PATH, SITE_STUDENT_AVATAR_PATH } from '../lib/siteMemberAvatar.js';
import { handleTeacherStudentAvatarRoutes } from '../lib/teacherStudentAvatar.js';
import { studentHomeworkNotification } from '../lib/studentAppNotifications.js';
import { handleSiteCommerceRoutes } from '../lib/siteCommerce.js';
import { handleSiteShopRoutes } from '../lib/siteShop.js';
import { handleSiteNicepayReviewRoutes } from '../lib/siteNicepayReview.js';
import { handleSiteAdminAuthRoutes, authorizeSiteAdminRequest, cleanupSiteAdminAuthState } from '../lib/siteAdminAuth.js';
import { handleSiteAdminContentRoutes } from '../lib/siteAdminContent.js';
import { handleSiteAdminReviewRoutes } from '../lib/siteAdminReviews.js';
import { handleSiteAdminOverviewRoutes } from '../lib/siteAdminOverview.js';
import { handleSiteContactRoutes } from '../lib/siteContact.js';
import { handleContactRequest } from '../lib/contact.js';
import { handleSiteHealthRoutes } from '../lib/siteHealth.js';
import { runSiteRecoveryJobs } from '../lib/siteRecoveryJobs.js';
import { handleSitePublicReviewRoutes } from '../lib/sitePublicReviews.js';
import { handleSiteStudentAppRoutes, revalidateSiteStudentAppAccess } from '../lib/siteStudentApp.js';
import { cleanupStudentGuestAuthState } from '../lib/siteStudentGuestAuth.js';
import { handleStudentTransferAuthorize, registerStudentBearerProof, studentCredentialIdentity, studentCredentialIdentityMatches,
  studentProofFacts, STUDENT_TRANSFER_AUTHORIZE_PATH } from '../lib/studentSessionTransfer.js';
import { handleSiteStudentMemberRoutes } from '../lib/siteStudentMembers.js';
import { handleSiteMemberLifecycleRoutes, runSiteMemberMaintenance } from '../lib/siteMemberLifecycle.js';
import { requireStudentAppAccess, StudentAppAccessError, normalizeStudentAppId } from '../lib/studentAppAccess.js';
import { handleSiteMemberReviewRoutes } from '../lib/siteMemberReviews.js';
import { studentHomeworkPage } from '../lib/homeworkPrivacy.js';
import { buildStudentLedger, queryStudentTimePages, studentSessionTotals } from '../lib/studentLedger.js';
import { teacherNotifications } from '../lib/notifications.js';
import { handleCalendarHolidays, HOLIDAY_DAILY_CRON, syncDailyCalendarHolidays } from '../lib/calendarHolidays.js';
import { parseSolapiResult, readDeliveryJson } from '../lib/notificationDelivery.js';
import { queueNotificationRecord, ingestNotificationFollowup, handleNotificationFollowups } from '../lib/notificationFollowups.js';
import {
  BlockedDateSchema,
  ConsultSchema,
  HomeworkSubmitSchema,
  StudentTokenSchema,
  NotionPageIdSchema,
  MyClassesQuerySchema,
  GameEventSchema,
  IncomingGameDataSchema,
  GameNicknameSchema,
  StudentAuthRequestSchema,
  StudentAuthVerifySchema,
  NoticeSchema,
} from '../lib/schemas.js';
import { validateBody, validateParams, validatePathToken } from '../lib/validation.js';
import {
  SOCIAL_PROVIDERS, isSocialProvider, buildAuthorizeUrl, callbackUrl,
  decodeJwtPayload, extractGoogleIdentity, extractKakaoIdentity,
  isAllowedRedirect, redirectPrefixes, appendCodeFragment,
  signAuthState, verifyAuthState, isPkceChallenge, isLoginTransaction, pkceChallenge, oauthNamespace,
} from '../lib/oauth.js';
import { signTypedToken, verifyTypedToken } from '../lib/auth.js';
import { createTeacherSession, verifyTeacherSession, revokeTeacherSession, cleanupTeacherSessions } from '../lib/teacherSessions.js';
import { parseStaffLogin, staffMfaRequired, staffMfaRequiredResponse, staffMfaResponse, staffPasswordMatches, startStaffMfa, verifyStaffMfa } from '../lib/staffMfa.js';
import { ClientErrorSchema, summarizeClientError, summarizeWorkerError } from '../lib/clientErrorRedaction.js';
import { rateLimitCheck, putChallenge, consumeChallenge, cleanupSecurityState, SecurityStoreUnavailable } from '../lib/securityStore.js';
import { createGameSession, gameSession, revokeGameSession, issueGameDeletionProof, consumeGameDeletionProof } from '../lib/gameSessions.js';
import { findOrCreateGameUser, findExistingGameUser, getGameUserById, updateGameData, deleteGameUser } from '../lib/gameDb.js';
import { findOrCreateFinderUser, getFinderUserById, handleFinderMe } from '../lib/finderDb.js';
import { assembleByDay, renderDashboard } from '../lib/gameDashboard.js';

const CLASS_DB_ID = '314838fa-f2a6-81bc-8b67-d9e1c8fb7ecb';
const STUDENT_DB_ID = '314838fa-f2a6-8143-a6c7-e59c50f3bbdb';
const PAYMENT_DB_ID = '314838fa-f2a6-8154-935b-edd3d2fbea83';
const HOMEWORK_DB_ID = '5ce7d5ef-7b80-4795-843f-325f4ca868e2';

// ===== 예약 시스템 DB =====
const BLOCKED_DATES_DB_ID = '31e838fa-f2a6-81d3-b034-c47a4f0e5f3e';

// ===== 무료상담 신청 DB =====
const CONSULT_DB_ID = '324838fa-f2a6-815d-99a7-ff165e8f78aa';

// ===== 공지 DB (2026-08-25) — 학생앱 공지 탭. 전체 학생 공통(학생 relation 없음) =====
const NOTICE_DB_ID = 'f93b423b-8ab0-493b-bdf3-78fde6ec430f';

// ===== 게임 계정(독립실행·소셜 로그인 회원) =====
// 저장소는 Cloudflare D1(env.GAME_DB, 테이블 game_users)로 이전(2026-07-06). 노션 GAME_USERS 은퇴.
// 코드는 worker/lib/gameDb.js. rich_text 2000자 트림 한계 제거.

// ※ 성조 게임 단어는 더 이상 Notion DB가 아니라 03_data/tone-words/tone-words.csv → PWA 번들로 관리(2026-06-10).
//   워커는 단어 풀을 다루지 않는다(TONE_WORDS_DB_ID·난이도 매핑·tone-words 라우트 제거).

const DAY_KR = ['일', '월', '화', '수', '목', '금', '토'];

/**
 * Notion DB query 페이지네이션 헬퍼 — has_more 처리하여 모든 결과 반환.
 * 100건 초과 시 데이터 누락을 막는다 (학생당 수업·숙제가 100개를 넘는 경우 대비).
 *
 * @param {Function} n         makeNotion()이 반환한 fetch 함수
 * @param {string}   dbId      대상 DB ID
 * @param {object}   [body]    Notion query body (filter, sorts 등). page_size는 무시됨.
 * @returns {Promise<Array>}   results 배열 전체
 */
async function queryAllNotion(n, dbId, body = {}) {
  const results = [];
  let cursor;
  do {
    const reqBody = { ...body, page_size: 100 };
    if (cursor) reqBody.start_cursor = cursor;
    const data = await n('POST', `/databases/${dbId}/query`, reqBody);
    if (Array.isArray(data.results)) results.push(...data.results);
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return results;
}

/**
 * 에러 응답 헬퍼 — 모든 에러 응답의 단일 생성 지점
 * { error: message } JSON + Content-Type + CORS 헤더를 항상 일관되게 포함
 */
function errRes(corsHeaders, status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/**
 * JWT 인증 미들웨어 — 유효하지 않으면 401 Response 반환, 통과 시 null 반환
 * handleBookingRoutes / handleHomeworkRoutes 양쪽에서 공통 사용
 */
async function requireJwt(request, env, corsHeaders) {
  const authHeader = request.headers.get('Authorization') || '';
  const jwtToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!jwtToken) return errRes(corsHeaders, 401, 'Unauthorized');
  try {
    if (!(await verifyToken(jwtToken, env))) return errRes(corsHeaders, 401, 'Unauthorized');
  } catch (error) {
    if (error instanceof SecurityStoreUnavailable) return errRes(corsHeaders, 503, '인증 상태를 확인하지 못했어요. 잠시 후 다시 시도해주세요.');
    throw error;
  }
  return null;
}

function classTitleText(property) {
  return (property?.title ?? []).map(part => part.plain_text ?? part.text?.content ?? '').join('');
}

async function updateClassTitle(page, notionFetch, studentNames) {
  const studentRelation = page.properties?.['학생']?.relation ?? [];
  if (studentRelation.length === 0) return false;

  const names = [];
  for (const { id } of studentRelation) {
    if (!studentNames.has(id)) {
      const student = await notionFetch('GET', `/pages/${id}`);
      studentNames.set(id, stripEmoji(classTitleText(student.properties?.['이름']) || '?'));
    }
    names.push(studentNames.get(id));
  }

  const newTitle = names.join(', ');
  // A Notion write emits a new event. A same-value write here would repeat that cycle.
  if (newTitle === classTitleText(page.properties?.['제목'])) return false;
  await notionFetch('PATCH', `/pages/${page.id}`, {
    properties: { 제목: { title: [{ text: { content: newTitle } }] } },
  });
  return true;
}

async function syncClassTitle(pageId, notionToken) {
  if (!notionToken) throw new Error('Notion connection unavailable');
  const notionFetch = makeNotion(notionToken, { strict: true });
  const page = await notionFetch('GET', `/pages/${pageId}`);
  if (await updateClassTitle(page, notionFetch, new Map())) console.log('[webhook] 수업 제목 동기화 완료');
}

// 학생 이름이 바뀌면 연결된 수업을 모든 페이지에서 찾아 최신 제목을 반영한다.
async function updateClassesByStudent(studentPageId, notionToken) {
  if (!notionToken) throw new Error('Notion connection unavailable');
  const notionFetch = makeNotion(notionToken, { strict: true });
  const studentNames = new Map();
  const seenCursors = new Set();
  let cursor;
  let updated = 0;
  do {
    const res = await notionFetch('POST', `/databases/${CLASS_DB_ID}/query`, {
      filter: { property: '학생', relation: { contains: studentPageId } },
      page_size: 100,
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    if (!Array.isArray(res.results)) throw new Error('Notion class query incomplete');
    for (const classPage of res.results) {
      if (await updateClassTitle(classPage, notionFetch, studentNames)) updated++;
    }
    if (!res.has_more) break;
    cursor = res.next_cursor;
    if (!cursor || seenCursors.has(cursor)) throw new Error('Notion class query incomplete');
    seenCursors.add(cursor);
  } while (cursor);
  console.log('[webhook] 학생 관련 수업 제목 갱신 완료', updated);
}

const ALLOWED_ORIGINS = new Set([
  'https://hisyisnis-lgtm.github.io',
  'https://tiantian-chinese.pages.dev',
  'http://localhost:5173',
  'http://localhost:4173',
]);

// ===== Notion 프록시 화이트리스트 =====
// /v1/databases/:id 또는 /v1/pages/:id 경로에 들어올 수 있는 ID 집합.
// 코드에서 명시적으로 사용하는 DB만 허용해 임의 워크스페이스 접근을 차단한다.
// (페이지 ID는 학생 DB의 row일 수밖에 없으므로 별도 검증은 query 단계에서 수행됨)
const STUDENT_DB_RAW = STUDENT_DB_ID.replace(/-/g, '');
const CLASS_DB_RAW = CLASS_DB_ID.replace(/-/g, '');
const HOMEWORK_DB_RAW = HOMEWORK_DB_ID.replace(/-/g, '');
const BLOCKED_DATES_DB_RAW = BLOCKED_DATES_DB_ID.replace(/-/g, '');
const CONSULT_DB_RAW = CONSULT_DB_ID.replace(/-/g, '');
const NOTICE_DB_RAW = NOTICE_DB_ID.replace(/-/g, '');
const ALLOWED_NOTION_DB_IDS = new Set([
  STUDENT_DB_RAW,
  CLASS_DB_RAW,
  HOMEWORK_DB_RAW,
  BLOCKED_DATES_DB_RAW,
  CONSULT_DB_RAW,
  NOTICE_DB_RAW,
  // 수업 유형·할인·결제·수업일지 등 강사용 추가 DB (PWA에서 사용)
  '314838faf2a681c3b4e4da87c48f9b43', // LESSON_TYPE_DB
  '314838faf2a681d39ce4c628edab065b', // DISCOUNT_DB
  '314838faf2a68154935bedd3d2fbea83', // PAYMENT_DB
  '318838faf2a681f19b9cfd379b1026ed', // LESSON_LOG_DB
]);

// SSRF 방어 isSafeExternalUrl는 lib/security.js로 분리됨.

// fetch 응답 본문 크기 제한 (스트리밍 단위로 누적). maxBytes 초과 시 throw.
async function fetchWithLimit(url, init = {}, maxBytes = 5 * 1024 * 1024) {
  const res = await fetch(url, { ...init, redirect: 'manual' });
  // redirect 발생 시 Location을 다시 검증 후 따라가야 안전 → 여기선 그냥 거절
  if (res.status >= 300 && res.status < 400) {
    throw new Error('redirect blocked');
  }
  const contentLength = parseInt(res.headers.get('content-length') || '0', 10);
  if (contentLength && contentLength > maxBytes) {
    throw new Error('response too large');
  }
  const reader = res.body?.getReader();
  if (!reader) return { res, buffer: new ArrayBuffer(0) };
  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { reader.cancel(); } catch {}
      throw new Error('response too large');
    }
    chunks.push(value);
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { buffer.set(c, offset); offset += c.byteLength; }
  return { res, buffer: buffer.buffer };
}

// IP를 안정적으로 얻는다. 없으면 0.0.0.0으로 묶음 (테스트/내부 호출 대응).
function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || '0.0.0.0';
}

// PII 마스킹 maskPhone/maskToken는 lib/security.js로 분리됨.

// Every teacher entry point uses the same server-side revocation check.
async function verifyToken(token, env) {
  return !!(await verifyTeacherSession(env, token));
}

// Solapi 요청용 HMAC-SHA256 서명 생성.
async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyNotionWebhookSignature(secret, signature, body) {
  const hex = /^sha256=([0-9a-fA-F]{64})$/.exec(signature)?.[1];
  if (!hex) return false;
  const mac = Uint8Array.from(hex.match(/../g), pair => Number.parseInt(pair, 16));
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'],
  );
  return crypto.subtle.verify('HMAC', key, mac, body);
}

async function processNotionWebhookJobs(env, inlineEventId) {
  const result = await runNotionJobs(env, {
    inlineEventId,
    handlers: {
      'class-title': pageId => syncClassTitle(pageId, env.NOTION_TOKEN),
      'student-titles': pageId => updateClassesByStudent(pageId, env.NOTION_TOKEN),
    },
    dispatch: (eventType, payload) => githubDispatch(env, eventType, payload),
  });
  if (!inlineEventId && result.attention > 0) {
    await sendAlert(env, {
      level: 'warn',
      title: 'Notion 자동화 처리 상태 확인',
      message: `반복 실패 또는 알림 접수 확인이 필요한 작업 ${result.attention}건이 있습니다.`,
      dedupKey: 'notion-webhook-needs-attention',
      ttlSeconds: 3600,
    });
  }
}

// Notion에는 이벤트를 D1에 보관한 뒤 응답한다. 워커와 Actions는 각 작업을 별도로 처리한다.
async function handleNotionWebhook(request, env, ctx) {
  const body = await request.arrayBuffer();

  // Notion 구독 인증 챌린지 처리 (verification_token 포함 시 즉시 응답)
  let parsed = null;
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); } catch {}
  if (parsed?.verification_token) {
    return new Response(JSON.stringify({ challenge: parsed.verification_token }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Verify Notion's sha256= signature over the bytes received, before using the event.
  // 시크릿 미설정 시 fail-closed: 요청을 거부해 인증 없는 접근 차단
  if (!env.NOTION_WEBHOOK_SECRET) {
    console.error('[webhook] NOTION_WEBHOOK_SECRET 미설정. npx wrangler secret put NOTION_WEBHOOK_SECRET 실행 필요.');
    return new Response('Webhook secret not configured', { status: 500 });
  }
  const signature = request.headers.get('X-Notion-Signature') || '';
  if (!await verifyNotionWebhookSignature(env.NOTION_WEBHOOK_SECRET, signature, body)) {
    return new Response('Unauthorized', { status: 401 });
  }

  const eventId = parsed?.id;
  if (typeof eventId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(eventId)) {
    return new Response('Invalid Notion event', { status: 400 });
  }
  const eventType = parsed?.type;
  const parentId = typeof parsed?.data?.parent?.id === 'string' ? normalizeId(parsed.data.parent.id) : '';
  const pageId = NotionPageIdSchema.safeParse(parsed?.entity?.id).success
    ? normalizeId(parsed.entity.id).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
    : null;
  const tasks = [{ job: 'session-shortage-check' }, { job: 'conflict-check' }];

  if (
    pageId &&
    parentId === CLASS_DB_RAW &&
    (eventType === 'page.created' || eventType === 'page.properties_updated')
  ) {
    tasks.push({ job: 'class-title', pageId });
  }

  // 학생 DB 이름 변경 시 → 연결된 수업 제목 갱신 (백그라운드)
  if (
    pageId &&
    eventType === 'page.properties_updated' &&
    parentId === STUDENT_DB_RAW
  ) {
    tasks.push({ job: 'student-titles', pageId });
  }

  const key = eventId.toLowerCase();
  let queued;
  try {
    queued = await enqueueNotionJobs(env, { eventId: key, tasks });
  } catch {
    console.error('[webhook] 작업 기록 실패');
    return new Response('Webhook queue unavailable', { status: 503 });
  }

  console.log('[webhook] Notion 이벤트 접수', {
    queued, existing: tasks.length - queued, redelivery: Number.isInteger(parsed.attempt_number) && parsed.attempt_number > 1,
  });
  ctx.waitUntil(processNotionWebhookJobs(env, key).catch(() => console.error('[webhook] 작업 실행 연결 실패')));
  return new Response('OK', { status: 200 });
}

// ===== 카카오 알림톡 발송 (Solapi) — 강사 알림용 =====
async function sendKakaoAlert(env, { to, templateId, variables }) {
  if (!env.SOLAPI_API_KEY || !env.SOLAPI_API_SECRET || !env.KAKAO_PFID || !templateId || !to) {
    console.error('[kakao] 발송 설정 누락');
    return { ok: false, state: 'failed', reason: 'solapi_not_configured' };
  }
  return sendSolapiMessage(env, { to, kakaoOptions: { pfId: env.KAKAO_PFID, templateId, variables } }, 'kakao');
}

async function sendSolapiMessage(env, message, channel) {
  let requestStarted = false;
  try {
    const date = new Date().toISOString();
    const salt = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    const signature = await hmacSha256Hex(env.SOLAPI_API_SECRET, date + salt);
    requestStarted = true;
    const res = await fetch('https://api.solapi.com/messages/v4/send', {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `HMAC-SHA256 apiKey=${env.SOLAPI_API_KEY}, date=${date}, salt=${salt}, signature=${signature}`,
      },
      body: JSON.stringify({ message }),
    });
    const result = parseSolapiResult(res.status, await readDeliveryJson(res));
    if (result.ok) {
      console.log(`[${channel}] 접수 확인 status=${result.statusCode}`);
    } else {
      console.error(`[${channel}] 발송 ${result.state} reason=${result.reason} HTTP=${res.status}${result.statusCode ? ` status=${result.statusCode}` : ''}`);
    }
    return result;
  } catch {
    // A lost response may follow successful acceptance. Do not send again here.
    const result = requestStarted
      ? { ok: false, state: 'unknown', reason: 'solapi_response_unknown' }
      : { ok: false, state: 'failed', reason: 'solapi_not_configured' };
    console.error(`[${channel}] 발송 ${result.state} reason=${result.reason}`);
    return result;
  }
}

// 학생의 결제·잔여 시간 회차 — 학생 DB의 '잔여 시간 회차' formula를 쓰지 않고 직접 합산한다.
// 그 formula가 의존하는 '결제 시간 회차 합계' rollup은 결제 행이 연결된 시점의 값에 고정되고
// 이후 환불을 반영하지 않는다(2026-08-25 검증: 4회차 결제 → 2회차 환불 후에도 rollup 4).
// 결제 행의 '유효 시간 회차'(환불 차감 포함)는 정확하므로 그것을 합산한다.
// PWA의 payments.js remainingSessionsOf와 같은 계산 — 한쪽만 고치지 말 것.
async function loadSessionCounts(n, studentPageId, studentProps) {
  const payments = await queryStudentTimePages(n, PAYMENT_DB_ID, studentPageId);
  return { ...studentSessionTotals(payments, studentProps), payments };
}

// Only the member router can attach this per-request, server-verified context.
const memberStudentContexts = new WeakMap();
const authorizedStudentContexts = new WeakMap();

function assertStudentIdentity(request, studentId) {
  const context = memberStudentContexts.get(request) || authorizedStudentContexts.get(request);
  if (context && normalizeStudentAppId(studentId) !== context.studentId) {
    throw new StudentAppAccessError(403, 'student_identity_changed', '허용되지 않은 학생 정보입니다.');
  }
}
async function requireCurrentStudentAccess(request, env, studentId) {
  if (studentId !== undefined) assertStudentIdentity(request, studentId);
  const member = memberStudentContexts.get(request);
  if (member) {
    const denied = await revalidateSiteStudentAppAccess(env, member);
    if (denied) {
      const body = await denied.json();
      throw new StudentAppAccessError(denied.status, body.code, body.error);
    }
  } else {
    const context = authorizedStudentContexts.get(request);
    if (!context) return; // Authenticated teacher preview keeps its existing scope.
    const access = await requireStudentAppAccess(env, context.studentId);
    if (access.revision !== context.revision) {
      throw new StudentAppAccessError(403, 'student_app_access_changed', '학생앱 이용 상태가 변경되었습니다. 새로고침 후 다시 확인해주세요.');
    }
  }
}
function studentNotion(request, env, { strict = false } = {}) {
  const notion = makeNotion(env.NOTION_TOKEN, { strict, beforeRequest: () => requireCurrentStudentAccess(request, env) });
  return async (method, path, body) => {
    // makeNotion rechecks access immediately before the first fetch and every retry.
    const result = await notion(method, path, body);
    const context = memberStudentContexts.get(request) || authorizedStudentContexts.get(request);
    if (context && result?.object === 'error') throw new NotionResponseError(result.status);
    if (context && path === `/databases/${STUDENT_DB_ID}/query`) {
      if (!Array.isArray(result?.results) || result.results.length > 1 || result.has_more === true) throw new NotionResponseError(502);
      if (result.results[0]) assertStudentIdentity(request, result.results[0].id);
    }
    await requireCurrentStudentAccess(request, env);
    return result;
  };
}

// 예약 코드로 학생 조회 → 인증에 필요한 최소 정보(전화번호)만. 없으면 null.
async function findStudentForAuth(n, token) {
  const q = await n('POST', `/databases/${STUDENT_DB_ID}/query`, {
    filter: { property: '예약 코드', rich_text: { equals: token } }, page_size: 2,
  });
  if (!Array.isArray(q?.results) || q.results.length > 1 || q.has_more === true) throw new NotionResponseError(502);
  const page = q.results[0];
  if (!page) return null;
  const p = page.properties || {};
  return { id: page.id, phone: p['전화번호']?.phone_number || null };
}

// 학생 세션은 별도 purpose와 서명 문맥을 사용하고 대상 예약코드까지 검증한다.
function studentSessionSub(token) { return `personal:${token}`; }

// 학생 데이터 라우트 세션 게이트.
//  - 유효한 학생 세션 OR 강사 JWT(미리보기·공유) → 통과(null).
//  - 인증 설정이 누락되어도 무효 세션은 항상 401. 환경변수로 해제하지 않는다.
async function enforceStudentSession(request, env, corsHeaders, token, routeTag) {
  const memberContext = memberStudentContexts.get(request);
  if (memberContext) {
    if (memberContext.token !== token) return errRes(corsHeaders, 403, '허용되지 않은 학생 정보입니다.');
    try {
      // The guest router resolved this exact page/phone/reservation proof before
      // dispatch. Its fresh check below repeats that proof; a token query here
      // would only resolve the same server-selected identity a second time.
      if (memberContext.authKind !== 'student-otp') {
        const student = await findStudentForAuth(makeNotion(env.NOTION_TOKEN, { strict: true }), token);
        if (!student || normalizeStudentAppId(student.id) !== memberContext.studentId) return errRes(corsHeaders, 403, '허용되지 않은 학생 정보입니다.');
      }
      await requireCurrentStudentAccess(request, env); return null;
    } catch (error) {
      if (error instanceof StudentAppAccessError) return errRes(corsHeaders, error.status, error.message);
      return errRes(corsHeaders, 503, '학생앱 이용 권한을 확인하지 못했습니다. 잠시 후 다시 시도해주세요.');
    }
  }
  // 강사 미리보기는 기존 강사 인증을 유지한다.
  const auth = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (auth && env.JWT_SECRET) {
    try { if (await verifyToken(auth, env)) return null; }
    catch (error) {
      if (error instanceof SecurityStoreUnavailable) return errRes(corsHeaders, 503, '인증 상태를 확인하지 못했어요. 잠시 후 다시 시도해주세요.');
      throw error;
    }
  }
  const claim = auth && env.JWT_SECRET ? await verifyTypedToken(env.JWT_SECRET, auth, 'student') : null;
  if (!claim || claim.sub !== studentSessionSub(token)) return errRes(corsHeaders, 401, '로그인 후 학생앱을 이용해주세요.');
  if (!claim.studentIdentity) return errRes(corsHeaders, 401, '로그인 상태가 변경되었어요. 휴대폰 인증으로 다시 로그인해주세요.');
  try {
    const student = await findStudentForAuth(makeNotion(env.NOTION_TOKEN, { strict: true }), token);
    if (!student) return errRes(corsHeaders, 403, '학생앱 이용 대상이 아닙니다. 선생님에게 문의해주세요.');
    const access = await requireStudentAppAccess(env, student.id);
    const facts = await studentProofFacts(env, access.studentId, student.phone, token, access.revision);
    if (!await registerStudentBearerProof(env, auth, claim, facts)) {
      return errRes(corsHeaders, 401, '로그인 상태가 변경되었어요. 휴대폰 인증으로 다시 로그인해주세요.');
    }
    authorizedStudentContexts.set(request, { studentId: access.studentId, token, revision: access.revision });
    return null;
  } catch (error) {
    if (error instanceof StudentAppAccessError) return errRes(corsHeaders, error.status, error.message);
    return errRes(corsHeaders, 503, '학생앱 이용 권한을 확인하지 못했습니다. 잠시 후 다시 시도해주세요.');
  }
}

async function studentAppGrantDenial(env, headers, studentId) {
  try { await requireStudentAppAccess(env, studentId); return null; }
  catch (error) {
    if (error instanceof StudentAppAccessError) return errRes(headers, error.status, error.message);
    return errRes(headers, 503, '학생앱 이용 권한을 확인하지 못했습니다. 잠시 후 다시 시도해주세요.');
  }
}

async function dispatchSiteStudentApp(request, context, descriptor, ctx, env) {
  if (descriptor.operation === 'avatar') return handleSiteMemberAvatarRoutes(request, env, { studentContext: context });
  const token = encodeURIComponent(context.token), url = new URL(request.url);
  const routes = {
    student: '/booking/student/' + token,
    classes: '/booking/my-classes/' + token,
    homework: '/homework/student/' + token,
    'homework-upload': '/homework/student-upload/' + token,
    'homework-submit': '/homework/student/' + token + '/' + encodeURIComponent(descriptor.resourceId || '') + '/submit',
    'homework-file': '/homework/student/' + token + '/' + encodeURIComponent(descriptor.resourceId || '') + '/file',
    'homework-file-sizes': '/homework/student/' + token + '/' + encodeURIComponent(descriptor.resourceId || '') + '/file-sizes',
    'feedback-seen': '/homework/feedback-seen/' + token,
    notices: '/notice/student/' + token,
    consent: '/booking/consent/' + token,
    panda: '/personal/student/' + token + '/panda',
    'panda-action': '/personal/student/' + token + '/panda/action',
  };
  const pathname = routes[descriptor.operation];
  if (!pathname) return errRes({}, 404, '요청한 학생앱 항목을 찾을 수 없습니다.');
  url.pathname = pathname;
  const internalRequest = new Request(url, request);
  memberStudentContexts.set(internalRequest, context);
  const headers = { 'Cache-Control': 'private, no-store' };
  if (descriptor.operation === 'notices') return handleNoticeRoutes(internalRequest, env, headers, url);
  if (['student', 'classes'].includes(descriptor.operation)) return handleBookingRoutes(internalRequest, env, headers, url);
  if (descriptor.operation === 'consent') return handleConsentTerms(internalRequest, env, headers, { token: context.token, authorizeStudent: enforceStudentSession, authorizeTeacher: requireJwt });
  if (['panda', 'panda-action'].includes(descriptor.operation)) return handlePandaRoutes(internalRequest, env, headers, {
    token: context.token, actionRoute: descriptor.operation === 'panda-action', authorizeStudent: enforceStudentSession,
    studentDbId: STUDENT_DB_ID, classDbId: CLASS_DB_ID,
    authorizeIdentity: id => requireCurrentStudentAccess(internalRequest, env, id),
  });
  return handleHomeworkRoutes(internalRequest, env, headers, url, ctx);
}


// 솔라피 SMS 발송 — 학생 OTP용. 사전등록 발신번호가 없으면 명시적 실패.
async function sendSms(env, to, text) {
  if (!env.SOLAPI_API_KEY || !env.SOLAPI_API_SECRET || !env.SOLAPI_SENDER || !to) {
    console.error('[sms] 발송 설정 누락');
    return { ok: false, state: 'failed', reason: 'solapi_not_configured' };
  }
  return sendSolapiMessage(env, { to, from: env.SOLAPI_SENDER, text }, 'sms');
}

// 게임 회원 저장은 D1(worker/lib/gameDb.js)로 이전(2026-07-06) — findOrCreateGameUser/getGameUserById/
// updateGameData는 거기서 import. (노션 GAME_USERS parseGameUser/find-or-create 제거: rich_text 2000자 트림 한계 탈피)

// 인가코드 → 토큰 교환 (client_secret은 서버에만 보관). 실패 시 throw.
async function exchangeCode(provider, code, redirectUri, env) {
  const cfg = SOCIAL_PROVIDERS[provider];
  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: provider === 'kakao' ? env.GAME_KAKAO_REST_KEY : env.GAME_GOOGLE_CLIENT_ID,
  });
  const secret = provider === 'kakao' ? env.GAME_KAKAO_CLIENT_SECRET : env.GAME_GOOGLE_CLIENT_SECRET;
  if (secret) params.set('client_secret', secret);
  const res = await fetch(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    redirect: 'manual',
  });
  if (!res.ok) throw new Error(`token exchange ${provider} ${res.status}`);
  return res.json();
}

// 카카오 사용자 정보 조회 (access_token 필요). 실패 시 throw.
async function fetchKakaoUser(accessToken) {
  const res = await fetch(SOCIAL_PROVIDERS.kakao.userInfoUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
    redirect: 'manual',
  });
  if (!res.ok) throw new Error(`kakao user ${res.status}`);
  return res.json();
}


// ===== ntfy 강사 알림 발송 (멀티 토픽 + 심각도) =====
//
// level별 토픽 매핑:
//   critical → NTFY_TOPIC_CRITICAL (즉시 대응, priority 5)
//   warn     → NTFY_TOPIC_WARN     (당일 확인, priority 3)
//   digest   → NTFY_TOPIC_DIGEST   (일일 요약, priority 2)
//   info     → NTFY_TOPIC          (일반 운영 알림, priority 4) — 기존 동작 호환
//
// 미설정 토픽은 NTFY_TOPIC으로 fallback. dedupKey를 주면 같은 키로 5분 내 중복 발송 차단.
async function sendAlert(env, { level = 'info', title, message, tags, dedupKey, ttlSeconds = 300 } = {}) {
  const TOPIC_MAP = {
    critical: env.NTFY_TOPIC_CRITICAL || env.NTFY_TOPIC,
    warn: env.NTFY_TOPIC_WARN || env.NTFY_TOPIC,
    digest: env.NTFY_TOPIC_DIGEST || env.NTFY_TOPIC,
    info: env.NTFY_TOPIC,
  };
  const PRIORITY_MAP = { critical: 5, warn: 3, digest: 2, info: 4 };
  const topic = TOPIC_MAP[level] || env.NTFY_TOPIC;
  const priority = PRIORITY_MAP[level] || 4;
  if (!topic || !env.NTFY_TOKEN) {
    console.error('[ntfy] 알림 토픽 또는 인증 설정이 없습니다.');
    return { ok: false, state: 'failed', reason: 'ntfy_not_configured' };
  }

  // dedup: 동일 키로 ttl 내 중복 발송 차단 (Cloudflare Cache API)
  let dedupCache;
  let dedupRequest;
  if (dedupKey) {
    try {
      const cache = caches.default;
      const cacheReq = new Request(`https://ntfy-dedup.local/${level}/${encodeURIComponent(dedupKey)}`);
      const hit = await cache.match(cacheReq);
      if (hit) { console.log('[ntfy] 중복 알림 생략'); return { ok: true, state: 'deduplicated' }; }
      dedupCache = cache;
      dedupRequest = cacheReq;
    } catch {
      console.warn('[ntfy] 중복 확인 실패');
    }
  }

  try {
    // 운영자가 선택한 ntfy 토픽에 기존 상세 알림을 보낸다. 인증 토큰은 서버에만 둔다.
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${env.NTFY_TOKEN}` };
    // URL 경로 마스킹이 뒤의 줄바꿈·업무 내용을 함께 삼키지 않도록 공백 단위로 적용한다.
    const payload = { topic, title: String(title || '').replace(/\S+/g, sanitizePath),
      message: String(message || '').replace(/\S+/g, sanitizePath), priority };
    if (Array.isArray(tags) && tags.length > 0) payload.tags = tags;
    // Workers는 redirect:'error'를 지원하지 않는다. manual + !ok로 3xx도 거부한다.
    const res = await fetch('https://ntfy.sh', { method: 'POST', headers, body: JSON.stringify(payload), redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    await res.body?.cancel().catch(() => {});
    if (!res.ok) {
      console.error(`[ntfy] 발송 실패 HTTP ${res.status}`);
      return { ok: false, state: 'failed', reason: 'ntfy_publish_failed' };
    } else {
      console.log('[ntfy] 발송 성공');
    }
    // Failed attempts must not silence subsequent alerts. Record only acceptance.
    if (dedupCache && dedupRequest) {
      try {
        await dedupCache.put(dedupRequest, new Response('1', { headers: { 'Cache-Control': `public, max-age=${ttlSeconds}` } }));
      } catch {
        console.warn('[ntfy] 중복 기록 실패');
      }
    }
    return { ok: true, state: 'accepted' };
  } catch {
    console.error('[ntfy] 발송 연결 오류');
    return { ok: false, state: 'unknown', reason: 'ntfy_publish_unknown' };
  }
}

// info level 알림은 GitHub repository_dispatch로 우회한다.
//
// Cloudflare Workers의 공유 IP가 ntfy.sh의 IP-based daily quota에 자주 걸려 429를 받는
// 문제를 회피하기 위함. GitHub Actions runner IP에서는 ntfy 발송이 정상 동작한다.
// 워크플로우: .github/workflows/notify-from-worker.yml (event_type: ntfy-relay)
//
// 상담 접수와 숙제 제출에 사용한다. dispatch 접수는 실제 ntfy 발송/수신과 다르다.
async function sendNtfy(env, message, title = 'New Consultation', ctx, metadata) {
  let result;
  const followup = metadata ? { id: crypto.randomUUID(), kind: metadata.kind,
    referenceId: /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(metadata.referenceId || '') ? metadata.referenceId : null } : null;
  if (!env.NTFY_TOPIC || !env.NTFY_TOKEN) {
    console.error('[ntfy] 알림 토픽 또는 인증 설정이 없습니다.');
    result = { ok: false, state: 'failed', reason: 'ntfy_not_configured' };
  } else {
    result = await githubDispatch(env, 'ntfy-relay', {
      title: String(title || '').replace(/\S+/g, sanitizePath),
      message: String(message || '').replace(/\S+/g, sanitizePath), level: 'info',
      ...(followup ? { followup } : {}),
    });
  }
  if (result.ok) {
    if (followup) void queueNotificationRecord(env, ctx, followup, { state: 'queued', reason: 'ntfy_queued' });
    return { ok: true, state: 'queued' };
  }
  if (followup) void queueNotificationRecord(env, ctx, followup, { state: result.state || 'failed', reason: 'ntfy_relay_failed' });
  // The consultation/homework was already saved. Report a delivery issue without
  // making the business operation look failed or replaying the message.
  await reportNotificationFailure(env, ctx, 'relay');
  return { ok: false, state: result.state || 'failed', reason: 'ntfy_relay_failed' };
}

// Fixed operational messages only: no recipient, title/body, token, or URL from
// the failed notification. Do not delay an already-completed business response.
async function reportNotificationFailure(env, ctx, kind) {
  const alerts = {
    relay: {
      title: '⚠️ 상담·숙제 알림 릴레이 오류',
      message: '업무 저장은 완료됐지만 알림 릴레이 접수를 확인하지 못했습니다. GitHub Actions의 ntfy-relay 실행 및 발송 설정을 확인해 주세요.',
      dedupKey: 'ntfy-relay-failure',
    },
    'consult-kakao': {
      title: '⚠️ 상담 접수 카카오 알림 오류',
      message: '상담 신청은 저장되었습니다. 강사 카카오 알림 접수를 확인하지 못했으니 Solapi 발송 내역과 설정을 확인해 주세요.',
      dedupKey: 'consult-kakao-failure',
    },
    'homework-kakao': {
      title: '⚠️ 숙제 카카오 알림 오류',
      message: '숙제 저장과 별개로 학생 카카오 알림 접수를 확인하지 못했습니다. 중복 발송 전 Solapi 발송 내역과 설정을 확인해 주세요.',
      dedupKey: 'homework-kakao-failure',
    },
  };
  const task = sendAlert(env, { ...alerts[kind], level: 'critical', tags: ['warning'] })
    .catch(() => { console.error('[ntfy] 운영 경고 처리 실패'); });
  if (typeof ctx?.waitUntil === 'function') {
    try { ctx.waitUntil(task); }
    catch { console.error('[ntfy] 운영 경고 예약 실패'); }
  } else {
    // Isolated callers without an execution context still observe completion.
    await task;
  }
}

/**
 * GitHub repository_dispatch — 워크플로를 이벤트로 즉시 깨운다.
 * schedule 트리거와 달리 러너 혼잡에 밀리지 않는다.
 * 실패를 삼키지 않고 사유를 돌려준다 (호출부가 알림으로 올릴 수 있게).
 */
async function githubDispatch(env, eventType, clientPayload = {}) {
  if (!env.GITHUB_PAT) {
    console.error(`[dispatch:${eventType}] GITHUB_PAT 미설정 — 발송 불가`);
    return { ok: false, state: 'failed', reason: 'GITHUB_PAT 미설정' };
  }
  try {
    const res = await fetch(
      'https://api.github.com/repos/hisyisnis-lgtm/TutorManager_For_Notion/dispatches',
      {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: `Bearer ${env.GITHUB_PAT}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'tutor-manager-proxy',
        },
        body: JSON.stringify({ event_type: eventType, client_payload: clientPayload }),
      }
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      console.error(`[dispatch:${eventType}] HTTP ${res.status}`);
      return { ok: false, state: res.status >= 500 || res.status === 408 ? 'unknown' : 'failed', reason: `HTTP ${res.status}` };
    }
    await res.body?.cancel().catch(() => {});
    console.log(`[dispatch:${eventType}] 성공`);
    return { ok: true };
  } catch {
    console.error(`[dispatch:${eventType}] 접수 여부를 확인할 수 없습니다.`);
    return { ok: false, state: 'unknown', reason: '접수 여부 불명' };
  }
}

// ===== 정시 알림 스케줄러 (Cron Trigger) =====
//
// GitHub Actions의 schedule 트리거는 러너가 붐비면 몇 시간씩 밀린다.
// 2026-08-27 실측: 예약 워크플로 전부가 8~11시간 밀렸고 학생 카톡이 KST 03:29에 발송됐다.
// repository_dispatch(이벤트 트리거)는 밀리지 않는다 — 그래서 시계는 워커가 갖는다.
//
// 발송 창(from~until) 안에서 **매시 정각마다**: 오늘 이미 성공했으면 넘어가고,
// 아니면 다시 깨운다. 즉 1차 실패 시 1시간 뒤 자동 재시도된다.
// 성공 여부 조회가 안 되면(PAT 권한 등) 그냥 깨운다 — 스크립트 쪽 가드
// (notion_utils.shouldSkipBackupRun)가 "오늘 이미 성공" 실행을 걸러 중복 발송을 막는다.
//
// until을 넘긴 재시도는 하지 않는다(학생 카톡 새벽 발송 금지). 그 경우의 복구는
// 미발송은 스크립트 가드가 critical로 알리고, 다음날 아침 브리핑이 "어제 안내 미발송"으로 표시한다.
//
// 시각을 바꿀 때는 해당 워크플로의 백업 schedule(창 중간 :30)과 스크립트의
// latestHourKST도 같이 맞출 것.
const DISPATCH_JOBS = {
  'daily-brief':      { workflow: 'notify-daily-brief.yml',      from: 8,  until: 11 }, // 강사 아침 브리핑
  'student-tomorrow': { workflow: 'notify-student-tomorrow.yml', from: 17, until: 21 }, // 학생 전날 카톡
  'consult-tomorrow': { workflow: 'notify-consult-tomorrow.yml', from: 17, until: 21 }, // 상담·원데이 전날 카톡
  'upcoming-classes': { workflow: 'notify-upcoming-classes.yml', from: 21, until: 23 }, // 강사 내일 수업
};

const kstDayStr = (offsetDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' })
    .format(new Date(Date.now() + offsetDays * 86400000));

// 워크플로가 [since, until) KST 구간에 성공한 실행이 있는지. null = 조회 불가(모름).
async function workflowSucceededBetween(env, workflow, sinceIso, untilIso) {
  if (!env.GITHUB_PAT) return null;
  const url =
    `https://api.github.com/repos/hisyisnis-lgtm/TutorManager_For_Notion/actions/workflows/${workflow}/runs` +
    `?status=success&created=${encodeURIComponent(`${sinceIso}..${untilIso}`)}&per_page=20`;
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${env.GITHUB_PAT}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'tutor-manager-proxy',
      },
    });
    if (!res.ok) {
      console.warn(`[wf-check] ${workflow} 조회 실패 (${res.status})`);
      return null;
    }
    const data = await res.json();
    const s = new Date(sinceIso).getTime();
    const u = new Date(untilIso).getTime();
    return (data.workflow_runs ?? []).some((r) => {
      const c = new Date(r.created_at).getTime();
      return c >= s && c < u;
    });
  } catch (e) {
    console.warn(`[wf-check] ${workflow} 조회 오류: ${e.message}`);
    return null;
  }
}

async function runScheduledJobs(env) {
  const kstHour = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Seoul',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(new Date())
  );
  const today = kstDayStr(0);
  const tomorrow0 = `${kstDayStr(1)}T00:00:00+09:00`;

  const failed = [];
  for (const [event, job] of Object.entries(DISPATCH_JOBS)) {
    if (kstHour < job.from || kstHour > job.until) continue;

    // 새벽 수동 실행은 전날 배치의 대상일일 수 있으므로 현재 발송 창의 성공만 인정한다.
    const windowStart = `${today}T${String(job.from).padStart(2, '0')}:00:00+09:00`;
    const done = await workflowSucceededBetween(env, job.workflow, windowStart, tomorrow0);
    if (done === true) continue; // 현재 발송 창에서 이미 성공 — 재시도 불필요

    console.log(`[cron] KST ${kstHour}시 — ${event} 깨움 (오늘 성공 이력 ${done === false ? '없음' : '확인 불가'})`);
    const r = await githubDispatch(env, event, { source: 'worker-cron', kstHour });
    if (!r.ok) failed.push(`${event}: ${r.reason}`);
  }

  // dispatch 실패가 조용히 사라지면 그 시간대 알림이 통째로 빠진다.
  // 긴급 알림도 비공개 예약을 확인하며 공개 토픽에는 정적 안내만 직접 발송한다.
  // 재시도가 매시간 돌므로 dedup 1시간이면 시간당 1회로 묶인다.
  if (failed.length > 0) {
    await sendAlert(env, {
      level: 'critical',
      title: `🚨 알림 dispatch 실패 (KST ${kstHour}시)`,
      message: failed.join('\n'),
      tags: ['rotating_light', 'cron'],
      dedupKey: `cron-dispatch:${kstHour}`,
      ttlSeconds: 3600,
    });
  }
}

// ===== 워커 런타임 에러 캡처 =====
//
// fetch 핸들러가 던진 unhandled exception을 critical 토픽으로 즉시 알림.
// 같은 요청 그룹과 오류 유형은 짧은 시간 동안 한 번만 알린다.
async function captureWorkerError({ method, area, category }, env) {
  await sendAlert(env, {
    level: 'critical',
    title: `🚨 Worker 에러 (${method} ${area})`,
    message: category,
    tags: ['rotating_light', 'worker'],
    dedupKey: `worker:${method}:${area}:${category}`,
    ttlSeconds: 600, // 10분 dedup
  });
}

// ===== 무료상담 신청 처리 =====
async function handleConsultRequest(request, env, corsHeaders, ctx) {
  // Abuse 방지: 무료상담 1건은 Notion 쓰기 + 카카오 알림톡(건당 과금) + GitHub Actions 발동을
  // 유발하므로 rate limit 필수. (다른 공개 라우트와 달리 여기만 누락돼 있었음)
  if (!(await rateLimitCheck(env, `consult:ip:${clientIp(request)}`, 5, 300))) {
    return errRes(corsHeaders, 429, '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.');
  }

  const body = await request.json().catch(() => null);
  if (!body) {
    return new Response(JSON.stringify({ error: '잘못된 요청입니다.' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // zod 스키마 검증 (lib/schemas.js의 ConsultSchema)
  const v = validateBody(ConsultSchema, body, corsHeaders);
  if (!v.ok) return v.response;
  const { name, phone, kakaoId, level, preferredDays, preferredTime, concerns, reasons, reasonOther, message } = v.data;
  const phoneDigits = phone.replace(/\D/g, '');

  // 같은 번호로 하루 3회까지만 (IP 우회 스팸 차단)
  if (!(await rateLimitCheck(env, `consult:ph:${phoneDigits}`, 3, 86400))) {
    return errRes(corsHeaders, 429, '오늘 신청 횟수를 초과했습니다. 잠시 후 다시 시도해주세요.');
  }

  const dbId = env.CONSULT_DB_ID || CONSULT_DB_ID;
  if (!dbId) {
    console.error('[consult] CONSULT_DB_ID 미설정');
    return new Response(JSON.stringify({ error: '서버 설정 오류입니다. 잠시 후 다시 시도해주세요.' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const n = makeNotion(env.NOTION_TOKEN, { strict: true });
  const daysText = Array.isArray(preferredDays) && preferredDays.length > 0
    ? preferredDays.join(', ')
    : '미기재';

  // 고민/이유를 상담 내용에 포함
  const structuredParts = [];
  if (Array.isArray(concerns) && concerns.length > 0) {
    structuredParts.push(`[고민] ${concerns.join(', ')}`);
  }
  if (Array.isArray(reasons) && reasons.length > 0) {
    const reasonText = reasons.map(r =>
      r === '기타 (직접 입력)' && reasonOther?.trim() ? `기타: ${reasonOther.trim()}` : r
    ).join(', ');
    structuredParts.push(`[이유] ${reasonText}`);
  }
  if (message?.trim()) structuredParts.push(`[상담 내용] ${message.trim()}`);
  const fullContent = structuredParts.join('\n');

  let notionRes = null;
  try {
    notionRes = await n('POST', '/pages', {
      parent: { database_id: dbId },
      properties: {
        '이름': { title: [{ text: { content: name.trim() } }] },
        '전화번호': { rich_text: [{ text: { content: phoneDigits } }] },
        '카카오톡 ID': kakaoId?.trim() ? { rich_text: [{ text: { content: kakaoId.trim() } }] } : undefined,
        '수준': level ? { select: { name: level } } : undefined,
        '희망 요일': Array.isArray(preferredDays) && preferredDays.length > 0
          ? { multi_select: preferredDays.map(d => ({ name: d })) }
          : undefined,
        '희망 시간대': preferredTime ? { select: { name: preferredTime } } : undefined,
        '상담 내용': fullContent
          ? { rich_text: [{ text: { content: fullContent } }] }
          : undefined,
        '상태': { select: { name: '신청됨' } },
        '신청 일시': { date: { start: new Date().toISOString() } },
      },
    });
  } catch {
    // 저장 결과는 아래에서 확인한다. Notion 오류에는 상담 입력이 포함될 수 있다.
  }

  if (!NotionPageIdSchema.safeParse(notionRes?.id).success) {
    console.error('[consult] Notion 저장 결과 미확인');
    ctx.waitUntil(sendAlert(env, {
      level: 'critical',
      title: '🚨 무료상담 신청 저장 확인 필요',
      message: '무료상담 신청 저장을 확인하지 못했습니다. Notion 연결과 상담 목록을 확인해주세요.',
      tags: ['rotating_light', 'consult'],
      dedupKey: 'consult-storage-unconfirmed',
    }));
    return new Response(JSON.stringify({ error: '상담 접수 결과를 확인하지 못했어요. 카카오 채널로 접수 여부를 확인해주세요.' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const detailsNotice = '강사앱 상담 목록에서 신청 내용을 확인해주세요.';
  const ntfyResult = await sendNtfy(env, detailsNotice, '📩 무료상담 신청', ctx, { kind: 'consult-relay', referenceId: notionRes.id });
  let kakaoResult;

  // 기존 카카오 템플릿 변수에는 상담자 정보 대신 정해진 안내만 전달한다.
  if (env.KAKAO_TPL_CONSULT && env.MY_PHONE) {
    kakaoResult = await sendKakaoAlert(env, {
      to: env.MY_PHONE,
      templateId: env.KAKAO_TPL_CONSULT,
      variables: {
        '#{name}': '—',
        '#{phone}': '—',
        '#{level}': '—',
        '#{days}': '—',
        '#{time}': '—',
        '#{message}': detailsNotice,
      },
    });
    void queueNotificationRecord(env, ctx, { kind: 'consult-kakao', referenceId: notionRes.id }, kakaoResult);
    if (!kakaoResult.ok) await reportNotificationFailure(env, ctx, 'consult-kakao');
  }

  return new Response(JSON.stringify({ ok: true,
    ...(!ntfyResult.ok || (kakaoResult && !kakaoResult.ok)
      ? { notificationWarning: '신청은 저장되었습니다. 일부 알림의 접수를 확인하지 못했습니다.' } : {}),
  }), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// ===== 학생앱 휴대폰 인증(step-up) 라우트 =====
// 유출된 학생 링크를 받은 제3자가 새 기기에서 접근 못 하게: 새 기기는 학생 등록 휴대폰 OTP를 요구.
// 정상 학생은 기기당 1회 인증 후 세션(JWT)으로 무마찰. 아이콘은 URL 예약코드로 동작(불변).
// 발급(request-otp·verify-otp) + 데이터 라우트 enforceStudentSession 게이트 — 3단계(hard) 운영 중.
// teacher-grant(전화 미등록 우회코드)는 2026-09-04 제거 — 강사가 학생 폼에 번호를 넣으면 정상 경로로 인증된다.
const STUDENT_SESSION_TTL = 180 * 24 * 60 * 60; // 180일

async function handleStudentAuthRoutes(request, env, corsHeaders, url) {
  if (request.method !== 'POST') return errRes(corsHeaders, 405, 'Method Not Allowed');
  if (!env.JWT_SECRET) {
    console.error('[학생인증] JWT_SECRET 미설정 — 인증 거부.');
    return errRes(corsHeaders, 500, '서버 설정 오류입니다.');
  }
  const n = makeNotion(env.NOTION_TOKEN);
  const ip = clientIp(request);

  // POST /personal/auth/request-otp — 예약코드로 학생 조회 → 등록 휴대폰으로 OTP 발송
  if (url.pathname === '/personal/auth/request-otp') {
    const body = await request.json().catch(() => null);
    const v = validateBody(StudentAuthRequestSchema, body, corsHeaders);
    if (!v.ok) return v.response;
    const { token } = v.data;
    // SMS 폭탄 방지 — IP·예약코드별 제한
    if (!(await rateLimitCheck(env, `pauth:otp:ip:${ip}`, 8, 600)) || !(await rateLimitCheck(env, `pauth:otp:tk:${token}`, 5, 600))) {
      return errRes(corsHeaders, 429, '잠시 후 다시 시도해주세요.');
    }
    const student = await findStudentForAuth(n, token);
    if (!student) return errRes(corsHeaders, 404, '학생 연결을 확인해주세요. 선생님에게 문의해주세요.');
    const access = await requireStudentAppAccess(env, student.id);
    if (!normalizePhone(student.phone)) {
      // 등록된 휴대폰 인증 번호를 확인할 수 없으면 선생님 문의로 안내한다.
      return new Response(JSON.stringify({ ok: false, reason: 'no_phone' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)); // 6자리 (CSPRNG)
    // 유효 5분 — 알림톡 배송이 수 분 지연될 수 있어 여유를 둠(도착 시 이미 만료되는 사고 방지).
    // brute-force는 verify rate limit(전화·IP당 5회/180s)로 별도 차단되므로 창을 늘려도 안전.
    const facts = await studentProofFacts(env, access.studentId, student.phone, token, access.revision);
    await putChallenge(env, 'student-otp', token, code, studentCredentialIdentity(facts), 300);
    // OTP는 즉시·안정 도착이 생명이라 SMS로 발송(알림톡 전달 지연 회피). 승인된 SOLAPI_SENDER 발신번호 필요.
    // 발신번호 미설정 시에만 알림톡 선택. 응답 불명 뒤 자동 재전송은 하지 않는다.
    let delivery;
    if (env.SOLAPI_SENDER) {
      delivery = await sendSms(env, student.phone, `[하늘하늘중국어] 본인확인 인증번호 [${code}] (5분 내 입력)`);
    } else {
      delivery = await sendKakaoAlert(env, {
        to: student.phone,
        templateId: env.KAKAO_TPL_PERSONAL_OTP || env.KAKAO_TPL_GAME_OTP,
        variables: { '#{인증번호}': code },
      });
    }
    if (!delivery.ok) {
      if (delivery.state === 'failed') await consumeChallenge(env, 'student-otp', token, code);
      return new Response(JSON.stringify({ ok: false, sent: false, delivery: delivery.state, reason: delivery.reason,
        error: delivery.state === 'unknown'
          ? '인증번호 발송 접수 여부를 확인할 수 없습니다. 잠시 기다려 문자를 확인한 뒤 다시 시도해주세요.'
          : '인증번호를 보내지 못했습니다. 잠시 후 다시 시도해주세요.',
      }), { status: delivery.reason === 'solapi_not_configured' ? 503 : 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ok: true, phoneTail: student.phone.replace(/\D/g, '').slice(-4) }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  // POST /personal/auth/verify-otp — 인증번호 검증 → 학생 세션 JWT 발급
  if (url.pathname === '/personal/auth/verify-otp') {
    const body = await request.json().catch(() => null);
    const v = validateBody(StudentAuthVerifySchema, body, corsHeaders);
    if (!v.ok) return v.response;
    const { token, code } = v.data;
    // 무차별 대입 방지 — 예약코드·IP별 시도 상한 (6자리 추측 차단)
    if (!(await rateLimitCheck(env, `pauth:vf:tk:${token}`, 5, 180)) || !(await rateLimitCheck(env, `pauth:vf:ip:${ip}`, 20, 180))) {
      return errRes(corsHeaders, 429, '잠시 후 다시 시도해주세요.');
    }
    const student = await findStudentForAuth(n, token);
    if (!student) return errRes(corsHeaders, 403, '학생앱 이용 대상이 아닙니다. 선생님에게 문의해주세요.');
    const access = await requireStudentAppAccess(env, student.id);
    const facts = await studentProofFacts(env, access.studentId, student.phone, token, access.revision);
    const saved = await consumeChallenge(env, 'student-otp', token, code);
    if (!normalizePhone(student.phone) || !studentCredentialIdentityMatches(saved, facts)) {
      return errRes(corsHeaders, 401, '인증번호가 일치하지 않거나 만료되었습니다. 인증번호를 다시 요청해주세요.');
    }
    const current = await requireStudentAppAccess(env, student.id);
    if (current.revision !== access.revision) return errRes(corsHeaders, 401, '학생앱 이용 상태가 변경되었습니다. 인증번호를 다시 요청해주세요.');
    const session = await signTypedToken(env.JWT_SECRET, 'student', studentSessionSub(token), STUDENT_SESSION_TTL, {
      studentIdentity: studentCredentialIdentity(facts), sid: crypto.randomUUID(),
    });
    return new Response(JSON.stringify({ ok: true, session }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
    });
  }

  return errRes(corsHeaders, 404, 'Not Found');
}

// ===== 공지 라우트 처리 (2026-08-25) =====
//
// 학생용 GET은 전체 학생 공통이라 학생별 필터가 없다. 대신 `노출` 체크박스가 켜진 것만 내보낸다.
// 알림톡·푸시는 붙이지 않았다(사용자 결정) — 공지는 "기록으로 남는 게시판"이고 급한 통지는 카톡이다.
async function handleNoticeRoutes(request, env, corsHeaders, url) {
  if (!(await rateLimitCheck(env, `notice:${clientIp(request)}`, 60, 60))) {
    return errRes(corsHeaders, 429, '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.');
  }

  const n = studentNotion(request, env, { strict: true });

  // Notion 페이지 → 앱이 쓰는 최소 형태. 학생·강사 공통.
  const parseNotice = (page) => {
    const p = page.properties || {};
    return {
      id: page.id,
      title: (p['제목']?.title ?? []).map((t) => t.plain_text).join('') || '',
      content: (p['내용']?.rich_text ?? []).map((t) => t.plain_text).join('') || '',
      publishedAt: p['게시일']?.date?.start ?? null,
      visible: !!p['노출']?.checkbox,
      important: !!p['중요']?.checkbox,
    };
  };

  // 앱 → Notion properties. 부분 수정(PATCH)에서도 쓰려고 들어온 필드만 담는다.
  const toProperties = (d, { forCreate }) => {
    const props = {};
    if (d.title !== undefined) props['제목'] = { title: [{ text: { content: d.title } }] };
    if (d.content !== undefined) props['내용'] = { rich_text: d.content ? [{ text: { content: d.content } }] : [] };
    if (d.publishedAt !== undefined || forCreate) {
      const date = d.publishedAt || new Date().toISOString();
      props['게시일'] = { date: { start: date } };
    }
    if (d.visible !== undefined || forCreate) props['노출'] = { checkbox: d.visible ?? true };
    if (d.important !== undefined || forCreate) props['중요'] = { checkbox: d.important ?? false };
    return props;
  };

  // --- 학생용: GET /notice/student/:token ---
  const studentMatch = url.pathname.match(/^\/notice\/student\/([^/]+)$/);
  if (studentMatch && request.method === 'GET') {
    const token = decodeURIComponent(studentMatch[1]);
    const gate = await enforceStudentSession(request, env, corsHeaders, token, 'notice/student');
    if (gate) return gate;

    const results = await queryAllNotion(n, NOTICE_DB_ID, {
      filter: { property: '노출', checkbox: { equals: true } },
      sorts: [{ property: '게시일', direction: 'descending' }],
    });
    // 중요 공지를 위로. 같은 그룹 안에서는 Notion이 준 게시일 내림차순을 유지한다.
    const list = results.map(parseNotice).sort((a, b) => (b.important === true) - (a.important === true));
    return new Response(JSON.stringify(list), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // --- 아래는 전부 강사 전용 ---
  const authFail = await requireJwt(request, env, corsHeaders);
  if (authFail) return authFail;

  // GET /notice — 숨긴 것까지 전부(강사가 관리해야 하므로)
  if (url.pathname === '/notice' && request.method === 'GET') {
    const results = await queryAllNotion(n, NOTICE_DB_ID, {
      sorts: [{ property: '게시일', direction: 'descending' }],
    });
    return new Response(JSON.stringify(results.map(parseNotice)), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // POST /notice — 새 공지
  if (url.pathname === '/notice' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const v = validateBody(NoticeSchema, body, corsHeaders);
    if (!v.ok) return v.response;
    const page = await n('POST', '/pages', {
      parent: { database_id: NOTICE_DB_ID },
      properties: toProperties(v.data, { forCreate: true }),
    });
    return new Response(JSON.stringify(parseNotice(page)), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const idMatch = url.pathname.match(/^\/notice\/([^/]+)$/);
  if (idMatch) {
    const pageId = decodeURIComponent(idMatch[1]);
    const idValidation = validatePathToken(NotionPageIdSchema, pageId, corsHeaders, '공지 ID');
    if (!idValidation.ok) return idValidation.response;
    if (request.method === 'PATCH' || request.method === 'DELETE') {
      const current = await n('GET', `/pages/${pageId}`);
      if (!pageInDatabase(current, new Set([normalizeId(NOTICE_DB_ID)]))) return errRes(corsHeaders, 403, '허용되지 않은 공지입니다.');
    }

    // PATCH /notice/:id — 수정
    if (request.method === 'PATCH') {
      const body = await request.json().catch(() => null);
      const v = validateBody(NoticeSchema, body, corsHeaders);
      if (!v.ok) return v.response;
      const page = await n('PATCH', `/pages/${pageId}`, { properties: toProperties(v.data, { forCreate: false }) });
      return new Response(JSON.stringify(parseNotice(page)), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // DELETE /notice/:id — Notion 휴지통으로(복구 가능). 완전 삭제는 하지 않는다.
    if (request.method === 'DELETE') {
      await n('PATCH', `/pages/${pageId}`, { archived: true });
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  }

  return errRes(corsHeaders, 404, 'Not Found');
}

// ===== 예약 시스템 라우트 처리 =====
async function handleBookingRoutes(request, env, corsHeaders, url) {
  // 모든 예약 라우트는 Notion 쿼리를 유발하므로 IP당 분당 60회 제한.
  // 학생 공개 GET(student·my-classes)이 무제한이면 무한 루프 하나로
  // NOTION_TOKEN 쿼터(~3rps)를 고갈시켜 숙제·공지까지 마비될 수 있어 전 라우트에 적용.
  // (강사 JWT 라우트 time-slots·check-conflict·blocked도 포함 — 단일 강사 사용량엔 영향 없는 한도)
  // ⛔ 학생 자가예약(reserve·slots·status·my-class 취소/복구)은 2026-06-10 폐기 → 2026-09-04 영구 폐기로 라우트 삭제.
  if (!(await rateLimitCheck(env, `book:${clientIp(request)}`, 60, 60))) {
    return errRes(corsHeaders, 429, '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.');
  }

  const n = studentNotion(request, env, { strict: true });

  // 시간 관련 유틸
  const timeToMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const minToTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

  // 예약 불가 날짜 파싱 & isBlocked / getBlockedTimes 함수 생성 (공통)
  // 날짜 요일 계산: 'T12:00:00Z' 기준으로 UTC 정오에 getDay() → 모든 타임존에서 정확
  const buildBlockedData = (blockedResults) => {
    const entries = (blockedResults ?? []).map(p => {
      const props = p.properties;
      const d = props?.['날짜']?.date;
      const type = props?.['반복 유형']?.select?.name;
      const days = (props?.['반복 요일']?.multi_select ?? []).map(o => o.name);
      const timesStr = props?.['차단 시간']?.rich_text?.[0]?.plain_text || '';
      const blockedTimes = timesStr ? timesStr.split(',').map(t => t.trim()).filter(Boolean) : [];
      return { type, days, start: d?.start, end: d?.end || d?.start, blockedTimes };
    }).filter(b => b.type === '반복' ? b.days.length > 0 : b.start);

    const matchesDateRange = (b, dateStr) => {
      if (b.type === '반복') {
        const dayKR = DAY_KR[new Date(dateStr + 'T12:00:00Z').getDay()];
        if (!b.days.includes(dayKR)) return false;
        if (b.start && dateStr < b.start) return false;
        if (b.end && dateStr > b.end) return false;
        return true;
      }
      return b.start && dateStr >= b.start && dateStr <= (b.end || b.start);
    };

    // 전일 차단 (차단 시간 미설정)
    const isBlocked = (dateStr) =>
      entries.some(b => b.blockedTimes.length === 0 && matchesDateRange(b, dateStr));

    // 개별 차단 시간 슬롯 집합 반환
    const getBlockedTimes = (dateStr) => {
      const times = new Set();
      for (const b of entries) {
        if (b.blockedTimes.length > 0 && matchesDateRange(b, dateStr)) {
          for (const t of b.blockedTimes) times.add(t);
        }
      }
      return times;
    };

    return { isBlocked, getBlockedTimes };
  };

  // GET /booking/time-slots?date=YYYY-MM-DD — 해당 날짜의 30분 단위 슬롯 점유 현황 (강사 수업 폼 전용)
  // 학생 자가예약이 영구 폐기(2026-09-04)되면서 공개일 이유가 사라졌다 — 강사 일정이 무인증으로 새지 않게 JWT 요구.
  if (url.pathname === '/booking/time-slots' && request.method === 'GET') {
    const authErr = await requireJwt(request, env, corsHeaders);
    if (authErr) return authErr;
    const date = url.searchParams.get('date');
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 최소 예약 가능 날짜 (오늘+2) 체크 — skipMinDate=1이면 강사용으로 건너뜀
    const skipMinDate = url.searchParams.get('skipMinDate') === '1';
    if (!skipMinDate) {
      const nowKST2 = new Date(Date.now() + 9 * 60 * 60 * 1000);
      const minDate2 = new Date(nowKST2);
      minDate2.setUTCDate(minDate2.getUTCDate() + 2);
      if (date < minDate2.toISOString().slice(0, 10)) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    const excludeSlotId = (url.searchParams.get('excludeId') ?? '').replace(/-/g, '');

    const [blockedRes2, classRes] = await Promise.all([
      n('POST', `/databases/${BLOCKED_DATES_DB_ID}/query`, {
        filter: {
          or: [
            { property: '반복 유형', select: { equals: '반복' } },
            {
              and: [
                { property: '반복 유형', select: { equals: '일회성' } },
                { property: '날짜', date: { on_or_after: date } },
              ],
            },
          ],
        },
        page_size: 100,
      }),
      n('POST', `/databases/${CLASS_DB_ID}/query`, {
        filter: { property: '수업 일시', date: { equals: date } },
        page_size: 100,
      }),
    ]);

    const { isBlocked, getBlockedTimes } = buildBlockedData(blockedRes2.results);

    if (isBlocked(date)) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 08:00 ~ 21:00 전체 30분 슬롯 생성 (22:00은 종료시간으로만 사용)
    const allSlots = new Set();
    for (let m = 8 * 60; m <= 21 * 60; m += 30) allSlots.add(minToTime(m));

    // busySet: 시작 불가 슬롯
    // passableBlockSet: 종료 시간 범위 탐색 차단 슬롯 (pre-buffer 중 classStart-30만 차단)
    const busySet = new Set();
    const passableBlockSet = new Set();
    // busyIntervals: 클라이언트 측 수업시간 충돌 계산용 (check-conflict 대체)
    const busyIntervals = [];
    for (const p of classRes.results ?? []) {
      if (p.id.replace(/-/g, '') === excludeSlotId) continue;
      const props = p.properties;
      if (props?.['특이사항']?.select?.name === '🚫 취소') continue;
      const dtStr = props?.['수업 일시']?.date?.start;
      const dur = Number(props?.['수업 시간(분)']?.select?.name);
      if (!dtStr || !dur) continue;
      const timeMatch = dtStr.match(/T(\d{2}):(\d{2})/);
      if (!timeMatch) continue;
      const classStartMin = Number(timeMatch[1]) * 60 + Number(timeMatch[2]);
      // 수업 점유 슬롯: 시작 불가 + 탐색 불가
      for (let elapsed = 0; elapsed < dur; elapsed += 30) {
        const slot = minToTime(classStartMin + elapsed);
        busySet.add(slot);
        passableBlockSet.add(slot);
      }
      // 앞 버퍼: classStart-60은 시작만 차단(탐색 가능), classStart-30은 탐색 한계도 차단
      busySet.add(minToTime(classStartMin - 60));
      busySet.add(minToTime(classStartMin - 30));
      passableBlockSet.add(minToTime(classStartMin - 30));
      // 뒤 버퍼: 시작 불가 + 탐색 불가
      const postBuf = minToTime(classStartMin + dur);
      busySet.add(postBuf);
      passableBlockSet.add(postBuf);
      busyIntervals.push({ startMin: classStartMin, dur });
    }

    // 개별 차단 시간 슬롯 제거
    for (const t of getBlockedTimes(date)) {
      busySet.add(t);
      passableBlockSet.add(t);
    }

    const available = [...allSlots].filter(t => !busySet.has(t)).sort();
    const passable = [...allSlots].filter(t => !passableBlockSet.has(t)).sort();
    return new Response(JSON.stringify({ available, passable, busyIntervals }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // GET /booking/check-conflict?date=YYYY-MM-DD&startTime=HH:MM&duration=NNN&excludeId=pageId (강사용 충돌 검사, JWT)
  if (url.pathname === '/booking/check-conflict' && request.method === 'GET') {
    const authErr = await requireJwt(request, env, corsHeaders);
    if (authErr) return authErr;
    const date = url.searchParams.get('date');
    const startTime = url.searchParams.get('startTime');
    const duration = parseInt(url.searchParams.get('duration') ?? '0');
    const excludeId = (url.searchParams.get('excludeId') ?? '').replace(/-/g, '');

    if (!date || !startTime || !duration) {
      return new Response(JSON.stringify({ conflict: false }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const classRes = await n('POST', `/databases/${CLASS_DB_ID}/query`, {
      filter: { property: '수업 일시', date: { equals: date } },
      page_size: 100,
    });

    const newStartMin = timeToMin(startTime);
    const newEndMin = newStartMin + duration;

    for (const p of classRes.results ?? []) {
      if (p.id.replace(/-/g, '') === excludeId) continue;
      const props = p.properties;
      if (props?.['특이사항']?.select?.name === '🚫 취소') continue;
      const dtStr = props?.['수업 일시']?.date?.start;
      const dur = Number(props?.['수업 시간(분)']?.select?.name);
      if (!dtStr || !dur) continue;
      const timeMatch = dtStr.match(/T(\d{2}):(\d{2})/);
      if (!timeMatch) continue;
      const classStartMin = Number(timeMatch[1]) * 60 + Number(timeMatch[2]);
      // 기존 수업 ± 30분 버퍼와 겹치는지 확인
      if (newStartMin < classStartMin + dur + 30 && newEndMin > classStartMin - 30) {
        return new Response(JSON.stringify({ conflict: true, conflictTime: minToTime(classStartMin) }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    return new Response(JSON.stringify({ conflict: false }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // GET /booking/student/:token (본인 인증 학생 또는 강사 미리보기)
  const studentLookupMatch = url.pathname.match(/^\/booking\/student\/([^/]+)$/);
  if (studentLookupMatch && request.method === 'GET') {
    const token = decodeURIComponent(studentLookupMatch[1]);
    const tv = validatePathToken(StudentTokenSchema, token, corsHeaders, '학생 토큰');
    if (!tv.ok) return tv.response;
    const gate = await enforceStudentSession(request, env, corsHeaders, token, 'booking/student');
    if (gate) return gate;
    const res = await n('POST', `/databases/${STUDENT_DB_ID}/query`, {
      filter: { property: '예약 코드', rich_text: { equals: token } },
      page_size: 2,
    });
    if (!Array.isArray(res?.results)) return errRes(corsHeaders, 502, '학생 정보를 확인하지 못했습니다. 다시 시도해주세요.');
    const page = res.results?.[0];
    if (!page) {
      return new Response(JSON.stringify({ error: '등록된 학생이 아닙니다.' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const props = page.properties;
    const rawName = props?.['이름']?.title?.[0]?.plain_text ?? '';

    // 학생페이지 공유 시점 — 강사가 StudentDetailPage에서 "학생 페이지 공유" 버튼을 처음 누를 때
    // PWA(markStudentSharedIfEmpty)가 기록한 학생 DB의 "공유일" 속성.
    // 판다 먹이(수업시간 30분당 1개)는 이 시점 이후의 완료 수업만 카운트.
    // 학생이 페이지를 늦게 본 경우에도 그 사이 수업 시간이 먹이로 누적된다.
    // 공유일이 비어 있으면 → completedMinutes=0 (공유 전에는 먹이가 쌓이지 않음).
    // PandaWidget이 totalFood로 localStorage EXP를 cap하므로 기존 학생 먹이는 자동으로 0으로 리셋된다.
    const nowISO = new Date().toISOString();
    const sharedAt = props?.['공유일']?.date?.start ?? null;

    // 명세와 강사앱은 동일한 formula/rollup을 사용한다. 예정 수업은 이미 예약 가능 시간에서 차감돼 있다.
    const [{ paidSessions: paidHours, remainingSessions, payments }, classes] = await Promise.all([
      loadSessionCounts(n, page.id, props),
      queryStudentTimePages(n, CLASS_DB_ID, page.id),
    ]);
    const timeLedger = buildStudentLedger({ payments, classes, studentProps: props, asOf: nowISO });
    const remainingHours = timeLedger.summary.remainingHours;

    // 판다 먹이는 기존대로 공유일 이후 시작한 유료 수업의 분량만 사용한다.
    // 시간 명세의 전체 사용 시간과 섞거나 기존 먹이 기준을 변경하지 않는다.
    const sharedTs = sharedAt ? new Date(sharedAt).getTime() : null;
    let completedMinutes = 0;
    for (const cls of classes) {
      const cp = cls.properties || {};
      const special = cp['특이사항']?.select?.name;
      const dtTs = Date.parse(cp['수업 일시']?.date?.start);
      const min = parseInt(cp['수업 시간(분)']?.select?.name, 10);
      if (sharedTs != null && dtTs >= sharedTs && dtTs <= Date.parse(nowISO)
        && special !== '🚫 취소' && special !== '🟠 보강'
        && cp['무료 수업']?.rollup?.number > 0 && Number.isFinite(min)) completedMinutes += min;
    }

    return new Response(JSON.stringify({
      id: page.id,
      name: stripEmoji(rawName),
      remainingSessions,
      totalSessions: props?.['총 수업 횟수']?.rollup?.number ?? 0,
      remainingHours,
      paidHours,
      timeLedger,
      completedMinutes,
      sharedAt,
      // 앱 숙제는 VIP(숙제 관리 대상) 전용(정책 확정 2026-09-04). 비VIP 학생앱은 숙제 섹션·보관함을 숨긴다.
      homeworkEnabled: !!props?.['VIP']?.checkbox,
      // 숙제 먹이: 노션 학생 DB rollup이 자동 합산. PWA가 sharedAt 게이팅 적용.
      submittedHomeworkFood: props?.['숙제 제출 먹이']?.rollup?.number ?? 0,
      feedbackSeenHomeworkFood: props?.['피드백 확인 먹이']?.rollup?.number ?? 0,
    }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
    });
  }

  // GET /booking/my-classes/:token?month=YYYY-MM (공개, 학생 본인 수업 목록)
  const myClassesMatch = url.pathname.match(/^\/booking\/my-classes\/([^/]+)$/);
  if (myClassesMatch && request.method === 'GET') {
    const token = decodeURIComponent(myClassesMatch[1]);
    const tv = validatePathToken(StudentTokenSchema, token, corsHeaders, '학생 토큰');
    if (!tv.ok) return tv.response;
    const gate = await enforceStudentSession(request, env, corsHeaders, token, 'booking/my-classes');
    if (gate) return gate;
    if (['startMonth', 'endMonth'].some(key => url.searchParams.getAll(key).length > 1)) {
      return errRes(corsHeaders, 400, '조회 기간을 한 번씩 선택해주세요.');
    }
    const qv = validateParams(MyClassesQuerySchema, Object.fromEntries(url.searchParams), corsHeaders);
    if (!qv.ok) return qv.response;
    const { month, startMonth, endMonth } = qv.data;

    const studentRes = await n('POST', `/databases/${STUDENT_DB_ID}/query`, {
      filter: { property: '예약 코드', rich_text: { equals: token } },
      page_size: 2,
    });
    const studentPage = studentRes.results?.[0];
    if (!studentPage) {
      return new Response(JSON.stringify({ error: '등록된 학생이 아닙니다.' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    let classFilter;
    const firstMonth = startMonth || month, lastMonth = endMonth || month;
    if (firstMonth) {
      const [y, m] = lastMonth.split('-').map(Number);
      const nextY = m === 12 ? y + 1 : y;
      const nextM = m === 12 ? 1 : m + 1;
      const nextMonthStart = `${String(nextY).padStart(4, '0')}-${String(nextM).padStart(2, '0')}-01`;
      classFilter = {
        and: [
          { property: '학생', relation: { contains: studentPage.id } },
          { property: '수업 일시', date: { on_or_after: `${firstMonth}-01` } },
          { property: '수업 일시', date: { before: nextMonthStart } },
        ],
      };
    } else {
      classFilter = { property: '학생', relation: { contains: studentPage.id } };
    }

    // 페이지네이션 처리 — 학생이 100개+ 수업 보유 시 누락 방지
    const allClassResults = await queryAllNotion(n, CLASS_DB_ID, {
      filter: classFilter,
      sorts: [{ property: '수업 일시', direction: 'descending' }],
    });
    const rawClasses = allClassResults.map(p => {
      const props = p.properties;
      const dtStr = props['수업 일시']?.date?.start ?? '';
      const date = dtStr.slice(0, 10);
      const tm = dtStr.match(/T(\d{2}):(\d{2})/);
      const startTime = tm ? `${tm[1]}:${tm[2]}` : '';
      const specialNote = props['특이사항']?.select?.name ?? null;
      const lessonTypeId = props['수업 유형']?.relation?.[0]?.id ?? null;
      return {
        id: p.id,
        date,
        startTime,
        durationMin: Number(props['수업 시간(분)']?.select?.name) || 0,
        location: props['수업 장소']?.select?.name ?? null,
        isCancelled: specialNote === '🚫 취소',
        specialNote,
        lessonTypeId,
      };
    });

    // 수업 유형 (1:1 / 2:1) — relation이므로 유니크 ID만 병렬 fetch
    const uniqueTypeIds = [...new Set(rawClasses.map(c => c.lessonTypeId).filter(Boolean))];
    const typeMap = {};
    if (uniqueTypeIds.length > 0) {
      await Promise.all(uniqueTypeIds.map(async id => {
        try {
          const page = await n('GET', `/pages/${id}`);
          typeMap[id] = page.properties?.['수업 유형']?.select?.name ?? null;
        } catch { typeMap[id] = null; }
      }));
    }

    const classes = rawClasses.map(({ lessonTypeId, ...c }) => ({
      ...c,
      classType: lessonTypeId ? (typeMap[lessonTypeId] ?? null) : null,
    }));
    return new Response(JSON.stringify(classes), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // ===== 예약 불가 날짜 관리 (강사용, 인증 필요) =====

  // GET /booking/blocked
  if (url.pathname === '/booking/blocked' && request.method === 'GET') {
    const authErr = await requireJwt(request, env, corsHeaders);
    if (authErr) return authErr;

    const res = await n('POST', `/databases/${BLOCKED_DATES_DB_ID}/query`, {
      sorts: [{ timestamp: 'created_time', direction: 'ascending' }],
      page_size: 100,
    });

    const blocked = (res.results ?? []).map(p => {
      const props = p.properties;
      const d = props?.['날짜']?.date;
      const timesStr = props?.['차단 시간']?.rich_text?.[0]?.plain_text || '';
      return {
        id: p.id,
        type: props?.['반복 유형']?.select?.name || '일회성',
        days: (props?.['반복 요일']?.multi_select ?? []).map(o => o.name),
        start: d?.start,
        end: d?.end,
        memo: props?.['메모']?.title?.[0]?.plain_text || '',
        blockedTimes: timesStr ? timesStr.split(',').map(t => t.trim()).filter(Boolean) : [],
      };
    });

    return new Response(JSON.stringify(blocked), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // POST /booking/blocked
  if (url.pathname === '/booking/blocked' && request.method === 'POST') {
    const authErr = await requireJwt(request, env, corsHeaders);
    if (authErr) return authErr;

    const input = validateBody(BlockedDateSchema, await request.json().catch(() => null), corsHeaders);
    if (!input.ok) return input.response;
    const { type, days, start, end, memo, blockedTimes } = input.data;

    const timeLabel = blockedTimes?.length > 0 ? ` (${blockedTimes.join(', ')})` : '';
    const autoMemo = type === '반복'
      ? `매주 ${(days ?? []).join('·')}${timeLabel}`
      : `${start}${timeLabel}`;

    const properties = {
      '메모': { title: [{ text: { content: memo || autoMemo } }] },
      '반복 유형': { select: { name: type || '일회성' } },
    };

    if (type === '반복' && days?.length > 0) {
      properties['반복 요일'] = { multi_select: days.map(d => ({ name: d })) };
    }
    if (start) {
      properties['날짜'] = { date: { start, ...(end && end !== start ? { end } : {}) } };
    }
    if (blockedTimes?.length > 0) {
      properties['차단 시간'] = { rich_text: [{ text: { content: blockedTimes.join(',') } }] };
    }

    const created = await n('POST', '/pages', {
      parent: { database_id: BLOCKED_DATES_DB_ID },
      properties,
    });

    return new Response(JSON.stringify({ id: created.id }), {
      status: 201,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // DELETE /booking/blocked/:id
  const blockedDeleteMatch = url.pathname.match(/^\/booking\/blocked\/([^/]+)$/);
  if (blockedDeleteMatch && request.method === 'DELETE') {
    const authErr = await requireJwt(request, env, corsHeaders);
    if (authErr) return authErr;

    const blockedId = blockedDeleteMatch[1];
    const idValidation = validatePathToken(NotionPageIdSchema, blockedId, corsHeaders, '예약 불가 날짜 ID');
    if (!idValidation.ok) return idValidation.response;
    const current = await n('GET', `/pages/${blockedId}`);
    if (!pageInDatabase(current, new Set([normalizeId(BLOCKED_DATES_DB_ID)]))) return errRes(corsHeaders, 403, '허용되지 않은 예약 불가 날짜입니다.');
    await n('PATCH', `/pages/${blockedId}`, { archived: true });

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return errRes(corsHeaders, 404, '요청한 항목을 찾을 수 없습니다.');
}

// ===== 숙제 파일 업로드 공통 헬퍼 =====
async function uploadFileToNotion(file, notionToken, authorize = async () => {}) {
  const fileName = file.name || 'file';
  // Notion이 받는 Content-Type은 표준 MIME이어야 한다.
  // MediaRecorder의 `audio/webm;codecs=opus` 처럼 codec 파라미터가 붙으면 Notion이 거부하고,
  // Windows·iOS 등에서 file.type이 빈 문자열일 때도 확장자 기반으로 보정해야 한다.
  // resolveFileMime이 음성·이미지·PDF 모두 처리한다.
  const mimeType = resolveFileMime(file);
  const arrayBuffer = await file.arrayBuffer();

  // 1. Notion file_upload 세션 생성 (일시적 실패는 재시도로 흡수)
  await authorize();
  const session = await makeNotion(notionToken, { beforeRequest: authorize })('POST', '/file_uploads', { mode: 'single_part' });
  await authorize();
  const { id: fileUploadId, upload_url } = session ?? {};
  if (!fileUploadId || !upload_url) {
    throw new Error(session?.message || 'Notion 파일 업로드 세션 생성 실패');
  }

  if (!isNotionUploadUrl(upload_url, fileUploadId)) throw new Error('파일 업로드 주소를 확인할 수 없습니다.');

  // 2. 파일을 upload_url로 전송
  const uploadForm = new FormData();
  uploadForm.append('file', new Blob([arrayBuffer], { type: mimeType }), fileName);
  const uploadRes = await fetch(upload_url, {
    method: 'POST',
    // 자동으로 따라가면 Notion 인증 헤더와 파일이 다른 주소로 유출될 수 있다.
    // Workers에서 지원되는 manual로 받은 뒤 3xx는 아래에서 명시적으로 거부한다.
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${notionToken}`,
      'Notion-Version': '2022-06-28',
    },
    body: uploadForm,
  });
  if (uploadRes.status >= 300 && uploadRes.status < 400) {
    await uploadRes.body?.cancel().catch(() => {});
    throw new Error('파일 업로드 중 허용되지 않은 주소 이동이 감지되었습니다.');
  }
  if (!uploadRes.ok) {
    // 디버깅 정보 강화 — 다음 재발 시 정확한 거부 사유(MIME/size/format)를 확인할 수 있도록
    // 응답 본문 일부를 메시지에 포함. (PWA 토스트 표시 길이 보호용으로 200자 절단)
    const errBody = await uploadRes.text().catch(() => '');
    throw new Error(`Notion 파일 업로드 실패 (${uploadRes.status}, mime=${mimeType}): ${errBody.slice(0, 200)}`);
  }

  await uploadRes.body?.cancel().catch(() => {});
  await authorize();
  return { fileUploadId, fileName, size: file.size };
}

// ===== 숙제 라우트 핸들러 =====
async function handleHomeworkRoutes(request, env, corsHeaders, url, ctx) {
  // 학생 토큰 기반 라우트만 IP rate limit (업로드는 정상 사용량이 있어 한도 완화)
  // feedback-seen도 토큰 라우트라 포함(기존 정규식에서 누락돼 있었음).
  const isStudentTokenPath = /^\/homework\/(student(-upload)?|feedback-seen)\//.test(url.pathname);
  if (isStudentTokenPath) {
    const isUpload = url.pathname.startsWith('/homework/student-upload/');
    const limit = isUpload ? 30 : 60;
    if (!(await rateLimitCheck(env, `hw:${clientIp(request)}`, limit, 60))) {
      return errRes(corsHeaders, 429, '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.');
    }
    // 학생 세션 게이트(soft/hard) — 숙제 학생 라우트 공통
    const tkMatch = url.pathname.match(/^\/homework\/(?:student-upload|student|feedback-seen)\/([^/]+)/);
    const tk = tkMatch ? decodeURIComponent(tkMatch[1]) : '';
    const gate = await enforceStudentSession(request, env, corsHeaders, tk, `homework ${url.pathname}`);
    if (gate) return gate;
  }

  const n = studentNotion(request, env);

  // 학생 토큰으로 학생 페이지 조회 (공통)
  async function findStudentByToken(token) {
    const res = await n('POST', `/databases/${STUDENT_DB_ID}/query`, {
      filter: { property: '예약 코드', rich_text: { equals: token } },
      page_size: 2,
    });
    return res.results?.[0] ?? null;
  }

  // Notion 파일을 attachment 응답으로 스트림 — URL 만료(7일)·소유권 누출 방지를 위해 클라엔
  // Notion 임시 URL을 노출하지 않고 항상 Worker proxy를 통해 다운로드한다.
  async function streamNotionFile(sourceUrl, fileName) {
    if (!isSafeExternalUrl(sourceUrl) || new URL(sourceUrl).protocol !== 'https:') return errRes(corsHeaders, 403, '허용되지 않은 파일 주소입니다.');
    await requireCurrentStudentAccess(request, env);
    const upstream = await fetch(sourceUrl, { redirect: 'manual' });
    try { await requireCurrentStudentAccess(request, env); }
    catch (error) { await upstream.body?.cancel().catch(() => {}); throw error; }
    // 3xx도 실패로 처리한다. 검증되지 않은 Location을 따라가지 않는다.
    if (!upstream.ok || !upstream.body) {
      await upstream.body?.cancel().catch(() => {});
      return errRes(corsHeaders, 502, '파일을 가져올 수 없습니다.');
    }
    const contentType = upstream.headers.get('Content-Type') || 'application/octet-stream';
    const contentLength = upstream.headers.get('Content-Length');
    // RFC 5987 한글 파일명 인코딩 (ASCII fallback + filename*= UTF-8)
    const asciiName = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'");
    const dispo = `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
    const headers = {
      ...corsHeaders,
      'Content-Type': contentType,
      'Content-Disposition': dispo,
      'Cache-Control': 'private, no-store',
    };
    if (contentLength) headers['Content-Length'] = contentLength;
    return new Response(upstream.body, { status: 200, headers });
  }

  // 숙제 파일 업로드·제출 실패를 강사에게 즉시 알린다.
  //
  // 왜: 학생 화면엔 실패 토스트 한 줄이 전부라 화면을 나가면 아무 흔적도 남지 않았다.
  // 2026-08-01 학생 3명이 제출에 실패했을 때 "어떤 파일을 올리다 무엇 때문에 막혔는지"를
  // 사후에 확인할 방법이 전혀 없었다. 파일명·크기·실제 거부 사유까지 담아 추측을 없앤다.
  async function alertHomeworkFailure({ studentPage, file, stage, reason }) {
    const name = stripEmoji(studentPage?.properties?.['이름']?.title?.[0]?.plain_text ?? '학생');
    const fileName = file?.name || '';
    const size = Number(file?.size);
    const fileDesc = fileName
      ? `📄 ${fileName} (${size > 0 ? `${(size / 1024 / 1024).toFixed(1)}MB` : '크기 불명'}, ${file?.type || 'mime 불명'})`
      : '';
    await sendAlert(env, {
      level: 'warn',
      title: '⚠️ 숙제 제출 실패',
      message: [`👤 ${name}`, fileDesc, `⛔ ${stage}: ${String(reason || '').slice(0, 300)}`]
        .filter(Boolean).join('\n'),
      tags: ['warning', 'homework'],
      dedupKey: `hwfail:${name}:${fileName}:${stage}`,
      ttlSeconds: 300,
    });
  }

  // POST /homework/upload — 강사용 파일 업로드 (JWT 인증)
  if (url.pathname === '/homework/upload' && request.method === 'POST') {
    const authErr = await requireJwt(request, env, corsHeaders);
    if (authErr) return authErr;
    try {
      const formData = await request.formData();
      const file = formData.get('file');
      // JWT 신뢰하더라도 토큰 탈취·잘못된 클라이언트 발송 대비해 동일 검증.
      // `size`는 클라이언트가 보낸 원본 바이트 수 — 전송 중 잘림 탐지용.
      const v = validateFileUpload(file, formData.get('size'));
      if (!v.ok) return errRes(corsHeaders, v.status, v.error);
      const content = await validateFileContent(file);
      if (!content.ok) return errRes(corsHeaders, content.status, content.error);
      const result = await uploadFileToNotion(file, env.NOTION_TOKEN);
      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    } catch (e) {
      return new Response(JSON.stringify({ error: e.message }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  }

  // GET /homework/:hwId/file?name=&kind=submit|feedback — 강사용 파일 다운로드 (JWT 인증)
  // proxy 방식 — 클라이언트가 Notion 임시 URL을 절대 보지 못하게 항상 Worker 경유.
  const teacherFileMatch = url.pathname.match(/^\/homework\/([^/]+)\/file$/);
  if (teacherFileMatch && request.method === 'GET') {
    const authErr = await requireJwt(request, env, corsHeaders);
    if (authErr) return authErr;
    const homeworkId = teacherFileMatch[1];
    const hv = validatePathToken(NotionPageIdSchema, homeworkId, corsHeaders, '숙제 ID');
    if (!hv.ok) return hv.response;
    const fileName = url.searchParams.get('name') || '';
    const kind = url.searchParams.get('kind');
    if (!fileName || fileName.length > 256) {
      return errRes(corsHeaders, 400, 'name 쿼리 파라미터가 필요합니다.');
    }
    if (kind !== 'submit' && kind !== 'feedback' && kind !== 'assignment') {
      return errRes(corsHeaders, 400, 'kind는 submit / feedback / assignment 이어야 합니다.');
    }
    try {
      const hwPage = await n('GET', `/pages/${homeworkId}`);
      if (!pageInDatabase(hwPage, new Set([normalizeId(HOMEWORK_DB_ID)]))) return errRes(corsHeaders, 403, '허용되지 않은 숙제입니다.');
      const propName = kind === 'submit' ? '학생 제출 파일'
                     : kind === 'feedback' ? '피드백 파일'
                     : '과제 파일';
      const files = hwPage.properties?.[propName]?.files ?? [];
      const target = files.find(f => f.name === fileName);
      if (!target) return errRes(corsHeaders, 404, '파일을 찾을 수 없습니다.');
      const sourceUrl = target.file?.url || target.external?.url;
      if (!sourceUrl) return errRes(corsHeaders, 500, '파일 URL을 얻을 수 없습니다.');
      return await streamNotionFile(sourceUrl, fileName);
    } catch (e) {
      return errRes(corsHeaders, 500, e.message);
    }
  }

  // Return only names and byte counts; signed Notion URLs stay on the server.
  const teacherSizes = url.pathname.match(/^\/homework\/([^/]+)\/file-sizes$/);
  const studentSizes = url.pathname.match(/^\/homework\/student\/([^/]+)\/([^/]+)\/file-sizes$/);
  if ((teacherSizes || studentSizes) && request.method === 'GET') {
    if (teacherSizes) {
      const denial = await requireJwt(request, env, corsHeaders);
      if (denial) return denial;
    }
    const homeworkId = teacherSizes ? teacherSizes[1] : studentSizes[2];
    const validation = validatePathToken(NotionPageIdSchema, homeworkId, corsHeaders, '숙제 ID');
    if (!validation.ok) return validation.response;
    const kind = url.searchParams.get('kind') || (teacherSizes ? 'feedback' : 'submit');
    const properties = { submit: '학생 제출 파일', feedback: '피드백 파일', assignment: '과제 파일' };
    if (!Object.hasOwn(properties, kind)) return errRes(corsHeaders, 400, '올바른 파일 종류를 선택해주세요.');
    let student;
    if (studentSizes) {
      const token = decodeURIComponent(studentSizes[1]);
      const tv = validatePathToken(StudentTokenSchema, token, corsHeaders, '학생 토큰');
      if (!tv.ok) return tv.response;
      student = await findStudentByToken(token);
      if (!student) return errRes(corsHeaders, 404, '등록된 학생이 아닙니다.');
    }
    const page = await n('GET', '/pages/' + homeworkId);
    if (!pageInDatabase(page, new Set([normalizeId(HOMEWORK_DB_ID)]))) return errRes(corsHeaders, 403, '허용되지 않은 숙제입니다.');
    if (student && !(page.properties?.['학생']?.relation || []).some(item => normalizeId(item.id) === normalizeId(student.id))) {
      return errRes(corsHeaders, 403, '이 숙제에 접근할 권한이 없습니다.');
    }
    try {
      const files = await readHomeworkFileSizes(page.properties?.[properties[kind]]?.files || [], {
        notion: n, authorize: () => requireCurrentStudentAccess(request, env),
      });
      await requireCurrentStudentAccess(request, env);
      return new Response(JSON.stringify({ files }), { headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } });
    } catch (error) {
      if (error instanceof HomeworkFileLimitError) return errRes(corsHeaders, error.status, error.message);
      throw error;
    }
  }

  // POST /homework/notify-assign, /homework/notify-feedback — 학생에게 카카오 알림톡 발송 (JWT 인증)
  // 템플릿 ID 또는 Solapi Secret 미설정 시 no-op, 학생 전화번호 없으면 skip
  const notifyAssign = url.pathname === '/homework/notify-assign' && request.method === 'POST';
  const notifyFeedback = url.pathname === '/homework/notify-feedback' && request.method === 'POST';
  if (notifyAssign || notifyFeedback) {
    const authErr = await requireJwt(request, env, corsHeaders);
    if (authErr) return authErr;
    const body = await request.json().catch(() => ({}));
    const homeworkId = body.homeworkId;
    if (!homeworkId) {
      return new Response(JSON.stringify({ error: 'homeworkId 필수' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    try {
      const hwPage = await n('GET', `/pages/${homeworkId}`);
      if (!pageInDatabase(hwPage, new Set([normalizeId(HOMEWORK_DB_ID)]))) return errRes(corsHeaders, 403, '허용되지 않은 숙제입니다.');
      const title = hwPage.properties?.['제목']?.title?.[0]?.plain_text ?? '숙제';
      const studentId = hwPage.properties?.['학생']?.relation?.[0]?.id;
      if (!studentId) {
        return new Response(JSON.stringify({ ok: false, reason: 'no_student' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const studentPage = await n('GET', `/pages/${studentId}`);
      const name = stripEmoji(studentPage.properties?.['이름']?.title?.[0]?.plain_text ?? '');
      const phone = (studentPage.properties?.['전화번호']?.phone_number ?? '').replace(/-/g, '');
      const appDenied = await studentAppGrantDenial(env, corsHeaders, studentId);
      if (appDenied) return new Response(JSON.stringify({ ok: false, sent: false, delivery: 'failed', reason: 'student_app_not_provided' }), { status: appDenied.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      if (!phone) {
        void queueNotificationRecord(env, ctx, { kind: notifyAssign ? 'homework-assign' : 'homework-feedback', referenceId: homeworkId }, { state: 'failed', reason: 'no_phone' });
        return new Response(JSON.stringify({ ok: false, reason: 'no_phone' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      let notice;
      try {
        const token = (studentPage.properties?.['예약 코드']?.rich_text || []).map(part => part.plain_text ?? part.text?.content ?? '').join('');
        notice = await studentHomeworkNotification(env, { studentId, token, kind: notifyAssign ? 'assign' : 'feedback' });
      } catch {
        return new Response(JSON.stringify({ ok: false, sent: false, delivery: 'failed', reason: 'student_notice_not_configured',
          error: '숙제는 저장되었지만 학생앱 알림 연결을 확인하지 못했습니다. 연결 설정을 확인해 주세요.' }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      const delivery = await sendKakaoAlert(env, {
        to: phone,
        templateId: notice.templateId,
        variables: {
          '#{이름}': name,
          '#{숙제제목}': title,
          ...notice.variables,
        },
      });
      void queueNotificationRecord(env, ctx, { kind: notifyAssign ? 'homework-assign' : 'homework-feedback', referenceId: homeworkId }, delivery);
      if (!delivery.ok) await reportNotificationFailure(env, ctx, 'homework-kakao');
      return new Response(JSON.stringify(delivery.ok
        ? { ok: true, sent: true, delivery: 'accepted' }
        : { ok: false, sent: false, delivery: delivery.state, reason: delivery.reason,
          error: delivery.state === 'unknown'
            ? '숙제는 저장되었지만 알림 접수 여부를 확인할 수 없습니다. 중복 발송 전 수신 여부를 확인해 주세요.'
            : '숙제는 저장되었지만 알림을 보내지 못했습니다.',
        }), {
        status: delivery.ok ? 200 : delivery.reason === 'solapi_not_configured' ? 503 : 502,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    } catch (e) {
      console.error('[notify-homework] 오류:', e.message);
      return new Response(JSON.stringify({ ok: false, error: e.message }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  }

  // POST /homework/student-upload/:token — 학생용 파일 업로드 (예약 코드 인증)
  const studentUploadMatch = url.pathname.match(/^\/homework\/student-upload\/([^/]+)$/);
  if (studentUploadMatch && request.method === 'POST') {
    const token = decodeURIComponent(studentUploadMatch[1]);
    const tv = validatePathToken(StudentTokenSchema, token, corsHeaders, '학생 토큰');
    if (!tv.ok) return tv.response;
    const studentPage = await findStudentByToken(token);
    if (!studentPage) {
      return new Response(JSON.stringify({ error: '등록된 학생이 아닙니다.' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    let file = null;
    try {
      const formData = await request.formData();
      file = formData.get('file');
      // 익명 라우트라 검증 핵심: size 상한(lib/upload.js MAX_FILE_BYTES) + MIME 화이트리스트.
      // `size`는 클라이언트가 보낸 원본 바이트 수 — 전송 중 잘림 탐지용.
      const v = validateFileUpload(file, formData.get('size'));
      if (!v.ok) {
        // 거절도 알린다 — 학생이 지금 못 올리고 있다는 사실을 강사가 알아야 안내할 수 있다.
        await alertHomeworkFailure({ studentPage, file, stage: '사전 검증', reason: v.error });
        return errRes(corsHeaders, v.status, v.error);
      }
      const content = await validateFileContent(file);
      if (!content.ok) return errRes(corsHeaders, content.status, content.error);
      const result = await uploadFileToNotion(file, env.NOTION_TOKEN, () => requireCurrentStudentAccess(request, env));
      const uploadReceipt = await signTypedToken(env.JWT_SECRET, 'homework-upload', studentPage.id, 3600, {
        uploadId: result.fileUploadId, fileName: result.fileName, fileSize: file.size,
      });
      return new Response(JSON.stringify({ ...result, uploadReceipt }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    } catch (e) {
      if (e instanceof StudentAppAccessError) throw e;
      await alertHomeworkFailure({ studentPage, file, stage: 'Notion 업로드', reason: e.message });
      const error = e.message === '파일 업로드 중 허용되지 않은 주소 이동이 감지되었습니다.'
        ? '파일 업로드 중 허용되지 않은 주소 이동이 감지되었습니다.'
        : '파일 업로드를 완료하지 못했습니다. 잠시 후 다시 시도해주세요.';
      return new Response(JSON.stringify({ error }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  }

  // GET /homework/student/:token — 학생 숙제 목록
  const studentHomeworkMatch = url.pathname.match(/^\/homework\/student\/([^/]+)$/);
  if (studentHomeworkMatch && request.method === 'GET') {
    const token = decodeURIComponent(studentHomeworkMatch[1]);
    const tv = validatePathToken(StudentTokenSchema, token, corsHeaders, '학생 토큰');
    if (!tv.ok) return tv.response;
    const studentPage = await findStudentByToken(token);
    if (!studentPage) {
      return new Response(JSON.stringify({ error: '등록된 학생이 아닙니다.' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    // 페이지네이션 처리 — 누적 숙제 100개+ 보유 시 누락 방지
    const allHomework = await queryAllNotion(n, HOMEWORK_DB_ID, {
      filter: { property: '학생', relation: { contains: studentPage.id } },
      sorts: [{ timestamp: 'created_time', direction: 'descending' }],
    });
    return new Response(JSON.stringify(allHomework.map(studentHomeworkPage)), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // POST /homework/student/:token/:id/submit — 학생 숙제 제출
  const submitMatch = url.pathname.match(/^\/homework\/student\/([^/]+)\/([^/]+)\/submit$/);
  if (submitMatch && request.method === 'POST') {
    const token = decodeURIComponent(submitMatch[1]);
    const homeworkId = submitMatch[2];
    const tv = validatePathToken(StudentTokenSchema, token, corsHeaders, '학생 토큰');
    if (!tv.ok) return tv.response;
    const hv = validatePathToken(NotionPageIdSchema, homeworkId, corsHeaders, '숙제 ID');
    if (!hv.ok) return hv.response;
    const studentPage = await findStudentByToken(token);
    if (!studentPage) {
      return new Response(JSON.stringify({ error: '등록된 학생이 아닙니다.' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const rawBody = await request.json().catch(() => ({}));
    const bv = validateBody(HomeworkSubmitSchema, rawBody, corsHeaders);
    if (!bv.ok) return bv.response;
    const body = bv.data;
    // files: [{fileUploadId, fileName}] — 새로 추가할 파일 (최대 10개)
    // deleteFileNames: [string] — 삭제할 기존 파일 이름 목록
    const newFiles = Array.isArray(body.files) ? body.files : [];
    const newFileSizes = [];
    for (const file of newFiles) {
      const receipt = await verifyTypedToken(env.JWT_SECRET, file.uploadReceipt, 'homework-upload');
      if (!receipt || normalizeId(receipt.sub) !== normalizeId(studentPage.id)
        || receipt.uploadId !== file.fileUploadId || receipt.fileName !== file.fileName) {
        return errRes(corsHeaders, 403, '직접 업로드한 파일만 제출할 수 있습니다. 파일을 다시 선택해주세요.');
      }
      // Older receipts did not contain a signed size. Resolve their trusted upload ID.
      if (Number.isSafeInteger(receipt.fileSize) && receipt.fileSize > 0) newFileSizes.push({ name: file.fileName, size: receipt.fileSize });
      else newFileSizes.push({ name: file.fileName, uploadId: file.fileUploadId });
    }
    const deleteFileNamesSet = new Set(Array.isArray(body.deleteFileNames) ? body.deleteFileNames : []);

    // 기존 제출 파일 조회 + 소유권 확인
    const currentPage = await n('GET', `/pages/${homeworkId}`);
    if (!pageInDatabase(currentPage, new Set([normalizeId(HOMEWORK_DB_ID)]))) return errRes(corsHeaders, 403, '허용되지 않은 숙제입니다.');
    const hwStudentIds = (currentPage.properties?.['학생']?.relation ?? []).map(r => r.id);
    if (!hwStudentIds.includes(studentPage.id)) {
      return new Response(JSON.stringify({ error: '이 숙제에 접근할 권한이 없습니다.' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    // 피드백완료 후에는 학생 수정 차단 — 파일 추가·삭제 모두 거부.
    const currentStatus = currentPage.properties?.['제출 상태']?.select?.name;
    if (currentStatus === '피드백완료') {
      return new Response(JSON.stringify({ error: '강사 피드백이 완료되어 더 이상 수정할 수 없습니다.', code: 'homework_feedback_locked' }), {
        status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const keptFiles = (currentPage.properties?.['학생 제출 파일']?.files ?? [])
      .filter(f => !deleteFileNamesSet.has(f.name));

    const totalCount = keptFiles.length + newFiles.length;
    if (newFiles.length > 0 && totalCount > MAX_HOMEWORK_FILES) {
      return new Response(JSON.stringify({ error: `파일은 최대 ${MAX_HOMEWORK_FILES}개까지 가능합니다.` }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (newFiles.length > 0) {
      try {
        const options = { notion: n, authorize: () => requireCurrentStudentAccess(request, env) };
        const keptSizes = await readHomeworkFileSizes(keptFiles, options);
        const addedSizes = [];
        for (const file of newFileSizes) {
          if (file.size) addedSizes.push(file);
          else addedSizes.push(...await readHomeworkFileSizes([{ name: file.name, type: 'file_upload', file_upload: { id: file.uploadId } }], options));
        }
        validateHomeworkFileTotals([...keptSizes, ...addedSizes]);
      } catch (error) {
        if (error instanceof HomeworkFileLimitError) return errRes(corsHeaders, error.status, error.message);
        throw error;
      }
    }
    const nowIso = new Date().toISOString();
    // 파일이 0개이면 제출 취소 (미제출로 복귀)
    const newStatus = totalCount === 0 ? '미제출' : '제출완료';
    // 동명 파일 충돌 방지 — 다운로드/미리보기가 파일을 이름으로 식별하므로(노션 files 속성은
    // 동명 파일을 허용) 같은 이름이 둘 이상이면 전부 첫 번째로만 조회되는 버그가 생긴다.
    // 기존 파일 이름은 보존되고(먼저 옴) 새 파일에만 ` (2)` 접미사가 붙어 유일화된다.
    const mergedFiles = [
      ...keptFiles,
      ...newFiles.map(({ fileUploadId, fileName }) => ({
        name: fileName || 'audio.mp3',
        type: 'file_upload',
        file_upload: { id: fileUploadId },
      })),
    ];
    const mergedNames = dedupeFileNames(mergedFiles.map(f => f.name));
    mergedFiles.forEach((f, i) => { f.name = mergedNames[i]; });
    // Notion이 흔들리면 여기서 재시도로 흡수된다. 끝내 실패해도 던지지 않고 아래
    // alertHomeworkFailure까지 반드시 도달시킨다 — 예전엔 응답이 JSON이 아닐 때
    // .json()이 먼저 터져서 정작 이 실패 알림이 실행되지 못했다.
    let updateData;
    let updateOk = true;
    let updateStatus = 200;
    try {
      updateData = await n('PATCH', `/pages/${homeworkId}`, {
        properties: {
          '제출 상태': { select: { name: newStatus } },
          '학생 제출 파일': {
            files: mergedFiles,
          },
          제출일: totalCount > 0 ? { date: { start: nowIso } } : { date: null },
          // 학생 첫 제출 시점만 기록 — 이후 파일 추가/삭제로는 갱신되지 않아 먹이 중복 지급 방지.
          ...(totalCount > 0 && !currentPage.properties?.['제출 먹이 마크']?.date?.start
            ? { '제출 먹이 마크': { date: { start: nowIso } } }
            : {}),
        },
      });
      if (updateData?.object === 'error') {
        updateOk = false;
        updateStatus = updateData.status || 400;
      }
    } catch (e) {
      if (e instanceof StudentAppAccessError) throw e;
      updateOk = false;
      updateStatus = 502;
      updateData = { object: 'error', message: e.message };
    }

    // 파일은 올라갔는데 페이지 반영에서 실패한 경우 — 학생 눈엔 "제출 실패"로만 보이고
    // 노션엔 흔적이 없어 가장 진단하기 어려운 구간이다. 응답 본문까지 담아 알린다.
    if (!updateOk) {
      await alertHomeworkFailure({
        studentPage,
        file: null,
        stage: 'Notion 제출 반영',
        reason: `${updateStatus} ${JSON.stringify(updateData).slice(0, 200)}`,
      });
    }

    let notificationWarning;
    // 실제 새 파일이 업로드된 제출완료 상태일 때만 강사에게 ntfy 알림
    if (updateOk && newStatus === '제출완료' && newFiles.length > 0) {
      const studentName = stripEmoji(studentPage.properties?.['이름']?.title?.[0]?.plain_text ?? '학생');
      const homeworkTitle = currentPage.properties?.['제목']?.title?.[0]?.plain_text ?? '숙제';
      const fileDesc = newFiles.length === 1 ? '파일 1개' : `파일 ${newFiles.length}개`;
      const delivery = await sendNtfy(
        env,
        `${studentName} 학생이 "${homeworkTitle}" 숙제를 제출했습니다. (${fileDesc})`,
        '숙제 제출',
        ctx,
        { kind: 'homework-submit', referenceId: homeworkId }
      );
      if (!delivery.ok) notificationWarning = '숙제는 저장되었습니다. 강사 알림 접수를 확인하지 못했습니다.';
    }

    return new Response(JSON.stringify(updateOk
      ? { ...studentHomeworkPage(updateData), ...(notificationWarning ? { notificationWarning } : {}) }
      : { error: '숙제 저장에 실패했습니다. 다시 시도해주세요.' }), {
      status: updateOk ? 200 : updateStatus,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // GET /homework/student/:token/:hwId/file?name=&kind=submit|feedback — 학생 파일 다운로드 (예약 코드 인증)
  // proxy 방식 — 클라이언트는 Notion 임시 URL을 보지 못함. 소유권(학생-숙제 relation) 검증 필수.
  const studentFileMatch = url.pathname.match(/^\/homework\/student\/([^/]+)\/([^/]+)\/file$/);
  if (studentFileMatch && request.method === 'GET') {
    const token = decodeURIComponent(studentFileMatch[1]);
    const homeworkId = studentFileMatch[2];
    const tv = validatePathToken(StudentTokenSchema, token, corsHeaders, '학생 토큰');
    if (!tv.ok) return tv.response;
    const hv = validatePathToken(NotionPageIdSchema, homeworkId, corsHeaders, '숙제 ID');
    if (!hv.ok) return hv.response;
    const fileName = url.searchParams.get('name') || '';
    const kind = url.searchParams.get('kind');
    if (!fileName || fileName.length > 256) {
      return errRes(corsHeaders, 400, 'name 쿼리 파라미터가 필요합니다.');
    }
    if (kind !== 'submit' && kind !== 'feedback' && kind !== 'assignment') {
      return errRes(corsHeaders, 400, 'kind는 submit / feedback / assignment 이어야 합니다.');
    }
    const studentPage = await findStudentByToken(token);
    if (!studentPage) return errRes(corsHeaders, 404, '등록된 학생이 아닙니다.');
    try {
      const hwPage = await n('GET', `/pages/${homeworkId}`);
      if (!pageInDatabase(hwPage, new Set([normalizeId(HOMEWORK_DB_ID)]))) return errRes(corsHeaders, 403, '허용되지 않은 숙제입니다.');
      // 소유권: 이 숙제가 그 학생 것인지 relation 검증.
      const hwStudentIds = (hwPage.properties?.['학생']?.relation ?? []).map(r => r.id);
      if (!hwStudentIds.includes(studentPage.id)) {
        return errRes(corsHeaders, 403, '이 숙제에 접근할 권한이 없습니다.');
      }
      const propName = kind === 'submit' ? '학생 제출 파일'
                     : kind === 'feedback' ? '피드백 파일'
                     : '과제 파일';
      const files = hwPage.properties?.[propName]?.files ?? [];
      const target = files.find(f => f.name === fileName);
      if (!target) return errRes(corsHeaders, 404, '파일을 찾을 수 없습니다.');
      const sourceUrl = target.file?.url || target.external?.url;
      if (!sourceUrl) return errRes(corsHeaders, 500, '파일 URL을 얻을 수 없습니다.');
      return await streamNotionFile(sourceUrl, fileName);
    } catch (e) {
      if (e instanceof StudentAppAccessError) throw e;
      return errRes(corsHeaders, 502, '파일을 가져오지 못했습니다. 잠시 후 다시 시도해주세요.');
    }
  }

  // POST /homework/feedback-seen/:token — 학생이 피드백완료 숙제를 처음 열어본 시점 기록
  // body: { homeworkId } — 두 번째 호출부터는 idempotent하게 스킵 (먹이 중복 방지)
  const feedbackSeenMatch = url.pathname.match(/^\/homework\/feedback-seen\/([^/]+)$/);
  if (feedbackSeenMatch && request.method === 'POST') {
    const token = decodeURIComponent(feedbackSeenMatch[1]);
    const tv = validatePathToken(StudentTokenSchema, token, corsHeaders, '학생 토큰');
    if (!tv.ok) return tv.response;
    const body = await request.json().catch(() => ({}));
    const homeworkId = body.homeworkId;
    const hv = validatePathToken(NotionPageIdSchema, homeworkId, corsHeaders, '숙제 ID');
    if (!hv.ok) return hv.response;
    const studentPage = await findStudentByToken(token);
    if (!studentPage) {
      return new Response(JSON.stringify({ error: '등록된 학생이 아닙니다.' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const hwPage = await n('GET', `/pages/${homeworkId}`);
    if (!pageInDatabase(hwPage, new Set([normalizeId(HOMEWORK_DB_ID)]))) return errRes(corsHeaders, 403, '허용되지 않은 숙제입니다.');
    const hwStudentIds = (hwPage.properties?.['학생']?.relation ?? []).map(r => r.id);
    if (!hwStudentIds.includes(studentPage.id)) {
      return new Response(JSON.stringify({ error: '이 숙제에 접근할 권한이 없습니다.' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const status = hwPage.properties?.['제출 상태']?.select?.name;
    const already = hwPage.properties?.['피드백 확인일']?.date?.start;
    // 피드백완료 상태이고 아직 확인일이 비어있을 때만 기록 (race condition: 동시 호출이 와도 두 번째는 skip)
    if (status === '피드백완료' && !already) {
      const recorded = await n('PATCH', `/pages/${homeworkId}`, {
        properties: { '피드백 확인일': { date: { start: new Date().toISOString() } } },
      });
      if (recorded?.object === 'error') {
        return errRes(corsHeaders, 502, '피드백 확인을 기록하지 못했습니다. 잠시 후 다시 시도해주세요.');
      }
      return new Response(JSON.stringify({ ok: true, recorded: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ ok: true, recorded: false }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return new Response(JSON.stringify({ error: '요청한 항목을 찾을 수 없습니다.' }), {
    status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// ===== 게임 라우트 (Notion과 분리) =====
// /game/event(AE 유입측정) · /game/auth/*(OAuth 소셜로그인) · /game/me(D1 회원 게임데이터).
// 학생 토큰 기반 /game/best·GAME_BEST_DB(Notion)는 제거됨 — 게임은 플레이어를 구분하지 않는다(2026-07-12).
// ── 게임 지표 대시보드(라이브) — worker/lib/gameDashboard.js 공용 렌더 사용 ──
// key 시크릿 상수시간 비교(타이밍 누출 방지). 데이터: AE(토큰 fetch) + D1(GAME_DB 바인딩).
function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function aeQueryAll(env, maxDays) {
  if (!env.CF_ANALYTICS_TOKEN) return null;
  const ae = sql => queryRows(env, sql, fetch);
  const DS = 'tone_game_events', W = `timestamp > NOW() - INTERVAL '${maxDays}' DAY`, B = "toStartOfInterval(timestamp, INTERVAL '1' DAY)";
  const [ev, ch, src, mp, ms, id] = await Promise.all([
    ae(`SELECT ${B} AS day, blob1 AS k, SUM(_sample_interval) AS n FROM ${DS} WHERE ${W} GROUP BY day, k`),
    ae(`SELECT ${B} AS day, blob2 AS k, SUM(_sample_interval) AS n FROM ${DS} WHERE blob1='cta_play_link' AND ${W} GROUP BY day, k`),
    ae(`SELECT ${B} AS day, blob3 AS k, SUM(_sample_interval) AS n FROM ${DS} WHERE blob1='enter' AND ${W} GROUP BY day, k`),
    ae(`SELECT ${B} AS day, blob2 AS k, SUM(_sample_interval) AS n FROM ${DS} WHERE blob1='run_start' AND ${W} GROUP BY day, k`),
    ae(`SELECT ${B} AS day, blob2 AS k, SUM(double1*_sample_interval) AS sv, SUM(_sample_interval) AS sn FROM ${DS} WHERE blob1='run_end' AND ${W} GROUP BY day, k`),
    ae(`SELECT ${B} AS day, blob4 AS k, SUM(_sample_interval) AS n FROM ${DS} WHERE blob1='run_start' AND ${W} GROUP BY day, k`),
  ]);
  return assembleByDay({ ev, ch, src, mp, ms, id }, maxDays, Date.now());
}
async function handleGameDashboard(request, env, url) {
  const access = await dashboardAccess(request, env, {
    compareSecret: timingSafeEqual,
    limit: () => rateLimitCheck(env, `dashboard:ip:${clientIp(request)}`, 5, 600),
    // handleFetch의 boundedRequest가 이 폼 스트림을 먼저 4KiB로 제한한다.
    readText: (req) => req.text(),
  });
  if (access.response) return access.response;
  const H = access.headers;
  const MAX_DAYS = 30;
  const now = new Date();
  const { days } = assembleByDay({}, MAX_DAYS, now.getTime());
  const [events, accounts] = await Promise.all([
    aeQueryAll(env, MAX_DAYS).catch(() => null),
    queryDashboardMembers(env.GAME_DB, days[0]).catch(() => null),
  ]);
  const body = renderDashboard({
    byDay: events?.byDay ?? null, days, members: accounts?.members ?? null, totals: accounts?.totals,
    maxDays: MAX_DAYS, generatedAt: now.toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
    source: '워커 라이브(/game/dashboard)',
  }, { nonce: access.nonce });
  return new Response(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>성조게임 Analytics</title></head><body style="margin:0">${body}</body></html>`, { headers: H });
}

async function handleGameRoutes(request, env, corsHeaders, url) {
  // 공유 네트워크에서도 익명 이벤트가 로그인·기록 저장 한도를 소진하지 않게 분리한다.
  const quota = url.pathname === '/game/event' ? 'game-event' : 'game';
  if (!(await rateLimitCheck(env, `${quota}:${clientIp(request)}`, 60, 60))) {
    return errRes(corsHeaders, 429, '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.');
  }

  // 대시보드: 깨끗한 GET 주소 + 동일 출처 POST 로그인 + 짧은 HttpOnly 세션.
  if (url.pathname === '/game/dashboard' && ['GET', 'POST'].includes(request.method)) {
    return handleGameDashboard(request, env, url);
  }

  // ※ GET /game/tone-words/:difficulty 라우트는 제거됨 (2026-06-10).
  //   단어 풀의 단일 출처가 03_data/tone-words/tone-words.csv → 빌드 시 PWA 번들에 포함되도록 전환.
  //   더 이상 워커가 Notion 단어 DB를 조회하지 않는다. (PWA는 fetchToneWords 로컬 반환)

  // POST /game/event — 게임 이벤트 카운터(유입 깔때기 측정) → Workers Analytics Engine(GAME_AE).
  // 익명(PII 없음)·fire-and-forget. 바인딩 미설정이면 no-op으로 ok(클라이언트는 결과에 무관심).
  // DNT/GPC 브라우저는 익명 이벤트도 집계하지 않는다.
  if (url.pathname === '/game/event' && request.method === 'POST') {
    if (request.headers.get('DNT') === '1' || request.headers.get('Sec-GPC') === '1') return new Response(null, { status: 204, headers: corsHeaders });
    const body = await request.json().catch(() => null);
    const parsed = GameEventSchema.safeParse(body);
    if (!parsed.success) return errRes(corsHeaders, 400, '잘못된 이벤트입니다.');
    try {
      env.GAME_AE?.writeDataPoint({
        blobs: [parsed.data.e, parsed.data.m || '', parsed.data.src || '', parsed.data.k || ''],
        doubles: [typeof parsed.data.v === 'number' ? parsed.data.v : 0],
        indexes: [parsed.data.e],
      });
    } catch { /* 측정 실패는 무시 — 게임에 영향 없음 */ }
    return new Response(JSON.stringify({ ok: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  // ===== 게임 계정(독립실행) — 카카오·구글 소셜 로그인 (OAuth BFF) + 게임데이터 =====
  // GET /game/auth/:provider/start?redirect=<복귀대상> — state 발급 후 제공자 인가 페이지로 302.
  const authStartMatch = url.pathname.match(/^\/(?:game|finder)\/auth\/([^/]+)\/start$/);
  if (authStartMatch && request.method === 'GET') {
    const provider = authStartMatch[1];
    if (!isSocialProvider(provider)) return errRes(corsHeaders, 404, '지원하지 않는 로그인입니다.');
    if (!(await rateLimitCheck(env, `gameauth:ip:${clientIp(request)}`, 30, 600))) {
      return errRes(corsHeaders, 429, '잠시 후 다시 시도해주세요.');
    }
    const clientId = provider === 'kakao' ? env.GAME_KAKAO_REST_KEY : env.GAME_GOOGLE_CLIENT_ID;
    if (!clientId) return errRes(corsHeaders, 501, '로그인이 아직 설정되지 않았습니다.');
    if (!env.JWT_SECRET) return errRes(corsHeaders, 500, '서버 설정 오류입니다.'); // state 서명 키
    const app = url.pathname.startsWith('/finder/') ? 'finder' : undefined;
    const intents = url.searchParams.getAll('intent');
    const intent = intents[0];
    if (intents.length > 1 || (intent !== undefined && (app || intent !== 'delete'))) {
      return errRes(corsHeaders, 400, '로그인 목적을 확인해주세요.');
    }
    const redirect = url.searchParams.get('redirect') || '';
    if (!isAllowedRedirect(redirect, redirectPrefixes(env), app)) return errRes(corsHeaders, 400, '허용되지 않은 복귀 주소입니다.');
    const challenge = url.searchParams.get('code_challenge');
    const transaction = url.searchParams.get('transaction');
    if (!isPkceChallenge(challenge) || !isLoginTransaction(transaction)) return errRes(corsHeaders, 400, '로그인 요청을 다시 시작해주세요.');
    const state = await signAuthState(env.JWT_SECRET, { provider, redirect, challenge, transaction, app, intent });
    await putChallenge(env, oauthNamespace('state', { app, intent }), transaction, challenge, { valid: true }, 600);
    const location = buildAuthorizeUrl({ provider, clientId, redirectUri: callbackUrl(url.origin, provider), state, nonce: transaction, intent });
    return new Response(null, { status: 302, headers: { ...corsHeaders, Location: location } });
  }

  // Provider callback issues a short one-time code, never a session token in a URL.
  const authCbMatch = url.pathname.match(/^\/game\/auth\/([^/]+)\/callback$/);
  if (authCbMatch && request.method === 'GET') {
    const provider = authCbMatch[1];
    if (!isSocialProvider(provider)) return errRes(corsHeaders, 404, '지원하지 않는 로그인입니다.');
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!code || !state) return errRes(corsHeaders, 400, '로그인 응답이 올바르지 않습니다.');
    if (!env.JWT_SECRET) return errRes(corsHeaders, 500, '서버 설정 오류입니다.');
    // 전용 서명·만료를 검증한 다음 저장된 거래를 한 번만 소비한다.
    const saved = await verifyAuthState(env.JWT_SECRET, state);
    if (!saved) return errRes(corsHeaders, 400, '로그인 세션이 만료되었어요. 다시 시도해주세요.');
    if (saved.provider !== provider || !isAllowedRedirect(saved.redirect, redirectPrefixes(env), saved.app)) {
      return errRes(corsHeaders, 400, '로그인 세션이 올바르지 않습니다.');
    }
    if (!(await consumeChallenge(env, oauthNamespace('state', saved), saved.transaction, saved.challenge))) {
      return errRes(corsHeaders, 400, '이미 사용되었거나 만료된 로그인입니다.');
    }

    // 인가코드 → 토큰 교환 → 신원 추출 (client_secret은 서버에만; Google id_token은 TLS 직수신이라 재검증 불필요)
    const redirectUri = callbackUrl(url.origin, provider);
    let identity = null;
    try {
      if (provider === 'google') {
        const tok = await exchangeCode('google', code, redirectUri, env);
        identity = extractGoogleIdentity(decodeJwtPayload(tok.id_token), { audience: env.GAME_GOOGLE_CLIENT_ID, nonce: saved.transaction });
      } else {
        const tok = await exchangeCode('kakao', code, redirectUri, env);
        identity = extractKakaoIdentity(await fetchKakaoUser(tok.access_token));
      }
    } catch (e) {
      console.error('[game-auth] 교환 실패:', e.message);
    }
    if (!identity?.socialId) return errRes(corsHeaders, 401, '로그인에 실패했어요. 다시 시도해주세요.');

    let user;
    if (saved.app === 'finder') user = await findOrCreateFinderUser(env.GAME_DB, provider, identity.socialId);
    else if (saved.intent === 'delete') user = await findExistingGameUser(env.GAME_DB, provider, identity.socialId);
    else user = await findOrCreateGameUser(env.GAME_DB, provider, identity.socialId, identity.nickname);
    const loginCode = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
    // 미가입 계정도 같은 단계를 거친 뒤 원래 세션과 비교한 결과만 반환한다.
    await putChallenge(env, oauthNamespace('code', saved), loginCode, saved.challenge, {
      sub: user?.id ?? null, transaction: saved.transaction, redirect: saved.redirect, intent: saved.intent,
    }, 90);
    return new Response(null, { status: 302, headers: { ...corsHeaders, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Location: appendCodeFragment(saved.redirect, loginCode, saved.transaction) } });
  }

  // Only the initiating browser has the S256 verifier kept in sessionStorage.
  if (['/game/auth/exchange', '/finder/auth/exchange'].includes(url.pathname) && request.method === 'POST') {
    if (!(await rateLimitCheck(env, `gameauth:exchange:${clientIp(request)}`, 20, 600))) return errRes(corsHeaders, 429, '잠시 후 다시 시도해주세요.');
    const body = await request.json().catch(() => null);
    if (!body || typeof body.code !== 'string' || !/^[a-f0-9]{64}$/.test(body.code) || !isLoginTransaction(body.transaction)) return errRes(corsHeaders, 400, '로그인 요청이 올바르지 않습니다.');
    const challenge = await pkceChallenge(body.verifier);
    if (!challenge) return errRes(corsHeaders, 400, '로그인 요청이 올바르지 않습니다.');
    const isFinder = url.pathname.startsWith('/finder/');
    if (body.intent !== undefined && (isFinder || body.intent !== 'delete')) return errRes(corsHeaders, 400, '로그인 요청이 올바르지 않습니다.');
    const deleting = body.intent === 'delete';
    const current = deleting ? await gameSession(request, env) : null;
    if (deleting && !current) return errRes(corsHeaders, 401, '로그인이 필요합니다.');
    const namespace = oauthNamespace('code', { app: isFinder ? 'finder' : undefined, intent: body.intent });
    const saved = await consumeChallenge(env, namespace, body.code, challenge);
    const returnUrl = saved && new URL(saved.redirect);
    const returnOrigin = returnUrl && (returnUrl.origin === 'null' ? `${returnUrl.protocol}//${returnUrl.host}` : returnUrl.origin);
    if (!saved || saved.intent !== body.intent || saved.transaction !== body.transaction || request.headers.get('Origin') !== returnOrigin) {
      return errRes(corsHeaders, 401, '로그인을 시작한 기기에서 다시 시도해주세요.');
    }
    const headers = { ...corsHeaders, 'Cache-Control': 'no-store' };
    if (deleting) {
      const deleteToken = await issueGameDeletionProof(env, current, saved.sub);
      if (!deleteToken) return Response.json({ code: 'ACCOUNT_MISMATCH', error: '현재 로그인한 계정으로 다시 인증해주세요.' }, { status: 403, headers });
      return Response.json({ deleteToken }, { headers });
    }
    const user = isFinder ? await getFinderUserById(env.GAME_DB, saved.sub) : await getGameUserById(env.GAME_DB, saved.sub);
    if (!user) return errRes(corsHeaders, 401, '계정을 찾을 수 없습니다.');
    if (isFinder) {
      const token = await signTypedToken(env.JWT_SECRET, 'finder', user.id, 60 * 60 * 24 * 60);
      return Response.json({ token, user }, { headers });
    }
    const { id, provider, nickname } = user;
    const token = await createGameSession(env, id);
    return Response.json({ token, user: { id, provider, nickname } }, { headers });
  }

  if (url.pathname === '/game/logout' && request.method === 'POST') {
    const claim = await gameSession(request, env);
    if (!claim) return errRes(corsHeaders, 401, '로그인이 필요합니다.');
    await revokeGameSession(env, claim);
    return Response.json({ ok: true }, { headers: corsHeaders });
  }

  // /game/me — 서명·만료·서버 세션을 확인하고 본인 기록만 처리한다.
  if (url.pathname === '/finder/me') return handleFinderMe(request, env, corsHeaders);
  if (url.pathname === '/game/me' && (request.method === 'GET' || request.method === 'PUT' || request.method === 'DELETE')) {
    const claim = await gameSession(request, env);
    if (!claim?.sub) return errRes(corsHeaders, 401, '로그인이 필요합니다.');
    if (request.method === 'GET') {
      const user = await getGameUserById(env.GAME_DB, claim.sub);
      if (!user) return errRes(corsHeaders, 404, '계정을 찾을 수 없습니다.'); // 옛 노션ID 토큰 등 → 재로그인 유도
      return new Response(JSON.stringify({ user }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    if (request.method === 'DELETE') {
      // 일반 로그인은 탈퇴를 승인하지 않는다. 같은 계정·세션의 5분 이내 재인증을 한 번만 사용한다.
      const body = await request.json().catch(() => null);
      if (!await consumeGameDeletionProof(env, claim, body?.deleteToken)) {
        return Response.json({ code: 'REAUTH_REQUIRED', error: '계정 삭제를 위해 다시 인증해주세요.' }, { status: 403, headers: corsHeaders });
      }
      await deleteGameUser(env.GAME_DB, claim.sub);
      await revokeGameSession(env, claim);
      return new Response(JSON.stringify({ ok: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    // PUT — 최신 서버 진행도와 병합한 뒤 원자적으로 갱신
    const body = await request.json().catch(() => null);
    const gameData = IncomingGameDataSchema.safeParse(body?.gameData);
    if (!gameData.success) return errRes(corsHeaders, 400, '게임데이터 형식이 올바르지 않습니다. 기존 기록은 유지됩니다.');
    // D1 TEXT는 사실상 무제한이지만 남용 방지 상한(100KB). 초과 시 이번 저장만 거부(이전 데이터 보존).
    const json = JSON.stringify(gameData.data);
    if (json.length > 100000) return errRes(corsHeaders, 413, '게임데이터가 너무 큽니다.');
    // nickname은 사용자 자유입력(소셜 로그인 후 직접 설정) — 있을 때만 신뢰경계 검증(없으면 기존값 유지).
    let nickname = null;
    if (body.nickname != null) {
      const nk = GameNicknameSchema.safeParse(body.nickname);
      if (!nk.success) return errRes(corsHeaders, 400, nk.error.issues[0]?.message || '닉네임이 올바르지 않습니다.');
      nickname = nk.data;
    }
    let res;
    try {
      res = await updateGameData(env.GAME_DB, claim.sub, gameData.data, nickname);
    } catch (error) {
      if (error.status === 400 || error.status === 409 || error.status === 413) return errRes(corsHeaders, error.status, error.message);
      throw error;
    }
    if (res?.meta?.changes === 0) return errRes(corsHeaders, 404, '계정을 찾을 수 없습니다.'); // 대상 행 없음
    return new Response(JSON.stringify({ ok: true, gameData: res.gameData }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  return errRes(corsHeaders, 404, '요청한 항목을 찾을 수 없습니다.');
}

// ===== 클라이언트 에러 수집 (PWA window.onerror → 여기로 POST) =====
async function handleErrorLog(request, env, corsHeaders) {
  // Abuse 방지: IP당 분당 10건만 ntfy로 전달 (초과분은 조용히 200으로 무시)
  const allowed = await rateLimitCheck(env, `errlog:${clientIp(request)}`, 10, 60);
  const body = await request.json().catch(() => null);
  const result = ClientErrorSchema.safeParse(body);
  if (!result.success) return errRes(corsHeaders, 400, '오류 정보 형식을 확인해주세요.');
  if (!allowed) {
    return new Response(JSON.stringify({ ok: true, throttled: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const { area, category } = summarizeClientError(result.data, request.headers.get('Origin'));

  await sendAlert(env, {
    level: 'warn',
    title: `⚠️ PWA 클라이언트 에러`,
    message: `📍 ${area}\n💬 ${category}`,
    tags: ['warning', 'client'],
    dedupKey: `client:${area}:${category}`,
    ttlSeconds: 300,
  });

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// 모든 라우팅 로직을 여기 위임. throw된 unhandled exception은 default.fetch에서 캡처.
async function handleFetch(request, env, ctx) {
  const url = new URL(request.url);
  // Only the old first-party bridge may present a legacy student credential.
  // Keep this narrow CORS exception outside the canonical website API surface.
  if (url.pathname === STUDENT_TRANSFER_AUTHORIZE_PATH) return handleStudentTransferAuthorize(request, env);
  const contactResponse = url.pathname === '/api/site/contact' ? await handleSiteContactRoutes(request, env) : null;
  if (contactResponse) return contactResponse;

  // Website cookies are confined to their own namespace. Existing app bearer
  // domains and /personal permissions are never promoted to website members.
  if (url.pathname.startsWith('/api/site/')) {
    const origin = request.headers.get('Origin') || '';
    const admin = url.pathname.startsWith('/api/site/admin/');
    const teacherOrigin = ALLOWED_ORIGINS.has(origin) || (env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN)
      || /^https:\/\/[a-z0-9-]+\.tiantian-chinese\.pages\.dev$/.test(origin)
      || /^https?:\/\/localhost(:\d+)?$/.test(origin) || origin === 'capacitor://localhost';
    const websiteOrigin = origin === siteOrigin(env);
    const accepted = admin ? teacherOrigin || websiteOrigin : !origin || websiteOrigin;
    const cors = { 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': admin || url.pathname === '/api/site/public-reviews' || url.pathname.startsWith('/api/site/public-reviews/')
        ? 'Content-Type, Authorization, X-CSRF-Token' : 'Content-Type, X-CSRF-Token, X-Student-App-Auth',
      'Access-Control-Expose-Headers': 'Retry-After', 'Cache-Control': 'private, no-store',
      ...(origin && accepted ? { 'Access-Control-Allow-Origin': origin, ...(websiteOrigin ? { 'Access-Control-Allow-Credentials': 'true' } : {}) } : {}) };
    if (request.method === 'OPTIONS') return new Response(null, { status: accepted ? 204 : 403, headers: cors });
    const paymentProviderPost = request.method === 'POST' && ['/api/site/payments/nicepay/return', '/api/site/payments/nicepay/review-return', '/api/site/webhooks/nicepay', '/api/site/webhooks/payssam'].includes(url.pathname);
    if (!accepted && !paymentProviderPost) return errRes(cors, 403, '허용되지 않은 출처입니다.');
    // Same-origin student-app proxy: public dates only, with the existing site
    // Origin gate. Never inspect a member cookie or widen the app Origin list.
    if (url.pathname === '/api/site/calendar/holidays') {
      return handleCalendarHolidays(request, env, cors, {
        allowRefresh: () => rateLimitCheck(env, `calendar-holidays:${clientIp(request)}`, 20, 60),
      });
    }
    const authorizeAdmin = (req, context) => authorizeSiteAdminRequest(req, context, { authorizeTeacher: requireJwt });
    // Reject unauthenticated admin requests before buffering private multipart files.
    if (admin && !['/api/site/admin/session', '/api/site/admin/auth/login', '/api/site/admin/auth/logout',
      '/api/site/admin/auth/phone/request', '/api/site/admin/auth/phone/verify'].includes(url.pathname)) {
      const denial = await authorizeAdmin(request, env);
      if (denial) {
        const headers = new Headers(denial.headers);
        for (const [key, value] of Object.entries(cors)) headers.set(key, value);
        return new Response(denial.body, { status: denial.status, headers });
      }
    }
    // The image handlers bound uploads after checking the member's access.
    try {
      if (url.pathname !== SITE_MEMBER_AVATAR_PATH && url.pathname !== SITE_STUDENT_AVATAR_PATH
        && !isReviewPhotoSubmission(url.pathname, request.method, request.headers.get('Content-Type') || '')) {
        request = await boundedRequest(request);
      }
    }
    catch (error) { if (error instanceof RequestTooLarge) return errRes(cors, 413, error.message); throw error; }
    if (url.pathname === '/api/site/error-log') {
      // Anonymous diagnostics never acquire cookie privileges. Require the exact
      // first-party Origin even for Beacon requests and retain body/rate limits.
      const denial = checkSiteOrigin(request, env);
      if (denial) return new Response(denial.body, { status: denial.status, headers: { ...Object.fromEntries(denial.headers), ...cors } });
      if (request.method !== 'POST') return errRes(cors, 405, '허용되지 않은 요청입니다.');
      return handleErrorLog(request, env, cors);
    }
    const response = await handleSiteAdminAuthRoutes(request, env, { sendPhoneSms: (to, text) => sendSms(env, to, text) })
      || await handleSiteHealthRoutes(request, env)
      || await handleSiteAdminOverviewRoutes(request, env, ctx, { authorizeTeacher: authorizeAdmin })
      || await handleSitePublicReviewRoutes(request, env)
      || await handleSiteAdminReviewRoutes(request, env, ctx, { authorizeTeacher: authorizeAdmin })
      || await handleSiteAdminContentRoutes(request, env, ctx, { authorizeTeacher: authorizeAdmin })
      || await handleSiteNicepayReviewRoutes(request, env, ctx, { authorizeTeacher: authorizeAdmin })
      || await handleSiteShopRoutes(request, env, ctx, { authorizeTeacher: authorizeAdmin })
      || await handleSiteMemberLifecycleRoutes(request, env, ctx, { authorizeTeacher: authorizeAdmin })
      || await handleSiteStudentMemberRoutes(request, env, ctx, { authorizeTeacher: requireJwt })
      || await handleTeacherStudentAvatarRoutes(request, env, { authorizeTeacher: requireJwt })
      || await handleSiteStudentAppRoutes(request, env, ctx, { authorizeTeacher: requireJwt, authorizeWebsiteAdmin: authorizeAdmin,
        sendPhoneSms: (to, text) => sendSms(env, to, text),
        dispatch: (req, context, descriptor, execution) => dispatchSiteStudentApp(req, context, descriptor, execution, env) })
      || await handleSiteAuthRoutes(request, env, { sendPhoneSms: (to, text) => sendSms(env, to, text) })
      || await handleSiteMemberAvatarRoutes(request, env)
      || await handleSiteMemberReviewRoutes(request, env)
      || await handleSiteCommerceRoutes(request, env, ctx, { authorizeTeacher: authorizeAdmin })
      || errRes({}, 404, '요청한 항목을 찾을 수 없습니다.');
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(cors)) headers.set(key, value);
    return new Response(response.body, { status: response.status, headers });
  }

    // Notion 수신은 제공자 서명, 작업 콜백은 개별 작업 증명으로 검증한다.
    if (url.pathname === '/notion-webhook/jobs') return handleNotionJobCallback(request, env);
    if (url.pathname === '/notion-webhook' && request.method === 'POST') {
      try { request = await boundedRequest(request); }
      catch (error) { if (error instanceof RequestTooLarge) return errRes({}, 413, error.message); throw error; }
      return handleNotionWebhook(request, env, ctx);
    }

    // OG 이미지 프록시 — <img src> 요청은 Origin 헤더가 없어서 CORS 체크 전에 처리
    if (url.pathname === '/og-proxy/image' && request.method === 'GET') {
      const imageUrl = url.searchParams.get('url');
      const referer = url.searchParams.get('referer') || '';
      if (!imageUrl) return new Response('url 파라미터 필요', { status: 400 });
      const imageSource = reviewPreviewUrl(imageUrl, 'image');
      if (!imageSource) return new Response('forbidden url', { status: 403 });
      const pageSource = referer ? reviewPreviewUrl(referer, 'page') : null;
      if (referer && !pageSource) return new Response('forbidden referer', { status: 403 });
      // 간단한 IP 기반 rate limit (분당 60건)
      if (!(await rateLimitCheck(env, `og-img:${clientIp(request)}`, 60, 60))) {
        return new Response('too many requests', { status: 429 });
      }
      try {
        const { res, buffer } = await fetchWithLimit(imageSource, {
          headers: {
            ...(pageSource ? { 'Referer': pageSource.href } : {}),
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          },
          signal: AbortSignal.timeout(8000),
        }, 5 * 1024 * 1024);
        if (!res.ok) return new Response('이미지 로드 실패', { status: 502 });
        const contentType = res.headers.get('Content-Type') || '';
        // 이미지 외 콘텐츠 타입 거부 (HTML/JS 등 다른 데이터 누설 차단)
        if (!/^image\/(?:jpeg|png|gif|webp|avif|heic|heif)(?:;|$)/i.test(contentType)) {
          return new Response('not an image', { status: 415 });
        }
        return new Response(buffer, {
          headers: {
            'Content-Type': contentType,
            'Cache-Control': 'public, max-age=86400',
            'Access-Control-Allow-Origin': '*',
          },
        });
      } catch (e) {
        return new Response('이미지 로드 실패', { status: 500 });
      }
    }

    // Server-to-server ingestion has its own bounded body + signed, timestamped
    // authentication. This exact route never grants access to teacher records.
    if (url.pathname === '/notification-followups/ingest' && request.method === 'POST') {
      if (!(await rateLimitCheck(env, `notification-ingest:${clientIp(request)}`, 60, 60))) return Response.json({ error: '요청이 너무 많습니다.' }, { status: 429 });
      return ingestNotificationFollowup(request, env);
    }

    const origin = request.headers.get('Origin') || '';
    // localhost: 로컬 dev(http, 포트有) + Capacitor 네이티브 앱 웹뷰(안드로이드=https://localhost, iOS=capacitor://localhost).
    // 게임 단독 앱이 /game/* API를 CORS로 호출하려면 이 스킴들이 허용돼야 함(민감 라우트는 JWT로 별도 게이팅).
    const officialSite = ['https://tiantianchinese.com', 'https://www.tiantianchinese.com', 'https://tiantianchinese.pages.dev'].includes(origin);
    const analyticsSite = officialSite && url.pathname === '/analytics/event';
    const engagementSite = url.pathname === '/game/analytics-session' && isToneEngagementOrigin(origin);
    const gameSite = officialSite && (url.pathname.startsWith('/game/') || url.pathname.startsWith('/finder/') || url.pathname === '/error-log');
    const reviewsSite = officialSite && isGuestReviewPath(url.pathname);
    const formSite = officialSite && ['/consult', '/contact'].includes(url.pathname) && (request.method === 'POST' || (request.method === 'OPTIONS' && request.headers.get('Access-Control-Request-Method') === 'POST'));
    const inlineGameDetails = url.pathname === '/analytics/game-details';
    const insightsSite = origin === 'https://hanul-insights.pages.dev' && (inlineGameDetails || ['/auth/login', '/auth/logout', '/analytics/report', '/analytics/operations'].includes(url.pathname));
    const allowed = inlineGameDetails ? insightsSite : engagementSite || insightsSite || analyticsSite || gameSite || reviewsSite || formSite || ALLOWED_ORIGINS.has(origin) || (env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN) || /^https:\/\/[a-z0-9-]+\.tiantian-chinese\.pages\.dev$/.test(origin) || /^https?:\/\/localhost(:\d+)?$/.test(origin) || origin === 'capacitor://localhost';

    const corsHeaders = {
      'Access-Control-Allow-Origin': allowed ? origin : '',
      'Access-Control-Allow-Methods': formSite ? 'POST' : 'GET, POST, PUT, PATCH, DELETE',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // 소셜 로그인 OAuth 진입/콜백은 전체 페이지 네비게이션(브라우저가 Origin 헤더를 안 붙임)이라
    // Origin 게이트에서 예외 처리한다. 자체 보안(state 1회용·redirect 허용목록·provider 검증)으로 보호되고
    // 응답은 302 리다이렉트라 CORS 헤더가 불필요하다. (예외 없으면 로그인 진입이 403으로 막힘)
    const isOauthNav = /^\/game\/auth\/[^/]+\/(start|callback)$/.test(url.pathname) || /^\/finder\/auth\/[^/]+\/start$/.test(url.pathname);
    // 지표 대시보드도 전체 페이지 네비(브라우저가 Origin 미첨부) — ?key= 시크릿으로 게이팅되므로 Origin 예외.
    const isDashNav = url.pathname === '/game/dashboard';
    if (!allowed && !isOauthNav && !isDashNav) {
      return new Response(JSON.stringify({ error: '허용되지 않은 출처입니다.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    try {
      if (!isReviewPhotoSubmission(url.pathname, request.method, request.headers.get('Content-Type') || '')) {
        request = await boundedRequest(request);
      }
    }
    catch (error) { if (error instanceof RequestTooLarge) return errRes(corsHeaders, 413, error.message); throw error; }

    if (url.pathname === '/reviews' || url.pathname.startsWith('/reviews/')) {
      return handleReviewRoutes(request, env, corsHeaders, { authorizeTeacher: requireJwt });
    }

    // Public holiday dates contain no account data; retain the shared Origin gate.
    if (url.pathname === '/calendar/holidays') {
      return handleCalendarHolidays(request, env, corsHeaders, {
        allowRefresh: () => rateLimitCheck(env, `calendar-holidays:${clientIp(request)}`, 20, 60),
      });
    }

    if (url.pathname === '/game/analytics-session' && request.method === 'POST') {
      if (!isToneEngagementOrigin(origin)) return errRes(corsHeaders, 403, '허용되지 않은 게임 출처입니다.');
      if (request.headers.get('DNT') === '1' || request.headers.get('Sec-GPC') === '1') return new Response(null, { status: 204, headers: corsHeaders });
      if (!env.GAME_DB) return errRes(corsHeaders, 503, '게임 통계 연결이 필요합니다.');
      if (!(await rateLimitCheck(env, `game-analytics:${clientIp(request)}`, 60, 60))) return errRes(corsHeaders, 429, '요청이 너무 많습니다.');
      try {
        await recordToneEngagement(env, await request.json().catch(() => null));
        return new Response(null, { status: 204, headers: corsHeaders });
      } catch (error) {
        return errRes(corsHeaders, error instanceof ToneEngagementValidationError ? error.status : 503, error instanceof ToneEngagementValidationError ? error.message : '게임 통계를 기록하지 못했습니다.');
      }
    }
    if (url.pathname === '/analytics/event' && request.method === 'POST') {
      if (!env.GAME_AE) return errRes(corsHeaders, 503, '측정 연결이 필요합니다.');
      if (!(await rateLimitCheck(env, `analytics:${clientIp(request)}`, 120, 60))) return errRes(corsHeaders, 429, '요청이 너무 많습니다.');
      const body = await request.json().catch(() => null);
      if (analyticsSite && !['site', 'tone'].includes(body?.service)) return errRes(corsHeaders, 400, '서비스가 일치하지 않습니다.');
      if (!collectBusinessEvent(env, body)) return errRes(corsHeaders, 400, '잘못된 이벤트입니다.');
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (url.pathname === '/analytics/report' && request.method === 'GET') {
      const authError = await requireJwt(request, env, corsHeaders);
      if (authError) return authError;
      const days = Number(url.searchParams.get('days') || 7);
      const source = url.searchParams.get('source') || 'all';
      const scope = url.searchParams.get('scope') || 'all';
      const game = url.searchParams.get('game');
      if (![7, 14, 30].includes(days) || !['all', 'direct', 'instagram', 'youtube', 'naver', 'kakao', 'google', 'referral'].includes(source) || !['all', 'site'].includes(scope) || (game !== null && game !== 'tone') || (game && scope !== 'all')) return errRes(corsHeaders, 400, '잘못된 조회 조건입니다.');
      if (!(await rateLimitCheck(env, `analytics-report:${clientIp(request)}`, 10, 60))) return errRes(corsHeaders, 429, '잠시 후 다시 조회해주세요.');
      try {
        const report = game === 'tone' ? await queryToneAnalytics(env, { days, source }) : await queryBusinessAnalytics(env, { days, source, scope });
        return new Response(JSON.stringify(report), { headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } });
      } catch (error) { return errRes(corsHeaders, 503, error.message); }
    }
    if (inlineGameDetails && request.method === 'GET') {
      const headers = { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };
      const authError = await requireJwt(request, env, headers);
      if (authError) return authError;
      const days = Number(url.searchParams.get('days') || 7);
      const page = Number(url.searchParams.get('page') || 1);
      if (![7, 14, 30].includes(days) || !Number.isSafeInteger(page) || page < 1 || page > 10000 || [...url.searchParams.keys()].some(key => !['days', 'page'].includes(key))) {
        return errRes(headers, 400, '잘못된 조회 조건입니다.');
      }
      if (!(await rateLimitCheck(env, `analytics-game-details:${clientIp(request)}`, 18, 60))) return errRes(headers, 429, '잠시 후 다시 조회해주세요.');
      return new Response(JSON.stringify(await queryToneAnalyticsDetails(env, { days, page })), { headers });
    }
    if (url.pathname === '/analytics/operations' && request.method === 'GET') {
      const authError = await requireJwt(request, env, corsHeaders);
      if (authError) return authError;
      const days = Number(url.searchParams.get('days') || 7);
      const scope = url.searchParams.get('scope');
      if (![7, 14, 30].includes(days) || (scope !== null && scope !== 'business') || [...url.searchParams.keys()].some(key => !['days', 'scope'].includes(key))) return errRes(corsHeaders, 400, '잘못된 조회 조건입니다.');
      if (!(await rateLimitCheck(env, `analytics-operations:${clientIp(request)}`, 6, 60))) return errRes(corsHeaders, 429, '잠시 후 다시 조회해주세요.');
      return new Response(JSON.stringify(await queryOperationalAnalytics(env, { days, scope, now: Date.now() })), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
      });
    }
    if (url.pathname === '/notification-followups' || url.pathname.startsWith('/notification-followups/')) {
      const authError = await requireJwt(request, env, corsHeaders);
      if (authError) return authError;
      if (!(await rateLimitCheck(env, `notification-followups:${clientIp(request)}`, 60, 60))) return errRes(corsHeaders, 429, '잠시 후 다시 시도해주세요.');
      return handleNotificationFollowups(request, env, corsHeaders);
    }
    if (url.pathname === '/notifications' && request.method === 'GET') {
      const authError = await requireJwt(request, env, corsHeaders);
      if (authError) return authError;
      if (!(await rateLimitCheck(env, `notifications:${clientIp(request)}`, 30, 60))) return errRes(corsHeaders, 429, '잠시 후 다시 시도해주세요.');
      return teacherNotifications(request, env, corsHeaders);
    }

    // 클라이언트 JS 에러 수집 (공개, 인증 불필요)
    if (url.pathname === '/error-log' && request.method === 'POST') {
      return handleErrorLog(request, env, corsHeaders);
    }

    // 동의서 원문은 강사 또는 해당 학생 세션으로 확인한 뒤에만 반환한다.
    if (url.pathname === '/booking/consent' || url.pathname.startsWith('/booking/consent/')) {
      const token = url.pathname === '/booking/consent' ? undefined : url.pathname.slice('/booking/consent/'.length);
      return handleConsentTerms(request, env, corsHeaders, { token, authorizeStudent: enforceStudentSession, authorizeTeacher: requireJwt });
    }

    // 예약 시스템 라우트 (공개 + 강사 인증 혼재, 내부에서 분기)
    if (url.pathname.startsWith('/booking')) {
      return handleBookingRoutes(request, env, corsHeaders, url);
    }

    // 숙제 라우트 (공개 학생용 + 강사 JWT 인증 혼재)
    if (url.pathname.startsWith('/homework')) {
      return handleHomeworkRoutes(request, env, corsHeaders, url, ctx);
    }

    // 미니게임 베스트 라우트 (학생 토큰 기반 공개)
    if (url.pathname.startsWith('/game/') || url.pathname.startsWith('/finder/')) {
      return handleGameRoutes(request, env, corsHeaders, url);
    }

    const pandaRoute = url.pathname.match(/^\/personal\/student\/([^/]+)\/panda(\/action)?$/);
    if (pandaRoute) {
      return handlePandaRoutes(request, env, corsHeaders, {
        token: pandaRoute[1], actionRoute: !!pandaRoute[2], authorizeStudent: enforceStudentSession,
        studentDbId: STUDENT_DB_ID, classDbId: CLASS_DB_ID,
        authorizeIdentity: id => requireCurrentStudentAccess(request, env, id),
      });
    }

    // 학생앱 휴대폰 인증(step-up) — request-otp/verify-otp (공개)
    if (url.pathname.startsWith('/personal/auth/')) {
      return handleStudentAuthRoutes(request, env, corsHeaders, url);
    }

    // 공지 (학생 GET은 세션 게이트, 나머지는 강사 JWT — 내부에서 분기)
    if (url.pathname === '/notice' || url.pathname.startsWith('/notice/')) {
      return handleNoticeRoutes(request, env, corsHeaders, url);
    }

    // Preserve the existing business-mail contract for older website clients.
    if (url.pathname === '/contact' && request.method === 'POST') {
      return handleContactRequest(request, env, corsHeaders);
    }

    // 무료상담 신청 (공개, 인증 불필요)
    if (url.pathname === '/consult' && request.method === 'POST') {
      return handleConsultRequest(request, env, corsHeaders, ctx);
    }

    // OG 메타태그 파싱 프록시 — GET /og-proxy?url=<encoded>
    if (url.pathname === '/og-proxy' && request.method === 'GET') {
      const targetUrl = url.searchParams.get('url');
      if (!targetUrl) {
        return new Response(JSON.stringify({ error: 'url 파라미터가 필요합니다.' }), {
          status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const pageSource = reviewPreviewUrl(targetUrl, 'page');
      if (!pageSource) {
        return new Response(JSON.stringify({ error: 'forbidden url' }), {
          status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (!(await rateLimitCheck(env, `og:${clientIp(request)}`, 30, 60))) {
        return new Response(JSON.stringify({ error: 'too many requests' }), {
          status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      try {
        let currentUrl = pageSource;
        const signal = AbortSignal.timeout(8000);
        let res;
        for (let hop = 0; hop < 3; hop++) {
          res = await fetch(currentUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
              'Accept': 'text/html,application/xhtml+xml',
              'Accept-Language': 'ko-KR,ko;q=0.9',
            },
            redirect: 'manual',
            signal,
          });
          if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get('Location');
            await res.body?.cancel();
            if (!loc) break;
            const next = reviewPreviewUrl(loc, 'page', currentUrl);
            if (!next) {
              return new Response(JSON.stringify({ error: 'redirect to forbidden host' }), {
                status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
              });
            }
            currentUrl = next;
            continue;
          }
          break;
        }
        if (!res.ok) {
          await res.body?.cancel();
          return errRes(corsHeaders, 502, '후기 미리보기를 불러오지 못했습니다.');
        }
        // HTML만 처리 (다른 콘텐츠 타입 누설 방지)
        const ct = res.headers.get('Content-Type') || '';
        if (!/text\/html|application\/xhtml/i.test(ct)) {
          return new Response(JSON.stringify({ error: 'not an html page' }), {
            status: 415, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }
        // 본문 1MB 제한
        const reader = res.body?.getReader();
        let html = '';
        if (reader) {
          const dec = new TextDecoder();
          let total = 0;
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > 1024 * 1024) {
              await reader.cancel().catch(() => {});
              return errRes(corsHeaders, 502, '후기 미리보기 크기 제한을 초과했습니다.');
            }
            html += dec.decode(value, { stream: true });
          }
        }

        function getOg(prop) {
          return (
            html.match(new RegExp(`<meta[^>]+property=["']og:${prop}["'][^>]+content=["']([^"']+)["']`, 'i'))?.[1] ||
            html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:${prop}["']`, 'i'))?.[1] ||
            null
          );
        }
        function getMeta(name) {
          return (
            html.match(new RegExp(`<meta[^>]+name=["']${name}["'][^>]+content=["']([^"']+)["']`, 'i'))?.[1] ||
            html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${name}["']`, 'i'))?.[1] ||
            null
          );
        }
        const pageTitle = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() || null;

        const title = getOg('title') || getMeta('title') || pageTitle;
        const description = getOg('description') || getMeta('description');
        const previewImage = reviewPreviewUrl(getOg('image'), 'image', currentUrl);
        let image = null;

        // 이미지가 있으면 Worker 이미지 프록시로 래핑 (hotlink 차단 우회)
        if (previewImage) {
          const origin = new URL(request.url).origin;
          image = `${origin}/og-proxy/image?url=${encodeURIComponent(previewImage.href)}&referer=${encodeURIComponent(pageSource.href)}`;
        }

        return new Response(JSON.stringify({ title, description, image, url: targetUrl }), {
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=3600',
          },
        });
      } catch {
        return errRes(corsHeaders, 502, '후기 미리보기를 불러오지 못했습니다.');
      }
    }

    // 로그인 엔드포인트: POST /auth/login
    if (url.pathname === '/auth/login' && request.method === 'POST') {
      if (!env.GAME_DB || !env.JWT_SECRET || !env.AUTH_PASSWORD) {
        return staffMfaResponse({ error: '로그인 서버를 사용할 수 없어요. 잠시 후 다시 시도해주세요.' }, 503, corsHeaders);
      }
      const input = parseStaffLogin(await request.json().catch(() => null));
      if (!input) return staffMfaResponse({ error: '입력값을 확인해주세요.' }, 400, corsHeaders);
      const ip = clientIp(request);
      const scope = { scope: 'teacher', binding: origin, ip };
      let response;
      if (input.step === 'code') {
        response = await verifyStaffMfa(env, input, scope);
      } else if (input.step === 'legacy' && staffMfaRequired(env)) {
        response = staffMfaRequiredResponse();
      } else {
        // Both staff login surfaces share the existing brute-force limits.
        if (!await rateLimitCheck(env, `login:${ip}`, 10, 300) || !await rateLimitCheck(env, 'login:teacher', 30, 300)) {
          return staffMfaResponse({ error: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해주세요.' }, 429, corsHeaders);
        }
        if (!await staffPasswordMatches(input.password, env.AUTH_PASSWORD)) {
          return staffMfaResponse({ error: '비밀번호가 틀렸습니다.' }, 401, corsHeaders);
        }
        if (input.step === 'password') response = await startStaffMfa(env, input, { ...scope, sendPhoneSms: (to, text) => sendSms(env, to, text) });
      }
      if (response) {
        for (const [name, value] of Object.entries(corsHeaders)) response.headers.set(name, value);
        return response;
      }
      // 토큰 유효기간 30일 — localStorage 저장으로 강사 로그인 유지
      let token;
      try { token = await createTeacherSession(env); }
      catch (error) {
        if (error instanceof SecurityStoreUnavailable) {
          return staffMfaResponse({ error: '로그인 상태를 저장하지 못했어요. 잠시 후 다시 시도해주세요.' }, 503, corsHeaders);
        }
        throw error;
      }
      return staffMfaResponse({ token }, 200, corsHeaders);
    }

    // 나머지 모든 요청: Bearer 토큰 검증
    if (!env.JWT_SECRET) {
      console.error('[보안] JWT_SECRET 미설정 — 인증 요청 거부.');
      return new Response(JSON.stringify({ error: '서버 설정 오류' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const authHeader = request.headers.get('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    const authFailure = await requireJwt(request, env, corsHeaders);
    if (authFailure) return authFailure;
    if (url.pathname === '/auth/logout' && request.method === 'POST') {
      try {
        await revokeTeacherSession(env, token);
        return Response.json({ ok: true }, { headers: corsHeaders });
      } catch (error) {
        if (error instanceof SecurityStoreUnavailable) return errRes(corsHeaders, 503, '로그아웃하지 못했어요. 잠시 후 다시 시도해주세요.');
        throw error;
      }
    }

    const scope = await authorizeNotionRequest(request, url, makeNotion(env.NOTION_TOKEN), ALLOWED_NOTION_DB_IDS);
    if (!scope.ok) return errRes(corsHeaders, scope.status, scope.error);
    if (scope.page) return new Response(JSON.stringify(scope.page), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    const writesPage = request.method === 'PATCH' || (request.method === 'POST' && url.pathname === '/v1/pages');
    const fileDb = scope.currentPage?.parent?.database_id || scope.body?.parent?.database_id;
    if (writesPage && normalizeId(fileDb || '') === normalizeId(HOMEWORK_DB_ID)) {
      try { await validateHomeworkPropertyFiles(scope.body?.properties, scope.currentPage?.properties, { notion: makeNotion(env.NOTION_TOKEN, { strict: true }) }); }
      catch (error) {
        if (error instanceof HomeworkFileLimitError) return errRes(corsHeaders, error.status, error.message);
        throw error;
      }
    }
    if (env.LESSON_LOG_AUTOMATION_ENABLED === 'true' && writesPage) {
      const lessonLogResult = await handleLessonLogRequest(env, {
        method: request.method,
        body: scope.body,
        page: scope.currentPage,
        authorizeWrite: async () => (await requireJwt(request, env, corsHeaders))?.status,
      });
      if (lessonLogResult) {
        const responseHeaders = {
          ...corsHeaders,
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          ...lessonLogResult.headers,
        };
        if (lessonLogResult.headers?.['Retry-After']) {
          responseHeaders['Access-Control-Expose-Headers'] = 'Retry-After';
        }
        return new Response(JSON.stringify(lessonLogResult.body), {
          status: lessonLogResult.status,
          headers: responseHeaders,
        });
      }
    }
    const notionUrl = `https://api.notion.com${url.pathname}${url.search}`;
    const body = scope.body ? JSON.stringify(scope.body) : undefined;

    // Notion 통합 토큰은 평균 초당 3회 제한이라, 강사앱이 화면 진입 시 동시에 여러
    // 쿼리를 쏘면 429(rate limited)가 날 수 있다. Notion이 주는 Retry-After를 존중해
    // backoff 재시도하면 사용자는 오류 화면 대신 약간의 지연만 겪는다. (429는 요청이
    // 처리되기 전 거부되므로 POST/PATCH 재시도도 중복 쓰기 위험 없음.)
    const notionInit = {
      method: request.method,
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${env.NOTION_TOKEN}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
      },
      body: body || undefined,
    };

    let notionResponse, finalRetryAfter;
    for (let attempt = 0; ; attempt++) {
      // The earlier authorization can precede remote validation and retry waits.
      if (writesPage || attempt > 0) {
        const currentDenial = await requireJwt(request, env, corsHeaders);
        if (currentDenial) return currentDenial;
      }
      notionResponse = await fetch(notionUrl, notionInit);
      if (notionResponse.status >= 300 && notionResponse.status < 400) {
        await notionResponse.body?.cancel().catch(() => {});
        return errRes(corsHeaders, 502, 'Notion 응답을 확인하지 못했습니다. 잠시 후 다시 시도해주세요.');
      }
      if (notionResponse.status !== 429) break;
      const info = /application\/json/i.test(notionResponse.headers.get('Content-Type') || '')
        ? await readNotionRateLimitInfo(notionResponse.clone())
        : { seconds: notionRetryAfterSeconds(notionResponse.headers.get('Retry-After')), reason: '' };
      finalRetryAfter = info.seconds;
      if (attempt >= 3 || info.reason === 'public_api_request_blocked') break;
      // 긴 대기시간은 줄여서 재시도하지 않고 원래 429와 헤더를 전달한다.
      const waitMs = (info.seconds ?? 2 ** attempt) * 1000;
      if (waitMs > 5000) break;
      // Release a rejected body before opening the next upstream connection.
      await notionResponse.body?.cancel().catch(() => {});
      await new Promise((r) => setTimeout(r, waitMs));
    }

    // 재시도를 다 쓰고도 429면 클라이언트가 추가 backoff할 수 있게 Retry-After를 전달.
    // (브라우저가 읽으려면 Expose-Headers 필요)
    const responseHeaders = { ...corsHeaders, 'Content-Type': 'application/json' };
    if (notionResponse.status === 429) {
      const retryAfter = finalRetryAfter ?? notionRetryAfterSeconds(notionResponse.headers.get('Retry-After'));
      if (retryAfter !== null) {
        responseHeaders['Retry-After'] = String(retryAfter);
        responseHeaders['Access-Control-Expose-Headers'] = 'Retry-After';
      }
    }

    // Forward the body without copying the full Notion result into a string.
    return new Response(notionResponse.body, {
      status: notionResponse.status,
      headers: responseHeaders,
    });
}

async function recoverSiteServices(env, options = {}) {
  const result = await runSiteRecoveryJobs(env, { ...options, notify: alert => sendAlert(env, alert) });
  if (!result.ok) throw new Error('통합웹 복구 작업 확인이 필요합니다.');
  return result;
}

export default {
  // 결제 복구와 수업 일지를 5분 주기로 확인한다. 정각에는 hourly 작업이 복구를 맡는다.
  async scheduled(event, env, ctx) {
    if (event.cron === HOLIDAY_DAILY_CRON) {
      ctx.waitUntil(pruneToneEngagement(env, event.scheduledTime).catch(() => console.warn('[game-analytics] expired session cleanup failed')));
      ctx.waitUntil(syncDailyCalendarHolidays(env, event.scheduledTime).then(results => {
        if (results.some(result => !result.ok)) console.warn('[calendar-holidays] daily refresh incomplete');
      }).catch(() => console.warn('[calendar-holidays] daily refresh failed')));
      return;
    }
    if (event.cron === '17 * * * *') {
      if (env.SITE_SESSION_SECRET) ctx.waitUntil(runSiteMemberMaintenance(env).then(() =>
        cleanupReviewPhotos(env).catch(() => console.error('[reviews] photo cleanup failed'))));
      return;
    }
    if (event.cron === '*/5 * * * *') {
      const hourlyRecovery = typeof event.scheduledTime === 'number' && new Date(event.scheduledTime).getUTCMinutes() === 0;
      if (env.SITE_SESSION_SECRET && !hourlyRecovery) ctx.waitUntil(recoverSiteServices(env));
      if (env.GAME_DB && env.NOTION_WEBHOOK_SECRET) {
        ctx.waitUntil(processNotionWebhookJobs(env).catch(() => console.error('[webhook] 예약 재시도 실행 실패')));
      }
      if (env.LESSON_LOG_AUTOMATION_ENABLED !== 'true') return;
      ctx.waitUntil(
        runLessonLogAutomation(env).then((result) => {
          console.log('[lesson-logs]', JSON.stringify(result));
        }).catch(async (err) => {
          console.error('[lesson-logs] 자동 생성 실패');
          await sendAlert(env, {
            level: 'critical',
            title: '🚨 수업 일지 자동 생성 실패',
            message: '종료된 수업의 일지를 만들지 못했습니다. 다음 5분 주기에 다시 확인합니다.',
            tags: ['rotating_light', 'cron'],
            dedupKey: 'lesson-log-automation',
            ttlSeconds: 3600,
          }).catch(() => {});
          throw err;
        })
      );
      return;
    }
    ctx.waitUntil(cleanupSecurityState(env).catch(() => console.error('[security] expired state cleanup failed')));
    if (env.AUTH_PASSWORD) ctx.waitUntil(cleanupTeacherSessions(env).catch(() => console.error('[security] teacher session cleanup failed')));
    if (env.SITE_SESSION_SECRET) {
      ctx.waitUntil(cleanupSiteAuthState(env));
      ctx.waitUntil(cleanupStudentGuestAuthState(env).catch(() => console.error('[security] student auth cleanup failed')));
      ctx.waitUntil(cleanupSiteAdminAuthState(env));
      ctx.waitUntil(recoverSiteServices(env, { includeRecentPaid: true }));
    }
    ctx.waitUntil(
      runScheduledJobs(env).catch((err) => {
        const { category } = summarizeWorkerError(err);
        console.error('[cron] 실패', category);
        return sendAlert(env, {
          level: 'critical',
          title: '🚨 Worker cron 실패',
          message: category,
          tags: ['rotating_light', 'cron'],
          dedupKey: 'cron-handler',
          ttlSeconds: 3600,
        }).catch(() => {});
      })
    );
  },

  async fetch(request, env, ctx) {
    try {
      return secureResponse(await handleFetch(request, env, ctx));
    } catch (err) {
      // unhandled exception → critical 알림 (dedup으로 폭주 방지)
      // ctx.waitUntil로 알림 발송이 응답을 막지 않도록 처리
      const notionFailure = err instanceof NotionResponseError;
      const rateLimited = err instanceof NotionRateLimitError;
      const accessFailure = err instanceof StudentAppAccessError;
      if (rateLimited) {
        ctx.waitUntil(sendAlert(env, {
          level: err.retryable ? 'warn' : 'critical',
          title: err.retryable ? 'Notion 요청 일시 제한' : 'Notion 연결 접근 제한',
          message: err.retryable ? `Notion 요청량 제한으로 ${err.retryAfter}초 대기가 필요합니다. 일시적으로 조회가 지연될 수 있습니다.` : err.message,
          tags: ['warning', 'worker'],
          dedupKey: err.retryable ? 'notion-rate-limited' : 'notion-access-blocked', ttlSeconds: 600,
        }).catch(() => {}));
      }
      if (!notionFailure && !accessFailure) {
        const summary = summarizeWorkerError(err, request);
        ctx.waitUntil(captureWorkerError(summary, env).catch(() => {}));
        console.error('[unhandled]', summary.method, summary.area, summary.category);
      }
      const origin = request.headers.get('Origin') || '';
      const reviewsSite = ['https://tiantianchinese.com', 'https://www.tiantianchinese.com', 'https://tiantianchinese.pages.dev'].includes(origin)
        && isGuestReviewPath(new URL(request.url).pathname);
      const allowed = reviewsSite || ALLOWED_ORIGINS.has(origin) || (env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN)
        || /^https:\/\/[a-z0-9-]+\.tiantian-chinese\.pages\.dev$/.test(origin) || /^https?:\/\/localhost(:\d+)?$/.test(origin) || origin === 'capacitor://localhost';
      const unavailable = err instanceof SecurityStoreUnavailable;
      return secureResponse(new Response(JSON.stringify({ error: notionFailure || accessFailure ? err.message : unavailable ? '인증 서비스를 잠시 사용할 수 없습니다. 다시 시도해주세요.' : 'Internal Server Error', ...(rateLimited ? { retryable: err.retryable } : {}) }), {
        status: accessFailure ? err.status : rateLimited ? 429 : notionFailure ? 502 : unavailable ? 503 : 500,
        headers: { 'Content-Type': 'application/json', 'Vary': 'Origin', ...(allowed ? { 'Access-Control-Allow-Origin': origin } : {}),
          ...(rateLimited ? { 'Retry-After': String(err.retryAfter), 'Access-Control-Expose-Headers': 'Retry-After', 'Cache-Control': 'no-store' } : {}) },
      }));
    }
  },
};
