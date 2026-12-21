// Recovery is never called by release jobs. Planning is read-only, and action
// requires the exact current deployment ID and immediate previous target ID.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, TARGETS, assertWorkerSourceHistory, runCommand, smokeWorker, sha256, writeJson } from './release-guard.mjs';
import { currentDeployment, pagesApi, getBytes, checkContent } from './pages-release.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const commit = /^[0-9a-f]{40}$/;
const project = 'tiantian-chinese', script = 'tutor-manager-proxy';
const worker = path.join(ROOT, 'worker');
const git = (...args) => runCommand('git', args, ROOT, { capture: true });

export function confirmation(args, plan) {
  assert.match(plan.current, uuid);
  assert.match(plan.target, uuid);
  assert.notEqual(plan.current, plan.target);
  if (!args.length) return false;
  assert.deepEqual(args, ['--restore', plan.current, plan.target, '--compatibility-reviewed'],
    '현재 배포 ID·직전 대상 ID·호환성 검토를 모두 명시해야 복구할 수 있습니다.');
  return true;
}

export function adjacent(deployments, current, type) {
  assert.ok(['pwa','worker'].includes(type));
  const items = deployments.filter(x => type === 'worker' ||
    (x.environment === 'production' && x.latest_stage?.status === 'success'))
    .sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on));
  const [live, previous] = items;
  assert.ok(live && previous && Date.parse(live.created_on) > Date.parse(previous.created_on));
  assert.equal(live.id, current, '최신 배포가 운영본과 달라 과거 버전 전환을 차단합니다.');
  assert.match(live.id, uuid);
  assert.match(previous.id, uuid);
  assert.notEqual(live.id, previous.id);
  if (type === 'pwa') {
    for (const item of [live,previous]) assert.match(item.deployment_trigger?.metadata?.commit_hash || '', commit);
    return { type, current: live.id, target: previous.id, from: live.deployment_trigger.metadata.commit_hash,
      to: previous.deployment_trigger.metadata.commit_hash };
  }
  for (const d of [live, previous]) {
    assert.equal(d.versions.length, 1, '분할 배포 복구는 별도 검토가 필요합니다.');
    assert.equal(d.versions[0].percentage, 100);
    assert.match(d.versions[0].version_id, uuid);
  }
  assert.notEqual(live.versions[0].version_id, previous.versions[0].version_id);
  assert.ok(!items.slice(1).some(x => x.versions.some(v => v.version_id === live.versions[0].version_id)),
    '이미 복구한 Worker에서 연속 전환할 수 없습니다.');
  return { type, current: live.id, currentVersion: live.versions[0].version_id, target: previous.versions[0].version_id };
}

async function discover(type, api) {
  if (type === 'pwa') {
    const current = await currentDeployment(project, api);
    const deployments = await api('pages/projects/' + project + '/deployments?env=production&per_page=10');
    return adjacent(deployments, current.id, type);
  }
  assert.equal(type, 'worker');
  const { deployments } = await api('workers/scripts/' + script + '/deployments');
  const [live, prior] = [...deployments].sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on));
  const plan = adjacent(deployments, live.id, type);
  const [from] = await assertWorkerSourceHistory(live, git('rev-parse', 'HEAD'));
  const [to] = await assertWorkerSourceHistory(prior, from.commit);
  return { ...plan, from: from.commit, to: to.commit };
}

export async function verifyTeacher(deployment, expected, base = deployment.url, read = fetch) {
  assert.equal(deployment.id, expected.target);
  assert.equal(deployment.deployment_trigger.metadata.commit_hash, expected.to);
  assert.equal(deployment.environment, 'production');
  assert.equal(deployment.latest_stage.status, 'success');
  assert.match(deployment.url, /^https:\/\/[a-z0-9-]+\.tiantian-chinese\.pages\.dev$/);
  assert.ok([deployment.url, TARGETS.pwa.url].includes(base));
  const get = async name => {
    const item = await getBytes(new URL(name, base), { fetchImpl: read });
    checkContent(name, item.type, item.bytes);
    return item.bytes;
  };
  const index = (await get('/')).toString();
  const assets = JSON.parse(await get('/release-assets.json')).builtAssets;
  const manifest = JSON.parse(await get('/manifest.webmanifest'));
  assert.equal(manifest.start_url, '/');
  assert.ok((await get('/sw.js')).length > 0);
  const entries = [...index.matchAll(/<script\b[^>]*src=["'](\/assets\/[^"']+\.js)["']/gi)].map(m => m[1]);
  assert.ok(entries.length && entries.every(k => Object.hasOwn(assets, k)), '강사앱 진입 파일 누락');
  const files = Object.entries(assets);
  for (let i = 0; i < files.length; i += 6) {
    await Promise.all(files.slice(i, i + 6).map(async ([name, digest]) => {
      assert.match(name, /^\/(?:assets|_astro|game\/tone\/assets)\/[^\\%?#:\s]+$/);
      assert.ok(!name.split('/').includes('..') && Object.hasOwn(deployment.files, name));
      assert.equal(sha256(await get(name)), digest, '직전 앱 정적 자산 불일치');
    }));
  }
  return files.length;
}

async function restoreTeacher(plan) {
  assert.match(plan.target, uuid);
  const account = encodeURIComponent(process.env.CLOUDFLARE_ACCOUNT_ID);
  const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + account +
    '/pages/projects/' + project + '/deployments/' + plan.target + '/rollback', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(30000),
    headers:{ Authorization:'Bearer ' + process.env.CLOUDFLARE_API_TOKEN },
  });
  assert.ok(response.ok && (await response.json()).success, '전환 결과 미확인. 자동 재시도하지 않습니다.');
}

export async function runRecovery(args, { discoverPlan, preview, switchTo, verify }) {
  const plan = await discoverPlan();
  const execute = confirmation(args, plan);
  await preview(plan);
  if (!execute) return { plan, executed:false };
  assert.deepEqual(await discoverPlan(), plan, '검사 중 운영 배포 변경');
  await switchTo(plan);
  await verify(plan);
  return { plan, executed:true };
}

async function main(type, args) {
  assert.ok(['pwa', 'worker'].includes(type), '강사앱 pwa 또는 공통 worker만 지정할 수 있습니다.');
  const api = pagesApi();
  const result = await runRecovery(args, {
    discoverPlan: () => discover(type, api),
    preview: async plan => {
      git('merge-base', '--is-ancestor', plan.to, plan.from);
      git('merge-base', '--is-ancestor', plan.from, 'HEAD');
      assert.notEqual(plan.to, plan.from);
      if (args.length) {
        assert.equal(git('status','--porcelain'), '', '깨끗한 공식 체크아웃 필요');
        const remote = git('ls-remote','https://github.com/hisyisnis-lgtm/TutorManager_For_Notion.git','refs/heads/main');
        assert.equal(remote.split(/\s/)[0], git('rev-parse','HEAD'));
      }
      if (type === 'worker') {
        assert.equal(git('diff','--name-only', plan.to, plan.from, '--', 'worker/migrations','worker/wrangler.toml'),
          '', '마이그레이션이나 바인딩 변경이 있으면 자동화된 전환을 사용할 수 없습니다.');
        const status = JSON.parse(runCommand('wrangler', ['deployments','status','--json','--name',script], worker, { capture:true }));
        assert.equal(status.id, plan.current, 'Wrangler와 API 대상 불일치');
      } else {
        const prior = await api('pages/projects/' + project + '/deployments/' + plan.target);
        console.log('직전 강사앱 검증 자산', await verifyTeacher(prior, plan));
      }
      console.log('수동 복구 대상', plan);
    },
    switchTo: async plan => {
      await writeJson(path.join(ROOT,'.tmp_qa/release-gate',type,'recovery-' + plan.current + '.json'), plan);
      if (type === 'pwa') return restoreTeacher(plan);
      runCommand('wrangler', ['rollback',plan.target,'--name',script,'--yes','--message','Manually confirmed recovery of ' + plan.current],worker);
    },
    verify: async plan => {
      if (type === 'pwa') {
        const teacher = await currentDeployment(project,api);
        await verifyTeacher(teacher,plan,TARGETS.pwa.url);
      } else {
        const { deployments } = await api('workers/scripts/' + script + '/deployments');
        const [latest] = [...deployments].sort((a,b) => Date.parse(b.created_on)-Date.parse(a.created_on));
        assert.notEqual(latest.id,plan.current);
        assert.equal(latest.versions.length,1);
        assert.equal(latest.versions[0].version_id, plan.target);
        assert.equal(latest.versions[0].percentage,100);
      }
      await smokeWorker(TARGETS.worker.url);
      await writeJson(path.join(ROOT,'.tmp_qa/release-gate',type,'recovery-' + plan.current + '.json'),
        { ...plan, verifiedAt:new Date().toISOString() });
    },
  });
  console.log(result.executed ? '수동 전환 후 운영 검사 통과' : '조회만 완료. 운영 전환 없음');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2], process.argv.slice(3)).catch(error => { console.error(error.message); process.exitCode=1; });
}
