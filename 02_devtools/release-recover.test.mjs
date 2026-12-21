import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adjacent, confirmation, runRecovery, verifyTeacher } from './release-recover.mjs';
import { checkSteps, checkWorkerHead, sha256 } from './release-guard.mjs';
import { sendWorkflowNtfy } from '../01_automation/ntfy_privacy.mjs';

const current = 'aaaaaaaa-1111-4111-8111-111111111111';
const target = 'bbbbbbbb-2222-4222-8222-222222222222';
const version = 'cccccccc-3333-4333-8333-333333333333';
const first = { id:current,created_on:'2026-12-02T00:00:00Z',environment:'production',latest_stage:{status:'success'},
  deployment_trigger:{metadata:{commit_hash:'c'.repeat(40)}},versions:[{version_id:version,percentage:100}] };
const second = { ...first,id:target,created_on:'2026-12-01T00:00:00Z',
  deployment_trigger:{metadata:{commit_hash:'b'.repeat(40)}},versions:[{version_id:target,percentage:100}] };
const args = ['--restore',current,target,'--compatibility-reviewed'];
test('수동 명령에 현재·직전 ID와 호환성 확인이 모두 있어야 전환할 수 있다', async () => {
  for (const type of ['pwa','worker']) {
    const plan = adjacent([second,first],current,type);
    assert.equal(plan.target,target);
    assert.equal(confirmation([],plan),false);
    assert.equal(confirmation(args,plan),true);
    for (const bad of [args.slice(0,3),['--restore',target,current,args[3]],['--restore',current,version,args[3]],['--yes']]) {
      assert.throws(()=>confirmation(bad,plan));
    }
    assert.throws(()=>adjacent([first,second],target,type));
    const calls=[];
    const io={discoverPlan:async()=>plan,preview:async()=>calls.push('preview'),
      switchTo:async()=>calls.push('switch'),verify:async()=>calls.push('verify')};
    await runRecovery([],io);
    assert.deepEqual(calls,['preview']);
    let reads=0;
    await assert.rejects(runRecovery(args,{...io,discoverPlan:async()=>++reads===1?plan:{...plan,current:version}}));
    await assert.rejects(runRecovery(args,{...io,preview:async()=>{throw Error('failed');}}));
    assert.equal(calls.includes('switch'),false);
    await runRecovery(args,io);
    assert.deepEqual(calls.slice(-3),['preview','switch','verify']);
  }
});

test('분할·연속 Worker 전환과 미리보기·실패 Pages 버전은 복구하지 않는다', () => {
  for (const versions of [[{version_id:version,percentage:90}],[],first.versions]) {
    assert.throws(()=>adjacent([first,{...second,versions}],current,'worker'));
  }
  for (const patch of [{environment:'preview'},{latest_stage:{status:'failure'}}]) {
    assert.throws(()=>adjacent([first,{...second,...patch}],current,'pwa'));
  }
});

test('강사앱 복구 전에는 개별 배포 주소의 진입 파일과 자산 바이트를 검사한다', async () => {
  const plan=adjacent([first,second],current,'pwa');
  const d={...second,url:'https://abc.tiantian-chinese.pages.dev',files:{'/assets/app.js':'hash'}};
  const read=changed=>async (url,{method})=>{
    assert.equal(method,'GET');
    if(url.pathname==='/')return new Response('<html><script src="/assets/app.js"></script></html>',{headers:{'Content-Type':'text/html'}});
    if(url.pathname==='/manifest.webmanifest')return Response.json({start_url:'/'});
    if(url.pathname==='/release-assets.json')return Response.json({builtAssets:{'/assets/app.js':sha256('ok')}});
    return new Response(changed?'wrong':'ok',{headers:{'Content-Type':'application/javascript'}});
  };
  assert.equal(await verifyTeacher(d,plan,d.url,read(false)),1);
  await assert.rejects(verifyTeacher(d,plan,d.url,read(true)));
  await assert.rejects(verifyTeacher(d,plan,'https://example.com',read(false)));
});

test('공식 Worker는 배포 직전 최신 main·동일 CI·알림 상태가 모두 필수다', () => {
  const sha='a'.repeat(40);
  const check=(patch={})=>checkWorkerHead(sha,([,path])=>JSON.stringify(path.endsWith('alert-release.yml')?
    {state:patch.alert||'active'}:path.endsWith('main')?{object:{sha:patch.head||sha}}:
    {workflow_runs:[{head_sha:sha,head_branch:'main',event:'push',conclusion:'success',...patch}]}));
  check();
  for(const wrong of [{alert:'disabled_manually'},{head:'b'.repeat(40)},{head_sha:'other'},{event:'pull_request'},{conclusion:'failure'}]) assert.throws(()=>check(wrong));
  const checks=checkSteps('worker').map(([,args])=>args.join(' '));
  assert.ok(checks.includes('--check worker/tests/worker-preview.test.js')&&checks.includes('test'));
});

test('양쪽 앱은 업로드 전에 Worker와 실제 빌드 Chrome 검사를 거치며 자동 전환은 없다', () => {
  const workflow=name=>readFileSync(new URL('../.github/workflows/'+name+'.yml',import.meta.url),'utf8');
  const student=workflow('build-student-artifact'), teacher=workflow('deploy-pwa-protected');
  assert.match(student,/worker-preview\.test\.js[\s\S]*build:student[\s\S]*app-preview\.mjs student[\s\S]*student-release-artifact\.mjs pwa[\s\S]*upload-artifact@/);
  assert.match(teacher,/worker-preview\.test\.js[\s\S]*prepare pwa[\s\S]*app-preview\.mjs pwa[\s\S]*release-pwa-source\.mjs publish[\s\S]*pages deploy/);
  const alert=workflow('alert-release');
  assert.match(alert,/workflow_run:[\s\S]+worker-release-failed[\s\S]+student-release-failed[\s\S]+teacher-release-failed/);
  assert.doesNotMatch(student+teacher+alert,/release-recover\.mjs|wrangler rollback/);
});

test('배포 실패 긴급 알림은 가상 채널에서 고정 문구만 발송한다',async()=>{
  for(const kind of ['teacher','student','worker']){
    const sent=[];
    const result=await sendWorkflowNtfy('NTFY_TOPIC_CRITICAL',kind+'-release-failed',{
      env:{NTFY_TOPIC_CRITICAL:'test',NTFY_TOKEN:'local-test',ERROR:'private-fixture'},
      fetchImpl:async(_,options)=>{sent.push(JSON.parse(options.body));return new Response('');},
    });
    assert.equal(result.ok,true);
    assert.equal(sent.length,1);
    assert.equal(sent[0].priority,5);
    assert.doesNotMatch(JSON.stringify(sent[0]),/private-fixture|local-test/);
  }
});
