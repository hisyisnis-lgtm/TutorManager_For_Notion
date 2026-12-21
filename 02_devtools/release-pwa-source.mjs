import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseVersion, TARGETS } from './release-guard.mjs';
import { assertPages, currentDeployment, pagesApi } from './pages-release.mjs';
import { STUDENT_REPOSITORY as REPOSITORY, STUDENT_WORKFLOW } from './student-release-artifact.mjs';

const PWA_WORKFLOW = '.github/workflows/deploy-pwa-protected.yml';
const gitAt = root => args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

function assertInvocation(env, workflow) {
  assert.equal(env.GITHUB_REPOSITORY, REPOSITORY, '공식 앱 저장소에서만 실행할 수 있습니다.');
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1', '과거 실행을 다시 사용할 수 없습니다. 최신 main에서 새로 시작하세요.');
  assert.equal(env.GITHUB_WORKFLOW_REF, `${REPOSITORY}/${workflow}@${env.GITHUB_REF}`, '배포 워크플로 출처 불일치');
  assert.match(env.GITHUB_SHA || '', /^[a-f0-9]{40}$/, '검증할 배포 커밋 SHA가 없습니다.');
  assert.equal(env.GITHUB_WORKFLOW_SHA, env.GITHUB_SHA, '워크플로와 대상 커밋 불일치');
}

function githubReader(env, fetchImpl) {
  assert.ok(env.GITHUB_TOKEN, 'GitHub Actions 읽기 권한이 필요합니다.');
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${env.GITHUB_TOKEN}` };
  return async (resource, label) => {
    const response = await fetchImpl(`https://api.github.com/repos/${REPOSITORY}/${resource}`, {
      headers, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    assert.ok(response.ok, `${label} 조회에 실패했습니다. HTTP ${response.status}`);
    return response.json();
  };
}

async function assertMainHead(get, sha) {
  // origin/main is fixed at checkout and cannot detect a newer push during the build.
  const head = await get('git/ref/heads/main', '최신 main');
  assert.ok(head.ref === 'refs/heads/main' && head.object?.type === 'commit' && head.object.sha === sha,
    '현재 원격 main의 최신 커밋만 사용할 수 있습니다.');
}

export async function assertStudentSource({ env = process.env, git = gitAt(process.cwd()), fetchImpl = fetch } = {}) {
  assertInvocation(env, STUDENT_WORKFLOW);
  assert.ok(env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REF === 'refs/heads/main'
    && env.GITHUB_REF_TYPE === 'branch', '학생앱 후보는 main에서 수동으로 시작해야 합니다.');
  assert.equal(git(['rev-parse', 'HEAD']), env.GITHUB_SHA, '학생앱 체크아웃이 실행 커밋과 다릅니다.');
  await assertMainHead(githubReader(env, fetchImpl), env.GITHUB_SHA);
}

export async function assertPwaReleaseSource({
  env = process.env,
  root = process.cwd(),
  git = gitAt(root),
  fetchImpl = fetch,
} = {}) {
  assertInvocation(env, PWA_WORKFLOW);
  assert.ok(env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF_TYPE === 'tag', '보호된 새 태그의 push만 운영에 배포할 수 있습니다.');
  const version = releaseVersion(env.GITHUB_REF_NAME);
  const ref = `refs/tags/${env.GITHUB_REF_NAME}`;
  assert.ok(env.GITHUB_REF === ref && env.GITHUB_REF_PROTECTED === 'true', '보호된 태그 참조가 필요합니다.');

  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
  assert.ok(event.ref === ref && event.created === true && event.deleted === false, '이벤트가 새 릴리스 태그를 생성해야 합니다.');

  const sha = env.GITHUB_SHA;
  const checkedOutSha = git(['rev-parse', 'HEAD']);
  const taggedSha = git(['rev-parse', '--verify', `${ref}^{commit}`]);
  assert.ok(checkedOutSha === sha && taggedSha === sha, '태그와 체크아웃의 커밋이 이벤트 SHA와 일치해야 합니다.');
  try {
    git(['merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main']);
  } catch {
    throw new Error('배포 커밋이 origin/main 이력에 포함되어야 합니다.');
  }

  const [manifest, lock] = await Promise.all(['package.json', 'package-lock.json'].map(async file =>
    JSON.parse(await readFile(path.join(root, 'pwa', file), 'utf8'))));
  assert.ok([manifest.version, lock.version, lock.packages?.['']?.version].every(value => value === version),
    '태그·package.json·package-lock.json의 버전이 일치해야 합니다.');

  const get = githubReader(env, fetchImpl);
  const filters = new URLSearchParams({ branch: 'main', event: 'push', head_sha: sha, per_page: '5' });
  const [rules, runs] = await Promise.all([
    get('rules/branches/main', 'main 보호 규칙'),
    get(`actions/workflows/ci-pwa-build.yml/runs?${filters}`, 'PWA main CI'),
  ]);
  const mainRules = new Set(rules.map(rule => rule.type));
  assert.ok(mainRules.has('deletion') && mainRules.has('non_fast_forward'), 'main 삭제 및 강제 푸시 보호가 활성화되어야 합니다.');
  const ci = runs.workflow_runs.find(run => run.head_sha === sha && run.head_branch === 'main' && run.event === 'push');
  assert.ok(ci?.status === 'completed' && ci.conclusion === 'success', '같은 커밋의 main PWA CI가 통과해야 합니다.');
  await assertMainHead(get, sha);

  return { ref, sha, ciRunId: ci.id };
}

export async function assertPwaAdvance({
  previous, prepared, env = process.env, git = gitAt(process.cwd()), fetchImpl = fetch,
}) {
  assertInvocation(env, PWA_WORKFLOW);
  const sha = env.GITHUB_SHA;
  const version = releaseVersion(env.GITHUB_REF_NAME);
  assert.match(previous?.commit || '', /^[a-f0-9]{40}$/, '운영 PWA 커밋을 확인할 수 없습니다.');
  assert.match(previous.id || '', /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, '운영 PWA 배포 ID를 확인할 수 없습니다.');
  if (prepared) {
    assert.ok(prepared.commit === sha && prepared.version === version, '검사한 PWA와 배포 태그가 다릅니다.');
    assert.equal(previous.id, env.EXPECTED_PWA_DEPLOYMENT, '빌드 중 PWA 운영 버전이 바뀌었습니다.');
  }
  assert.notEqual(previous.commit, sha, '이미 운영 중인 PWA 커밋입니다.');
  try {
    git(['merge-base', '--is-ancestor', previous.commit, sha]);
  } catch {
    throw new Error('현재 운영 PWA를 포함한 후속 커밋이어야 합니다.');
  }

  // A blobless checkout may not contain the previous package.json. Read it at
  // the exact commit reported by Pages, never a mutable branch or tag.
  const file = await githubReader(env, fetchImpl)(`contents/pwa/package.json?ref=${previous.commit}`, '운영 PWA 버전');
  assert.ok(file.path === 'pwa/package.json' && file.encoding === 'base64', '운영 PWA 버전 파일 오류');
  const live = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')).version;
  const current = releaseVersion('v' + live).split('.').map(BigInt);
  const next = version.split('.').map(BigInt);
  const firstChange = current.findIndex((value, i) => value !== next[i]);
  assert.ok(firstChange >= 0 && next[firstChange] > current[firstChange], '현재 운영 PWA보다 높은 버전만 배포할 수 있습니다.');
}

async function main(action = 'authorize') {
  if (action === 'student') return assertStudentSource();
  assert.ok(['authorize', 'baseline', 'publish'].includes(action), '잘못된 배포 검사 단계입니다.');
  assertInvocation(process.env, PWA_WORKFLOW);
  if (action === 'baseline') {
    const live = await currentDeployment(TARGETS.pwa.project, pagesApi());
    await assertPwaAdvance({ previous: { id: live.id, commit: live.deployment_trigger?.metadata?.commit_hash } });
    await appendFile(process.env.GITHUB_OUTPUT, `deployment=${live.id}\n`);
    return;
  }
  if (action === 'publish') {
    // assertPages checks that the prepared file set and live deployment are unchanged.
    const prepared = await assertPages('pwa');
    await assertPwaAdvance({ previous: prepared.previous, prepared });
  }
  const result = await assertPwaReleaseSource();
  console.log(`PWA 배포 소스 승인: ${result.ref} / ${result.sha} / main CI ${result.ciRunId}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
