import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import * as miniflare from 'miniflare';
import { fileURLToPath } from 'node:url';

describe('holiday provider transport in real workerd', () => {
  it('uses a supported native Request mode and rejects redirects without external traffic', async () => {
    const output = await build({ stdin: {
      sourcefile: 'calendar-holidays-runtime-fixture.js', resolveDir: fileURLToPath(new URL('../', import.meta.url)),
      contents: `import { fetchHolidayYear } from './lib/calendarHolidays.js';
        export default { async fetch() {
          const originalFetch=globalThis.fetch;
          let redirectStatus=0,calls=0;const modes=[];
          globalThis.fetch=async(raw,init)=>{
            // This native workerd constructor rejects redirect:'error' before
            // any network request. A plain Node mock would miss that defect.
            const request=new Request(raw,init);
            if(request.url!=='https://holidays.hyunbin.page/2026.json')throw new Error('Non-fixture outbound request denied');
            modes.push(request.redirect);calls++;
            if(redirectStatus)return new Response(null,{status:redirectStatus,headers:{Location:'https://untrusted.invalid/redirect'}});
            return Response.json({'2026-01-01':['1월 1일'],'2026-12-25':['기독탄신일']});
          };
          try {
            const holidays=await fetchHolidayYear(2026);
            const rejected=[];
            for(const status of [302,307]){
              redirectStatus=status;
              try{await fetchHolidayYear(2026);rejected.push(false);}catch{rejected.push(true);}
            }
            return Response.json({holidays,rejected,modes,calls});
          } finally{globalThis.fetch=originalFetch;}
        }};`,
    }, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022' });
    const options = { cf: false, modules: true, script: output.outputFiles[0].text, compatibilityDate: '2026-04-27' };
    const runtime = new miniflare.Miniflare(miniflare.convertV4MiniflareOptions ? miniflare.convertV4MiniflareOptions(options) : options);
    try {
      const response = await runtime.dispatchFetch('http://holiday-runtime.fixture.invalid/');
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        holidays: { '2026-01-01': '1월 1일', '2026-12-25': '기독탄신일' },
        rejected: [true, true], modes: ['manual', 'manual', 'manual'], calls: 3,
      });
    } finally { await runtime.dispose(); }
  }, 30_000);
});
