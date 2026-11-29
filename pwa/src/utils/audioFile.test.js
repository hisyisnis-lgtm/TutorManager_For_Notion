import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES, validateFile } from './audioFile.js';

describe('선택 메타 검증과 최종 크기 제한', () => {
  it('기본 호출은 기존 20MiB 제한을 유지하고 선택 단계에서만 크기 검사를 생략한다', () => {
    const file = new File([new Uint8Array(MAX_FILE_BYTES + 1)], 'large.pdf', { type: 'application/pdf' });
    expect(validateFile(file).ok).toBe(false);
    expect(validateFile(file, { skipSizeCheck: true })).toEqual({ ok: true, category: 'document' });
  });
  it('크기를 생략해도 빈 파일·허용하지 않는 MIME·카테고리 오류는 통과시키지 않는다', () => {
    expect(validateFile(new File([], 'empty.pdf', { type: 'application/pdf' }), { skipSizeCheck: true }).ok).toBe(false);
    expect(validateFile(new File(['x'], 'bad.pdf', { type: 'application/x-msdownload' }), { skipSizeCheck: true }).ok).toBe(false);
    expect(validateFile(new File(['x'], 'audio.wav', { type: 'audio/wav' }), { expectedCategory: 'document', skipSizeCheck: true }).ok).toBe(false);
  });
});
