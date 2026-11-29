import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import PersonalPage from './PersonalPage.jsx';
import SitePersonalPage from './SitePersonalPage.jsx';
import { fetchStudentByToken, fetchMyClassesRange } from '../api/bookingApi.js';
import { fetchMyHomework } from '../api/homework.js';
import { fetchStudentNotices } from '../api/notices.js';
import { normalizeStudentAppContext, setStudentAppContext, getStudentAppContext } from '../api/studentAppState.js';
import { clearStudentAppMemory } from '../api/studentAppMemory.js';
import { peekCache, writeCacheValue } from '../hooks/useCachedResource.js';
import { logoutStudentApp } from '../api/studentApp.js';
import { toast } from 'sonner';
import { captureAuthScope, notifyAuthChange } from '../api/authState.js';
import { useInstallPrompt } from '../hooks/useInstallPrompt.js';
import { useTabTip } from '../hooks/useTabTip.js';
import { ONBOARDING_KEY } from '../constants/studentOnboarding.js';

vi.mock('../context/StudentAppContext.jsx', () => ({ useStudentAppContext: () => getStudentAppContext() }));
vi.mock('../api/studentApp.js', () => ({ logoutStudentApp: vi.fn() }));
vi.mock('../api/bookingApi.js', () => ({ fetchStudentByToken: vi.fn(), fetchMyClasses: vi.fn(async () => []), fetchMyClassesRange: vi.fn(async () => []) }));
vi.mock('../api/homework.js', () => ({ fetchMyHomework: vi.fn(async () => []), parseHomework: h => h }));
vi.mock('../api/notices.js', () => ({ fetchStudentNotices: vi.fn(async () => []) }));
vi.mock('./personal/HomeTab.jsx', async importOriginal => ({ ...await importOriginal(), default: ({ hwLoading, hwError, hwAlerts, onRetryHomework, onOpenGuide }) => <>
  <p>학생 홈 콘텐츠</p>
  {onOpenGuide && <button onClick={onOpenGuide}>앱 이용 가이드</button>}
  {hwLoading && <p>숙제 로딩</p>}
  {hwError && <><p>{hwError}</p><button onClick={onRetryHomework}>숙제 재시도</button></>}
  {hwAlerts?.pending?.map(hw => <p key={hw.id}>{hw.title}</p>)}
</> }));
vi.mock('@phosphor-icons/react', () => ({
  PlusIcon: () => null, HouseIcon: () => null, BookOpenIcon: () => null, BellIcon: () => null, GearSixIcon: () => null,
  ArchiveIcon: () => null, UserIcon: () => null, WarningCircleIcon: () => null,
  CircleNotchIcon: () => null, CaretLeftIcon: () => null, CaretRightIcon: () => null, XIcon: () => null,
}));
vi.mock('./personal/MyClassesTab.jsx', () => ({ default: () => null }));
vi.mock('./personal/ArchiveTab.jsx', () => ({ default: () => null }));
vi.mock('./personal/NoticeTab.jsx', () => ({ default: () => null }));
vi.mock('./personal/HanulTab.jsx', () => ({ default: () => null }));
vi.mock('./personal/MyTab.jsx', () => ({ default: ({ onOpenPanda }) => <button onClick={onOpenPanda}>랴오랴오 키우기</button> }));
vi.mock('../components/ui/PandaWidget.jsx', () => ({ PANDA_FEED_KEY: 'panda_fed_total' }));
vi.mock('../components/ui/OnboardingCarousel.jsx', () => ({ default: ({ onDone }) => <button onClick={onDone}>기본 온보딩 완료</button> }));
vi.mock('../components/ui/PandaFigure.jsx', () => ({ default: () => <span aria-hidden="true" /> }));
vi.mock('../components/ui/InstallBanner.jsx', () => ({ default: ({ showIOSGuide }) => showIOSGuide ? <p>iOS 설치 안내</p> : null }));
vi.mock('../components/ui/CoachMarkOverlay.jsx', () => ({ default: ({ visible, onDone }) => visible ? <><p>탭 코치마크</p><button onClick={onDone}>탭 가이드 닫기</button></> : null }));
vi.mock('../hooks/useInstallPrompt.js', () => ({ useInstallPrompt: vi.fn() }));
vi.mock('../hooks/useTabTip.js', async importOriginal => {
  const actual = await importOriginal();
  return { useTabTip: vi.fn(actual.useTabTip), resetAllTabTips: vi.fn(actual.resetAllTabTips) };
});

const studentContext = normalizeStudentAppContext({ allowed: true, memberId: 'qa-member', studentId: 'qa-student', revision: 1, studentScope: 'qa-scope' });
const token = studentContext.scope;
const recovered = { name: '테스트 학생', homeworkEnabled: false };
const renderPage = (Page = PersonalPage) => render(<MemoryRouter initialEntries={['/personal/']}>
  <Routes>
    <Route path="/personal/" element={<Page />} />
    <Route path="/personal/panda" element={<p>랴오랴오 화면</p>} />
  </Routes>
</MemoryRouter>);

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); notifyAuthChange();
  clearStudentAppMemory(); setStudentAppContext(studentContext); notifyAuthChange();
  vi.mocked(useInstallPrompt).mockReturnValue({ isInstalled: true });
  vi.mocked(useTabTip).mockImplementation((_tab, enabled) => ({ visible: enabled, dismiss: vi.fn() }));
  vi.mocked(fetchStudentByToken).mockReset();
  vi.mocked(fetchMyClassesRange).mockReset().mockResolvedValue([]);
  vi.mocked(fetchMyHomework).mockReset().mockResolvedValue([]);
  vi.mocked(fetchStudentNotices).mockReset().mockResolvedValue([]);
});
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); notifyAuthChange(); vi.restoreAllMocks(); clearStudentAppMemory(); setStudentAppContext(null); });

describe.each([
  ['학생앱', PersonalPage],
  ['사이트 학생앱', SitePersonalPage],
])('%s 자동 소개 없이 앱 이용', (_name, Page) => {
  beforeEach(() => {
    vi.mocked(fetchStudentByToken).mockResolvedValue(recovered);
  });

  it('학생 정보가 늦어도 수업 조회를 함께 시작하고 정보 확인 전 정상 홈은 표시하지 않는다', async () => {
    let finishStudent;
    vi.mocked(fetchStudentByToken).mockImplementationOnce(() => new Promise(resolve => { finishStudent = resolve; }));
    renderPage(Page);
    expect(fetchStudentByToken).toHaveBeenCalledOnce();
    expect(fetchMyClassesRange).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('학생 홈 콘텐츠')).toBeNull();
    await act(async () => finishStudent(recovered));
    expect(await screen.findByText('학생 홈 콘텐츠')).toBeTruthy();
    expect(fetchMyClassesRange).toHaveBeenCalledTimes(1);
  });

  it('처음 접속하거나 다시 방문해도 랴오랴오 소개 팝업을 표시하지 않는다', async () => {
    const page = renderPage(Page);
    await screen.findByText('학생 홈 콘텐츠');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: '랴오랴오 만나러 가기' })).toBeNull();
    expect(screen.queryByText('기본 온보딩 완료')).toBeNull();
    expect(screen.queryByText('탭 코치마크')).toBeNull();
    page.unmount();
    renderPage(Page);
    await screen.findByText('학생 홈 콘텐츠');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('초기 안내 기록을 읽지 못해도 홈을 이용하고 직접 가이드를 열 수 있다', async () => {
    const getItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (key) {
      if (key === ONBOARDING_KEY || key.startsWith('panda_update_notice:') || key.startsWith('hw_viewed_migrated_v2_')) throw new Error('읽기 제한');
      return getItem.call(this, key);
    });
    renderPage(Page);
    await screen.findByText('학생 홈 콘텐츠');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('기본 온보딩 완료')).toBeNull();
    expect(screen.queryByText('탭 코치마크')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    fireEvent.click(screen.getByRole('button', { name: '가이드 보기' }));
    fireEvent.click(await screen.findByRole('button', { name: '기본 온보딩 완료' }));
    expect(screen.getByText('탭 코치마크')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('설치 안내가 열린 채 학생이 바뀌면 이를 닫고 새 팝업 없이 홈을 유지한다', async () => {
    const nextContext = normalizeStudentAppContext({ allowed: true, memberId: 'qa-member', studentId: 'qa-next-student', revision: 2, studentScope: 'qa-next-scope' });
    vi.mocked(useInstallPrompt).mockReturnValue({ isInstalled: false, canPrompt: false });
    let switchPage;
    function RoutedPage() {
      switchPage = useNavigate();
      return <Routes><Route path="/personal/" element={<Page />} /></Routes>;
    }
    render(<MemoryRouter initialEntries={['/personal/']}><RoutedPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: '설정' }));
    fireEvent.click(screen.getByRole('button', { name: '홈 화면에 추가' }));
    expect(screen.getByText('iOS 설치 안내')).toBeTruthy();
    await act(async () => {
      setStudentAppContext(nextContext); notifyAuthChange();
      switchPage('/personal/', { state: { memberChanged: true } });
    });
    expect(screen.queryByText('iOS 설치 안내')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('학생 홈 콘텐츠')).toBeTruthy();
  });

  it('MY에서 랴오랴오 키우기로 직접 이동할 수 있다', async () => {
    renderPage(Page);
    fireEvent.click(await screen.findByRole('button', { name: 'MY', exact: true }));
    fireEvent.click(await screen.findByRole('button', { name: '랴오랴오 키우기', exact: true }));
    expect(await screen.findByText('랴오랴오 화면')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('학생 조회 오류에서 복구', () => {
  it('숙제 조회가 지연돼도 공지는 즉시 조회하고 탭 캐시를 채운다', async () => {
    let finishHomework;
    vi.mocked(fetchStudentByToken).mockResolvedValue({ ...recovered, homeworkEnabled: true });
    vi.mocked(fetchMyHomework).mockImplementationOnce(() => new Promise(resolve => { finishHomework = resolve; }));
    vi.mocked(fetchStudentNotices).mockResolvedValue([{ id: 'notice', title: '먼저 도착한 공지' }]);
    renderPage();
    await screen.findByText('학생 홈 콘텐츠');
    expect(fetchStudentNotices).toHaveBeenCalledOnce();
    expect(peekCache(`student:notices:${token}`)).toEqual([{ id: 'notice', title: '먼저 도착한 공지' }]);
    expect(screen.getByText('숙제 로딩')).toBeTruthy();
    await act(async () => finishHomework([]));
    expect(screen.queryByText('숙제 로딩')).toBeNull();
  });

  it('숙제 실패 상태를 홈에 전달하고 재시도 성공 시 제거한다', async () => {
    vi.mocked(fetchStudentByToken).mockResolvedValue({ ...recovered, homeworkEnabled: true });
    vi.mocked(fetchMyHomework).mockRejectedValueOnce(new Error('숙제 조회 실패'))
      .mockResolvedValueOnce([{ id: 'hw', title: '복구된 숙제', status: '미제출' }]);
    renderPage();
    expect(await screen.findByText('숙제를 불러오지 못했어요')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '숙제 재시도' }));
    expect(await screen.findByText('복구된 숙제')).toBeTruthy();
    expect(screen.queryByText('숙제를 불러오지 못했어요')).toBeNull();
  });

  it('캐시가 있는 학생 정보 조회 실패는 기존 홈을 유지한다', async () => {
    writeCacheValue(`student:info:${token}`, recovered, captureAuthScope(`student:${token}`));
    vi.mocked(fetchStudentByToken).mockRejectedValue(new Error('최신 정보 조회 실패'));
    renderPage();
    expect(await screen.findByText('학생 홈 콘텐츠')).toBeTruthy();
    expect(screen.getByRole('heading', { name: /테스트 학생님/ })).toBeTruthy();
  });

  it('재시도가 성공하면 오류가 사라지고 학생 홈을 표시한다', async () => {
    let resolveRetry;
    vi.mocked(fetchStudentByToken).mockRejectedValueOnce(new Error('네트워크 연결 실패'))
      .mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve; }));
    renderPage();
    expect(await screen.findByText('네트워크 연결 실패')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(screen.getByRole('button', { name: /다시 시도/ }).disabled).toBe(true);
    await act(async () => resolveRetry(recovered));
    expect(screen.queryByText('네트워크 연결 실패')).toBeNull();
    expect(screen.getByText('학생 홈 콘텐츠')).toBeTruthy();
    expect(screen.getByRole('heading', { name: /테스트 학생님/ })).toBeTruthy();
    expect(fetchStudentByToken).toHaveBeenCalledTimes(2);
  });

  it('실제 당겨서 새로고침이 성공해도 같은 오류 화면을 유지하지 않는다', async () => {
    vi.mocked(fetchStudentByToken).mockRejectedValueOnce(new Error('일시적 조회 실패')).mockResolvedValueOnce(recovered);
    renderPage();
    expect(await screen.findByText('일시적 조회 실패')).toBeTruthy();
    fireEvent.touchStart(window, { touches: [{ clientY: 0 }] });
    fireEvent.touchMove(window, { touches: [{ clientY: 200 }] });
    fireEvent.touchEnd(window);
    expect(await screen.findByText('학생 홈 콘텐츠')).toBeTruthy();
    expect(screen.queryByText('일시적 조회 실패')).toBeNull();
    expect(fetchStudentByToken).toHaveBeenCalledTimes(2);
  });

  it('재시도도 실패하면 오류를 유지하고 다음 재시도를 허용한다', async () => {
    vi.mocked(fetchStudentByToken).mockRejectedValueOnce(new Error('첫 실패')).mockRejectedValueOnce(new Error('두 번째 실패'));
    renderPage();
    await screen.findByText('첫 실패');
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText('두 번째 실패')).toBeTruthy();
    expect(screen.getByRole('button', { name: '다시 시도' }).disabled).toBe(false);
    expect(screen.queryByText('학생 홈 콘텐츠')).toBeNull();
  });
});


describe('회원 기반 학생 앱 개인 상태', () => {
  it('가입 없는 학생도 공통 홈을 쓰고 회원 사진 편집은 노출하지 않는다', async () => {
    const guest = normalizeStudentAppContext({ allowed: true, authKind: 'student-otp', studentId: 'qa-student', revision: 2, studentScope: 'guest-scope', capabilities: { avatar: false } });
    setStudentAppContext(guest); notifyAuthChange();
    localStorage.setItem(ONBOARDING_KEY, '1');

    fetchStudentByToken.mockResolvedValue(recovered);
    renderPage();
    await screen.findByText('학생 홈 콘텐츠');
    expect(screen.getByRole('heading', { name: /테스트 학생님/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '프로필 사진 편집' })).toBeNull();
    expect(screen.queryByText(/회원가입|회원 정보 입력/)).toBeNull();
  });
  it('현재 scope를 주소나 영구 저장소에 노출하지 않는다', async () => {
    fetchStudentByToken.mockResolvedValue(recovered);
    renderPage();
    await screen.findByText('학생 홈 콘텐츠');
    expect(document.body.innerHTML).not.toContain(token);
    expect(localStorage.getItem('personal_student_token')).toBeNull();
    expect(Object.keys(localStorage).join('|')).not.toContain('app-');
    expect(Object.keys(sessionStorage).join('|')).not.toContain('app-');
  });
  it('로그아웃 실패를 UI 오류로 알려준다', async () => {
    fetchStudentByToken.mockResolvedValue(recovered);
    logoutStudentApp.mockRejectedValueOnce(new Error('회원 로그아웃 실패'));
    const error = vi.spyOn(toast, 'error').mockImplementation(() => {});
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '설정' }));
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }));
    await screen.findByText('학생 홈 콘텐츠');
    await act(async () => {});
    expect(logoutStudentApp).toHaveBeenCalledWith(token);
    expect(error).toHaveBeenCalledWith('회원 로그아웃 실패');
  });
});


describe.each([
  ['학생앱', PersonalPage],
  ['사이트 학생앱', SitePersonalPage],
])('%s 수동 앱 이용 가이드', (_name, Page) => {
  beforeEach(async () => {
    const actual = await vi.importActual('../hooks/useTabTip.js');
    vi.mocked(useTabTip).mockImplementation(actual.useTabTip);
    vi.mocked(fetchStudentByToken).mockResolvedValue({ ...recovered, homeworkEnabled: true });
  });

  it.each(['member', 'student-otp'])('%s는 새 저장소에서도 탭을 이동하거나 재방문할 때 앱 가이드를 자동으로 열지 않는다', async authKind => {
    const context = authKind === 'member' ? studentContext : normalizeStudentAppContext({
      allowed: true, authKind, studentId: 'qa-student', revision: 2, studentScope: 'guest-scope',
    });
    setStudentAppContext(context); notifyAuthChange();

    const page = renderPage(Page);
    await screen.findByText('학생 홈 콘텐츠');
    expect(screen.queryByText('기본 온보딩 완료')).toBeNull();
    expect(screen.queryByText('탭 코치마크')).toBeNull();
    for (const label of ['수업 일정', '보관함', '홈']) {
      fireEvent.click(screen.getByRole('button', { name: label, exact: true }));
      expect(screen.queryByText('탭 코치마크')).toBeNull();
    }
    page.unmount();
    renderPage(Page);
    await screen.findByText('학생 홈 콘텐츠');
    expect(screen.queryByText('기본 온보딩 완료')).toBeNull();
    expect(screen.queryByText('탭 코치마크')).toBeNull();
    expect(localStorage.getItem(ONBOARDING_KEY)).toBeNull();
  });

  it.each(['가이드 보기', '앱 이용 가이드'])('%s에서만 소개와 탭별 안내를 시작하고 다시 열 수 있다', async label => {

    renderPage(Page);
    await screen.findByText('학생 홈 콘텐츠');
    if (label === '가이드 보기') fireEvent.click(screen.getByRole('button', { name: '설정' }));
    fireEvent.click(screen.getByRole('button', { name: label, exact: true }));
    expect(await screen.findByRole('button', { name: '기본 온보딩 완료' })).toBeTruthy();
    expect(screen.queryByText('탭 코치마크')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '기본 온보딩 완료' }));
    expect(screen.getByText('탭 코치마크')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '탭 가이드 닫기' }));
    expect(screen.queryByText('탭 코치마크')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '수업 일정', exact: true }));
    expect(screen.getByText('탭 코치마크')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '탭 가이드 닫기' }));
    fireEvent.click(screen.getByRole('button', { name: '홈', exact: true }));
    expect(screen.queryByText('탭 코치마크')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    fireEvent.click(screen.getByRole('button', { name: '가이드 보기' }));
    fireEvent.click(await screen.findByRole('button', { name: '기본 온보딩 완료' }));
    expect(screen.getByText('탭 코치마크')).toBeTruthy();
  });
});
