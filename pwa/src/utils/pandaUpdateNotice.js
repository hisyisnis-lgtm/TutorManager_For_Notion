import { getStudentAppStorage } from '../api/studentAppMemory.js';
// UI 소개 확인 기록이다. 서버의 성장·먹이·전환 상태와는 별개로 관리한다.
export const PANDA_UPDATE_NOTICE_VERSION = 'liaoliao-v1';
export const PANDA_WARDROBE_NOTICE_VERSION = 'liaoliao-wardrobe-2026-12';

export function pandaUpdateNoticeKey(studentToken, version = PANDA_UPDATE_NOTICE_VERSION) {
  if (version === PANDA_WARDROBE_NOTICE_VERSION) return `panda_update_notice:${version}`;
  return `panda_update_notice:${version}:${studentToken}`;
}

// The wardrobe announcement is shared by the browser and stores no student data.
function noticeStorage(studentToken, version) {
  return version === PANDA_WARDROBE_NOTICE_VERSION ? localStorage : getStudentAppStorage(studentToken);
}

export function hasSeenPandaUpdate(studentToken, version = PANDA_UPDATE_NOTICE_VERSION) {
  if (!studentToken) return false;
  try { return noticeStorage(studentToken, version).getItem(pandaUpdateNoticeKey(studentToken, version)) === '1'; }
  catch { return false; }
}

export function markPandaUpdateSeen(studentToken, version = PANDA_UPDATE_NOTICE_VERSION) {
  if (!studentToken) return;
  try { noticeStorage(studentToken, version).setItem(pandaUpdateNoticeKey(studentToken, version), '1'); }
  catch { /* 저장을 사용할 수 없어도 안내를 닫고 앱을 계속 이용한다. */ }
}
