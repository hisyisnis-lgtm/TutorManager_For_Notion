import { describe, expect, it } from 'vitest';
import { ClientErrorSchema, summarizeClientError, summarizeWorkerError } from './clientErrorRedaction.js';

describe('client diagnostic summary', () => {
  it('accepts the legacy message-only body and the current scalar fields', () => {
    expect(ClientErrorSchema.parse({ message: 'isolated fixture' })).toEqual({ message: 'isolated fixture' });
    const body = { message: '숙제 제출 실패', source: '/app.js', lineno: 23, colno: null,
      stack: 'isolated fixture', url: 'https://fixture.invalid/personal/', userAgent: 'fixture' };
    expect(ClientErrorSchema.parse({ ...body, ignoredField: 'fixture' })).toEqual(body);
    expect(ClientErrorSchema.safeParse({ ...body, message: ['unexpected array'] }).success).toBe(false);
    expect(ClientErrorSchema.safeParse({ ...body, stack: 'a'.repeat(4097) }).success).toBe(false);
  });
  it('returns fixed labels for useful student diagnostics without retaining any field values', () => {
    expect(summarizeClientError({ message: '숙제 제출 실패: 합성 과제 파일',
      url: 'https://fixture.invalid/personal/homework/fixture?tab=details',
      source: '/fixture.js', stack: 'fixture-stack', userAgent: 'fixture-agent' }, 'https://fixture.invalid'))
      .toEqual({ area: '학생앱', category: '숙제 제출 오류' });
  });
  it('uses the requesting origin and recognizes both PWA hash routes and native game routes', () => {
    expect(summarizeClientError({ url: 'https://fixture.invalid/#/payments/example' }, 'https://fixture.invalid'))
      .toEqual({ area: '결제 관리', category: '앱 오류' });
    expect(summarizeClientError({ url: 'https://other.invalid/payments' }, 'https://fixture.invalid'))
      .toEqual({ area: '앱 화면', category: '앱 오류' });
    expect(summarizeClientError({ message: 'Failed to fetch', url: 'capacitor://localhost/game/tone' }, 'capacitor://localhost'))
      .toEqual({ area: '게임', category: '네트워크 오류' });
  });
  it('limits Worker and scheduled errors to known labels', () => {
    const error = new DOMException('합성 모바일 로딩 오류', 'TimeoutError');
    expect(summarizeWorkerError(error, new Request('https://fixture.invalid/api/site/student-app/classes?term=fixture')))
      .toEqual({ area: '학생앱', category: '연결 시간 초과', method: 'GET' });
    expect(summarizeWorkerError(error)).toEqual({ category: '연결 시간 초과' });
    expect(summarizeWorkerError(new Error('합성 오류'), new Request('https://fixture.invalid/unclassified/fixture')))
      .toEqual({ area: 'Worker 요청', category: '서버 처리 오류', method: 'GET' });
  });
});
