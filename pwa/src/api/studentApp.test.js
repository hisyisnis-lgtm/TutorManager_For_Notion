import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStudentAppContext, completeStudentHandoff, fetchStudentAppContext, logoutStudentApp, requestStudentAppOtp, selectStudentAppAuth, startStudentHandoff, studentAppJson, studentAppUpload, verifyStudentAppOtp } from './studentApp.js';
import { getStudentAppContext, normalizeStudentAppContext, setStudentAppContext } from './studentAppState.js';
import { deleteStudentProfilePhoto, getStudentProfilePhoto, saveStudentProfilePhoto } from './studentProfilePhoto.js';

const allowed = { allowed: true, memberId: 'member-a', studentId: 'student-a', revision: 1, studentScope: 'scope-a' };
const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const setupContext = data => {
  setStudentAppContext(normalizeStudentAppContext(data));
  return getStudentAppContext().scope;
};

beforeEach(() => clearStudentAppContext());
afterEach(() => { clearStudentAppContext(); vi.restoreAllMocks(); });

describe('학생앱의 진행 중 목록 요청 공유', () => {
  it('동일 학생·경로의 동시 GET만 공유하고 완료 후 재조회는 새 요청으로 보낸다', async () => {
    const scope = setupContext(allowed);
    let finish;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(json([{ id: 'latest' }]));
    const first = studentAppJson('/notices', { scope });
    const second = studentAppJson('/notices', { scope });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    finish(json([{ id: 'shared' }]));
    expect(await first).toEqual([{ id: 'shared' }]);
    expect(await second).toEqual([{ id: 'shared' }]);
    expect(await studentAppJson('/notices', { scope })).toEqual([{ id: 'latest' }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('각 호출자의 AbortSignal을 가진 요청은 공유하지 않고 취소가 다른 호출을 막지 않는다', async () => {
    const scope = setupContext(allowed);
    let finish;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(json([{ id: 'independent' }]));
    const controller = new AbortController();
    const canceled = studentAppJson('/notices', { scope, signal: controller.signal }).catch(error => error);
    const independent = studentAppJson('/notices', { scope });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    controller.abort();
    finish(json([{ id: 'canceled' }]));
    expect((await canceled).name).toBe('AbortError');
    expect(await independent).toEqual([{ id: 'independent' }]);
  });

  it('숙제 제출 전 시작한 응답은 사용하지 않고 제출 후 목록은 새로 조회한다', async () => {
    const scope = setupContext(allowed);
    let finishOld;
    let homeworkCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(url => {
      if (url === '/api/site/student-app/session') return Promise.resolve(json({ authKind: 'member', studentScope: allowed.studentScope, csrfToken: 'test-csrf' }));
      if (url.endsWith('/submit')) return Promise.resolve(json({ ok: true }));
      if (url.endsWith('/homework')) {
        homeworkCalls += 1;
        return homeworkCalls === 1 ? new Promise(resolve => { finishOld = resolve; })
          : Promise.resolve(json([{ id: 'hw', status: '제출완료' }]));
      }
      throw new Error(`예상하지 않은 요청: ${url}`);
    });
    const old = studentAppJson('/homework', { scope }).catch(error => error);
    await studentAppJson('/homework/fixture/submit', { scope, method: 'POST', body: {} });
    expect(await studentAppJson('/homework', { scope })).toEqual([{ id: 'hw', status: '제출완료' }]);
    finishOld(json([{ id: 'hw', status: '미제출' }]));
    expect((await old).name).toBe('AbortError');
    expect(homeworkCalls).toBe(2);
  });

  it('다른 리소스 변경은 진행 중 공지 조회를 취소하지 않는다', async () => {
    const scope = setupContext(allowed);
    let finish;
    vi.spyOn(globalThis, 'fetch').mockImplementation(url => {
      if (url === '/api/site/student-app/session') return Promise.resolve(json({ authKind: 'member', studentScope: allowed.studentScope, csrfToken: 'test-csrf' }));
      if (url.endsWith('/submit')) return Promise.resolve(json({ ok: true }));
      return new Promise(resolve => { finish = resolve; });
    });
    const notices = studentAppJson('/notices', { scope });
    await studentAppJson('/homework/fixture/submit', { scope, method: 'POST', body: {} });
    finish(json([{ id: 'notice' }]));
    expect(await notices).toEqual([{ id: 'notice' }]);
  });

  it('회원이 변경되면 이전 요청을 새 회원과 공유하거나 늦은 응답을 허용하지 않는다', async () => {
    const scope = setupContext(allowed);
    let finishOld;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
      .mockResolvedValueOnce(json([{ id: 'member-b-notice' }]));
    const old = studentAppJson('/notices', { scope }).catch(error => error);
    clearStudentAppContext();
    const nextScope = setupContext({ ...allowed, memberId: 'member-b' });
    expect(await studentAppJson('/notices', { scope: nextScope })).toEqual([{ id: 'member-b-notice' }]);
    finishOld(json([{ id: 'member-a-notice' }]));
    expect((await old).name).toBe('AbortError');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('숙제 수정 마감과 학생앱 이용 권한', () => {
  it('피드백 완료로 수정이 마감되어도 인증과 최신 숙제 조회를 유지한다', async () => {
    const scope = setupContext(allowed);
    const captured = getStudentAppContext();
    vi.spyOn(globalThis, 'fetch').mockImplementation(url => {
      if (url === '/api/site/student-app/session') return Promise.resolve(json({ authKind: 'member', studentScope: allowed.studentScope, csrfToken: 'test-csrf' }));
      if (url.endsWith('/submit')) return Promise.resolve(new Response(JSON.stringify({
        error: '피드백이 완료된 숙제는 수정할 수 없습니다.', code: 'homework_feedback_locked',
      }), { status: 409, headers: { 'Content-Type': 'application/json' } }));
      if (url.endsWith('/homework')) return Promise.resolve(json([{ id: 'fixture', status: '피드백완료' }]));
      throw new Error(`예상하지 않은 요청: ${url}`);
    });
    await expect(studentAppJson('/homework/fixture/submit', { scope, method: 'POST', body: { files: [] } }))
      .rejects.toMatchObject({ status: 409, code: 'homework_feedback_locked' });
    expect(getStudentAppContext()).toBe(captured);
    expect(await studentAppJson('/homework', { scope })).toEqual([{ id: 'fixture', status: '피드백완료' }]);
  });

  it.each([[401, 'login_required'], [403, 'not_allowed']])('실제 권한 오류 %i는 이용 상태를 해제한다', async (status, reason) => {
    const scope = setupContext(allowed);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ error: '이용 권한이 없습니다.' }), {
      status, headers: { 'Content-Type': 'application/json' },
    }));
    await expect(studentAppJson('/homework', { scope })).rejects.toMatchObject({ status });
    expect(getStudentAppContext()).toMatchObject({ allowed: false, reason });
  });
});

describe('학생앱 프로필 사진', () => {
  it('JPEG를 본문 그대로 보내고 업로드와 삭제에 회원 세션의 CSRF 토큰을 붙인다', async () => {
    const scope = setupContext(allowed);
    const photo = new Blob([Uint8Array.of(255, 216, 255)], { type: 'image/jpeg' });
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ authKind: 'member', studentScope: allowed.studentScope, csrfToken: 'test-csrf' }))
      .mockResolvedValueOnce(json({ ok: true }))
      .mockResolvedValueOnce(json({ ok: true }));
    await saveStudentProfilePhoto(scope, photo);
    await deleteStudentProfilePhoto(scope);
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/site/student-app/avatar', expect.objectContaining({
      method: 'PUT', credentials: 'same-origin', cache: 'no-store', body: photo,
      headers: { 'X-Student-App-Auth': 'member', 'X-CSRF-Token': 'test-csrf', 'Content-Type': 'image/jpeg' },
    }));
    expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/site/student-app/avatar', expect.objectContaining({
      method: 'DELETE', credentials: 'same-origin', headers: { 'X-Student-App-Auth': 'member', 'X-CSRF-Token': 'test-csrf' },
    }));
  });

  it('등록된 사진은 Blob으로 읽고 사진이 없다는 응답만 빈 상태로 처리한다', async () => {
    const scope = setupContext(allowed);
    const bytes = Uint8Array.of(255, 216, 255);
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'avatar_not_found' }), { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const photo = await getStudentProfilePhoto(scope);
    expect(photo.type).toBe('image/jpeg');
    expect(new Uint8Array(await photo.arrayBuffer())).toEqual(bytes);
    await expect(getStudentProfilePhoto(scope)).resolves.toBeNull();
    await expect(getStudentProfilePhoto(scope)).rejects.toMatchObject({ status: 404 });
  });
});

const guest = { allowed: true, authKind: 'student-otp', studentId: allowed.studentId, revision: 'guest-session-a', studentScope: 'guest-scope-a', capabilities: { avatar: false } };
describe('회원과 학생 휴대폰 인증의 공통 앱', () => {
  it('이관 start/complete도 같은 guest preauth CSRF로만 보내고 verifier를 URL에 넣지 않는다', async () => {
    const requestId = '11111111-1111-4111-8111-111111111111';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ allowed: false, reason: 'login_required', authKind: 'student-otp' }))
      .mockResolvedValueOnce(json({ authKind: 'student-otp', csrfToken: 'handoff-csrf', studentScope: null }))
      .mockResolvedValueOnce(json({ ok: true, requestId, expiresIn: 120 }))
      .mockResolvedValueOnce(json({ authKind: 'student-otp', csrfToken: 'handoff-csrf', studentScope: null }))
      .mockResolvedValueOnce(json({ ok: true }))
      .mockResolvedValueOnce(json(guest));
    await startStudentHandoff('c'.repeat(43), '/personal/');
    expect(fetchMock.mock.calls[2]).toEqual(['/api/site/student-app/auth/handoff/start', expect.objectContaining({ headers: expect.objectContaining({ 'X-CSRF-Token': 'handoff-csrf', 'X-Student-App-Auth': 'student-otp' }), body: JSON.stringify({ challenge: 'c'.repeat(43), returnPath: '/personal/' }) })]);
    await expect(completeStudentHandoff(requestId, 't'.repeat(43), 'v'.repeat(43))).resolves.toMatchObject({ allowed: true });
    expect(fetchMock.mock.calls[4]).toEqual(['/api/site/student-app/auth/handoff/complete', expect.objectContaining({ body: JSON.stringify({ requestId, ticket: 't'.repeat(43), verifier: 'v'.repeat(43) }) })]);
    expect(fetchMock.mock.calls.some(([url]) => url.includes('v'.repeat(43)))).toBe(false);
  });
  it('명시 선택이 진행 중이면 자동 재검증은 선택 요청을 공유하고 mode를 덮어쓰지 않는다', async () => {
    let finish;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const selection = selectStudentAppAuth('student-otp');
    const refresh = fetchStudentAppContext();
    expect(fetchMock).toHaveBeenCalledOnce();
    finish(json(guest));
    expect(await selection).toMatchObject({ authKind: 'student-otp' });
    expect(await refresh).toMatchObject({ authKind: 'student-otp' });
  });
  it('명시 선택만 select=1로 요청하고 주기 재검증의 mode 불일치는 선택 화면으로 돌린다', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(guest))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'student_app_auth_changed' }), { status: 403 }));
    await selectStudentAppAuth('student-otp');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/site/student-app/context?select=1');
    await expect(fetchStudentAppContext()).rejects.toMatchObject({ status: 403 });
    expect(fetchMock.mock.calls[1][0]).toBe('/api/site/student-app/context');
    expect(getStudentAppContext()).toMatchObject({ allowed: false, authKind: 'student-otp', reason: 'auth_choice_required' });
  });
  it('OTP 처리 중 같은 인증 방식의 자동 context 재검증은 인증 요청을 취소하지 않는다', async () => {
    let finish;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ allowed: false, authKind: 'student-otp', reason: 'login_required' }))
      .mockResolvedValueOnce(json({ authKind: 'student-otp', csrfToken: 'preauth-csrf' }))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(json({ allowed: false, authKind: 'student-otp', reason: 'login_required' }));
    const pending = requestStudentAppOtp('01000000001');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await fetchStudentAppContext();
    finish(json({ ok: true, challengeId: 'still-current', expiresIn: 300, resendAfter: 60 }));
    await expect(pending).resolves.toMatchObject({ challengeId: 'still-current' });
  });
  it('회원가입 없는 context는 회원 ID 없이 허용하고 같은 학생의 회원 scope와 분리한다', () => {
    const member = normalizeStudentAppContext(allowed);
    const student = normalizeStudentAppContext(guest);
    expect(student).toMatchObject({ allowed: true, authKind: 'student-otp', capabilities: { avatar: false } });
    expect(student.memberId).toBeUndefined();
    expect(student.scope).toMatch(/^app-/);
    expect(student.scope).not.toBe(member.scope);
    expect(() => normalizeStudentAppContext({ ...guest, memberId: 'unexpected-member' })).toThrow();
    expect(() => normalizeStudentAppContext({ ...allowed, authKind: 'member', memberId: undefined })).toThrow();
    expect(normalizeStudentAppContext({ ...guest, capabilities: { avatar: true } }).capabilities.avatar).toBe(true);
    expect(normalizeStudentAppContext({ ...guest, capabilities: undefined }).capabilities.avatar).toBe(false);
    expect(normalizeStudentAppContext({ ...guest, capabilities: { avatar: 'true' } }).capabilities.avatar).toBe(false);
  });
  it('같은 학생도 인증 종류가 바뀌면 옛 조회 응답을 폐기한다', async () => {
    const scope = setupContext(allowed);
    let finish;
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(json(guest));
    const previous = studentAppJson('/me', { scope }).catch(error => error);
    await selectStudentAppAuth('student-otp');
    finish(json({ name: 'old-member-data' }));
    expect((await previous).name).toBe('AbortError');
    expect(getStudentAppContext().scope).not.toBe(scope);
  });
  it('휴대폰 인증은 학생용 CSRF와 challenge만 사용하고 검증 후 context를 재조회한다', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
      expect(options.headers['X-Student-App-Auth']).toBe('student-otp');
      if (url.includes('/context')) return Promise.resolve(json(options.method ? {} : { allowed: false, reason: 'login_required', authKind: 'student-otp' }));
      if (url.endsWith('/session')) return Promise.resolve(json({ authKind: 'student-otp', studentScope: null, csrfToken: 'preauth-csrf' }));
      if (url.endsWith('/request-otp')) return Promise.resolve(json({ ok: true, challengeId: 'challenge-a', expiresIn: 300, resendAfter: 60, secretIgnored: 'never-returned' }));
      if (url.endsWith('/verify-otp')) return Promise.resolve(json({ ok: true }));
      throw new Error(`예상하지 않은 요청: ${url}`);
    });
    expect(await requestStudentAppOtp('01000000001')).toEqual({ challengeId: 'challenge-a', expiresIn: 300, resendAfter: 60 });
    expect(fetchMock.mock.calls[2]).toEqual(['/api/site/student-app/auth/request-otp', expect.objectContaining({
      headers: { 'X-Student-App-Auth': 'student-otp', 'X-CSRF-Token': 'preauth-csrf', 'Content-Type': 'application/json' }, body: '{"phone":"01000000001"}',
    })]);
    fetchMock.mockImplementationOnce(() => Promise.resolve(json({ authKind: 'student-otp', studentScope: null, csrfToken: 'preauth-csrf' })))
      .mockImplementationOnce(() => Promise.resolve(json({ ok: true })))
      .mockImplementationOnce(() => Promise.resolve(json(guest)));
    expect(await verifyStudentAppOtp('challenge-a', '123456')).toMatchObject({ allowed: true, authKind: 'student-otp' });
    expect(fetchMock.mock.calls.map(([url]) => url).every(url => !url.includes('signup') && url.startsWith('/api/site/student-app/'))).toBe(true);
  });
  it('429의 서버 재시도 시간을 전달하고 인증 전 학생정보를 돌려주지 않는다', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ allowed: false, reason: 'login_required', authKind: 'student-otp' }))
      .mockResolvedValueOnce(json({ authKind: 'student-otp', csrfToken: 'preauth' }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: '잠시 후 다시 시도해 주세요.', retryAfter: 44 }), { status: 429, headers: { 'Retry-After': '60' } }));
    await expect(requestStudentAppOtp('01000000001')).rejects.toMatchObject({ status: 429, retryAfter: 60 });
    expect(getStudentAppContext().allowed).toBe(false);
  });
  it('guest 저장과 로그아웃은 학생 세션 범위에 묶이며 회원으로 자동전환하지 않는다', async () => {
    const scope = setupContext(guest);
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ authKind: 'student-otp', studentScope: guest.studentScope, csrfToken: 'guest-csrf' }))
      .mockResolvedValueOnce(json({ ok: true }))
      .mockResolvedValueOnce(json({ ok: true }))
      .mockResolvedValueOnce(json({ allowed: false, reason: 'login_required', authKind: 'student-otp' }));
    await studentAppJson('/homework/fixture/submit', { scope, method: 'POST', body: {} });
    expect(fetchMock.mock.calls[1][1].headers).toMatchObject({ 'X-Student-App-Auth': 'student-otp', 'X-CSRF-Token': 'guest-csrf' });
    await logoutStudentApp(scope);
    expect(fetchMock.mock.calls[2][0]).toBe('/api/site/student-app/logout');
    expect(getStudentAppContext()).toMatchObject({ allowed: false, authKind: 'student-otp' });
    await fetchStudentAppContext();
    expect(fetchMock.mock.calls[3][1].headers).toEqual({ 'X-Student-App-Auth': 'student-otp' });
  });
  it('다른 학생의 CSRF 범위를 거부하고 저장 요청을 보내지 않는다', async () => {
    const scope = setupContext(guest);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ authKind: 'student-otp', studentScope: 'another-student', csrfToken: 'wrong-csrf' }));
    await expect(studentAppJson('/homework/fixture/submit', { scope, method: 'POST', body: {} })).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(getStudentAppContext().allowed).toBe(false);
  });
  it('이전 인증의 늦은 로그아웃 응답이 새로 선택한 인증을 지우지 않는다', async () => {
    const scope = setupContext(guest);
    let finish;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ authKind: 'student-otp', studentScope: guest.studentScope, csrfToken: 'guest-csrf' }))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(json({ ...allowed, authKind: 'member' }));
    const previous = logoutStudentApp(scope).catch(error => error);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await selectStudentAppAuth('member');
    const selected = getStudentAppContext();
    finish(json({ ok: true }));
    expect((await previous).name).toBe('AbortError');
    expect(getStudentAppContext()).toBe(selected);
    expect(selected.authKind).toBe('member');
  });
  it('사진 권한이 없는 guest는 서버요청 없이 거부하고 학생 인증은 유지한다', async () => {
    const scope = setupContext(guest);
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    await expect(getStudentProfilePhoto(scope)).rejects.toMatchObject({ status: 403 });
    await expect(saveStudentProfilePhoto(scope, new Blob())).rejects.toMatchObject({ status: 403 });
    await expect(deleteStudentProfilePhoto(scope)).rejects.toMatchObject({ status: 403 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getStudentAppContext().allowed).toBe(true);
  });
  it('사진 권한이 있는 휴대폰 인증 학생은 같은 학생 API와 CSRF로 사진을 변경·삭제한다', async () => {
    const scope = setupContext({ ...guest, capabilities: { avatar: true } });
    const photo = new Blob(['fixture-jpeg'], { type: 'image/jpeg' });
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(photo, { headers: { 'Content-Type': 'image/jpeg' } }))
      .mockResolvedValueOnce(json({ authKind: 'student-otp', studentScope: guest.studentScope, csrfToken: 'guest-avatar-csrf' }))
      .mockResolvedValueOnce(json({ ok: true })).mockResolvedValueOnce(json({ ok: true }));
    expect(await getStudentProfilePhoto(scope)).toBeInstanceOf(Blob);
    await saveStudentProfilePhoto(scope, photo);
    await deleteStudentProfilePhoto(scope);
    expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/site/student-app/avatar', expect.objectContaining({
      method: 'PUT', headers: expect.objectContaining({ 'X-Student-App-Auth': 'student-otp', 'X-CSRF-Token': 'guest-avatar-csrf' }), body: photo,
    }));
    expect(fetchMock).toHaveBeenNthCalledWith(4, '/api/site/student-app/avatar', expect.objectContaining({
      method: 'DELETE', headers: expect.objectContaining({ 'X-Student-App-Auth': 'student-otp', 'X-CSRF-Token': 'guest-avatar-csrf' }),
    }));
    expect(fetchMock.mock.calls.every(([url]) => url.startsWith('/api/site/student-app/'))).toBe(true);
    expect(getStudentAppContext().memberId).toBeUndefined();
  });
  it('guest 진행률 업로드도 같은 인증종류와 CSRF를 붙인다', async () => {
    const scope = setupContext(guest);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ authKind: 'student-otp', studentScope: guest.studentScope, csrfToken: 'guest-csrf' }));
    let xhr;
    class Upload {
      constructor() { xhr = this; this.upload = {}; this.headers = {}; }
      open() {}
      setRequestHeader(key, value) { this.headers[key] = value; }
      send() { this.status = 200; this.responseText = '{"ok":true}'; this.onload(); }
    }
    vi.stubGlobal('XMLHttpRequest', Upload);
    try {
      await expect(studentAppUpload(scope, new FormData(), vi.fn())).resolves.toEqual({ ok: true });
      expect(xhr.withCredentials).toBe(true);
      expect(xhr.headers).toEqual({ 'X-Student-App-Auth': 'student-otp', 'X-CSRF-Token': 'guest-csrf' });
    } finally { vi.unstubAllGlobals(); }
  });
});
