import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseVersion } from './release-guard.mjs';

export async function assertPwaReleaseSource({
  env = process.env,
  root = process.cwd(),
  git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim(),
  fetchImpl = fetch,
} = {}) {
  assert.ok(env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF_TYPE === 'tag', '보호된 새 태그의 push만 운영에 배포할 수 있습니다.');
  const version = releaseVersion(env.GITHUB_REF_NAME);
  const ref = `refs/tags/${env.GITHUB_REF_NAME}`;
  assert.ok(env.GITHUB_REF === ref && env.GITHUB_REF_PROTECTED === 'true', '보호된 태그 참조가 필요합니다.');

  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
  assert.ok(event.ref === ref && event.created === true && event.deleted === false, '이벤트가 새 릴리스 태그를 생성해야 합니다.');

  const sha = env.GITHUB_SHA;
  assert.match(sha || '', /^[a-f0-9]{40}$/, '검증할 배포 커밋 SHA가 없습니다.');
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

  const repo = env.GITHUB_REPOSITORY;
  assert.match(repo || '', /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, '배포 저장소가 필요합니다.');
  assert.ok(env.GITHUB_TOKEN, 'GitHub Actions 읽기 권한이 필요합니다.');
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${env.GITHUB_TOKEN}` };
  const base = `https://api.github.com/repos/${repo}`;
  const get = async (resource, label) => {
    const response = await fetchImpl(`${base}/${resource}`, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
    assert.ok(response.ok, `${label} 조회에 실패했습니다. HTTP ${response.status}`);
    return response.json();
  };
  const filters = new URLSearchParams({ branch: 'main', event: 'push', head_sha: sha, per_page: '5' });
  const [rules, runs] = await Promise.all([
    get('rules/branches/main', 'main 보호 규칙'),
    get(`actions/workflows/ci-pwa-build.yml/runs?${filters}`, 'PWA main CI'),
  ]);
  const mainRules = new Set(rules.map(rule => rule.type));
  assert.ok(mainRules.has('deletion') && mainRules.has('non_fast_forward'), 'main 삭제 및 강제 푸시 보호가 활성화되어야 합니다.');
  const ci = runs.workflow_runs.find(run => run.head_sha === sha && run.head_branch === 'main' && run.event === 'push');
  assert.ok(ci?.status === 'completed' && ci.conclusion === 'success', '같은 커밋의 main PWA CI가 통과해야 합니다.');

  return { ref, sha, ciRunId: ci.id };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assertPwaReleaseSource().then(result => {
    console.log(`PWA 배포 소스 승인: ${result.ref} / ${result.sha} / main CI ${result.ciRunId}`);
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
