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
describe('independent student phone auth in actual workerd and D1', () => {
  it('issues a phone-bound session once without creating any website account or link', async () => {
    const output = await build({ stdin: { sourcefile: 'student-phone-runtime-fixture.js', resolveDir: fileURLToPath(new URL('../', import.meta.url)), contents: `
      import { handleSiteStudentAppRoutes } from './lib/siteStudentApp.js';
      export default { async fetch(_request,env) {
        let cookies={},csrf,code;
        const send=async(path,body)=>{
          const response=await handleSiteStudentAppRoutes(new Request('https://tiantianchinese.com/api/site/student-app'+path,{
            method:body?'POST':'GET',headers:{Origin:'https://tiantianchinese.com','CF-Connecting-IP':'198.51.100.217','X-Student-App-Auth':'student-otp',
              Cookie:Object.entries(cookies).map(([key,value])=>key+'='+value).join('; '),...(csrf?{'X-CSRF-Token':csrf}:{}),...(body?{'Content-Type':'application/json'}:{})},
              ...(body?{body:JSON.stringify(body)}:{})}),env,{}, {sendPhoneSms:async(_to,text)=>{code=text.match(/\\[(\\d{6})\\]/)[1];return {ok:true,state:'accepted'};}});
          const set=response.headers.get('Set-Cookie');if(set){const [key,...value]=set.split(';')[0].split('=');cookies[key]=value.join('=');}
          return {status:response.status,data:await response.json()};
        };
        const selected=await send('/context?select=1'); const preauth=await send('/session');csrf=preauth.data.csrfToken;
        const requested=await send('/auth/request-otp',{phone:'01012345678'}); const verified=await send('/auth/verify-otp',{challengeId:requested.data.challengeId,code});
        const context=await send('/context');const replay=await send('/auth/verify-otp',{challengeId:requested.data.challengeId,code});
        const members=await env.GAME_DB.prepare('SELECT COUNT(*) n FROM site_members').first();
        const links=await env.GAME_DB.prepare('SELECT COUNT(*) n FROM site_student_links').first();
        const authenticated=await env.GAME_DB.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions WHERE student_id IS NOT NULL AND revoked_at IS NULL').first();
        return Response.json({statuses:[selected.status,preauth.status,requested.status,verified.status,context.status],allowed:context.data.allowed,
          authKind:context.data.authKind,avatar:context.data.capabilities?.avatar,hasMemberId:'memberId' in context.data,members:members.n,links:links.n,authenticated:authenticated.n,replay:replay.status});
      }};` }, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022' });
    const studentId = '11111111111141118111111111111111';
    const page = { object: 'page', id: studentId, parent: { database_id: SITE_LEDGER_DATABASES.student }, properties: {
      '전화번호': { phone_number: '01012345678' }, '예약 코드': { rich_text: [{ plain_text: 'ABCDEFGH1234' }] }, VIP: { type: 'checkbox', checkbox: true },
    } };
    const options = { modules: true, script: output.outputFiles[0].text, compatibilityDate: '2026-04-27', cf: false,
      d1Databases: { GAME_DB: 'isolated-student-phone-auth' }, bindings: { SITE_SESSION_SECRET: 'synthetic-runtime-student-session-secret-32',
        SITE_PHONE_ENABLED: 'true', SOLAPI_API_KEY: 'synthetic-key', SOLAPI_API_SECRET: 'synthetic-secret', SOLAPI_SENDER: '01000000000', NOTION_TOKEN: 'synthetic-notion' },
      outboundService: async request => {
        const url = new URL(request.url);
        if (url.origin !== 'https://api.notion.com') return new Response('External network forbidden', { status: 599 });
        if (url.pathname === `/v1/databases/${SITE_LEDGER_DATABASES.student}/query`) return Response.json({ results: [page], has_more: false, next_cursor: null });
        if (url.pathname === `/v1/pages/${studentId}`) return Response.json(page);
        return new Response('Unexpected isolated fixture path', { status: 599 });
      } };
    const runtime = new miniflare.Miniflare(miniflare.convertV4MiniflareOptions ? miniflare.convertV4MiniflareOptions(options) : options);
    try {
      const db = await runtime.getD1Database('GAME_DB');
      for (const name of ['0001_game_users.sql','0002_security_state.sql','0007_reviews.sql','0008_site_auth.sql','0009_site_commerce.sql','0010_site_payment_metadata.sql','0025_site_student_members.sql','0026_site_member_identities.sql','0027_student_app_homework_sync.sql','0011_student_app_access.sql','0028_site_phone_auth.sql','0032_site_signup_phone_auth.sql','0037_student_app_guest_auth.sql','0038_site_member_gender.sql']) {
        await db.batch(statements(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8')).map(sql => db.prepare(sql)));
      }
      await db.prepare(`INSERT INTO student_app_access(student_id,allowed,revision,granted_at,granted_by,last_operation_id)
        VALUES(?1,1,1,'fixture','synthetic','fixture')`).bind(studentId).run();
      const response = await runtime.dispatchFetch('http://student-phone-fixture.invalid/'); expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ statuses: [200,200,200,200,200], allowed: true, authKind: 'student-otp', avatar: false, hasMemberId: false,
        members: 0, links: 0, authenticated: 1, replay: 403 });
    } finally { await runtime.dispose(); }
  }, 60000);
});
