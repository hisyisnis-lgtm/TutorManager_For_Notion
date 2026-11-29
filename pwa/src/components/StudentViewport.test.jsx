import { StrictMode, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StudentViewport, { useStudentChromeColor } from './StudentViewport.jsx';
import { BG_APP, BG_CARD, PRIMARY } from '../constants/theme.js';

const cssColor = color => {
  const element = document.createElement('span');
  element.style.color = color;
  return element.style.color;
};
function PageColour({ color }) {
  useStudentChromeColor(color);
  return <p>페이지 콘텐츠</p>;
}
function TabFlow() {
  const [page, setPage] = useState('home');
  return <StudentViewport surface={page === 'detail' ? BG_APP : BG_CARD}>
    {page === 'home' ? <PageColour color={PRIMARY} /> : page === 'my' ? <PageColour color={BG_APP} /> : <p>상세 콘텐츠</p>}
    <button onClick={() => setPage('home')}>홈</button>
    <button onClick={() => setPage('my')}>MY</button>
    <button onClick={() => setPage('detail')}>상세</button>
  </StudentViewport>;
}

let theme;
let previousHtml;
let previousBody;
beforeEach(() => {
  previousHtml = document.documentElement.getAttribute('style');
  previousBody = document.body.getAttribute('style');
  theme = document.createElement('meta');
  theme.name = 'theme-color';
  theme.content = 'rebeccapurple';
  document.head.appendChild(theme);
});
afterEach(() => {
  cleanup();
  theme.remove();
  if (previousHtml === null) document.documentElement.removeAttribute('style');
  else document.documentElement.setAttribute('style', previousHtml);
  if (previousBody === null) document.body.removeAttribute('style');
  else document.body.setAttribute('style', previousBody);
});

describe('학생 전용 상단 표면 소유', () => {
  it('홈·MY·상세 전환 시 실제 헤더색을 문서와 시스템 테마에 연결한다', () => {
    render(<TabFlow />);
    expect(document.documentElement.style.backgroundColor).toBe(cssColor(PRIMARY));
    expect(document.body.style.backgroundColor).toBe(cssColor(PRIMARY));
    expect(theme.content).toBe(PRIMARY);
    expect(document.querySelectorAll('.ios-standalone-top-sampler')).toHaveLength(1);
    expect(document.querySelector('.ios-standalone-top-sampler').style.backgroundColor).toBe(cssColor(PRIMARY));
    fireEvent.click(screen.getByRole('button', { name: 'MY', exact: true }));
    expect(document.body.style.backgroundColor).toBe(cssColor(BG_APP));
    expect(theme.content).toBe(BG_APP);
    expect(document.querySelector('.ios-standalone-top-sampler').style.backgroundColor).toBe(cssColor(BG_APP));
    fireEvent.click(screen.getByRole('button', { name: '홈', exact: true }));
    expect(theme.content).toBe(PRIMARY);
    fireEvent.click(screen.getByRole('button', { name: '상세', exact: true }));
    expect(screen.getByText('상세 콘텐츠')).toBeTruthy();
    expect(theme.content).toBe(BG_APP);
  });

  it('StrictMode에서도 종료 시 기존 강사 화면의 배경과 메타를 원래대로 복구한다', () => {
    document.documentElement.style.setProperty('background-color', 'navy', 'important');
    document.body.style.backgroundColor = 'papayawhip';
    const view = render(<StrictMode><StudentViewport><PageColour color={PRIMARY} /></StudentViewport></StrictMode>);
    expect(theme.content).toBe(PRIMARY);
    view.unmount();
    expect(document.documentElement.style.backgroundColor).toBe('navy');
    expect(document.documentElement.style.getPropertyPriority('background-color')).toBe('important');
    expect(document.body.style.backgroundColor).toBe('papayawhip');
    expect(theme.content).toBe('rebeccapurple');
  });

  it('인증 초기 화면은 흰색이며 임시로 만든 메타는 종료 후 제거한다', () => {
    theme.remove();
    const view = render(<StudentViewport><main>인증 화면</main></StudentViewport>);
    expect(document.body.style.backgroundColor).toBe(cssColor(BG_CARD));
    expect(document.querySelector('meta[name="theme-color"]').content).toBe(BG_CARD);
    view.unmount();
    expect(document.querySelector('meta[name="theme-color"]')).toBeNull();
  });

  it('게임 경로에서는 viewport·상단 cap·문서 스타일을 적용하지 않는다', () => {
    document.body.style.backgroundColor = 'papayawhip';
    const view = render(<StudentViewport><main>일반 학생 화면</main></StudentViewport>);
    expect(document.querySelector('.student-viewport')).toBeTruthy();
    view.rerender(<StudentViewport disabled><div className="panda-page">게임 화면</div></StudentViewport>);
    expect(document.querySelector('.student-viewport')).toBeNull();
    expect(document.querySelector('.student-viewport__top-edge')).toBeNull();
    expect(document.querySelector('.ios-standalone-top-sampler')).toBeNull();
    expect(document.body.style.backgroundColor).toBe('papayawhip');
    expect(theme.content).toBe('rebeccapurple');
  });

  it('게임 진입과 복귀에서 인증 서브트리를 재마운트하거나 내부 상태를 잃지 않는다', () => {
    let mounts = 0;
    function AuthenticatedChild() {
      const [count, setCount] = useState(0);
      useEffect(() => { mounts += 1; }, []);
      return <button onClick={() => setCount(value => value + 1)}>입력 상태 {count}</button>;
    }
    const view = render(<StudentViewport><AuthenticatedChild /></StudentViewport>);
    fireEvent.click(screen.getByRole('button', { name: '입력 상태 0' }));
    view.rerender(<StudentViewport disabled><AuthenticatedChild /></StudentViewport>);
    expect(screen.getByRole('button', { name: '입력 상태 1' })).toBeTruthy();
    view.rerender(<StudentViewport><AuthenticatedChild /></StudentViewport>);
    expect(screen.getByRole('button', { name: '입력 상태 1' })).toBeTruthy();
    expect(mounts).toBe(1);
  });

  it('학생 viewport 밖의 기존 페이지는 문서 배경이나 메타를 변경하지 않는다', () => {
    document.body.style.backgroundColor = 'papayawhip';
    render(<PageColour color={PRIMARY} />);
    expect(document.body.style.backgroundColor).toBe('papayawhip');
    expect(theme.content).toBe('rebeccapurple');
  });
});
