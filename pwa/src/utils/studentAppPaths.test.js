import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalStudentPath, isLegacyInstalledStudentApp, isLegacyStudentGamePath, normalizeStudentAppEntry, prepareStudentAppEntry, redirectStudentAppEntry, restoreLegacyRootStudentEntry, STUDENT_APP_INSTALLED_DEVICE_KEY, studentAppRedirectTarget } from './studentAppPaths.js';
import { fixtureSession } from '../api/authFixtures.js';

afterEach(() => { window.history.replaceState(null, '', '/'); localStorage.clear(); sessionStorage.clear(); });
describe('학생 주소의 개인 코드 제거', () => {
  it.each([
    ['/personal', '/personal/'],
    ['/personal/', '/personal/'],
    ['/personal/homework/hw-1', '/personal/homework/hw-1'],
    ['/personal/notice/id-1', '/personal/notice/id-1'],
    ['/personal/consent', '/personal/consent'],
    ['/personal/panda', '/personal/panda'],
    ['/personal/ABCD1234EFGH', '/personal/'],
    ['/student/ABCD1234EFGH', '/personal/'],
    ['/personal/ABCD1234EFGH/homework/hw-1?code=private', '/personal/homework/hw-1'],
    ['/student/ABCD1234EFGH/notice/id-1', '/personal/notice/id-1'],
    ['/personal/ABCD1234EFGH/panda', '/personal/panda'],
    ['/personal/ABCD1234EFGH/game/tone', null],
    ['/personal/unknown/nested/path', '/personal/'],
    ['/personalities/ABCD1234EFGH', null],
    ['/game/tone', null],
  ])('%s → %s', (input, expected) => expect(canonicalStudentPath(input)).toBe(expected));

  it.each([
    ['/personal/ABCD1234EFGH?code=ABCD1234EFGH#private', '/personal/'],
    ['/#/personal/ABCD1234EFGH/homework/hw-1?session=private', '/personal/homework/hw-1'],
    ['/student/ABCD1234EFGH/consent', '/personal/consent'],
  ])('옛 주소 %s의 history와 저장 코드를 정리한다', (input, expected) => {
    localStorage.setItem('personal_student_token', 'ABCD1234EFGH');
    window.history.replaceState(null, '', input);
    expect(normalizeStudentAppEntry()).toBe(true);
    expect(window.location.pathname).toBe(expected);
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');
    expect(localStorage.getItem('personal_student_token')).toBeNull();
  });
  it.each(['/#/home', '/#/students/student-1', '/game/tone?from=old#login_code=private', '/personal/ABCD1234EFGH/game/tone?from=old#login_code=private', '/#/personal/preview/game/tone?screen=home'])('강사·게임 주소 %s는 유지한다', input => {
    window.history.replaceState(null, '', input);
    const before = window.location.href;
    expect(normalizeStudentAppEntry()).toBe(false);
    expect(window.location.href).toBe(before);
  });
});

describe('통합웹 학생앱으로 단일 진입', () => {
  const entry = (pathname, extra = {}) => ({ origin: 'https://tiantian-chinese.pages.dev', pathname, search: '', hash: '', ...extra });

  it.each([
    [entry('/personal/'), 'https://tiantianchinese.com/personal/'],
    [entry('/personal/ABCD1234EFGH'), 'https://tiantianchinese.com/personal/'],
    [entry('/student/ABCD1234EFGH/homework/hw-1', { search: '?jwt=private', hash: '#otp=123456' }), 'https://tiantianchinese.com/personal/homework/hw-1'],
    [entry('/', { hash: '#/personal/ABCD1234EFGH/notice/notice-1?token=private' }), 'https://tiantianchinese.com/personal/notice/notice-1'],
    [entry('/personal/ABCD1234EFGH/consent'), 'https://tiantianchinese.com/personal/consent'],
    [entry('/personal/ABCD1234EFGH/panda'), 'https://tiantianchinese.com/personal/panda'],
    [entry('/personal/ABCD1234EFGH', { origin: 'https://untrusted.example', search: '?next=https://untrusted.example/' }), 'https://tiantianchinese.com/personal/'],
  ])('허용된 학생 화면만 고정 정본 주소로 보낸다', (location, expected) => {
    expect(studentAppRedirectTarget(location)).toBe(expected);
  });

  it.each([
    entry('/#/students/student-1'), entry('/students/student-1'), entry('/consent'), entry('/game/tone'),
    entry('/personal/ABCD1234EFGH/game/tone', { hash: '#login_code=private&login_tx=transaction' }),
    entry('/', { hash: '#/personal/ABCD1234EFGH/game/tone' }),
  ])('학생 자료가 아닌 진입은 가로채지 않는다', location => {
    expect(studentAppRedirectTarget(location)).toBeNull();
  });

  it('개발 검수는 자격정보 없는 로컬 학생 전용 엔트리를 연다', () => {
    expect(studentAppRedirectTarget(entry('/personal/ABCD1234EFGH/homework/hw-1', { search: '?jwt=private' }), { development: true }))
      .toBe('/student.html#/personal/homework/hw-1');
  });

  it.each(['/personal/ABCD1234EFGH/game/tone', '/personal/preview/game/tone/', '/personal/ABCD1234EFGH/game/tone?from=old#login_code=private'])('이전 독립 게임 진입을 식별한다: %s', path => {
    expect(isLegacyStudentGamePath(path)).toBe(true);
  });

  it('이동 전에 현재 주소의 자격정보와 저장 코드를 정리한다', () => {
    const browser = {
      location: { ...entry('/personal/ABCD1234EFGH/homework/hw-1', { search: '?jwt=private', hash: '#otp=123456' }), replace: vi.fn() },
      history: { replaceState: vi.fn() }, localStorage: { removeItem: vi.fn() },
    };
    expect(redirectStudentAppEntry(browser)).toBe(true);
    expect(browser.history.replaceState).toHaveBeenCalledWith(null, '', '/personal/homework/hw-1');
    expect(browser.location.replace).toHaveBeenCalledWith('https://tiantianchinese.com/personal/homework/hw-1');
    expect(browser.history.replaceState.mock.invocationCallOrder[0]).toBeLessThan(browser.location.replace.mock.invocationCallOrder[0]);
    expect(browser.localStorage.removeItem).toHaveBeenCalledExactlyOnceWith('personal_student_token');
  });

  it('브라우저 저장소나 history가 제한되어도 자격정보 없이 정본으로 이동한다', () => {
    const browser = {
      location: { ...entry('/student/ABCD1234EFGH', { search: '?token=private' }), replace: vi.fn() },
      history: { replaceState: () => { throw new Error('restricted'); } },
      get localStorage() { throw new Error('restricted'); },
    };
    expect(redirectStudentAppEntry(browser)).toBe(true);
    expect(browser.location.replace).toHaveBeenCalledWith('https://tiantianchinese.com/personal/');
  });

  it('이미 정본 주소이면 다시 이동하지 않는다', () => {
    const browser = { location: { ...entry('/personal/', { origin: 'https://tiantianchinese.com' }), replace: vi.fn() } };
    expect(redirectStudentAppEntry(browser)).toBe(false);
    expect(browser.location.replace).not.toHaveBeenCalled();
  });

  it('개발용 학생 엔트리에서도 자기 자신으로 다시 이동하지 않는다', () => {
    const browser = { location: { ...entry('/student.html', { origin: 'http://localhost:5173', hash: '#/personal/' }), replace: vi.fn() } };
    expect(redirectStudentAppEntry(browser, { development: true })).toBe(false);
    expect(browser.location.replace).not.toHaveBeenCalled();
  });
});

describe('기존 홈 화면 아이콘의 실행 origin 보존', () => {
  const legacy = (extra = {}) => ({
    location: { origin: 'https://tiantian-chinese.pages.dev', pathname: '/personal/OLDCODE', search: '?private=removed', hash: '', replace: vi.fn() },
    history: { replaceState: vi.fn() }, localStorage, sessionStorage, navigator: { standalone: true }, ...extra,
  });
  it('iOS 설치 아이콘과 display-mode standalone만 trusted old origin에서 식별한다', () => {
    expect(isLegacyInstalledStudentApp(legacy())).toBe(true);
    expect(isLegacyInstalledStudentApp(legacy({ navigator: {}, matchMedia: () => ({ matches: true }) }))).toBe(true);
    expect(isLegacyInstalledStudentApp(legacy({ navigator: {} }))).toBe(false);
    const untrusted = legacy(); untrusted.location.origin = 'https://untrusted.example';
    expect(isLegacyInstalledStudentApp(untrusted)).toBe(false);
  });
  it('기존 학생 아이콘은 외부 이동 없이 URL의 개인코드만 정리한다', () => {
    const browser = legacy();
    expect(redirectStudentAppEntry(browser)).toBe(false);
    expect(prepareStudentAppEntry(browser)).toBe(false);
    expect(browser.location.replace).not.toHaveBeenCalled();
    expect(browser.history.replaceState).toHaveBeenCalledWith(null, '', '/personal/');
    expect(JSON.parse(sessionStorage.getItem('student_handoff_legacy_hint_v1')).token).toBe('OLDCODE');
    expect(localStorage.getItem(STUDENT_APP_INSTALLED_DEVICE_KEY)).toBe('1');
  });
  it('루트 해시로 추가한 아이콘도 같은 origin에서 학생 경로로 정리한다', () => {
    const browser = legacy(); browser.location.pathname = '/'; browser.location.search = ''; browser.location.hash = '#/personal/OLDCODE/homework/hw-1';
    expect(prepareStudentAppEntry(browser)).toBe(false);
    expect(browser.history.replaceState).toHaveBeenCalledWith(null, '', '/personal/homework/hw-1');
    expect(browser.location.replace).not.toHaveBeenCalled();
  });
  it('저장 힌트가 이미 제거된 루트·빈 해시 아이콘도 단일 유효 학생 인증으로 복구한다', () => {
    const browser = legacy(); browser.location.pathname = '/'; browser.location.search = ''; browser.location.hash = '';
    localStorage.setItem('student_session_OLD_STUDENT', fixtureSession('student', 'personal:OLD_STUDENT'));
    expect(localStorage.getItem('personal_student_token')).toBeNull();
    expect(restoreLegacyRootStudentEntry(browser)).toBe(true);
    expect(browser.history.replaceState).toHaveBeenCalledWith(null, '', '/personal/');
    expect(browser.location.replace).not.toHaveBeenCalled();
  });
  it.each(['teacher_device', 'auth_token', 'ambiguous', 'expired', 'normal-browser'])('%s 상태의 루트 아이콘을 임의로 학생 앱으로 복구하지 않는다', state => {
    const browser = legacy(); browser.location.pathname = '/'; browser.location.search = ''; browser.location.hash = '';
    localStorage.setItem('student_session_OLD_STUDENT', fixtureSession('student', 'personal:OLD_STUDENT', state === 'expired' ? { exp: Math.floor(Date.now() / 1000) - 60 } : {}));
    if (state === 'teacher_device' || state === 'auth_token') localStorage.setItem(state, 'teacher-hint');
    if (state === 'ambiguous') localStorage.setItem('student_session_ANOTHER', fixtureSession('student', 'personal:ANOTHER'));
    if (state === 'normal-browser') browser.navigator = {};
    expect(restoreLegacyRootStudentEntry(browser)).toBe(false);
    expect(browser.history.replaceState).not.toHaveBeenCalled();
    expect(browser.location.replace).not.toHaveBeenCalled();
  });
  it('legacy JWT 없이 HttpOnly guest 세션으로 쓰던 루트 아이콘도 비보안 설치 표식으로 학생 진입을 유지한다', () => {
    const browser = legacy();
    prepareStudentAppEntry(browser);
    expect(localStorage.getItem(STUDENT_APP_INSTALLED_DEVICE_KEY)).toBe('1');
    localStorage.removeItem('personal_student_token'); sessionStorage.clear();
    browser.history.replaceState.mockClear();
    browser.location.pathname = '/'; browser.location.search = ''; browser.location.hash = '';
    expect(restoreLegacyRootStudentEntry(browser)).toBe(true);
    expect(browser.history.replaceState).toHaveBeenCalledWith(null, '', '/personal/');
    expect(localStorage.length).toBe(1);
    expect(browser.location.replace).not.toHaveBeenCalled();
  });
  it.each(['teacher_device', 'auth_token', 'normal-browser'])('설치 표식이 있어도 %s 가드를 넘지 않는다', state => {
    const browser = legacy(); browser.location.pathname = '/'; browser.location.search = ''; browser.location.hash = '';
    localStorage.setItem(STUDENT_APP_INSTALLED_DEVICE_KEY, '1');
    if (state === 'normal-browser') browser.navigator = {};
    else localStorage.setItem(state, 'teacher-hint');
    expect(restoreLegacyRootStudentEntry(browser)).toBe(false);
    expect(browser.history.replaceState).not.toHaveBeenCalled();
  });
  it('일반 브라우저의 옛 링크는 정본 이동 정책을 유지한다', () => {
    const browser = legacy({ navigator: {} });
    expect(prepareStudentAppEntry(browser)).toBe(true);
    expect(browser.location.replace).toHaveBeenCalledWith('https://tiantianchinese.com/personal/');
  });
  it('강사와 독립 게임 설치 진입을 학생 홈으로 바꾸지 않는다', () => {
    const browser = legacy(); browser.location.pathname = '/'; browser.location.search = ''; browser.location.hash = '#/home';
    expect(prepareStudentAppEntry(browser)).toBe(false);
    expect(browser.history.replaceState).not.toHaveBeenCalled();
    browser.location.hash = '#/personal/OLDCODE/game/tone';
    expect(prepareStudentAppEntry(browser)).toBe(false);
    expect(browser.history.replaceState).not.toHaveBeenCalled();
  });
});
