import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { localD1 } from './helpers/localD1.js';
import { teacherSession } from './helpers/teacherSessionFixture.js';

const reviewPage = 'https://blog.naver.com/fixture/123';
const reviewImage = 'https://blogthumb.pstatic.net/fixture.png';
const origin = 'https://tiantian-chinese.pages.dev';
let local, env, teacher, upstream;

beforeEach(async () => {
  local = localD1();
  env = { GAME_DB: local.db, JWT_SECRET: 'isolated-public-input-test', NOTION_TOKEN: 'fixture-notion-token' };
  teacher = await teacherSession(env, 600);
  upstream = vi.fn(async (resource) => {
    const url = new URL(resource instanceof Request ? resource.url : resource);
    if (url.href === reviewPage) return new Response(
      `<html><meta property="og:title" content="수업 후기"><meta property="og:image" content="${reviewImage}"></html>`,
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    );
    if (url.href === reviewImage) return new Response('fixture-image', { headers: { 'Content-Type': 'image/png' } });
    if (url.href === 'https://api.notion.com/v1/pages') return Response.json({ id: 'fixture-page' });
    throw new Error('Unexpected upstream destination in isolated test');
  });
  vi.stubGlobal('fetch', upstream);
});

afterEach(() => {
  vi.unstubAllGlobals();
  local.close();
});

function request(path, init = {}) {
  return worker.fetch(new Request(`https://fixture.invalid${path}`, {
    ...init, headers: { Origin: origin, ...init.headers },
  }), env, { waitUntil() {} });
}

function blockSchedule(fields) {
  return request('/booking/blocked', {
    method: 'POST',
    headers: { Authorization: `Bearer ${teacher}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  });
}

it('keeps Teacher booking exclusions for one date and a weekly selection', async () => {
  const single = await blockSchedule({ start: '2026-12-20', end: '2026-12-21', type: '일회성', days: [] });
  const weekly = await blockSchedule({ type: '반복', days: ['월', '토'], blockedTimes: ['08:00'] });
  expect([single.status, weekly.status]).toEqual([201, 201]);
  const first = JSON.parse(upstream.mock.calls[0][1].body).properties;
  const second = JSON.parse(upstream.mock.calls[1][1].body).properties;
  expect(first['날짜'].date).toEqual({ start: '2026-12-20', end: '2026-12-21' });
  expect(second['차단 시간'].rich_text[0].text.content).toBe('08:00');
});

it.each([
  { type: '반복', days: '월' },
  { type: '일회성', start: '2026-12-20', end: '2026-12-19' },
  { type: '일회성', start: '2026-11-31' },
  { type: '일회성', start: '2026-12-20', blockedTimes: ['10시'] },
])('rejects an invalid staff schedule before saving to Notion', async (fields) => {
  expect((await blockSchedule(fields)).status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
});

it('keeps the published Naver preview and image paths working', async () => {
  const page = await request('/og-proxy?' + new URLSearchParams({ url: reviewPage }));
  expect(page.status).toBe(200);
  const { title, image } = await page.json();
  expect(title).toBe('수업 후기');
  expect(new URL(image).searchParams.get('url')).toBe(reviewImage);
  const result = await request(new URL(image).pathname + new URL(image).search);
  expect(result.status).toBe(200);
  expect(result.headers.get('Content-Type')).toBe('image/png');
});

it('does not fetch a page or image from an unsupported review source', async () => {
  for (const path of ['/og-proxy', '/og-proxy/image']) {
    const result = await request(path + '?' + new URLSearchParams({ url: 'https://example.org/review' }));
    expect(result.status).toBe(403);
  }
  expect(upstream).not.toHaveBeenCalled();
});
