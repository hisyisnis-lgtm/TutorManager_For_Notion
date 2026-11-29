import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import App from './App.jsx';

const { redirectStudentAppEntry, teacherAuth } = vi.hoisted(() => ({ redirectStudentAppEntry: vi.fn(), teacherAuth: { authed: false } }));
vi.mock('./utils/studentAppPaths.js', async importOriginal => ({ ...await importOriginal(), redirectStudentAppEntry }));
vi.mock('./api/authUtils.js', () => ({ useTeacherAuth: () => teacherAuth.authed }));
vi.mock('./api/authState.js', () => ({ getAuthRevision: () => 0, subscribeAuthChanges: () => () => {} }));
vi.mock('virtual:pwa-register/react', () => ({ useRegisterSW: () => ({ needRefresh: [false], updateServiceWorker: vi.fn() }) }));
vi.mock('./components/shadcn/sonner', () => ({ Toaster: () => null }));
vi.mock('./components/layout/FreshnessIndicator.jsx', () => ({ default: () => null }));
vi.mock('./components/layout/BottomNav.jsx', () => ({ default: () => null }));
vi.mock('./components/ui/InAppBrowserWarning.jsx', () => ({ default: () => null }));
vi.mock('./components/LegacyStudentGameAuthGate.jsx', () => ({ default: ({ children }) => children, LegacyStudentGameManifest: () => null }));
vi.mock('./context/DataContext.jsx', () => ({ DataProvider: ({ children }) => children }));
vi.mock('./pages/LoginPage.jsx', () => ({ default: () => <p>강사 로그인</p> }));
vi.mock('./pages/ToneGamePage.jsx', () => ({ default: () => <p>기존 독립 게임</p> }));
vi.mock('./pages/HomePage.jsx', () => ({ default: () => <p>인증된 강사 홈</p> }));
vi.mock('./pages/LandingPage.jsx', () => ({ default: () => <p>공개 안내</p> }));

beforeEach(() => {
  window.history.replaceState(null, '', '/#/home');
  localStorage.clear();
  teacherAuth.authed = false;
  vi.clearAllMocks();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Non-mocked network denied'); }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

async function teacherLogin() {
  render(<App />);
  await screen.findByText('강사 로그인');
  expect(document.querySelector('.ios-standalone-top-sampler')).toBeNull();
  expect(redirectStudentAppEntry).not.toHaveBeenCalled();
}

describe('같은 문서에서 학생앱 주소로 이동', () => {
  it('인증된 강사 앱에만 공용 상단 sampler를 한 개 배치한다', async () => {
    teacherAuth.authed = true;
    render(<App />);
    await screen.findByText('인증된 강사 홈');
    expect(document.querySelectorAll('.ios-standalone-top-sampler')).toHaveLength(1);
  });

  it('인증된 사용자라도 공개 안내에는 sampler를 배치하지 않는다', async () => {
    teacherAuth.authed = true;
    window.history.replaceState(null, '', '/#/intro');
    render(<App />);
    await screen.findByText('공개 안내');
    expect(document.querySelector('.ios-standalone-top-sampler')).toBeNull();
  });

  it('인증된 사용자라도 독립 게임에는 sampler를 배치하지 않는다', async () => {
    teacherAuth.authed = true;
    window.history.replaceState(null, '', '/game/tone');
    render(<App />);
    await screen.findByText('기존 독립 게임');
    expect(document.querySelector('.ios-standalone-top-sampler')).toBeNull();
  });

  it('미로그인 강사 화면에서 옛 학생 해시 링크로 이동하면 정본 학생앱 이동을 실행한다', async () => {
    await teacherLogin();
    await act(async () => { window.location.hash = '#/personal/SYNTHETIC-OLD-CODE/homework/11111111-1111-4111-8111-111111111111?session=fixture-only'; });
    await waitFor(() => expect(redirectStudentAppEntry).toHaveBeenCalledWith(window, { development: true }));
    expect(screen.queryByText('강사 로그인')).toBeNull();
  });

  it('뒤로·앞으로 이동으로 학생 path가 활성화되는 경우에도 같은 이동을 실행한다', async () => {
    await teacherLogin();
    await act(async () => {
      window.history.replaceState(null, '', '/student/SYNTHETIC-OLD-CODE/notice/notice-1?session=fixture-only');
      window.dispatchEvent(new Event('popstate'));
    });
    await waitFor(() => expect(redirectStudentAppEntry).toHaveBeenCalledWith(window, { development: true }));
    expect(screen.queryByText('강사 로그인')).toBeNull();
  });

  it('강사 화면 사이의 해시 이동은 학생앱으로 보내지 않는다', async () => {
    await teacherLogin();
    await act(async () => { window.location.hash = '#/students/student-one'; });
    expect(screen.getByText('강사 로그인')).toBeTruthy();
    expect(redirectStudentAppEntry).not.toHaveBeenCalled();
  });

  it('옛 학생 해시의 게임 진입은 기존 독립 게임으로 연다', async () => {
    await teacherLogin();
    await act(async () => { window.location.hash = '#/personal/SYNTHETIC-OLD-CODE/game/tone'; });
    await screen.findByText('기존 독립 게임');
    expect(redirectStudentAppEntry).not.toHaveBeenCalled();
  });

  it('독립 게임의 OAuth 복귀 path와 query/hash는 보존한다', async () => {
    await teacherLogin();
    await act(async () => {
      window.history.replaceState(null, '', '/game/tone?from=fixture#login_code=fixture-code&login_tx=fixture-transaction');
      window.dispatchEvent(new Event('popstate'));
    });
    await screen.findByText('기존 독립 게임');
    expect(window.location.pathname + window.location.search + window.location.hash)
      .toBe('/game/tone?from=fixture#login_code=fixture-code&login_tx=fixture-transaction');
    expect(redirectStudentAppEntry).not.toHaveBeenCalled();
  });

  it('이전 student 게임 별칭은 OAuth 정보와 함께 운영 personal 게임 경로로 보정한다', async () => {
    await teacherLogin();
    await act(async () => {
      window.history.replaceState(null, '', '/student/SYNTHETIC-OLD-CODE/game/tone?from=fixture#login_code=fixture-code&login_tx=fixture-transaction');
      window.dispatchEvent(new Event('popstate'));
    });
    await screen.findByText('기존 독립 게임');
    expect(window.location.pathname + window.location.search + window.location.hash)
      .toBe('/personal/SYNTHETIC-OLD-CODE/game/tone?from=fixture#login_code=fixture-code&login_tx=fixture-transaction');
    expect(redirectStudentAppEntry).not.toHaveBeenCalled();
  });
});
