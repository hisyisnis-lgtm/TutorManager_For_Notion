import { afterEach, describe, expect, it } from 'vitest';
import { fixtureSession } from '../api/authFixtures.js';
import { captureLegacyStudentHint, legacyStudentProof, LEGACY_STUDENT_APP_ORIGIN, readStudentHandoffCallback, HANDOFF_PENDING_KEY, HANDOFF_SUPPRESS_KEY, suppressStudentHandoff } from './studentHandoffState.js';

function browser(path = '/personal/') {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key), key: index => [...values.keys()][index], get length() { return values.size; } };
  return { location: { origin: LEGACY_STUDENT_APP_ORIGIN, pathname: path, hash: '', search: '' }, localStorage: storage, sessionStorage: storage, history: { replaceState: () => {} } };
}
const proof = (target, code, extra = {}) => target.localStorage.setItem(`student_session_${code}`, fixtureSession('student', `personal:${code}`, extra));
afterEach(() => { localStorage.clear(); sessionStorage.clear(); });

describe('옛 학생 인증의 최소 선택 근거', () => {
  it('주소 정규화 전 exact 학생 코드를 기억하고 다른 학생·강사 인증을 고르지 않는다', () => {
    const target = browser('/personal/STUDENT_A/homework/homework-1');
    proof(target, 'STUDENT_A'); proof(target, 'STUDENT_B');
    target.localStorage.setItem('auth_token', fixtureSession());
    captureLegacyStudentHint(target);
    target.location.pathname = '/personal/homework/homework-1';
    target.localStorage.removeItem('personal_student_token');
    expect(legacyStudentProof(target)).toMatchObject({ state: 'ready', token: 'STUDENT_A' });
  });
  it('명시한 학생 세션이 없거나 만료되면 다른 학생을 대신 인증하지 않는다', () => {
    const target = browser('/#/home'); target.location.hash = '#/personal/STUDENT_A';
    proof(target, 'STUDENT_A', { exp: 0 }); proof(target, 'STUDENT_B');
    captureLegacyStudentHint(target);
    expect(legacyStudentProof(target)).toEqual({ state: 'missing' });
  });
  it('기존 선택 힌트를 쓰고, 힌트 없는 복수 세션은 임의 선택하지 않는다', () => {
    const target = browser(); proof(target, 'STUDENT_A'); proof(target, 'STUDENT_B');
    expect(legacyStudentProof(target)).toEqual({ state: 'ambiguous' });
    target.localStorage.setItem('personal_student_token', 'STUDENT_B'); captureLegacyStudentHint(target);
    expect(legacyStudentProof(target)).toMatchObject({ state: 'ready', token: 'STUDENT_B' });
  });
  it('힌트 없는 유일한 valid student 세션만 쓰고 teacher/expired는 제외한다', () => {
    const target = browser(); proof(target, 'STUDENT_A'); proof(target, 'STUDENT_B', { exp: 0 });
    target.localStorage.setItem('student_session_TEACHER', fixtureSession());
    expect(legacyStudentProof(target)).toMatchObject({ state: 'ready', token: 'STUDENT_A' });
    target.location.origin = 'https://attacker.invalid';
    expect(legacyStudentProof(target)).toEqual({ state: 'missing' });
  });
  it('게임 주소는 학생 선택 힌트로 쓰지 않는다', () => {
    const target = browser('/personal/STUDENT_A/game/tone'); proof(target, 'STUDENT_A'); proof(target, 'STUDENT_B');
    captureLegacyStudentHint(target);
    expect(legacyStudentProof(target)).toEqual({ state: 'ambiguous' });
  });
  it('callback은 즉시 주소에서 제거하고 requestId·ticket 규격만 인정한다', () => {
    const target = browser(); const calls = []; target.history.replaceState = (...args) => calls.push(args);
    target.location.hash = `#student-transfer=11111111-1111-4111-8111-111111111111.${'a'.repeat(43)}`;
    expect(readStudentHandoffCallback(target)).toMatchObject({ requestId: '11111111-1111-4111-8111-111111111111', ticket: 'a'.repeat(43) });
    expect(calls).toEqual([[null, '', '/personal/']]);
    target.location.hash = '#student-transfer=JWT.legacy';
    expect(readStudentHandoffCallback(target)).toEqual({ invalid: true });
  });
  it('명시 로그아웃·회원 선택은 자동 이관을 억제하고 pending verifier를 삭제한다', () => {
    const target = browser(); target.sessionStorage.setItem(HANDOFF_PENDING_KEY, 'private-verifier');
    suppressStudentHandoff(target);
    expect(target.localStorage.getItem(HANDOFF_SUPPRESS_KEY)).toBe('1');
    expect(target.sessionStorage.getItem(HANDOFF_PENDING_KEY)).toBeNull();
  });
});
