import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AudioRecorder from './AudioRecorder.jsx';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

let permission, getUserMedia, track, recorders, createObjectURL, revokeObjectURL;
beforeEach(() => {
  permission = vi.fn().mockResolvedValue({ state: 'granted' });
  track = { readyState: 'live', stop: vi.fn() };
  getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] });
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: permission } });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  vi.stubGlobal('isSecureContext', true);
  recorders = [];
  vi.stubGlobal('MediaRecorder', class {
    static isTypeSupported = () => true;
    constructor(stream, options) { this.stream = stream; this.options = options; recorders.push(this); }
    start() {}
    stop() {
      this.ondataavailable({ data: new Blob(['recorded voice'], { type: 'audio/webm' }) });
      this.onstop();
    }
  });
  createObjectURL = vi.fn().mockImplementation(() => `blob:recording-${recorders.length}`);
  revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL; static revokeObjectURL = revokeObjectURL; });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function startAndStop() {
  fireEvent.click(screen.getByRole('button', { name: '녹음 시작', exact: true }));
  await screen.findByRole('button', { name: '녹음 중지', exact: true });
  fireEvent.click(screen.getByRole('button', { name: '녹음 중지', exact: true }));
  await screen.findByRole('button', { name: '녹음 사용하기', exact: true });
}

describe('녹음 첨부 회귀', () => {
  it('차단된 권한에서는 마이크를 열지 않고 취소로 시작 상태에 돌아온다', async () => {
    permission.mockResolvedValue({ state: 'denied' });
    render(<AudioRecorder onFile={vi.fn()} onCancel={vi.fn()} hideCancel />);
    fireEvent.click(screen.getByRole('button', { name: '녹음 시작', exact: true }));
    await screen.findByText('마이크 권한이 차단되어 있어요');
    expect(getUserMedia).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '취소', exact: true }));
    expect(screen.getByRole('button', { name: '녹음 시작', exact: true })).toBeTruthy();
  });

  it('미리듣기에서 이름과 MIME을 보존한 File을 전달하고 해제 시 스트림·URL을 정리한다', async () => {
    const onFile = vi.fn();
    const view = render(<AudioRecorder defaultName="성조 연습" onFile={onFile} onCancel={vi.fn()} previewConfirmLabel="녹음 사용하기" hideCancel embedded />);
    await startAndStop();
    fireEvent.click(screen.getByRole('button', { name: '녹음 사용하기', exact: true }));
    expect(onFile).toHaveBeenCalledTimes(1);
    const result = onFile.mock.calls[0][0];
    expect(result).toBeInstanceOf(File);
    expect(result.name).toBe('성조 연습.webm');
    expect(result.type).toBe('audio/webm;codecs=opus');
    expect(result.size).toBeGreaterThan(0);
    view.unmount();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:recording-1');
  });

  it('다시 녹음할 때 이전 URL을 해제하고 살아 있는 마이크 스트림을 재사용한다', async () => {
    const view = render(<AudioRecorder onFile={vi.fn()} onCancel={vi.fn()} previewConfirmLabel="녹음 사용하기" hideCancel />);
    await startAndStop();
    fireEvent.click(screen.getByRole('button', { name: '다시 녹음', exact: true }));
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:recording-1');
    await startAndStop();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(track.stop).not.toHaveBeenCalled();
    await act(async () => view.unmount());
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:recording-2'));
    expect(track.stop).toHaveBeenCalledTimes(1);
  });
});
