import { isStudentAppScope } from './studentAppState.js';
import { studentAppJson } from './studentApp.js';
import { WORKER_URL } from '../config.js';
import { getToken, handleTeacherAuthExpiry } from './authUtils.js';
import { studentBearer, handleStudentAuthExpiry } from './studentAuth.js';
import { studentRequest } from './studentRequest.js';

// 단일 요청이 이보다 오래 매달리면 중단 — 무한 스피너 방지(강사앱 notionClient와 동일 정책).
const REQUEST_TIMEOUT_MS = 25000;

function bookingFetch(method, path, body, options = {}) {
  if (!options.auth && options.studentToken) {
    return studentRequest(options.studentToken, method, path, credential =>
      executeBookingFetch(method, path, body, { ...options, credential }));
  }
  return executeBookingFetch(method, path, body, options);
}

async function executeBookingFetch(method, path, body, { auth = false, studentToken = '', credential } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) headers['Authorization'] = `Bearer ${getToken()}`;
  else if (studentToken) {
    const bearer = credential ?? studentBearer(studentToken);
    if (bearer) headers['Authorization'] = `Bearer ${bearer}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${WORKER_URL}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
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

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    if (res.status === 401) {
      const bearer = headers.Authorization?.replace(/^Bearer /, '');
      if (auth) handleTeacherAuthExpiry(bearer);
      else if (studentToken) handleStudentAuthExpiry(studentToken, bearer);
    }
    const message = data?.error || `HTTP ${res.status}`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
}

/** 강사용: 날짜별 예약 가능 시간 슬롯 조회 (날짜 제한 없음, excludeId로 자기 자신 제외) → { available, passable } */
export async function fetchTimeSlotsForTeacher(date, excludeId = '') {
  const params = new URLSearchParams({ date, skipMinDate: '1' });
  if (excludeId) params.set('excludeId', excludeId);
  const data = await bookingFetch('GET', `/booking/time-slots?${params}`, undefined, { auth: true });
  return Array.isArray(data) ? { available: data, passable: data } : data;
}

/** 학생 예약 코드로 학생 정보 조회 (공개) */
export async function fetchStudentByToken(token) {
  if (isStudentAppScope(token)) return studentAppJson('/student', { scope: token });
  return bookingFetch('GET', `/booking/student/${encodeURIComponent(token)}`, undefined, { studentToken: token });
}

/** 학생 본인 수업 목록 조회 - CLASS_DB 기반 (공개) */
export async function fetchMyClasses(studentToken, month) {
  const params = month ? `?month=${encodeURIComponent(month)}` : '';
  if (isStudentAppScope(studentToken)) return studentAppJson(`/classes${params}`, { scope: studentToken });
  return bookingFetch('GET', `/booking/my-classes/${encodeURIComponent(studentToken)}${params}`, undefined, { studentToken });
}

/** 같은 학생의 최대 3개월 일정을 한 번 조회한다. 월별 조회의 인증·오류 처리를 공유한다. */
export async function fetchMyClassesRange(studentToken, startMonth, endMonth) {
  const validMonth = value => typeof value === 'string' && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value);
  const ordinal = month => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
  if (!validMonth(startMonth) || !validMonth(endMonth) || endMonth === '9999-12'
    || ordinal(endMonth) < ordinal(startMonth) || ordinal(endMonth) - ordinal(startMonth) > 2) {
    throw new Error('조회 기간은 시작 월부터 최대 3개월 이내로 선택해 주세요.');
  }
  const params = new URLSearchParams({ startMonth, endMonth });
  const classes = isStudentAppScope(studentToken)
    ? await studentAppJson(`/classes?${params}`, { scope: studentToken })
    : await bookingFetch('GET', `/booking/my-classes/${encodeURIComponent(studentToken)}?${params}`, undefined, { studentToken });
  // A malformed or incomplete response must not populate every month as empty.
  if (!Array.isArray(classes) || classes.some(cls => !cls || typeof cls.date !== 'string'
    || !/^\d{4}-\d{2}-\d{2}$/.test(cls.date) || cls.date.slice(0, 7) < startMonth || cls.date.slice(0, 7) > endMonth)) {
    throw new Error('수업 일정을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  return classes;
}

/** 예약 불가 날짜 목록 조회 (강사 인증 필요) */
export async function fetchBlockedDates() {
  return bookingFetch('GET', '/booking/blocked', undefined, { auth: true });
}

/** 예약 불가 날짜 추가 (강사 인증 필요) */
export async function createBlockedDate({ type, days, start, end, memo, blockedTimes }) {
  return bookingFetch('POST', '/booking/blocked', { type, days, start, end, memo, blockedTimes }, { auth: true });
}

/** 예약 불가 날짜 삭제 (강사 인증 필요) */
export async function deleteBlockedDate(id) {
  return bookingFetch('DELETE', `/booking/blocked/${id}`, undefined, { auth: true });
}

/** 시간 충돌 여부 확인 (강사용 수업 등록 폼).
 * 확인 실패를 "충돌 없음"으로 위장하지 않도록 checkFailed 플래그를 함께 반환 — 호출부가 안내 표시. */
export async function checkConflict(date, startTime, duration, excludeId = '') {
  const params = new URLSearchParams({ date, startTime, duration: String(duration) });
  if (excludeId) params.set('excludeId', excludeId);
  try {
    return await bookingFetch('GET', `/booking/check-conflict?${params}`, undefined, { auth: true });
  } catch {
    return { conflict: false, checkFailed: true };
  }
}
