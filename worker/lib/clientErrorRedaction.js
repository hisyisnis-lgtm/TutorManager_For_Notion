import { z } from 'zod';

const optionalText = max => z.string().max(max).nullish();
const position = z.union([z.number().int().nonnegative().max(9999999999), z.string().regex(/^\d{0,10}$/)]).nullish();

// Cached app versions send message-only reports as well as the full payload.
export const ClientErrorSchema = z.object({
  message: optionalText(2048),
  source: optionalText(2048),
  lineno: position,
  colno: position,
  stack: optionalText(4096),
  url: optionalText(2048),
  userAgent: optionalText(512),
}).strip();

const AREAS = new Map([
  ['personal', '학생앱'], ['student', '학생앱'],
  ['game', '게임'], ['home', '강사앱 홈'], ['students', '학생 관리'],
  ['classes', '수업 관리'], ['bookings', '예약 관리'], ['booking', '예약 관리'],
  ['payments', '결제 관리'], ['checkout', '결제'], ['pay', '결제'],
  ['homework', '숙제 관리'], ['logs', '수업 일지'], ['consult', '상담'],
  ['login', '로그인'], ['account', '회원 정보'], ['admin', '관리자'],
  ['auth', '강사 인증'], ['v1', '수업 데이터'], ['notion-webhook', '수업 데이터 동기화'],
  ['analytics', '통계'], ['contact', '문의'], ['og-proxy', '후기 미리보기'],
  ['finder', '게임'], ['notice', '공지'], ['notifications', '알림'],
]);

function routeArea(route) {
  const [, root, site, feature] = route.split(/[/?#]/, 4);
  if (root !== 'api' || site !== 'site') return AREAS.get(root);
  if (feature === 'student-app') return '학생앱';
  return AREAS.get(feature) || '공식웹 API';
}

function reportArea(url, origin) {
  if (!url || !origin) return '앱 화면';
  try {
    const page = new URL(url);
    const native = origin === 'capacitor://localhost' && page.protocol === 'capacitor:' && page.host === 'localhost';
    if (page.username || page.password || (!native && page.origin !== origin)) return '앱 화면';
    const route = page.pathname === '/' && page.hash.startsWith('#/') ? page.hash.slice(1) : page.pathname;
    return routeArea(route) || '앱 화면';
  } catch { return '앱 화면'; }
}

// These labels are safe for either private or public topics. Never include a
// substring from an exception, URL, stack or user agent in the alert/cache key.
export function summarizeClientError({ message = '', url }, origin) {
  const area = reportArea(url, origin);
  let category = '앱 오류';
  if (/숙제 제출\s*실패/.test(message)) category = '숙제 제출 오류';
  else if (/dynamically imported module|chunkloaderror|importing a module script/i.test(message)) category = '앱 리소스 로드 오류';
  else if (/failed to fetch|networkerror|load failed|네트워크/i.test(message)) category = '네트워크 오류';
  return { area, category };
}

const WORKER_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const WORKER_ERROR_CATEGORIES = new Map([
  ['SyntaxError', '입력 해석 오류'],
  ['RangeError', '처리 범위 오류'],
  ['TimeoutError', '연결 시간 초과'],
  ['AbortError', '연결 중단'],
  ['SecurityStoreUnavailable', '보안 저장소 연결 오류'],
]);

export function summarizeWorkerError(error, request) {
  const category = WORKER_ERROR_CATEGORIES.get(error?.name) || '서버 처리 오류';
  if (!request) return { category };
  const area = routeArea(new URL(request.url).pathname) || 'Worker 요청';
  const method = WORKER_METHODS.has(request.method) ? request.method : '요청';
  return { area, category, method };
}
