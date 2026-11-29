import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SettingsPage from './SettingsPage.jsx';

const INVALID_TOPIC_MESSAGE = '알림 코드는 영문·숫자·밑줄(_)·하이픈(-)만 128자까지 입력해 주세요.';
const renderPage = () => render(<MemoryRouter><SettingsPage /></MemoryRouter>);
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const setClipboard = (value) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
  else delete navigator.clipboard;
});

describe('설정의 ntfy 알림 코드 연결', () => {
  it('홈페이지 관리는 별도 새 탭 바로가기로 열고 기존 네 개의 공유 링크를 유지한다', () => {
    renderPage();
    const shortcut = screen.getByRole('link', { name: '홈페이지 관리 (새 탭에서 열림)' });
    expect(shortcut.getAttribute('href')).toBe('https://tiantianchinese.com/admin/');
    expect(shortcut.getAttribute('target')).toBe('_blank');
    expect(shortcut.getAttribute('rel')).toBe('noopener noreferrer');
    expect(shortcut.classList.contains('h-11')).toBe(true);
    expect(screen.getAllByRole('button', { name: '복사' })).toHaveLength(4);
    for (const path of ['https://tiantianchinese.com/', 'https://tiantianchinese.com/lessons/', 'https://tiantianchinese.com/pricing/', 'https://tiantianchinese.com/consent/']) {
      expect(screen.getByText(path)).toBeTruthy();
    }
  });

  it('기존 저장 버튼으로 이름과 코드를 저장하고 다시 진입해도 유지한다', () => {
    const page = renderPage();
    fireEvent.change(screen.getByLabelText('강사 이름'), { target: { value: ' 가상 강사 ' } });
    fireEvent.change(screen.getByLabelText('ntfy 알림 코드'), { target: { value: ' fixture_topic-1 ' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(localStorage.getItem('instructor_name')).toBe('가상 강사');
    expect(localStorage.getItem('ntfy_topic')).toBe('fixture_topic-1');
    expect(screen.getByLabelText('ntfy 알림 코드').value).toBe('fixture_topic-1');
    expect(screen.getByRole('button', { name: '저장됨' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '알림함 보기' }).getAttribute('href')).toBe('/notifications');

    page.unmount();
    renderPage();
    expect(screen.getByLabelText('강사 이름').value).toBe('가상 강사');
    expect(screen.getByLabelText('ntfy 알림 코드').value).toBe('fixture_topic-1');
  });

  it.each(['invalid/topic', '공개알림', 'topic with space', 'a'.repeat(129)])('잘못된 코드(%s)는 오류를 표시하고 기존 이름·코드를 보존한다', (invalidTopic) => {
    localStorage.setItem('instructor_name', '기존 강사');
    localStorage.setItem('ntfy_topic', 'fixture-existing');
    renderPage();
    fireEvent.change(screen.getByLabelText('강사 이름'), { target: { value: '저장되면 안 됨' } });
    const input = screen.getByLabelText('ntfy 알림 코드');
    fireEvent.change(input, { target: { value: invalidTopic } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(screen.getByRole('alert').textContent).toBe(INVALID_TOPIC_MESSAGE);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(input);
    expect(localStorage.getItem('instructor_name')).toBe('기존 강사');
    expect(localStorage.getItem('ntfy_topic')).toBe('fixture-existing');
    expect(screen.queryByRole('button', { name: '저장됨' })).toBeNull();

    fireEvent.change(input, { target: { value: 'fixture-corrected' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBe('false');
  });

  it('공백만 입력하고 저장하면 연결이 해제되고 다시 진입해도 비어 있다', () => {
    localStorage.setItem('ntfy_topic', 'fixture-existing');
    const page = renderPage();
    fireEvent.change(screen.getByLabelText('강사 이름'), { target: { value: '가상 강사' } });
    fireEvent.change(screen.getByLabelText('ntfy 알림 코드'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(localStorage.getItem('ntfy_topic')).toBeNull();
    expect(localStorage.getItem('instructor_name')).toBe('가상 강사');
    expect(screen.getByLabelText('ntfy 알림 코드').value).toBe('');
    page.unmount();
    renderPage();
    expect(screen.getByLabelText('ntfy 알림 코드').value).toBe('');
  });

  it('코드 입력에 자동완성·교정을 사용하지 않고 기존 설정 기능을 유지한다', () => {
    renderPage();
    const input = screen.getByLabelText('ntfy 알림 코드');
    expect(input.getAttribute('type')).toBe('text');
    expect(input.getAttribute('maxlength')).toBe('128');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('autocorrect')).toBe('off');
    expect(input.getAttribute('autocapitalize')).toBe('none');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(screen.getByText(/공개 토픽 코드를 아는 사람/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '복사' })).toHaveLength(4);
    expect(screen.getByRole('link', { name: '수업 동의서 원문 확인' }).getAttribute('href')).toBe('https://tiantianchinese.com/consent/');
    expect(screen.getByRole('button', { name: '업데이트 (강력 새로고침)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeTruthy();
  });
});

describe('설정의 공유 링크 복사', () => {
  it('실제 복사가 끝나면 성공을 표시하고 2초 후 원래 버튼으로 돌아간다', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    renderPage();

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '복사' })[2]); });

    expect(writeText).toHaveBeenCalledWith('https://tiantianchinese.com/pricing/');
    expect(screen.getByRole('button', { name: '복사됨' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.getAllByRole('button', { name: '복사' })).toHaveLength(4);
  });

  it('클립보드 미지원 환경에서는 오류와 직접 선택할 주소를 보여준다', async () => {
    setClipboard(undefined);
    renderPage();

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '복사' })[2]); });

    expect(screen.getByRole('alert').textContent).toContain('링크를 복사하지 못했어요.');
    expect(screen.queryByRole('button', { name: '복사됨' })).toBeNull();
    const input = screen.getByRole('textbox', { name: '수강료 링크 직접 복사' });
    expect(input.value).toBe('https://tiantianchinese.com/pricing/');
    expect(input.readOnly).toBe(true);
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
    fireEvent.focus(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
  });

  it.each(['권한 거절', '동기 예외'])('%s 시 성공을 표시하지 않고 직접 복사할 수 있다', async (failure) => {
    const writeText = vi.fn(() => {
      if (failure === '동기 예외') throw new Error('clipboard unavailable');
      return Promise.reject(new DOMException('clipboard denied', 'NotAllowedError'));
    });
    setClipboard({ writeText });
    renderPage();

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '복사' })[1]); });

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: '수업 안내 링크 직접 복사' }).value).toBe('https://tiantianchinese.com/lessons/');
    expect(screen.queryByRole('button', { name: '복사됨' })).toBeNull();
  });

  it('뒤늦은 이전 요청과 이전 타이머가 최근 복사 결과를 덮어쓰지 않는다', async () => {
    let rejectFirst;
    const writeText = vi.fn()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFirst = reject; }))
      .mockResolvedValue(undefined);
    setClipboard({ writeText });
    renderPage();
    const buttons = screen.getAllByRole('button', { name: '복사' });

    fireEvent.click(buttons[0]);
    await act(async () => { fireEvent.click(buttons[1]); });
    await act(async () => { rejectFirst(new Error('late failure')); });
    expect(buttons[1].textContent).toBe('복사됨');
    expect(screen.queryByRole('alert')).toBeNull();

    act(() => { vi.advanceTimersByTime(1500); });
    await act(async () => { fireEvent.click(buttons[2]); });
    act(() => { vi.advanceTimersByTime(500); });
    expect(buttons[2].textContent).toBe('복사됨');
    act(() => { vi.advanceTimersByTime(1500); });
    expect(screen.getAllByRole('button', { name: '복사' })).toHaveLength(4);
  });

  it('복사 성공 후 화면을 벗어나면 표시 타이머를 정리한다', async () => {
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
    const page = renderPage();
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '복사' })[0]); });
    expect(vi.getTimerCount()).toBe(1);

    page.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('복사 중 화면을 벗어나도 뒤늦은 완료가 새 타이머를 만들지 않는다', async () => {
    let resolveCopy;
    setClipboard({ writeText: vi.fn(() => new Promise((resolve) => { resolveCopy = resolve; })) });
    const page = renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: '복사' })[0]);

    page.unmount();
    await act(async () => { resolveCopy(); });
    expect(vi.getTimerCount()).toBe(0);
  });
});
