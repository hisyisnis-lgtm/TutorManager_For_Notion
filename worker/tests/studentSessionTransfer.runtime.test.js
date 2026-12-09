import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { build } from 'esbuild';
import * as miniflare from 'miniflare';
import { SITE_LEDGER_DATABASES } from '../lib/siteNotionSync.js';

function statements(sql) {
  const result = []; let pending = '';
  for (const line of sql.split(/\r?\n/)) {
    if (/^\s*--/.test(line) || !line.trim()) continue;
    pending += `${line}\n`;
    if (/^\s*CREATE\s+TRIGGER\b/i.test(pending) ? /\bEND;\s*$/.test(pending) : /;\s*$/.test(line)) { result.push(pending.trim()); pending = ''; }
  }
  expect(pending.trim()).toBe(''); return result;
}
describe('legacy student session transfer in actual workerd and D1', () => {
  it('atomically imports legacy evidence with an expiry cap and revokes it on logout', async () => {
    const output = await build({ stdin: { sourcefile: 'student-transfer-runtime-fixture.js', resolveDir: fileURLToPath(new URL('../', import.meta.url)), contents: `
      import worker from './src/index.js';
      import {signTypedToken,base64url} from './lib/auth.js';
      import {studentCredentialIdentity,studentProofFacts} from './lib/studentSessionTransfer.js';
      export default {async fetch(_request,env,ctx){
        const old='https://tiantian-chinese.pages.dev',origin='https://tiantianchinese.com';let cookies={},csrf;
        const facts=await studentProofFacts(env,'11111111111141118111111111111111','01012345678','ABCDEF123456',1);
        const raw=await signTypedToken(env.JWT_SECRET,'student','personal:ABCDEF123456',3600,{studentIdentity:studentCredentialIdentity(facts)});
        const send=async(path,body,{legacy=false,original=false}={})=>{
          const response=await worker.fetch(new Request((legacy?old:origin)+(legacy?'/personal/auth/handoff/authorize':'/api/site/student-app'+path),{
            method:body?'POST':'GET',headers:{Origin:legacy?old:origin,'CF-Connecting-IP':'198.51.100.219',...(legacy?{Authorization:'Bearer '+raw}:{'X-Student-App-Auth':'student-otp',Cookie:Object.entries(cookies).map(([key,value])=>key+'='+value).join('; '),...(csrf?{'X-CSRF-Token':csrf}:{})}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),env,ctx);
          const set=response.headers.getSetCookie?.()||response.headers.getAll?.('Set-Cookie')||[];
          if(!legacy)for(const line of set){const [key,...value]=line.split(';')[0].split('=');cookies[key]=value.join('=');}
          return {status:response.status,data:await response.json(),secure:set.some(line=>line.includes('HttpOnly')&&line.includes('Secure'))};
        };
        await send('/context?select=1');csrf=(await send('/session')).data.csrfToken;
        const verifier=base64url(crypto.getRandomValues(new Uint8Array(32))),challenge=base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
        const started=await send('/auth/handoff/start',{challenge,returnPath:'/personal/consent'});
        const authorized=await send('',{requestId:started.data.requestId},{legacy:true});
        const completed=await send('/auth/handoff/complete',{requestId:started.data.requestId,ticket:authorized.data.ticket,verifier});
        const context=await send('/context');const session=await env.GAME_DB.prepare('SELECT auth_source,expires_at,legacy_proof_hash FROM student_app_guest_sessions WHERE student_id IS NOT NULL').first();
        const proof=await env.GAME_DB.prepare('SELECT legacy_expires_at FROM student_legacy_proofs WHERE proof_hash=?1').bind(session?.legacy_proof_hash||'missing').first();
        csrf=(await send('/session')).data.csrfToken;const logout=await send('/logout',{});
        cookies={};csrf='';await send('/context?select=1');csrf=(await send('/session')).data.csrfToken;
        const again=await send('/auth/handoff/start',{challenge,returnPath:'/personal/'});const rejected=await send('',{requestId:again.data.requestId},{legacy:true});
        const members=await env.GAME_DB.prepare('SELECT COUNT(*) n FROM site_members').first(),links=await env.GAME_DB.prepare('SELECT COUNT(*) n FROM site_student_links').first();
        return Response.json({statuses:[started.status,authorized.status,completed.status,context.status,logout.status,rejected.status],allowed:context.data.allowed,
          secure:completed.secure,source:session?.auth_source,capped:session?.expires_at<=proof?.legacy_expires_at,members:members.n,links:links.n,
          foreignKeys:(await env.GAME_DB.prepare('PRAGMA foreign_key_check').all()).results});
      }};` }, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022' });
    const studentId = '11111111111141118111111111111111';
    const page = { object: 'page', id: studentId, parent: { database_id: SITE_LEDGER_DATABASES.student }, properties: {
      '전화번호': { phone_number: '01012345678' }, '예약 코드': { rich_text: [{ plain_text: 'ABCDEF123456' }] }, VIP: { type: 'checkbox', checkbox: true },
    } };
    const options = { modules: true, script: output.outputFiles[0].text, compatibilityDate: '2026-04-27', cf: false,
      log: new miniflare.Log(miniflare.LogLevel.NONE), d1Databases: { GAME_DB: 'isolated-student-session-transfer' }, bindings: {
        SITE_SESSION_SECRET: 'synthetic-runtime-student-transfer-site-32', JWT_SECRET: 'synthetic-runtime-student-transfer-jwt-32', NOTION_TOKEN: 'synthetic-notion',
      }, outboundService: async request => {
        const url = new URL(request.url);
        if (url.origin !== 'https://api.notion.com') return new Response('External network forbidden', { status: 599 });
        if (url.pathname === `/v1/databases/${SITE_LEDGER_DATABASES.student}/query`) return Response.json({ results: [page], has_more: false, next_cursor: null });
        if (url.pathname === `/v1/pages/${studentId}`) return Response.json(page);
        return new Response('Unexpected isolated path', { status: 599 });
      } };
    const runtime = new miniflare.Miniflare(miniflare.convertV4MiniflareOptions ? miniflare.convertV4MiniflareOptions(options) : options);
    try {
      const db = await runtime.getD1Database('GAME_DB');
      for (const name of ['0001_game_users.sql','0002_security_state.sql','0007_reviews.sql','0008_site_auth.sql','0009_site_commerce.sql','0010_site_payment_metadata.sql','0011_student_app_access.sql',
        '0025_site_student_members.sql','0026_site_member_identities.sql','0027_student_app_homework_sync.sql','0028_site_phone_auth.sql','0032_site_signup_phone_auth.sql',
        '0037_student_app_guest_auth.sql','0038_site_member_gender.sql','0041_student_session_transfer.sql','0045_student_legacy_proof_identity.sql']) {
        await db.batch(statements(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8')).map(sql => db.prepare(sql)));
      }
      await db.prepare(`INSERT INTO student_app_access(student_id,allowed,revision,granted_at,granted_by,last_operation_id)
        VALUES(?1,1,1,'fixture','synthetic','fixture')`).bind(studentId).run();
      const response = await runtime.dispatchFetch('http://student-transfer-runtime.invalid/'); expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ statuses: [200,200,200,200,200,401], allowed: true, secure: true, source: 'legacy-session', capped: true, members: 0, links: 0, foreignKeys: [] });
    } finally { await runtime.dispose(); }
  }, 60000);
});
