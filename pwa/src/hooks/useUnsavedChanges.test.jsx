import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { createHashRouter, Link, Route, RouterProvider, Routes } from 'react-router-dom';
import useUnsavedChanges from './useUnsavedChanges.js';
import { hasUnsavedChanges } from '../utils/unsavedChanges.js';
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx';

let router;
const originalUrl = window.location.href;
afterEach(() => {
  cleanup(); router?.dispose();
  window.history.replaceState(null, '', originalUrl);
  vi.restoreAllMocks();
});

function Form() {
  const [value, setValue] = useState('');
  const guard = useUnsavedChanges(value !== '');
  return <>
    <input aria-label="작성 내용" value={value} onChange={(e) => setValue(e.target.value)} />
    {guard.showLeaveConfirm && <ConfirmDialog
      title="작성 중인 내용을 두고 나갈까요?"
      confirmLabel="나가기" cancelLabel="계속 작성"
      onConfirm={guard.confirmLeave} onCancel={guard.cancelLeave}
    />}
  </>;
}

describe('HashRouter 브라우저 뒤로가기 보호', () => {
  it('실제 history.back을 취소하면 같은 항목으로 복원하고 확인하면 한 단계만 돌아간다', async () => {
    window.history.replaceState({ idx: 0 }, '', '/#/home');
    router = createHashRouter([{ path: '*', element: <Routes>
      <Route path="/home" element={<Link to="/edit">작성 시작</Link>} />
      <Route path="/edit" element={<Form />} />
    </Routes> }]);
    render(<RouterProvider router={router} />);
    fireEvent.click(screen.getByRole('link', { name: '작성 시작' }));
    fireEvent.change(screen.getByLabelText('작성 내용'), { target: { value: '지키는 초안' } });
    const index = window.history.state.idx;
    act(() => window.history.back());
    await screen.findByRole('dialog');
    await waitFor(() => expect(window.location.hash).toBe('#/edit'));
    fireEvent.click(screen.getByRole('button', { name: '계속 작성' }));
    expect(screen.getByDisplayValue('지키는 초안')).toBeTruthy();
    expect(window.history.state.idx).toBe(index);
    act(() => window.history.back());
    await screen.findByRole('dialog');
    await waitFor(() => expect(window.location.hash).toBe('#/edit'));
    fireEvent.click(screen.getByRole('button', { name: '나가기' }));
    await screen.findByRole('link', { name: '작성 시작' });
    expect(window.location.hash).toBe('#/home');
    expect(window.history.state.idx).toBe(index - 1);
    expect(hasUnsavedChanges()).toBe(false);
  });
});
