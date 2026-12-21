// Run the exact candidate bundles in a fresh Chrome profile. No request is
// continued to the network, even for approved hosts. Fixtures are local only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(new URL('../.github/browser/package.json', import.meta.url))('playwright-core');
const target = process.argv[2];
assert.ok(['student', 'pwa'].includes(target), 'node 02_devtools/app-preview.mjs student|pwa [--evidence]');
const student = target === 'student';
const origin = 'https://preview.invalid';
const base = student ? '/personal/' : '/';
const root = fileURLToPath(new URL('../', import.meta.url));
const dist = realpathSync(resolve(root, 'pwa', student ? 'dist-student' : 'dist'));
const evidence = process.argv.includes('--evidence') && resolve(root, '.tmp_qa/app-preview');
if (evidence) mkdirSync(evidence, { recursive: true });
const manifest = JSON.parse(readFileSync(resolve(dist, 'manifest.webmanifest'), 'utf8'));
assert.equal(manifest.start_url, base, '앱 시작 경로 변경');
assert.equal(manifest.scope ?? '/', base, '앱 범위 변경');
assert.ok(existsSync(resolve(dist, 'sw.js')), '서비스 워커 누락');

const sample = {
  id: '11111111-2222-4333-8444-555555555555',
  properties: { 이름: { title: [{ plain_text: '예시학생' }] }, 상태: { select: { name: '🟢 수강중' } }, VIP: { checkbox: true } },
};
const assignment = {
  id: 'preview-hw',
  properties: { 제목: { title: [{ plain_text: '예시 숙제' }] }, '과제 내용': { rich_text: [{ plain_text: '예시 과제 본문' }] } },
};
const notice = { id: 'preview-notice', title: '예시 공지', content: '공지 안내문' };
const review = {
  id: 'preview-review', nickname: '예시', experienceType: 'external', activityName: '발음 특강',
  title: '예시 후기', body: '테스트용 후기', status: 'pending', version: 3, pendingVersion: 3, publishedVersion: null,
};

function studentApi(req, url, state, send) {
  assert.equal(url.origin, origin);
  assert.equal(req.method(), 'GET');
  const path = url.pathname;
  if (path === '/api/site/student-app/context') {
    // Switching the fixture for the next navigation must not invalidate a
    // background read started by the previous, still-authorized document.
    state.granted = state.access === 'approved';
    if (state.access === 'error') return send({}, 503);
    if (state.access === 'login') return send({}, 401);
    if (state.access === 'denied') return send({ allowed: false, authKind: 'member', reason: 'not_allowed' });
    return send({ allowed: true, authKind: 'member', memberId: 'preview', studentId: sample.id, studentScope: 'preview', revision: 1 });
  }
  assert.ok(state.granted, '승인 전 학생 데이터 요청');
  if (path === '/api/site/calendar/holidays') return send([]);
  assert.equal(req.headers()['x-student-app-auth'], 'member');
  switch (path) {
    case '/api/site/student-app/student': return send({ name: '예시학생', homeworkEnabled: true });
    case '/api/site/student-app/avatar': return send({ code: 'avatar_not_found' }, 404);
    case '/api/site/student-app/notices': return send([notice]);
    case '/api/site/student-app/homework': return send([assignment]);
    case '/api/site/student-app/classes': return send([]);
    case '/api/site/student-app/panda': return send({});
    default: throw new Error('미등록 학생 요청');
  }
}

function teacherApi(req, url, state, send) {
  const path = url.pathname;
  assert.ok(url.origin !== origin && url.protocol === 'https:', '강사 Worker 주소 확인 필요');
  if (path === '/auth/login') {
    assert.equal(req.method(), 'POST');
    const data = req.postDataJSON();
    if (state.step === 'start') {
      assert.ok(data.useMfa && data.password);
      state.step = 'challenge';
      return send({ mfaRequired: true, challengeId: state.challenge, expiresIn: 300, resendAfter: 20 });
    }
    assert.equal(state.step, 'challenge');
    assert.equal(data.challengeId, state.challenge);
    if (data.code !== '123456') return send({ error: '예시 인증 실패' }, 401);
    state.step = 'authenticated';
    // Unusable outside this fixture. Exercise the real login form and its
    // claims parser instead of seeding browser storage.
    const iat = Math.floor(Date.now() / 1000);
    const claims = { v: 2, iss: 'tutor-manager', aud: 'tutor-manager:teacher', sub: 'teacher',
      purpose: 'teacher', role: 'teacher', iat, exp: iat + 600 };
    state.fixture = Buffer.from(JSON.stringify(claims)).toString('base64url') + '.preview';
    return send({ token: state.fixture });
  }
  assert.equal(state.step, 'authenticated', '인증 전 강사 데이터 요청');
  if (path === '/calendar/holidays' && req.method() === 'GET') return send([]);
  assert.ok(req.headers().authorization === 'Bearer ' + state.fixture, '강사 인증 헤더 누락');
  if (/^\/v1\/databases\/[\da-f-]+\/query$/.test(path)) {
    assert.equal(req.method(), 'POST');
    const students = req.postDataJSON().sorts?.some(sort => sort.property === '이름');
    return send({ results: students ? [sample] : [], has_more: false });
  }
  assert.equal(req.method(), 'GET');
  switch (path) {
    case '/v1/pages/' + sample.id: return send(sample);
    case '/api/site/admin/student-app/avatar/' + sample.id: return send({ code: 'avatar_not_found' }, 404);
    case '/api/site/admin/student-members':
      return send({ members: [{ id: '00000000-0000-4000-8000-000000000001', name: '승인대기학생' }] });
    case '/api/site/admin/student-app/access/' + sample.id:
      return send({ access: { studentId: sample.id, allowed: true, revision: 1 },
        sync: { state: 'synced', ready: true, homeworkEnabled: true, pendingAllowed: null, expectedRevision: null } });
    case '/reviews/admin': return send({ reviews: [review], counts: {}, nextCursor: null });
    case '/notification-followups': return send({ items: [], nextCursor: null });
    case '/notice':
    case '/booking/blocked': return send([]);
    default: throw new Error('미등록 강사 요청');
  }
}

async function serve(route, state) {
  const req = route.request();
  const url = new URL(req.url());
  const type = req.resourceType();
  if (['xhr', 'fetch'].includes(type)) {
    const send = (json, status = 200) => route.fulfill({ json, status,
      headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } });
    return (student ? studentApi : teacherApi)(req, url, state, send);
  }
  assert.equal(req.method(), 'GET');
  if (type === 'font' && url.hostname === 'cdn.jsdelivr.net') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' } });
  assert.ok(url.origin === origin && url.pathname.startsWith(base), '앱 밖 리소스 요청');
  const file = realpathSync(resolve(dist, type === 'document' ? 'index.html' : decodeURIComponent(url.pathname.slice(base.length))));
  assert.ok(file.startsWith(dist + sep));
  return route.fulfill({ path: file });
}

const button = (page, name) => page.getByRole('button', { name, exact: true });
const see = (page, text) => page.getByText(text, { exact: true }).first().waitFor({ state: 'visible' });
async function check(page, label) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, label + ' 가로 넘침');
  assert.equal(await page.getByText('Unexpected Application Error!').count(), 0);
  if (evidence) await page.screenshot({ path: resolve(evidence, [target, page.viewportSize().width, label].join('-') + '.png') });
  console.log(target, page.viewportSize().width, label);
}

async function studentChecks(page, state) {
  await page.goto(origin + base);
  await button(page, '인증번호 받기').waitFor();
  await page.getByRole('link', { name: '홈페이지 계정으로 로그인' }).waitFor();
  await check(page, '학생 로그인');
  state.access = 'denied';
  await page.reload();
  await see(page, '학생 휴대폰 번호로 확인할 수 있어요');
  assert.equal(await page.getByText('예시 숙제').count(), 0);
  await check(page, '승인 대기');
  state.access = 'error';
  await page.reload();
  await button(page, '다시 시도').waitFor();
  state.access = 'approved';
  await button(page, '다시 시도').click();
  await see(page, '예시 숙제');
  await check(page, '오류 복구 및 홈');
  await page.getByText('예시 숙제', { exact: true }).click();
  await see(page, '예시 과제 본문');
  await button(page, '숙제 제출하기').click();
  await button(page, '파일 추가').waitFor();
  await button(page, '녹음하기').waitFor();
  assert.ok(await page.getByRole('button', { name: /파일 제출하기/ }).isDisabled());
  await check(page, '숙제 첨부 및 녹음');
  await page.goto(origin + base);
  await button(page, '수업 일정').click();
  await see(page, '이 달에 수업이 없어요');
  await button(page, '다음 달').click();
  await button(page, '이전 달').click();
  await check(page, '수업 일정');
  await button(page, '보관함').click();
  await see(page, '아직 보관된 발음이 없어요');
  await check(page, '보관함');
  await button(page, 'MY').click();
  await see(page, '랴오랴오 키우기');
  await see(page, '수업 동의서');
  await check(page, '학생 프로필');
  await button(page, '홈').click();
  await button(page, '공지').click();
  await page.getByText('예시 공지', { exact: true }).click();
  await see(page, '공지 안내문');
  assert.equal(new URL(page.url()).pathname, '/personal/notice/' + notice.id);
  await check(page, '공지 상세');
  state.access = 'denied';
  await page.reload();
  await see(page, '학생 휴대폰 번호로 확인할 수 있어요');
  assert.equal(state.granted, false);
  assert.equal(await page.getByText('공지 안내문').count(), 0);
  await check(page, '상세 링크 권한 회수');
}

async function teacherChecks(page, state) {
  await page.goto(origin + '/#/home');
  await see(page, '강사 로그인');
  await page.locator('input[type=password]').fill(randomUUID());
  await button(page, '계속').click();
  const code = page.getByLabel('인증번호', { exact: true });
  await code.fill('000000');
  await button(page, '로그인').click();
  await see(page, '예시 인증 실패');
  await check(page, '강사 인증 거부');
  await code.fill('123456');
  await button(page, '로그인').click();
  await see(page, '오늘 예정된 수업이 없어요');
  assert.equal(state.step, 'authenticated');
  await check(page, '강사 홈');
  const nav = name => page.getByRole('link', { name, exact: true }).click();
  await nav('학생');
  await see(page, '예시학생');
  const search = page.getByPlaceholder('학생 이름으로 검색');
  await search.fill('없는이름');
  await see(page, '검색 결과가 없어요');
  await search.fill('');
  await page.getByRole('tab', { name: /승인 대기/ }).click();
  await see(page, '승인대기학생');
  await button(page, '학생앱 사용 허용').waitFor();
  await button(page, '기존 학생에 계정만 연결').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: '연결할 기존 학생' }).click();
  await page.getByRole('option', { name: '예시학생' }).click();
  const link = button(dialog, '계정 연결');
  assert.ok(await link.isDisabled(), '본인 대조 확인 전에 계정 연결 허용');
  await dialog.getByRole('checkbox').check();
  assert.ok(await link.isEnabled());
  await check(page, '학생 검색 및 승인 대기');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: '수강생' }).click();
  await page.getByText('예시학생', { exact: true }).click();
  await see(page, '제공 중');
  assert.equal(await page.getByRole('switch', { name: '학생앱 제공' }).getAttribute('aria-checked'), 'true');
  await check(page, '학생 상세와 앱 제공');
  await nav('수업');
  await button(page, '수업 추가').waitFor();
  await button(page, '다음 달').click();
  await button(page, '이전 달').click();
  await check(page, '수업 캘린더');
  await button(page, '수업 추가').click();
  await button(dialog, '일반 수업').waitFor();
  await button(dialog, '특강').waitFor();
  await check(page, '수업 추가');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await nav('숙제');
  await see(page, '숙제 관리');
  await check(page, '숙제 관리');
  await nav('결제');
  await see(page, '이번 달 결제 수입');
  await button(page, '결제 추가').waitFor();
  await check(page, '결제 내역');
  await button(page, '결제 추가').click();
  await button(dialog, '수업료 결제').waitFor();
  await button(dialog, '일회성 결제').waitFor();
  await check(page, '결제 추가');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  for (const [path, label] of [
    ['settings', '수업 설정'], ['bookings', '등록된 휴무·불가 시간이 없습니다'], ['logs', '수업 일지가 없습니다'],
    ['consult', '아직 무료상담 신청이 없습니다'], ['notices', '공지 작성'], ['notifications', '확인할 발송 기록이 없어요.'],
    ['reviews-manage', '예시 후기'],
  ]) {
    await page.goto(origin + '/#/' + path);
    await see(page, label);
    await check(page, path);
  }
  await button(page, '사진 수정').click();
  await button(dialog, '사진 추가').waitFor();
  const save = button(dialog, '사진 저장');
  assert.ok(await save.isDisabled());
  // Use an in-memory test image. Never submit the review.
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
  await dialog.getByLabel('후기 사진 파일 선택').setInputFiles({
    name: 'preview.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  });
  await see(page, '1 / 5장');
  assert.ok(await save.isEnabled());
  await check(page, '후기 사진 선택');
}

async function preview(browser, width) {
  const context = await browser.newContext({ serviceWorkers: 'block', locale: 'ko-KR', timezoneId: 'Asia/Seoul',
    viewport: { width, height: width === 390 ? 844 : 960 }, isMobile: width === 390, hasTouch: width === 390 });
  const state = { access: 'login', step: 'start', challenge: randomUUID() };
  const failures = [];
  context.setDefaultTimeout(12000);
  await context.route('**/*', async route => {
    try { await serve(route, state); }
    catch (error) {
      failures.push(route.request().method() + ' ' + new URL(route.request().url()).pathname + ' ' + error.name);
      await route.abort().catch(() => {});
    }
  });
  await context.routeWebSocket(/.*/, socket => { failures.push('WebSocket'); socket.close(); });
  const page = await context.newPage();
  page.on('pageerror', error => failures.push(error.name));
  page.on('console', message => {
    if (message.type() === 'error' && !/^Failed to load resource:/.test(message.text())) failures.push('브라우저 오류');
  });
  try {
    await (student ? studentChecks : teacherChecks)(page, state);
  } finally {
    await context.close();
    assert.deepEqual(failures, [], target + ' 미리보기 예외 또는 미등록 요청');
  }
}

const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  for (const width of [390, 1440]) await preview(browser, width);
} finally {
  await browser.close();
}
