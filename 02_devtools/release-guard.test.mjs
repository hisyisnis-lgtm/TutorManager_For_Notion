import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertRelease, assertWorkerSourceHistory, checkRelease, deployWorker, inventory, publicOrigin, recordPath, releaseVersion, runCommand, safeFile, sha256, smokeWorker, sourceHash } from './release-guard.mjs';
import { assertPages, checkContent, finishPages, pagesApi, preparePages, retainPreviousAssets, smokeInstalledStudentProxy, smokePages } from './pages-release.mjs';
import { assertPwaAdvance, assertPwaReleaseSource, assertStudentSource } from './release-pwa-source.mjs';

const roots = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    assert.equal(path.dirname(root), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('tutor-release-'));
    await rm(root, { recursive: true, force: true });
  }
});
async function put(root, name, content) {
  const file = safeFile(root, name); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, content); return file;
}
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'tutor-release-')); roots.push(root);
  for (const packageName of ['pwa', 'site', 'worker']) await put(root, `${packageName}/package.json`, '{"version":"1.2.3"}');
  await put(root, 'pwa/src/app.js', 'export default 1;');
  await put(root, 'worker/src/index.js', 'export default {};');
  await put(root, '02_devtools/release-asset-policy.json', '{"pwa":[],"site":[]}');
  return root;
}
function fakeRun(root, calls = [], fail = () => false) {
  return async (kind, args, cwd) => {
    calls.push({ kind, args, cwd });
    if (fail(kind, args)) throw new Error('fixture command failed');
    if (kind === 'git') return args[0] === 'rev-parse' ? 'a'.repeat(40) : '';
    if (kind === 'npm' && args[0] === 'run' && args[1] === 'build') {
      const target = path.basename(cwd);
      await put(root, `${target}/dist/index.html`, '<html><script src="/assets/new.js"></script></html>');
      await put(root, `${target}/dist/assets/new.js`, 'new code');
    }
    if (kind === 'wrangler' && args.includes('--dry-run')) await put(root, 'worker/dist-check/index.js', 'export default {};');
    return '';
  };
}
const oldDeployment = () => ({
  id: 'previous', url: 'https://previous.tiantian-chinese.pages.dev', environment: 'production', latest_stage: { status: 'success' },
  deployment_trigger: { metadata: { commit_hash: 'old-commit' } }, files: { '/index.html': 'cloudflare-hash', '/assets/old.js': 'cloudflare-hash' },
});
const fakeApi = deployment => async route => route.includes('/deployments/') ? deployment : { canonical_deployment: { id: deployment.id } };
const oldFetch = async (url, options) => {
  assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'manual');
  assert.equal(new URL(url).pathname, '/assets/old.js');
  assert.equal(options.headers.Authorization, undefined);
  return new Response('old code', { headers: { 'Content-Type': 'application/javascript' } });
};

test('검사 실패는 이전 성공 기록을 지우며 Worker 배포를 호출하지 않는다', async () => {
  const root = await fixture(), calls = [];
  await put(root, '.tmp_qa/release-gate/worker/release.json', '{"stale":true}');
  await assert.rejects(deployWorker({ root, run: fakeRun(root, calls, (kind, args) => kind === 'npm' && args[0] === 'test') }), /fixture command failed/);
  assert.equal(existsSync(recordPath(root, 'worker')), false);
  assert.equal(calls.some(call => call.kind === 'wrangler'), false);
});

test('dry-run 실패도 실제 Worker 업로드를 막는다', async () => {
  const root = await fixture(), calls = [];
  await assert.rejects(deployWorker({ root, run: fakeRun(root, calls, (_kind, args) => args.includes('--dry-run')) }), /fixture command failed/);
  assert.equal(calls.some(call => call.kind === 'wrangler' && call.args[0] === 'deploy' && !call.args.includes('--dry-run')), false);
});

test('PWA 시험·lint·감사·빌드 성공 후 manifest와 소스 지문이 일치한다', async () => {
  const root = await fixture(), calls = [];
  const record = await checkRelease('pwa', { root, run: fakeRun(root, calls) });
  assert.equal(record.version, '1.2.3'); assert.equal(record.checks.length, 6);
  assert.equal(record.source, await sourceHash(root, 'pwa'));
  assert.equal(record.files['/assets/new.js'], sha256('new code'));
  await assertRelease('pwa', { root });
  const commands = calls.map(call => [call.kind, ...call.args].join(' '));
  assert.ok(commands.indexOf('npm test') < commands.indexOf('npm run build'));
  assert.ok(commands.indexOf('node 02_devtools/panda-release-check.mjs') < commands.indexOf('npm run build'));
  assert.ok(commands.includes('node 02_devtools/design-audit.mjs --quiet'));
  assert.ok(commands.indexOf('npm run build') < commands.indexOf('node 02_devtools/public-price-check.mjs pwa'));
});

test('공개 가격 검사 실패는 배포 성공 기록을 남기지 않는다', async () => {
  const root = await fixture(), calls = [];
  await assert.rejects(checkRelease('pwa', { root, run: fakeRun(root, calls, (_kind, args) => args.includes('02_devtools/public-price-check.mjs')) }), /fixture command failed/);
  assert.equal(existsSync(recordPath(root, 'pwa')), false);
});

test('태그 오류를 숨기지 않으며 공개 origin에 비밀값/경로를 넣을 수 없다', () => {
  assert.equal(releaseVersion('v2.47.12'), '2.47.12');
  for (const tag of ['v2.3', 'v01.2.3', 'v1.2.3;echo bad', 'main']) assert.throws(() => releaseVersion(tag));
  assert.equal(publicOrigin('https://worker.example/'), 'https://worker.example');
  for (const url of ['https://secret@worker.example', 'https://worker.example/?token=secret', 'https://worker.example/path']) assert.throws(() => publicOrigin(url));
});

async function pwaSourceFixture() {
  const root = await fixture();
  const sha = 'a'.repeat(40);
  const ref = 'refs/tags/v1.2.3';
  const event = { ref, created: true, deleted: false };
  const env = {
    GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_PATH: await put(root, 'release-event.json', JSON.stringify(event)),
    GITHUB_REF_NAME: 'v1.2.3', GITHUB_REF: ref, GITHUB_REF_TYPE: 'tag', GITHUB_REF_PROTECTED: 'true',
    GITHUB_SHA: sha, GITHUB_REPOSITORY: 'hisyisnis-lgtm/TutorManager_For_Notion', GITHUB_TOKEN: 'read-only-fixture',
    GITHUB_WORKFLOW_REF: `hisyisnis-lgtm/TutorManager_For_Notion/.github/workflows/deploy-pwa-protected.yml@${ref}`,
    GITHUB_WORKFLOW_SHA: sha, GITHUB_RUN_ATTEMPT: '1',
  };
  await put(root, 'pwa/package-lock.json', JSON.stringify({ version: '1.2.3', packages: { '': { version: '1.2.3' } } }));
  const ci = { id: 101, head_branch: 'main', head_sha: sha, event: 'push', status: 'completed', conclusion: 'success' };
  const requests = [];
  const options = { root, env, git: args => args[0] === 'rev-parse' ? sha : '' };
  const fetchFixture = ({ rules = [{ type: 'deletion' }, { type: 'non_fast_forward' }], runs = [ci], head = sha, live = '1.2.2' } = {}) => async value => {
    const url = new URL(value);
    requests.push(url);
    assert.equal(url.origin, 'https://api.github.com');
    if (url.pathname.endsWith('/git/ref/heads/main')) return Response.json({ ref: 'refs/heads/main', object: { type: 'commit', sha: head } });
    if (url.pathname.endsWith('/contents/pwa/package.json')) return Response.json({
      path: 'pwa/package.json', encoding: 'base64', content: Buffer.from(JSON.stringify({ version: live })).toString('base64'),
    });
    return Response.json(url.pathname.endsWith('/rules/branches/main') ? rules : { workflow_runs: runs });
  };
  options.fetchImpl = fetchFixture();
  return { options, fetchFixture, event, ci, requests, sha, ref };
}

test('운영 PWA는 보호된 태그와 main 계보 및 정확한 main CI만 승인한다', async () => {
  const { options, requests, sha, ref } = await pwaSourceFixture();
  const initialGit = options.git;
  const commands = [];
  options.git = args => { commands.push(args); return initialGit(args); };
  assert.deepEqual(await assertPwaReleaseSource(options), { ref, sha, ciRunId: 101 });
  assert.deepEqual(commands, [['rev-parse', 'HEAD'], ['rev-parse', '--verify', `${ref}^{commit}`],
    ['merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main']]);
  assert.equal(requests[1].pathname, `/repos/${options.env.GITHUB_REPOSITORY}/actions/workflows/ci-pwa-build.yml/runs`);
  assert.equal(requests[1].searchParams.get('head_sha'), sha);
  assert.equal(requests[1].searchParams.get('branch'), 'main');
  assert.equal(requests[2].pathname, `/repos/${options.env.GITHUB_REPOSITORY}/git/ref/heads/main`);
});

test('임의 실행·보호 없는 태그·잘못된 SHA·main 밖 소스는 Cloudflare 접근 전에 거부한다', async () => {
  const { options, requests, event } = await pwaSourceFixture();
  for (const env of [
    { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_RUN_ATTEMPT: undefined },
    { GITHUB_REPOSITORY: 'example/pwa' },
    { GITHUB_WORKFLOW_REF: options.env.GITHUB_WORKFLOW_REF.replace('deploy-pwa-protected', 'deploy-pwa') },
    { GITHUB_WORKFLOW_SHA: 'b'.repeat(40) },
    { GITHUB_REF_PROTECTED: 'false' },
    { GITHUB_REF: 'refs/heads/main' },
    { GITHUB_SHA: 'b'.repeat(40) },
  ]) await assert.rejects(assertPwaReleaseSource({ ...options, env: { ...options.env, ...env } }));
  const git = args => {
    if (args[0] === 'merge-base') throw new Error('not an ancestor');
    return options.git(args);
  };
  await assert.rejects(assertPwaReleaseSource({ ...options, git }), /origin\/main/);
  await writeFile(options.env.GITHUB_EVENT_PATH, JSON.stringify({ ...event, created: false }));
  await assert.rejects(assertPwaReleaseSource(options), /새 릴리스 태그/);
  await writeFile(options.env.GITHUB_EVENT_PATH, JSON.stringify(event));
  await put(options.root, 'pwa/package-lock.json', '{"version":"1.2.4"}');
  await assert.rejects(assertPwaReleaseSource(options), /버전이 일치/);
  assert.deepEqual(requests, []);
});

test('main 보호가 없거나 다른 소스·실행·실패 CI만 있으면 운영 PWA 배포를 막는다', async () => {
  const { options, fetchFixture, ci } = await pwaSourceFixture();
  await assert.rejects(assertPwaReleaseSource({ ...options, fetchImpl: fetchFixture({ rules: [{ type: 'deletion' }] }) }), /main 삭제 및 강제 푸시/);
  for (const change of [{ head_sha: 'b'.repeat(40) }, { head_branch: 'feature' }, { event: 'pull_request' }, { conclusion: 'failure' }, { status: 'in_progress' }]) {
    await assert.rejects(assertPwaReleaseSource({ ...options, fetchImpl: fetchFixture({ runs: [{ ...ci, ...change }] }) }), /같은 커밋의 main/);
  }
});

test('태그와 CI가 유효해도 원격 main이 바뀌거나 조회가 실패하면 중단한다', async () => {
  const { options, fetchFixture } = await pwaSourceFixture();
  await assertPwaReleaseSource(options);
  await assert.rejects(assertPwaReleaseSource({ ...options, fetchImpl: fetchFixture({ head: 'b'.repeat(40) }) }), /최신 커밋/);
  const fetchImpl = url => url.endsWith('/git/ref/heads/main') ? new Response(null, { status: 503 }) : options.fetchImpl(url);
  await assert.rejects(assertPwaReleaseSource({ ...options, fetchImpl }), /최신 main 조회에 실패/);
});

test('강사앱은 실제 운영 커밋의 후손이면서 버전 숫자가 증가해야 한다', async () => {
  const { options, fetchFixture, requests, sha } = await pwaSourceFixture();
  const previous = { id: '11111111-1111-1111-1111-111111111111', commit: 'b'.repeat(40) };
  const git = args => assert.deepEqual(args, ['merge-base', '--is-ancestor', previous.commit, sha]);
  const check = change => assertPwaAdvance({ ...options, previous, git, ...change });
  await check();
  assert.equal(requests[0].searchParams.get('ref'), previous.commit);
  for (const live of ['1.1.999', '0.99.99']) await check({ fetchImpl: fetchFixture({ live }) });
  for (const live of ['1.2.3', '1.2.10', '1.10.0', '2.0.0', 'not-a-version']) {
    await assert.rejects(check({ fetchImpl: fetchFixture({ live }) }), /높은 버전|태그는/);
  }
  await assert.rejects(check({ previous: { ...previous, commit: sha } }), /이미 운영/);
  await assert.rejects(check({ previous: { ...previous, commit: null } }), /커밋을 확인/);
  await assert.rejects(check({ git: () => { throw new Error('unrelated'); } }), /후속 커밋/);
  await assert.rejects(check({ fetchImpl: async () => new Response(null, { status: 404 }) }), /운영 PWA 버전 조회/);
});

test('강사앱 배포 단계만 재실행하거나 승인 이후 운영·후보 버전이 변경되면 중단한다', async () => {
  const { options, sha } = await pwaSourceFixture();
  const previous = { id: '11111111-1111-1111-1111-111111111111', commit: 'b'.repeat(40) };
  const prepared = { commit: sha, version: '1.2.3' };
  const env = { ...options.env, EXPECTED_PWA_DEPLOYMENT: previous.id };
  const check = change => assertPwaAdvance({ ...options, previous, prepared, env, ...change });
  await check();
  await assert.rejects(check({ env: { ...env, GITHUB_RUN_ATTEMPT: '2' } }), /과거 실행/);
  await assert.rejects(check({ env: { ...env, EXPECTED_PWA_DEPLOYMENT: 'other' } }), /운영 버전/);
  await assert.rejects(check({ prepared: { ...prepared, commit: 'c'.repeat(40) } }), /배포 태그/);
  await assert.rejects(check({ prepared: { ...prepared, version: '1.2.2' } }), /배포 태그/);
});

test('학생앱 공급은 최신 main의 최초 수동 실행만 허용하며 업로드 전에 원격 상태를 다시 검사한다', async () => {
  const { options, fetchFixture } = await pwaSourceFixture();
  const env = {
    ...options.env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_TYPE: 'branch', GITHUB_REF: 'refs/heads/main',
    GITHUB_WORKFLOW_REF: `${options.env.GITHUB_REPOSITORY}/.github/workflows/build-student-artifact.yml@refs/heads/main`,
  };
  const check = change => assertStudentSource({ ...options, env, ...change });
  await check();
  await assert.rejects(check({ fetchImpl: fetchFixture({ head: 'b'.repeat(40) }) }), /최신 커밋/);
  await assert.rejects(check({ git: () => 'b'.repeat(40) }), /체크아웃/);
  for (const patch of [{ GITHUB_EVENT_NAME: 'push' }, { GITHUB_RUN_ATTEMPT: '2' }, { GITHUB_REF_TYPE: 'tag' },
    { GITHUB_REF: 'refs/heads/test', GITHUB_WORKFLOW_REF: env.GITHUB_WORKFLOW_REF.replace('/main', '/test') }]) {
    await assert.rejects(check({ env: { ...env, ...patch } }));
  }
});

test('이전 경로는 업로드가 없고 새 워크플로의 승인은 보관·배포 직전에 반복된다', async () => {
  const workflow = file => readFile(new URL('../.github/workflows/' + file + '.yml', import.meta.url), 'utf8');
  const retired = await workflow('deploy-pwa');
  assert.doesNotMatch(retired, /secrets\.|pages deploy|push:|environment:|uses:/);
  assert.match(retired, /exit 1/);
  const release = await workflow('deploy-pwa-protected');
  assert.match(release, /release-pwa-source\.mjs baseline[\s\S]+pages-release\.mjs prepare pwa[\s\S]+release-pwa-source\.mjs publish[\s\S]+pages deploy pwa\/dist --project-name=tiantian-chinese /);
  assert.equal(release.match(/pages deploy /g)?.length, 1);
  assert.match(release, /EXPECTED_PWA_DEPLOYMENT: .*steps\.baseline\.outputs\.deployment/);
  const student = await workflow('build-student-artifact');
  assert.match(student, /release-pwa-source\.mjs student[\s\S]+student-release-artifact\.mjs pwa[\s\S]+release-pwa-source\.mjs student[\s\S]+upload-artifact@/);
  assert.doesNotMatch(student, /pages deploy|CLOUDFLARE_API_TOKEN/);
});

test('Worker 공유 analytics 소스도 검사 지문에 포함한다', async () => {
  const root = await fixture();
  await put(root, 'pwa/src/analytics/catalog.js', 'export const SERVICES=[];');
  await checkRelease('worker', { root, run: fakeRun(root) });
  await put(root, 'pwa/src/analytics/catalog.js', 'export const SERVICES=[1];');
  await assert.rejects(assertRelease('worker', { root }), /소스가 변경/);
});

test('검사 후 소스 또는 산출물 변경·추가는 배포를 막는다', async () => {
  const root = await fixture();
  await checkRelease('pwa', { root, run: fakeRun(root) });
  await put(root, 'pwa/src/app.js', 'changed');
  await assert.rejects(assertRelease('pwa', { root }), /소스가 변경/);
  await put(root, 'pwa/src/app.js', 'export default 1;');
  await put(root, 'pwa/dist/assets/unverified.js', 'extra');
  await assert.rejects(assertRelease('pwa', { root }), /산출물이 변경/);
});

test('시험 중 다른 작업자가 소스를 수정하면 성공 manifest를 만들지 않는다', async () => {
  const root = await fixture(); const base = fakeRun(root);
  await assert.rejects(checkRelease('pwa', { root, run: async (kind, args, cwd) => {
    const result = await base(kind, args, cwd);
    if (kind === 'npm' && args[0] === 'test') await put(root, 'pwa/src/app.js', 'mid-run change');
    return result;
  } }), /검사 중 소스/);
  assert.equal(existsSync(recordPath(root, 'pwa')), false);
});

test('첫 이전자산 보존은 고유 배포 URL에서 코드만 가져오며 HTML을 덮지 않는다', async () => {
  const root = await fixture(); await checkRelease('pwa', { root, run: fakeRun(root) });
  const record = await preparePages('pwa', { root, api: fakeApi(oldDeployment()), fetchImpl: oldFetch });
  assert.equal(record.previous.id, 'previous'); assert.equal(record.assetRetention.bootstrap, true);
  assert.equal(record.files['/assets/old.js'], sha256('old code'));
  assert.match(await readFile(path.join(root, 'pwa/dist/index.html'), 'utf8'), /new.js/);
  await assertPages('pwa', { root, api: fakeApi(oldDeployment()) });
  await assert.rejects(assertPages('pwa', { root, api: fakeApi({ ...oldDeployment(), id: 'concurrent' }) }), /운영 배포가 바뀌/);
});

test('이전자산 수급 실패는 prepared 성공 상태 없이 배포를 막는다', async () => {
  const root = await fixture(); await checkRelease('pwa', { root, run: fakeRun(root) });
  await assert.rejects(preparePages('pwa', { root, api: fakeApi(oldDeployment()), fetchImpl: async () => new Response('missing', { status: 404 }) }), /HTTP 404/);
  await assert.rejects(assertPages('pwa', { root, api: fakeApi(oldDeployment()) }), /이전 자산 보호/);
  const record = JSON.parse(await readFile(recordPath(root, 'pwa'), 'utf8'));
  assert.equal(record.prepareFailed, true); assert.equal(record.preparedAt, undefined);
});

test('Cloudflare 파일 목록이 없거나 비면 이전 자산 보호를 통과하지 않는다', async () => {
  const root = await fixture(); await checkRelease('pwa', { root, run: fakeRun(root) });
  for (const files of [undefined, {}]) await assert.rejects(retainPreviousAssets({ dist: path.join(root, 'pwa/dist'), previous: { ...oldDeployment(), files }, fetchImpl: oldFetch }), /파일 목록이 없습니다/);
});

test('다음 배포는 직전 빌드 자산 1세대만 보존하고 제외 정책을 기록한다', async () => {
  const root = await fixture(); await checkRelease('pwa', { root, run: fakeRun(root) });
  const previous = oldDeployment();
  previous.files['/release-assets.json'] = 'h'; previous.files['/assets/ancient.js'] = 'h'; previous.files['/assets/retired.js'] = 'h';
  const calls = [];
  const result = await retainPreviousAssets({
    dist: path.join(root, 'pwa/dist'), previous, exclusions: [{ prefix: '/assets/retired', reason: '공개 중단' }],
    fetchImpl: async url => {
      const name = new URL(url).pathname; calls.push(name);
      return name === '/release-assets.json'
        ? new Response(JSON.stringify({ schema: 1, builtAssets: { '/assets/old.js': sha256('old code'), '/assets/retired.js': sha256('retired') } }), { headers: { 'Content-Type': 'application/json' } })
        : new Response('old code', { headers: { 'Content-Type': 'application/javascript' } });
    },
  });
  assert.equal(result.bootstrap, false); assert.equal(result.excluded['/assets/retired.js'], '공개 중단');
  assert.deepEqual(calls, ['/release-assets.json', '/assets/old.js']);
  const published = JSON.parse(await readFile(path.join(root, 'pwa/dist/release-assets.json'), 'utf8'));
  assert.deepEqual(Object.keys(published.builtAssets), ['/assets/new.js']);
});

test('이전 같은 이름 자산의 내용 변경·위조 해시·경로 이탈을 거부한다', async () => {
  const root = await fixture(); const dist = path.join(root, 'pwa/dist'); await put(root, 'pwa/dist/assets/old.js', 'changed old code');
  await assert.rejects(retainPreviousAssets({ dist, previous: oldDeployment(), fetchImpl: oldFetch }), /내용이 바뀌/);
  assert.throws(() => safeFile(dist, '/assets/../../secret'), /잘못된/);
  assert.throws(() => checkContent('/assets/missing.js', 'text/html', Buffer.from('<html>fallback')), /JavaScript/);
});

test('인증 경계 smoke는 동의서 포함 GET 6회만 요청하며 401과 403을 구분한다', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(options); assert.equal(options.method, 'GET'); assert.equal(options.body, undefined);
    const blocked = options.headers.Origin === 'https://invalid.example';
    return new Response('{}', { status: blocked ? 403 : 401, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': blocked ? '' : options.headers.Origin } });
  };
  assert.equal((await smokeWorker('https://worker.example', { fetchImpl })).length, 6);
  assert.equal(calls.every(call => !call.headers.Authorization), true);
  await assert.rejects(smokeWorker('https://worker.example', { fetchImpl: async () => new Response('{}', { status: 503 }) }), /응답 불일치/);
});

test('Cloudflare 토큰은 API GET에만 쓰고 응답 본문은 기록하지 않는다', async () => {
  const api = pagesApi({ env: { CLOUDFLARE_ACCOUNT_ID: 'account', CLOUDFLARE_API_TOKEN: 'fixture-only' }, fetchImpl: async (url, options) => {
    assert.equal(new URL(url).hostname, 'api.cloudflare.com'); assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer fixture-only');
    return new Response('{"success":true,"result":{"id":"deployment"}}');
  } });
  assert.deepEqual(await api('pages/projects/fixture'), { id: 'deployment' });
});

test('Pages 배포 완료는 고유주소·운영주소·파일 해시·인증 경계를 모두 확인한다', async () => {
  const root = await fixture(); await checkRelease('pwa', { root, run: fakeRun(root), backendUrl: 'https://worker.example' });
  await preparePages('pwa', { root, api: fakeApi(oldDeployment()), fetchImpl: oldFetch });
  const deployed = { ...oldDeployment(), id: 'new', url: 'https://new.tiantian-chinese.pages.dev', deployment_trigger: { metadata: { commit_hash: 'a'.repeat(40) } } };
  const fetchImpl = async (url, options) => {
    assert.equal(options.method, 'GET'); const u = new URL(url);
    if (u.hostname === 'worker.example') return new Response('{}', { status: options.headers.Origin === 'https://invalid.example' ? 403 : 401, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': options.headers.Origin } });
    const name = ['/', '/personal'].includes(u.pathname) ? '/index.html' : u.pathname;
    const bytes = await readFile(safeFile(path.join(root, 'pwa/dist'), name));
    return new Response(bytes, { headers: { 'Content-Type': name.endsWith('.js') ? 'application/javascript' : name.endsWith('.json') ? 'application/json' : 'text/html' } });
  };
  const record = await finishPages('pwa', { root, api: fakeApi(deployed), fetchImpl, deploymentUrl: deployed.url, workerUrl: 'https://worker.example' });
  assert.ok(record.verifiedAt); assert.equal(Object.keys(record.smoke).length, 2);
  await assert.rejects(finishPages('pwa', { root, api: fakeApi(deployed), fetchImpl: async () => new Response('<html>wrong</html>', { headers: { 'Content-Type': 'text/html' } }), deploymentUrl: deployed.url, workerUrl: 'https://worker.example' }), /다른 진입 스크립트/);
  assert.equal(JSON.parse(await readFile(recordPath(root, 'pwa'), 'utf8')).postdeployFailed, true);
});

test('Worker는 검사한 번들만 업로드하고 버전 tag·직전 버전·실패 상태를 보존한다', async () => {
  const root = await fixture(), calls = []; const base = fakeRun(root, calls); let deployed = false, tag, message;
  const run = async (kind, args, cwd) => {
    if (kind === 'wrangler' && args[0] === 'deploy' && !args.includes('--dry-run')) {
      calls.push({ kind, args }); assert.ok(args.includes('--no-bundle')); assert.ok(args.includes('dist-check/index.js'));
      deployed = true; tag = args[args.indexOf('--tag') + 1]; message = args[args.indexOf('--message') + 1]; return '';
    }
    if (kind === 'wrangler' && args[0] === 'deployments') return JSON.stringify({ id: deployed ? 'new' : 'old', versions: [{ version_id: deployed ? 'v2' : 'v1', percentage: 100 }] });
    if (kind === 'wrangler' && args[0] === 'versions') return JSON.stringify({ id: args[2], annotations: { 'workers/tag': tag, 'workers/message': deployed ? message : 'Source commit: ' + 'a'.repeat(40) } });
    return base(kind, args, cwd);
  };
  await assert.rejects(deployWorker({ root, run, fetchImpl: async () => new Response('{}', { status: 503 }) }), /응답 불일치/);
  const record = JSON.parse(await readFile(recordPath(root, 'worker'), 'utf8'));
  assert.equal(record.previous.versions[0].version_id, 'v1'); assert.equal(record.deployed.versions[0].version_id, 'v2');
  assert.equal(record.postdeployFailed, true); assert.equal(calls.some(call => call.args[0] === 'rollback'), false);
});

const previousWorker = { id: 'old', versions: [{ version_id: 'v1', percentage: 100 }] };
const sourceVersion = (commit = 'a'.repeat(40)) => ({ id: 'v1', annotations: { 'workers/message': 'Source commit: ' + commit } });
function guardedRun(root, calls, { version = sourceVersion(), rejectCommit = false, rejectAncestry = false, dirty = false, race = false } = {}) {
  const base = fakeRun(root, calls); let reads = 0;
  return async (kind, args, cwd, options) => {
    if (kind === 'wrangler' && args[0] === 'versions') return JSON.stringify(version);
    if (kind === 'wrangler' && args[0] === 'deployments') return JSON.stringify({ ...previousWorker, id: race && ++reads > 1 ? 'concurrent' : 'old' });
    if (kind === 'git' && args[0] === 'status' && dirty) return ' M worker/src/index.js';
    if (kind === 'git' && args.includes('--verify') && rejectCommit) throw new Error('commit unavailable');
    if (kind === 'git' && args[0] === 'merge-base' && rejectAncestry) throw new Error('not an ancestor');
    return base(kind, args, cwd, options);
  };
}
const uploadedWorker = calls => calls.some(call => call.kind === 'wrangler' && call.args[0] === 'deploy' && !call.args.includes('--dry-run'));

test('이전 운영 소스가 미등록·축약 메시지·다른 버전이면 Worker 업로드 전에 중단한다', async () => {
  for (const version of [
    { id: 'v1', annotations: {} },
    { id: 'v1', annotations: { 'workers/message': 'Deploy finder abc1234' } },
    { ...sourceVersion(), id: 'unexpected' },
  ]) {
    const root = await fixture(), calls = [];
    await assert.rejects(deployWorker({ root, run: guardedRun(root, calls, { version }) }), /이전 운영 소스|조회 결과/);
    assert.equal(uploadedWorker(calls), false);
    assert.equal(JSON.parse(await readFile(recordPath(root, 'worker'), 'utf8')).predeployFailed, true);
  }
});

test('이전 운영 커밋이 없거나 후보의 조상이 아니면 업로드를 차단한다', async () => {
  for (const options of [{ rejectCommit: true }, { rejectAncestry: true }]) {
    const root = await fixture(), calls = [];
    await assert.rejects(deployWorker({ root, run: guardedRun(root, calls, options) }), /이전 운영 커밋/);
    assert.equal(uploadedWorker(calls), false);
    assert.equal(calls.some(call => call.args[0] === 'rollback'), false);
  }
});

test('Worker 미커밋 코드와 검증 도중 운영 배포 경합은 업로드 전에 차단한다', async () => {
  for (const options of [{ dirty: true }, { race: true }]) {
    const root = await fixture(), calls = [];
    await assert.rejects(deployWorker({ root, run: guardedRun(root, calls, options) }), /깨끗한 체크아웃|운영 배포가 바뀌/);
    assert.equal(uploadedWorker(calls), false);
  }
});

test('legacy 운영 기준은 version ID와 etag에 묶이며 잘못된 기준은 사용할 수 없다', async () => {
  const root = await fixture(), baseline = { schema: 1, versions: { v1: { commit: 'a'.repeat(40), scriptEtag: 'verified-etag', bundleSha256: 'b'.repeat(64) } } };
  await put(root, '02_devtools/worker-release-baselines.json', JSON.stringify(baseline));
  const version = { id: 'v1', annotations: {}, resources: { script: { etag: 'verified-etag' } } };
  const run = guardedRun(root, [], { version });
  const history = await assertWorkerSourceHistory(previousWorker, 'a'.repeat(40), { root, run });
  assert.deepEqual(history, [{ versionId: 'v1', percentage: 100, commit: 'a'.repeat(40), basis: 'reviewed-baseline' }]);
  version.resources.script.etag = 'changed-etag';
  await assert.rejects(assertWorkerSourceHistory(previousWorker, 'a'.repeat(40), { root, run }), /etag/);
  version.resources.script.etag = 'verified-etag'; delete baseline.versions.v1;
  await put(root, '02_devtools/worker-release-baselines.json', JSON.stringify(baseline));
  await assert.rejects(assertWorkerSourceHistory(previousWorker, 'a'.repeat(40), { root, run }), /이전 운영 소스/);
});

test('운영 baseline 변경은 이전 Worker 검사 기록을 무효화한다', async () => {
  const root = await fixture();
  await put(root, '02_devtools/worker-release-baselines.json', '{"schema":1,"versions":{}}');
  await checkRelease('worker', { root, run: fakeRun(root) });
  await put(root, '02_devtools/worker-release-baselines.json', '{"schema":1,"versions":{"changed":{}}}');
  await assert.rejects(assertRelease('worker', { root }), /소스가 변경/);
});

test('분할 배포의 모든 활성 버전 이력을 확인하고 잘못된 비율을 거부한다', async () => {
  const root = await fixture(), commits = [], candidate = 'a'.repeat(40);
  const run = async (kind, args) => {
    if (kind === 'wrangler') return JSON.stringify({ id: args[2], annotations: { 'workers/message': 'Source commit: ' + (args[2] === 'v1' ? candidate : 'b'.repeat(40)) } });
    if (args[0] === 'rev-parse') return args[2].slice(0, 40);
    commits.push(args[2]); if (args[2] !== candidate) throw new Error('missing active ancestor'); return '';
  };
  const split = { id: 'split', versions: [{ version_id: 'v1', percentage: 90 }, { version_id: 'v2', percentage: 10 }] };
  await assert.rejects(assertWorkerSourceHistory(split, candidate, { root, run }), /이전 운영 커밋이 포함/);
  assert.deepEqual(commits, [candidate, 'b'.repeat(40)]);
  await assert.rejects(assertWorkerSourceHistory({ ...split, versions: [{ version_id: 'v1', percentage: 0 }] }, candidate, { root, run }), /트래픽 비율/);
});

test('실제 Git에서 운영 커밋의 정확한 객체와 ancestry를 요구한다', async () => {
  const root = await fixture(), git = (...args) => runCommand('git', args, root, { capture: true });
  git('init', '--quiet'); git('config', 'user.name', 'Release Guard Fixture'); git('config', 'user.email', 'release-guard@example.invalid');
  git('add', '.'); git('commit', '--quiet', '-m', 'production fixture'); const previous = git('rev-parse', 'HEAD');
  await put(root, 'worker/src/index.js', 'export default { next: true };'); git('add', '.'); git('commit', '--quiet', '-m', 'candidate fixture'); const candidate = git('rev-parse', 'HEAD');
  const run = (kind, args, cwd, options) => kind === 'wrangler' ? JSON.stringify(sourceVersion(previous)) : runCommand(kind, args, cwd, options);
  assert.equal((await assertWorkerSourceHistory(previousWorker, candidate, { root, run }))[0].commit, previous);
  const reversed = (kind, args, cwd, options) => kind === 'wrangler' ? JSON.stringify(sourceVersion(candidate)) : runCommand(kind, args, cwd, options);
  await assert.rejects(assertWorkerSourceHistory(previousWorker, previous, { root, run: reversed }), /이전 운영 커밋이 포함/);
  const absent = (kind, args, cwd, options) => kind === 'wrangler' ? JSON.stringify(sourceVersion('0'.repeat(40))) : runCommand(kind, args, cwd, options);
  await assert.rejects(assertWorkerSourceHistory(previousWorker, candidate, { root, run: absent }), /이전 운영 커밋을 찾을 수/);
});

test('PWA 검사 후 전환 마이그레이션만 변경되어도 배포를 막는다', async () => {
  const root = await fixture();
  const migration = 'worker/migrations/0006_panda_transition.sql';
  await put(root, migration, '-- checked transition migration');
  await checkRelease('pwa', { root, run: fakeRun(root) });
  await assertRelease('pwa', { root });
  await put(root, migration, '-- changed transition migration');
  await assert.rejects(assertRelease('pwa', { root }), /소스가 변경/);
});

test('PWA 검사 후 기존 설치 프록시 실행 소스가 바뀌면 배포를 막는다', async () => {
  const root = await fixture();
  await put(root, 'pwa/scripts/legacy-student-proxy.mjs', 'export default { checked: true };');
  await checkRelease('pwa', { root, run: fakeRun(root) });
  await put(root, 'pwa/scripts/legacy-student-proxy.mjs', 'export default { changed: true };');
  await assert.rejects(assertRelease('pwa', { root }), /소스가 변경/);
});

function installedProxyFixture(change) {
  const records = new Map([
    ['/personal/', ['text/html', '<html><head><script type="module" src="/personal/assets/student-fixture.js"></script><link rel="stylesheet" href="/personal/assets/student-fixture.css"><link rel="manifest" href="/personal/manifest.webmanifest"></head></html>']],
    ['/personal/assets/student-fixture.js', ['text/javascript', 'export default 1;']],
    ['/personal/assets/student-fixture.css', ['text/css', 'body{margin:0}']],
    ['/personal/manifest.webmanifest', ['application/manifest+json', JSON.stringify({ display: 'standalone', start_url: '/personal/', scope: '/personal/', icons: [{ src: '/personal/pwa-192x192.png' }] })]],
    ['/personal/pwa-192x192.png', ['image/png', 'fixture-png']],
    ['/personal/sw.js', ['application/javascript', 'define(["./workbox-fixture.js"],function(){precache([{url:"fonts/fixture.woff2",revision:"1"}])});']],
    ['/personal/workbox-fixture.js', ['application/javascript', 'export default {};']],
    ['/personal/fonts/fixture.woff2', ['font/woff2', 'fixture-font']],
  ]);
  const called = [];
  return { called, fetchImpl: async (value, options) => {
    const url = new URL(value); called.push(url.href);
    assert.equal(options.method, 'GET'); assert.equal(options.body, undefined);
    const original = records.get(url.pathname);
    const row = url.origin === 'https://installed.example' ? change?.(url.pathname, original) || original : original;
    return new Response(row?.[1] || 'missing', { status: row ? 200 : 404, headers: { 'Content-Type': row?.[0] || 'text/plain' } });
  } };
}

test('기존 설치 학생 프록시는 정본 entry·CSS·manifest·SW·precache 자산까지 검사한다', async () => {
  const fixture = installedProxyFixture();
  const result = await smokeInstalledStudentProxy('https://installed.example', fixture);
  assert.equal(result.source, 'canonical-student-app');
  assert.equal(result.assets, 7);
  assert.ok(fixture.called.includes('https://installed.example/personal/fonts/fixture.woff2'));
});

test('학생앱 아이콘의 일시적인 404는 다시 확인하고 지속되는 404는 실패 처리한다', async () => {
  const { fetchImpl } = installedProxyFixture();
  const base = 'https://installed.example';
  const icon = base + '/personal/pwa-192x192.png';
  for (const missing of [1, 2]) {
    let iconRequests = 0;
    const verify = smokeInstalledStudentProxy(base, {
      retryDelays: [1],
      fetchImpl: (value, options) => String(value) === icon && ++iconRequests <= missing
        ? Promise.resolve(new Response('missing', { status: 404 }))
        : fetchImpl(value, options),
    });
    if (missing === 1) assert.equal((await verify).status, 200);
    else await assert.rejects(verify, /GET \/personal\/pwa-192x192.png: HTTP 404/);
    assert.equal(iconRequests, 2);
  }
});

test('정본과 다른 설치용 학생 자산·MIME·구 강사 진입은 배포 검증에 실패한다', async () => {
  for (const change of [
    (name, row) => name.endsWith('.css') ? [row[0], 'different-css'] : row,
    (name, row) => name.endsWith('.woff2') ? ['text/html', row[1]] : row,
    (name, row) => name === '/personal/' ? ['text/html', '<html><script src="/assets/teacher.js"></script></html>'] : row,
  ]) await assert.rejects(smokeInstalledStudentProxy('https://installed.example', installedProxyFixture(change)));
});

test('학생 프록시 배포에서도 강사 루트·기존 게임·인증 이관과 정적 자산 검사를 유지한다', async () => {
  const root = await fixture();
  const html = '<html><script src="/assets/teacher.js"></script></html>';
  await put(root, 'pwa/dist/index.html', html);
  await put(root, 'pwa/dist/assets/teacher.js', 'export default 1;');
  await put(root, 'pwa/dist/_worker.js', 'export default {};');
  await put(root, 'pwa/dist/_routes.json', '{}');
  await put(root, 'pwa/dist/release-assets.json', '{}');
  const files = await inventory(path.join(root, 'pwa/dist'));
  const proxy = installedProxyFixture(), visited = [];
  const result = await smokePages('pwa', 'https://installed.example', files, { root, fetchImpl: async (value, options) => {
    const url = new URL(value); visited.push(url.pathname);
    if (['/', '/personal/preview/game/tone', '/student-session-transfer'].includes(url.pathname)) return new Response(html, { headers: { 'Content-Type': 'text/html' } });
    if (url.pathname === '/assets/teacher.js') return new Response('export default 1;', { headers: { 'Content-Type': 'text/javascript' } });
    if (url.pathname === '/release-assets.json') return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
    return proxy.fetchImpl(value, options);
  } });
  assert.deepEqual(result.routes.map(item => item.route), ['/', '/personal', '/personal/preview/game/tone', '/student-session-transfer']);
  assert.ok(visited.includes('/assets/teacher.js'));
  assert.ok(visited.includes('/release-assets.json'));
});

