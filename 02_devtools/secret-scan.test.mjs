import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { forbiddenSecretPath, formatFindings, scanRepository, scanText } from './secret-scan.mjs';

const roots = [];
const scanner = fileURLToPath(new URL('./secret-scan.mjs', import.meta.url));
const credential = () => ['sec', 'ret_', 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78St90Uv12'].join('');
function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, '격리 테스트 저장소 Git 명령 실패');
  return result.stdout;
}
async function repository() {
  const root = await mkdtemp(path.join(tmpdir(), 'tutor-secret-scan-')); roots.push(root);
  git(root, ['init', '--quiet']);
  git(root, ['config', 'user.name', 'Secret Scanner Test']);
  git(root, ['config', 'user.email', 'scanner@example.invalid']);
  return root;
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    assert.equal(path.dirname(root), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('tutor-secret-scan-'));
    await rm(root, { recursive: true, force: true });
  }
});

test('Notion 토큰과 서비스계정 개인키를 예시/테스트 파일에서도 탐지한다', () => {
  const token = credential();
  const findings = scanText('fixture.test.js', `// example\nconst TOKEN = '${token}';\n`);
  assert.deepEqual(findings, [{ file: 'fixture.test.js', line: 2, rule: 'notion-token' }]);
  const keyHeader = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
  const account = JSON.stringify({ type: 'service_account', private_key: `${keyHeader}\\n${'x'.repeat(40)}` });
  assert.ok(scanText('account.json', account).some(finding => finding.rule === 'service-account-key'));
});

test('제공자 비밀키 형식과 긴 설정 비밀값을 차단하며 공개 client key는 허용한다', () => {
  const values = [
    ['gh', 'p_', 'Ab1'.repeat(12)].join(''), ['sk-', 'proj-', 'Ab1'.repeat(20)].join(''),
    ['live_', 'sk_', 'Ab1'.repeat(10)].join(''), ['AIza', 'Ab1'.repeat(11), 'AB'].join(''),
  ];
  for (const value of values) assert.ok(scanText('settings.js', `const key = '${value}'`).length > 0);
  assert.ok(scanText('settings.js', `const JWT_SECRET = '${'aB9'.repeat(15)}'`).some(finding => finding.rule === 'hardcoded-secret'));
  assert.equal(scanText('settings.js', `const clientKey = '${['test_', 'ck_', 'Ab1'.repeat(10)].join('')}'`).length, 0);
});

test('환경변수 참조·명시적 예시·짧은 fixture 값에는 오탐하지 않는다', () => {
  const content = [
    'const token = process.env.NOTION_TOKEN;', 'NOTION_TOKEN: $' + '{{ secrets.NOTION_TOKEN }}',
    "const JWT_SECRET = 'fixture-only-secret-marker';", 'SITE_GOOGLE_CLIENT_SECRET=',
    'VITE_WORKER_URL=https://example.invalid', 'VITE_PANDA_SERVER_PERSISTENCE=true',
  ].join('\n');
  assert.deepEqual(scanText('config.js', content), []);
  assert.deepEqual(scanText('README.md', 'NOTION_TOKEN=ntn_...'), []);
  assert.deepEqual(scanText('worker/tests/auth.test.js', "const JWT_SECRET = 'readable-secret-label-for-isolated-tests';"), []);
  assert.deepEqual(scanText('worker/tests/auth.test.js', "const JWT_SECRET = 'readable-secret-label-at-least-32-bytes';"), []);
  assert.ok(scanText('worker/src/auth.js', "const JWT_SECRET = 'readable-secret-label-for-production';").some(finding => finding.rule === 'hardcoded-secret'));
  assert.ok(scanText('worker/tests/auth.test.js', `const JWT_SECRET = '${'aB9'.repeat(15)}'`).some(finding => finding.rule === 'hardcoded-secret'));
});

test('민감 파일명은 값과 무관하게 차단하고 example 설정만 허용한다', () => {
  for (const name of ['worker/.dev.vars', '.env', 'pwa/.env.local', '.env.production', 'account.pem', 'signing.key', 'identity.p12', 'service-account-prod.json', 'credentials.json']) {
    assert.equal(forbiddenSecretPath(name), true, name);
  }
  for (const name of ['pwa/.env.example', '.env.production.example', 'worker/.dev.vars.example', 'schema.json']) assert.equal(forbiddenSecretPath(name), false, name);
  assert.equal(scanText('.env.example', `NOTION_TOKEN=${credential()}`)[0].rule, 'notion-token');
  assert.ok(scanText('config.env.example', 'NEXT_PUBLIC_PRIVATE_KEY=\n').some(finding => finding.rule === 'unapproved-public-env'));
  assert.ok(scanText('ci.yml', '      VITE_UNREVIEWED: value').some(finding => finding.rule === 'unapproved-public-env'));
});

test('기본 검사는 현재 추적 파일을 검사하고 Git 과거 이력만의 노출로 실패하지 않는다', async () => {
  const root = await repository();
  await writeFile(path.join(root, 'app.js'), `const TOKEN = '${credential()}';\n`);
  git(root, ['add', 'app.js']); git(root, ['commit', '--quiet', '-m', 'isolated historical leak']);
  await writeFile(path.join(root, 'app.js'), 'const TOKEN = process.env.NOTION_TOKEN;\n');
  git(root, ['add', 'app.js']); git(root, ['commit', '--quiet', '-m', 'remove isolated token']);
  assert.deepEqual((await scanRepository({ root })).findings, []);
  await writeFile(path.join(root, 'app.js'), `const TOKEN = '${credential()}';\n`);
  const result = await scanRepository({ root });
  assert.ok(result.findings.some(finding => finding.source === 'worktree'));
});

test('staged 추가는 작업 트리에서 지워도 인덱스 원문을 검사해 탐지한다', async () => {
  const root = await repository();
  await writeFile(path.join(root, 'new.js'), `const TOKEN = '${credential()}';\n`);
  git(root, ['add', 'new.js']);
  await writeFile(path.join(root, 'new.js'), '// clean working copy\n');
  for (const stagedOnly of [false, true]) {
    const result = await scanRepository({ root, stagedOnly });
    assert.deepEqual(result.findings.map(({ source, rule }) => ({ source, rule })), [{ source: 'index', rule: 'notion-token' }]);
  }
});

test('Windows UTF-16 소스도 개인키를 탐지하고 빈 민감 파일도 차단한다', async () => {
  const root = await repository();
  const text = `const TOKEN = '${credential()}';\n`;
  await writeFile(path.join(root, 'windows.ps1'), Buffer.concat([Buffer.from([255, 254]), Buffer.from(text, 'utf16le')]));
  await writeFile(path.join(root, '.env.production'), '');
  git(root, ['add', '--force', 'windows.ps1', '.env.production']);
  const findings = (await scanRepository({ root, stagedOnly: true })).findings;
  assert.ok(findings.some(finding => finding.file === 'windows.ps1' && finding.rule === 'notion-token'));
  assert.ok(findings.some(finding => finding.file === '.env.production' && finding.rule === 'sensitive-file'));
});

test('검사기와 회귀 테스트 자체에는 실제 제공자 토큰을 저장하지 않는다', async () => {
  for (const name of ['secret-scan.mjs', 'secret-scan.test.mjs']) {
    const source = await readFile(new URL(name, import.meta.url), 'utf8');
    assert.deepEqual(scanText(name, source), []);
  }
});

test('검사 CLI와 보고서는 비밀값·소스 본문 없이 위치와 규칙만 출력한다', async () => {
  const root = await repository(), token = credential();
  await writeFile(path.join(root, 'new.js'), `const TOKEN = '${token}';\n`);
  git(root, ['add', 'new.js']);
  const result = spawnSync(process.execPath, [scanner, '--staged'], { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 1);
  const output = result.stdout + result.stderr;
  assert.ok(output.includes('new.js'));
  assert.ok(output.includes('notion-token/index'));
  assert.equal(output.includes(token), false);
  assert.equal(output.includes('const TOKEN'), false);
  assert.equal(formatFindings([{ file: 'name\n::error::untrusted', line: 1, rule: 'sensitive-file' }]).includes('\n'), false);
  assert.equal((await readFile(path.join(root, 'new.js'), 'utf8')).includes(token), true);
});
