import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

const script = new URL('../../01_automation/notify_upcoming_classes.mjs', import.meta.url).href;
const previousWindow = '2026-12-16T21:00:00+09:00..2026-12-17T00:00:00+09:00';
const todayWindow = '2026-12-17T21:00:00+09:00..2026-12-18T00:00:00+09:00';

// 실제 CLI를 격리 실행한다. GitHub가 조회 범위 밖의 이력을 반환해도 날짜를 직접 검증해야 한다.
function run(time, { event = 'schedule', success, unavailable, midnightDuring } = {}) {
  const child = spawnSync(process.execPath, ['--input-type=module'], {
    windowsHide: true, encoding: 'utf8', timeout: 10000,
    env: {
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      NOTION_TOKEN: 'fixture-notion', GITHUB_TOKEN: 'fixture-github',
      GITHUB_REPOSITORY: 'fixture/repo', GITHUB_EVENT_NAME: event,
      NTFY_TOPIC: 'fixture-classes', NTFY_TOPIC_CRITICAL: 'fixture-critical', NTFY_TOKEN: 'fixture-ntfy',
    },
    input: `
      import { mock } from 'node:test';
      const { success, unavailable, midnightDuring } = ${JSON.stringify({ success, unavailable, midnightDuring })};
      mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-17T${time}+09:00') });
      const captured = { ranges: [], dates: [], topics: [], unexpected: [] };
      console.log = console.warn = console.error = () => {};
      globalThis.fetch = async (raw, options = {}) => {
        const url = new URL(raw);
        if (url.origin === 'https://api.github.com' && url.pathname.endsWith('/notify-upcoming-classes.yml/runs')) {
          captured.ranges.push(url.searchParams.get('created'));
          if (midnightDuring === 'github') mock.timers.tick(1000);
          if (unavailable) return new Response(null, { status: 503 });
          return Response.json({ workflow_runs: success ? [{ created_at: success }] : [] });
        }
        if (url.origin === 'https://api.notion.com' && url.pathname.endsWith('/query')) {
          captured.dates.push(JSON.parse(options.body).filter.and[0].date.on_or_after);
          if (midnightDuring === 'notion') mock.timers.tick(1000);
          return Response.json({ results: [{ properties: {
            '수업 일시': { date: { start: '2026-12-18T10:00:00+09:00' } },
          } }] });
        }
        if (url.origin === 'https://ntfy.sh' && options.method === 'POST') {
          captured.topics.push(JSON.parse(options.body).topic);
          return Response.json({ id: 'fixture' });
        }
        captured.unexpected.push(url.origin);
        throw new Error('Unexpected isolated request');
      };
      process.once('beforeExit', () => process.stdout.write(JSON.stringify(captured)));
      await import(${JSON.stringify(script)});
    `,
  });
  expect(child.error).toBeUndefined();
  const captured = JSON.parse(child.stdout);
  expect(captured.unexpected).toEqual([]);
  return { status: child.status, ...captured };
}

it.each(['00:00:00', '06:51:36', '15:43:06', '20:59:59'])('전날 백업이 %s까지 밀려도 다음 안내를 선발송하지 않는다', time => {
  expect(run(time, { success: '2026-12-16T21:00:00+09:00' })).toMatchObject({
    status: 0, ranges: [previousWindow], dates: [], topics: [],
  });
});

it.each([{}, { unavailable: true }, { success: '2026-12-16T20:59:59+09:00' }])('전날 저녁 성공 미확인 시 운영 경고만 남긴다 (%j)', history => {
  expect(run('06:51:36', history)).toMatchObject({
    status: 1, ranges: [previousWindow], dates: [], topics: ['fixture-critical'],
  });
});

it.each([
  ['21:00:00', 'repository_dispatch', '2026-12-17T15:43:06+09:00'],
  ['22:30:00', 'schedule', undefined],
  ['23:59:59', 'repository_dispatch', undefined],
  ['12:00:00', 'workflow_dispatch', undefined],
])('%s %s에서 유효한 성공 이력이 없으면 내일 수업을 한 번 보낸다', (time, event, success) => {
  expect(run(time, { event, success })).toMatchObject({
    status: 0, ranges: event === 'workflow_dispatch' ? [] : [todayWindow],
    dates: ['2026-12-18T00:00:00+09:00'], topics: ['fixture-classes'],
  });
});

it('21시 발송이 성공했으면 22시 30분 백업을 생략한다', () => {
  expect(run('22:30:00', { success: '2026-12-17T21:00:00+09:00' })).toMatchObject({
    status: 0, ranges: [todayWindow], dates: [], topics: [],
  });
});

it.each(['github', 'notion'])('%s 조회 도중 자정을 넘기면 수업 안내를 중단한다', midnightDuring => {
  expect(run('23:59:59', { midnightDuring })).toMatchObject({
    status: 1, dates: midnightDuring === 'github' ? [] : ['2026-12-18T00:00:00+09:00'],
    topics: ['fixture-critical'],
  });
});
