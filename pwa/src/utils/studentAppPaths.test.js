import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalStudentPath, isLegacyStudentGamePath, normalizeStudentAppEntry, redirectStudentAppEntry, studentAppRedirectTarget } from './studentAppPaths.js';

afterEach(() => { window.history.replaceState(null, '', '/'); localStorage.clear(); });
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
