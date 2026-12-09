import { teacherSession } from './helpers/teacherSessionFixture.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNtfyClient, sendAlert } from '../../01_automation/notion_utils.mjs';
import worker from '../src/index.js';
import { localD1 } from './helpers/localD1.js';
import { signTypedToken } from '../lib/auth.js';

let local;
const fakeKey = 'fake-notification-key';
const consultationId = '35a28713-dffd-4b65-9234-07078da0868e';
function guardWorkerFetch() {
  const implementation = fetch.getMockImplementation();
  fetch.mockImplementation((url, init = {}) => {
    if (init.redirect === 'error') throw new TypeError('Unsupported redirect mode: error');
    return implementation(url, init);
  });
}
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async url => url === 'https://ntfy.sh/v1/account'
    ? Response.json({ username: 'test', role: 'user', reservations: ['private-general', 'private-critical', 'private-warn', 'private-digest'].map(topic => ({ topic, everyone: 'deny-all' })) })
    : Response.json({ id: 'test-notification' })));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('NTFY_TOKEN', fakeKey);
  vi.stubEnv('NTFY_TOPIC', 'private-general');
  vi.stubEnv('NTFY_TOPIC_CRITICAL', 'private-critical');
  vi.stubEnv('NTFY_TOPIC_WARN', 'private-warn');
  vi.stubEnv('NTFY_TOPIC_DIGEST', 'private-digest');
  vi.stubGlobal('caches', { default: { match: async () => undefined, put: async () => {} } });
});
afterEach(() => { local?.close(); local = null; vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('all ntfy publishing requires credentials', () => {
  it('redacts all diagnostic text fields before first-party student errors reach alert delivery', async () => {
    local = localD1();
    const env = { GAME_DB: local.db, JWT_SECRET: 'test-store-key', SITE_ORIGIN: 'https://site.fixture.invalid',
      NTFY_TOPIC_WARN: 'private-fixture', NTFY_TOKEN: fakeKey };
    guardWorkerFetch();
    const response = await worker.fetch(new Request('https://worker.test/api/site/error-log', {
      method: 'POST', headers: { Origin: env.SITE_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'password="synthetic multi word"', source: '/script.js?token=source-secret',
        stack: 'Bearer stack-secret', url: 'https://site.fixture.invalid/personal/ABCDEFGH12345678?code=url-secret',
        studentToken: 'NEVERSENDSTUDENT', userAgent: 'email@fixture.invalid' }),
    }), env, { waitUntil: promise => promise.catch(() => {}) });
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledOnce();
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.message).not.toMatch(/synthetic multi word|source-secret|stack-secret|url-secret|NEVERSENDSTUDENT|ABCDEFGH12345678|email@fixture/);
    expect(payload.message).toContain('[redacted]');
    expect(fetch.mock.calls[0][0]).toBe('https://ntfy.sh');
  });
  it('legacy automation client and every alert level attach authentication', async () => {
    await createNtfyClient('private-general', fakeKey)('test', 'isolated message');
    for (const level of ['info', 'warn', 'critical', 'digest']) await sendAlert({ level, title: 'test', message: 'isolated message' });
    const publishes = fetch.mock.calls.filter(([url]) => url !== 'https://ntfy.sh/v1/account');
    expect(publishes).toHaveLength(5);
    for (const [url, options] of publishes) {
      expect(url).toBe('https://ntfy.sh');
      expect(options.headers.Authorization).toBe(`Bearer ${fakeKey}`);
      expect(options.redirect).toBe('error');
    }
  });
  it('missing token never falls back to anonymous publishing or logs message contents', async () => {
    vi.stubEnv('NTFY_TOKEN', '');
    await expect(createNtfyClient('private-general', '')('private-title', 'private-message')).rejects.toThrow();
    for (const level of ['info', 'warn', 'critical', 'digest']) {
      await expect(sendAlert({ level, title: 'private-title', message: 'private-message' })).rejects.toThrow();
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(JSON.stringify(console.error.mock.calls)).not.toMatch(/private-title|private-message|private-general/);
  });
  it('Worker warn alerts authenticate the new topic; missing token suppresses publishing', async () => {
    local = localD1();
    guardWorkerFetch();
    const env = { GAME_DB: local.db, JWT_SECRET: 'test-store-key', NTFY_TOPIC: 'private-general', NTFY_TOPIC_WARN: 'private-warn', NTFY_TOKEN: fakeKey };
    const invoke = () => worker.fetch(new Request('https://worker.test/error-log', {
      method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'isolated error', url: 'https://app.test/game' }),
    }), env, { waitUntil: promise => promise.catch(() => {}) });
    expect((await invoke()).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('https://ntfy.sh');
    expect(JSON.parse(fetch.mock.calls[0][1].body).topic).toBe('private-warn');
    expect(JSON.parse(fetch.mock.calls[0][1].body).message).toContain('isolated error');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${fakeKey}`);
    expect(fetch.mock.calls[0][1].redirect).toBe('manual');
    fetch.mockClear();
    delete env.NTFY_TOKEN;
    expect((await invoke()).status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([302, 307])('Worker alert HTTP %s is logged as failure and never forwards the credential to Location', async status => {
    local = localD1();
    const env = { GAME_DB: local.db, JWT_SECRET: 'test-store-key', NTFY_TOPIC_WARN: 'public-fixture', NTFY_TOKEN: fakeKey };
    const upstream = new Response('private-redirect-body', { status, headers: { Location: 'https://redirect.fixture.invalid/credential-trap' } });
    const cancel = vi.spyOn(upstream.body, 'cancel');
    fetch.mockImplementation(async () => upstream);
    guardWorkerFetch();
    const response = await worker.fetch(new Request('https://worker.test/error-log', {
      method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'isolated error', url: 'https://app.test/game' }),
    }), env, { waitUntil: promise => promise.catch(() => {}) });
    // 오류 접수 응답은 유지하되, 그 뒤의 ntfy 발행 실패를 성공으로 기록하지 않는다.
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('https://ntfy.sh');
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', redirect: 'manual', headers: { Authorization: `Bearer ${fakeKey}` } });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(`[ntfy] 발송 실패 HTTP ${status}`);
    expect(console.log).not.toHaveBeenCalledWith('[ntfy] 발송 성공');
    expect(JSON.stringify([...console.error.mock.calls, ...console.log.mock.calls])).not.toMatch(/private-redirect-body|redirect.fixture|fake-notification-key/);
  });
  it('Worker restores detailed alerts to public topics while retaining student token masking and log privacy', async () => {
    local = localD1();
    const env = { GAME_DB: local.db, JWT_SECRET: 'test-store-key', NTFY_TOPIC_WARN: 'public-fixture', NTFY_TOKEN: fakeKey };
    fetch.mockImplementation(async url => url === 'https://ntfy.sh/v1/account'
      ? Response.json({ username: 'test', role: 'user', reservations: [], tokens: [{ token: 'never-log-secret' }] })
      : Response.json({ id: 'notification-id' }));
    guardWorkerFetch();
    const response = await worker.fetch(new Request('https://worker.test/error-log', {
      method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'private-client-diagnostic 김학생 01012345678 50000원 /personal/SECRETCODE', source: 'https://attacker.invalid/leak', url: 'https://app.test/personal/SECRETCODE' }),
    }), env, { waitUntil: promise => promise.catch(() => {}) });
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('https://ntfy.sh');
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload).toEqual({
      topic: 'public-fixture', title: '⚠️ PWA 클라이언트 에러',
      message: '📍 https://app.test/personal/SECR...CODE\n💬 private-client-diagnostic 김학생 [phone] 50000원 /personal/SECR...CODE\n📄 https://attacker.invalid/leak\n🌐 ',
      priority: 3, tags: ['warning', 'client'],
    });
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${fakeKey}`);
    expect(fetch.mock.calls[0][1].redirect).toBe('manual');
    expect(payload.message).not.toMatch(/SECRETCODE|never-log-secret|01012345678/);
    expect(await response.text()).not.toMatch(/public-fixture|private-client-diagnostic|fake-notification-key/);
    expect(JSON.stringify([...console.error.mock.calls, ...console.log.mock.calls])).not.toMatch(/public-fixture|private-client-diagnostic|김학생|01012345678|SECRETCODE|never-log-secret/);
  });
  it('stores consultation details in Notion and sends only static notices through GitHub and Kakao', async () => {
    local = localD1();
    const env = { GAME_DB: local.db, JWT_SECRET: 'test-store-key', NTFY_TOPIC: 'public-general', NTFY_TOKEN: fakeKey, NOTION_TOKEN: 'test-notion-key', GITHUB_PAT: 'fake-github-key',
      SOLAPI_API_KEY: 'isolated-solapi', SOLAPI_API_SECRET: 'isolated-secret', KAKAO_PFID: 'isolated-channel', KAKAO_TPL_CONSULT: 'isolated-template', MY_PHONE: '01000000000' };
    const pending = [];
    fetch.mockImplementation(async url => {
      if (url === 'https://api.notion.com/v1/pages') return Response.json({ id: consultationId });
      if (url.endsWith('/dispatches')) return new Response(null, { status: 204 });
      if (url === 'https://api.solapi.com/messages/v4/send') return Response.json({ statusCode: '2000', messageId: 'isolated-message' });
      throw new Error('Unexpected isolated endpoint');
    });
    const response = await worker.fetch(new Request('https://worker.test/consult', {
      method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '김개인정보', phone: '01012345678', kakaoId: 'private-contact', message: 'private-consult-content',
        level: '완전 처음이에요', concerns: ['발음이 이상한 것 같아요'], reasons: ['기타 (직접 입력)'], reasonOther: 'private-other-reason', preferredDays: ['월', '수'], preferredTime: '오후 (12-18시)' }),
    }), env, { waitUntil: promise => pending.push(promise) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    await Promise.all(pending);
    const notion = fetch.mock.calls.find(([url]) => url === 'https://api.notion.com/v1/pages');
    expect(notion[1].body).toMatch(/김개인정보.*01012345678.*private-contact.*private-other-reason.*private-consult-content/);
    const relay = fetch.mock.calls.find(([url]) => url.endsWith('/dispatches'));
    expect(JSON.parse(relay[1].body).client_payload).toEqual({
      title: '📩 무료상담 신청',
      message: '강사앱 상담 목록에서 신청 내용을 확인해주세요.',
      level: 'info',
      followup: { id: expect.any(String), kind: 'consult-relay', referenceId: consultationId },
    });
    const kakao = fetch.mock.calls.find(([url]) => url === 'https://api.solapi.com/messages/v4/send');
    expect(JSON.parse(kakao[1].body).message).toEqual({ to: env.MY_PHONE, kakaoOptions: { pfId: env.KAKAO_PFID, templateId: env.KAKAO_TPL_CONSULT,
      variables: { '#{name}': '—', '#{phone}': '—', '#{level}': '—', '#{days}': '—', '#{time}': '—', '#{message}': '강사앱 상담 목록에서 신청 내용을 확인해주세요.' } } });
    expect(fetch.mock.calls).toHaveLength(3);
    expect(JSON.stringify([...console.log.mock.calls, ...console.error.mock.calls])).not.toMatch(/김개인정보|01012345678|private-/);
    expect(local.sqlite.prepare('SELECT kind, reference_id FROM notification_followups ORDER BY kind').all()).toEqual([
      { kind: 'consult-kakao', reference_id: consultationId }, { kind: 'consult-relay', reference_id: consultationId },
    ]);
  });
  it.each([400, 200])('does not expose a Notion HTTP %s storage failure and allows a manual retry with the same phone', async status => {
    local = localD1();
    const env = { GAME_DB: local.db, JWT_SECRET: 'test-store-key', NTFY_TOPIC: 'public-general', NTFY_TOKEN: fakeKey, NOTION_TOKEN: 'test-notion-key', GITHUB_PAT: 'fake-github-key' };
    const pending = [];
    let writes = 0;
    fetch.mockImplementation(async url => {
      if (url === 'https://api.notion.com/v1/pages') return ++writes === 1
        ? Response.json({ message: 'private-notion-failure' }, { status }) : Response.json({ id: consultationId });
      if (url === 'https://ntfy.sh') return Response.json({ id: 'isolated-alert' });
      if (url.endsWith('/dispatches')) return new Response(null, { status: 204 });
      throw new Error('Non-mocked endpoint denied');
    });
    const submit = () => worker.fetch(new Request('https://worker.test/consult', {
      method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '김개인정보', phone: '01012345678', kakaoId: 'private-contact', message: 'private-consult-content' }),
    }), env, { waitUntil: promise => pending.push(promise) });
    const response = await submit();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: expect.stringContaining('접수 결과를 확인하지 못했어요') });
    await Promise.all(pending);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://api.notion.com/v1/pages', 'https://ntfy.sh']);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ priority: 5,
      title: '🚨 무료상담 신청 저장 확인 필요', message: '무료상담 신청 저장을 확인하지 못했습니다. Notion 연결과 상담 목록을 확인해주세요.' });
    expect(JSON.stringify([...console.log.mock.calls, ...console.error.mock.calls])).not.toMatch(/김개인정보|01012345678|private-/);
    const retry = await submit();
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ ok: true });
    await Promise.all(pending);
    expect(writes).toBe(2);
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/dispatches'))).toHaveLength(1);
  });
  it.each(['http', 'network'])('consultation stays saved when its relay has a %s failure, with a separate safe warning', async kind => {
    local = localD1();
    const env = { GAME_DB: local.db, JWT_SECRET: 'test-store-key', NTFY_TOPIC: 'public-general', NTFY_TOKEN: fakeKey, NOTION_TOKEN: 'test-notion-key', GITHUB_PAT: 'fake-github-key' };
    fetch.mockImplementation(async (url, init) => {
      if (url === 'https://api.notion.com/v1/pages') return Response.json({ id: consultationId });
      if (url.endsWith('/dispatches')) {
        expect(init.redirect).toBe('manual');
        if (kind === 'network') throw new Error('private-github-network');
        return new Response('private-github-response', { status: 403 });
      }
      if (url === 'https://ntfy.sh') return Response.json({ id: 'separate-warning' });
      throw new Error('Non-mocked endpoint denied');
    });
    const response = await worker.fetch(new Request('https://worker.test/consult', {
      method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '김가상', phone: '01012345678', message: 'private-consult-content',
        level: '완전 처음이에요', concerns: ['발음이 이상한 것 같아요'], reasons: ['기타 (직접 입력)'], reasonOther: '업무 회화', preferredDays: ['월'], preferredTime: '오후 (12-18시)' }),
    }), env, { waitUntil: promise => promise.catch(() => {}) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, notificationWarning: expect.stringContaining('저장') });
    expect(fetch.mock.calls.filter(([url]) => url === 'https://api.notion.com/v1/pages')).toHaveLength(1);
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/dispatches'))).toHaveLength(1);
    const warnings = fetch.mock.calls.filter(([url]) => url === 'https://ntfy.sh');
    expect(warnings).toHaveLength(1);
    expect(JSON.parse(warnings[0][1].body)).toMatchObject({ priority: 5, title: '⚠️ 상담·숙제 알림 릴레이 오류' });
    expect(warnings[0][1].body).not.toMatch(/private-consult-content|01012345678|private-github/);
    expect(JSON.stringify([...console.log.mock.calls, ...console.error.mock.calls])).not.toMatch(/private-github|private-consult-content|01012345678|fake-github-key/);
  });
  it.each(['http', 'network'])('direct alert %s failure does not fill the dedup cache, and the next call retries', async kind => {
    local = localD1();
    const env = { GAME_DB: local.db, JWT_SECRET: 'test-store-key', NTFY_TOPIC_WARN: 'public-fixture', NTFY_TOKEN: fakeKey };
    const records = new Map();
    const put = vi.fn(async (request, response) => records.set(request.url, response));
    vi.stubGlobal('caches', { default: { match: async request => records.get(request.url), put } });
    let attempts = 0;
    fetch.mockImplementation(async () => {
      attempts++;
      if (attempts === 1) {
        if (kind === 'network') throw new Error('private-network-failure');
        return new Response(null, { status: 429 });
      }
      expect(put).not.toHaveBeenCalled();
      return Response.json({ id: 'accepted-alert' });
    });
    const invoke = () => worker.fetch(new Request('https://worker.test/error-log', {
      method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'dedup fixture', url: 'https://app.test/game' }),
    }), env, { waitUntil: promise => promise.catch(() => {}) });
    expect((await invoke()).status).toBe(200);
    expect(put).not.toHaveBeenCalled();
    expect((await invoke()).status).toBe(200);
    expect(put).toHaveBeenCalledOnce();
    expect((await invoke()).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(put).toHaveBeenCalledOnce();
  });
  it('public-topic history still requires the teacher JWT and allowed Origin without exposing the topic or key', async () => {
    local = localD1();
    const env = { GAME_DB: local.db, JWT_SECRET: 'test-store-key', NTFY_TOPIC: 'public-general', NTFY_TOKEN: fakeKey };
    const invoke = (token, origin = 'http://localhost:5173') => worker.fetch(new Request('https://worker.test/notifications?topic=attacker', {
      headers: { Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    }), env, { waitUntil: promise => promise.catch(() => {}) });
    expect((await invoke()).status).toBe(401);
    const student = await signTypedToken(env.JWT_SECRET, 'student', 'personal:STUDENTCODE', 3600);
    expect((await invoke(student)).status).toBe(401);
    const teacher = await teacherSession(env, 3600);
    expect((await invoke(teacher, 'https://untrusted.invalid')).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(new Response(`${JSON.stringify({ event: 'message', title: '일일 리포트', message: '김학생 10:00\n숙제 확인', topic: env.NTFY_TOPIC, token: fakeKey })}\n`));
    const response = await invoke(teacher);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text).message).toBe('김학생 10:00\n숙제 확인');
    expect(text).not.toMatch(/public-general|fake-notification-key/);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('https://ntfy.sh/public-general/json?poll=1&since=24h');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${fakeKey}`);
    expect(fetch.mock.calls[0][1].redirect).toBe('manual');
  });
});
