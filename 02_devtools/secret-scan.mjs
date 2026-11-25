#!/usr/bin/env node
// Current source/index only: historical leaks require revocation separately.
// Never include matched source, credentials, or child-process output in diagnostics.
import { spawnSync } from 'node:child_process';
import { lstat, readFile, readlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const binaryExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.mp3', '.wav', '.ogg', '.m4a', '.mp4', '.webm', '.woff', '.woff2', '.ttf', '.otf', '.pdf', '.zip', '.gz', '.7z', '.exe', '.dll', '.db']);
const publicEnvironment = new Set(['VITE_WORKER_URL', 'VITE_PANDA_SERVER_PERSISTENCE', 'PUBLIC_REVIEWS_API_BASE']);
const rules = [
  ['notion-token', /\b(?:ntn|secret)_[A-Za-z0-9]{32,}\b/g],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})\b/g],
  ['ai-api-key', /\bsk-(?:proj-|svcacct-|ant-)?[A-Za-z0-9_-]{32,}\b/g],
  ['payment-secret', /\b(?:(?:test|live)_(?:sk|gsk)_[A-Za-z0-9]{16,}|sk_(?:test|live)_[A-Za-z0-9]{16,})\b/g],
  ['google-api-key', /\bAIza[A-Za-z0-9_-]{35}\b/g],
  ['aws-access-key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['private-key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/g],
];
const placeholder = value => /^(?:example|placeholder|your[-_]|replace[-_]|fixture[-_]|local[-_]|test[-_]|dummy[-_]|mock[-_])/i.test(value)
  || /EXAMPLE$/.test(value) || /^(.)\1+$/.test(value);
const fixtureFile = file => /(?:^|\/)(?:tests?|helpers|fixtures?|site-shop-local)\/|\.test\.[cm]?[jt]sx?$|(?:^|\/)site-synthetic-restore-rehearsal\.mjs$/.test(file.replace(/\\/g, '/'));
const readableFixture = (file, value) => fixtureFile(file) && /^[A-Z]?[a-z][a-z0-9]{0,19}(?:-[a-z0-9]{1,20})+$/.test(value);
const secretAssignment = /\b(?:[A-Z][A-Z0-9_]*_)?(?:API_SECRET|CLIENT_SECRET|PRIVATE_KEY|JWT_SECRET|SESSION_SECRET|AUTH_PASSWORD|NOTION_TOKEN|OPENAI_API_KEY|ANTHROPIC_API_KEY|SOLAPI_API_KEY|SOLAPI_API_SECRET|CLOUDFLARE_API_TOKEN|GITHUB_PAT|NTFY_TOKEN)\b["']?\s*[:=]\s*["']([^"'\r\n]{20,})["']/g;
const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;

export function forbiddenSecretPath(file) {
  const name = path.posix.basename(file.replace(/\\/g, '/'));
  if (/^(?:\.env(?:\..*)?|\.dev\.vars(?:\..*)?)$/.test(name)) return !/\.example$/.test(name);
  return /\.(?:pem|key|p12|pfx)$/i.test(name) || /^(?:secrets|credentials(?:[._-].*)?|.*service[-_]account.*)\.json$/i.test(name);
}

export function scanText(file, text) {
  const findings = [];
  const add = (rule, offset) => findings.push({ file, line: lineAt(text, offset), rule });
  if (forbiddenSecretPath(file)) add('sensitive-file', 0);
  for (const [name, pattern] of rules) {
    for (const match of text.matchAll(pattern)) {
      // Provider-shaped values stay blocked in examples/tests too. AWS publishes
      // an explicitly named EXAMPLE identifier that cannot identify a real key.
      if (name === 'aws-access-key' && match[0].endsWith('EXAMPLE')) continue;
      add(name, match.index);
    }
  }
  for (const match of text.matchAll(secretAssignment)) {
    const value = match[1];
    // Human-readable fixture labels are not deployed credentials. This exception
    // applies only to generic assignments, never to provider-shaped tokens above.
    if (!placeholder(value) && !readableFixture(file, value) && !/\$\{|\b(?:process\.env|env\.|secrets\.)/.test(value)
      && /^[A-Za-z0-9+/_=.-]+$/.test(value)) add('hardcoded-secret', match.index);
  }
  // Check literal environment configuration, not every identifier in source.
  // New public settings must be reviewed before joining this short allowlist.
  for (const match of text.matchAll(/^\s*(?:export\s+)?((?:VITE_|NEXT_PUBLIC_|PUBLIC_)[A-Z0-9_]+)\s*[:=]/gm)) {
    if (!publicEnvironment.has(match[1])) add('unapproved-public-env', match.index);
  }
  if (/"type"\s*:\s*"service_account"/.test(text) && /"private_key"\s*:\s*"[^"\s]/.test(text)) {
    add('service-account-key', text.indexOf('"private_key"'));
  }
  return findings.filter((finding, index) => findings.findIndex(other => other.file === finding.file && other.line === finding.line && other.rule === finding.rule) === index);
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error('Git 입력을 읽지 못했습니다. 저장소와 인덱스를 확인해주세요.');
  return result.stdout;
}
const names = bytes => bytes.toString('utf8').split('\0').filter(Boolean);
function scanBytes(file, bytes) {
  if (forbiddenSecretPath(file)) return [{ file, line: 1, rule: 'sensitive-file' }];
  if (binaryExtensions.has(path.extname(file).toLowerCase())) return [];
  // Windows PowerShell can save text in UTF-16. A BOM must not make a source
  // credential invisible merely because the encoded text contains NUL bytes.
  if (bytes[0] === 255 && bytes[1] === 254) return scanText(file, bytes.subarray(2).toString('utf16le'));
  if (bytes[0] === 254 && bytes[1] === 255) {
    const content = Buffer.from(bytes.subarray(2));
    if (content.length % 2) throw new Error('UTF-16 입력을 읽지 못했습니다.');
    return scanText(file, content.swap16().toString('utf16le'));
  }
  if (bytes.includes(0)) return [];
  return scanText(file, bytes.toString('utf8'));
}

export async function scanRepository({ root = process.cwd(), stagedOnly = false } = {}) {
  root = git(root, ['rev-parse', '--show-toplevel']).toString('utf8').trim();
  const findings = [];
  let filesScanned = 0;
  if (!stagedOnly) {
    for (const file of new Set(names(git(root, ['ls-files', '--cached', '-z'])))) {
      const target = path.resolve(root, file), relative = path.relative(root, target);
      if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) throw new Error('저장소 밖 경로는 검사할 수 없습니다.');
      let info;
      try { info = await lstat(target); }
      catch (error) { if (error.code === 'ENOENT') continue; throw new Error('추적 파일을 읽지 못했습니다.'); }
      if (!info.isFile() && !info.isSymbolicLink()) continue;
      const bytes = info.isSymbolicLink() ? Buffer.from(await readlink(target)) : await readFile(target);
      filesScanned++;
      findings.push(...scanBytes(file, bytes).map(finding => ({ ...finding, source: 'worktree' })));
    }
  }
  // Read the index, not the worktree: staging a credential then deleting it from
  // the editor must not make the credential pass a pre-commit/CI check.
  for (const file of new Set(names(git(root, ['diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z'])))) {
    const bytes = git(root, ['show', `:${file}`]);
    filesScanned++;
    findings.push(...scanBytes(file, bytes).map(finding => ({ ...finding, source: 'index' })));
  }
  return { filesScanned, findings };
}

export function formatFindings(findings) {
  return findings.map(({ file, line, rule, source }) => `${JSON.stringify(file)}:${line} [${rule}${source ? `/${source}` : ''}]`).join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--staged') || args.length > 1) throw new Error('사용법: node 02_devtools/secret-scan.mjs [--staged]');
  const result = await scanRepository({ stagedOnly: args.includes('--staged') });
  if (result.findings.length) {
    console.error(formatFindings(result.findings));
    console.error(`비밀정보 검사 실패: ${result.findings.length}건. 비밀값은 출력하지 않았습니다. 실제로 노출된 키는 삭제와 별도로 폐기·재발급해주세요.`);
    process.exitCode = 1;
  } else console.log(`비밀정보 검사 통과: ${result.filesScanned}개 입력. Git 과거 이력의 키 폐기 여부는 별도 확인이 필요합니다.`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => { console.error('비밀정보 검사를 완료하지 못했습니다. 저장소·실행 인수·파일 접근을 확인해주세요.'); process.exitCode = 2; });
}
