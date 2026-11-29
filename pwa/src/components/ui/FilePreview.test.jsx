import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FilePreview from './FilePreview.jsx';

beforeEach(() => { URL.revokeObjectURL = vi.fn(); });
afterEach(cleanup);

describe('공용 첨부 이미지 확대의 모달 접근성', () => {
  it('확대 시 초점을 가두고 Escape 후 확대한 버튼으로 돌려준다', async () => {
    render(<FilePreview file={{ name: 'fixture.jpg' }} fetchInlineBlobUrl={async () => 'blob:fixture'} onDownload={() => {}} />);
    const expand = await screen.findByRole('button', { name: '확대해서 보기' });
    await waitFor(() => expect(expand.disabled).toBe(false));
    expand.focus();
    fireEvent.click(expand);
    const dialog = await screen.findByRole('dialog', { name: 'fixture.jpg 확대 보기' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const close = screen.getByRole('button', { name: '닫기' });
    await waitFor(() => expect(document.activeElement).toBe(close));
    expand.focus();
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(close, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(expand));
  });
});
