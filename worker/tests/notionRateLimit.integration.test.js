import { teacherSession } from './helpers/teacherSessionFixture.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { signTypedToken } from '../lib/auth.js';

const SECRET='synthetic-rate-limit-validation',PAGE='11111111-1111-4111-8111-111111111111';
const OTHER='22222222-2222-4222-8222-222222222222',DB='314838fa-f2a6-8154-935b-edd3d2fbea83',ORIGIN='http://localhost:5173';
let token,upstream,alerts,background,cache;
const env={JWT_SECRET:SECRET,NOTION_TOKEN:'synthetic-only',NTFY_TOPIC_WARN:'qa-warn',NTFY_TOPIC_CRITICAL:'qa-critical',NTFY_TOKEN:'synthetic-ntfy'};
const ctx={waitUntil(promise){background.push(promise);}};
const request=(path=`/v1/pages/${PAGE}`,method='GET')=>worker.fetch(new Request('https://fixture.invalid'+path,{
  method,headers:{Origin:ORIGIN,Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
  ...(method==='POST'?{body:JSON.stringify({page_size:100})}:{}),
}),env,ctx);
const settle=async()=>{await Promise.all(background.splice(0));};
beforeEach(async()=>{
  token=await teacherSession(env, 1200);alerts=[];background=[];cache=new Map();
  vi.stubGlobal('caches',{default:{
    match:vi.fn(async request=>{const entry=cache.get(request.url);return entry&&Date.now()-entry.savedAt<entry.ttl*1000?entry.response.clone():undefined;}),
    put:vi.fn(async(request,response)=>{cache.set(request.url,{response:response.clone(),savedAt:Date.now(),ttl:Number(response.headers.get('Cache-Control').match(/max-age=(\d+)/)?.[1]||0)});}),
  }});
  upstream=vi.fn(async()=>Response.json({object:'error',status:429,code:'rate_limited',message:'private synthetic upstream detail',
    additional_data:{retry_after:'30',rate_limit_reason:'public_api_request_rate_limit'}},{status:429,headers:{'Retry-After':'30'}}));
  vi.stubGlobal('fetch',vi.fn(async(input,options={})=>{
    const url=new URL(input);
    if(url.origin==='https://api.notion.com')return upstream(input,options);
    if(url.origin==='https://ntfy.sh'){alerts.push(JSON.parse(options.body));return Response.json({id:'captured-synthetic-only'});}
    throw new Error('All other network is denied by rate-limit fixture');
  }));
});
afterEach(async()=>{await settle();vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();});

describe('Worker Notion rate-limit responses',()=>{
  it('returns authenticated page throttling as429 with CORS-visible delay instead of500/critical',async()=>{
    const response=await request();await settle();
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('30');expect(response.headers.get('Access-Control-Expose-Headers')).toBe('Retry-After');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect((await response.json()).error).not.toContain('private');expect(upstream).toHaveBeenCalledTimes(1);
    expect(alerts).toHaveLength(1);expect(alerts[0]).toMatchObject({topic:'qa-warn',priority:3});
    expect(alerts.some(alert=>alert.priority===5)).toBe(false);
  });
  it('deduplicates retryable warnings across page paths for ten minutes',async()=>{
    vi.useFakeTimers();
    expect((await request()).status).toBe(429);await settle();
    expect((await request(`/v1/pages/${OTHER}`)).status).toBe(429);await settle();
    expect(alerts).toHaveLength(1);
    expect([...cache.values()][0].ttl).toBe(600);
    await vi.advanceTimersByTimeAsync(599999);
    expect((await request()).status).toBe(429);await settle();expect(alerts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await request()).status).toBe(429);await settle();expect(alerts).toHaveLength(2);
    expect(alerts.every(alert=>alert.priority===3)).toBe(true);
  });
  it('does not truncate a raw query thirty-second limit into an early retry',async()=>{
    vi.useFakeTimers();let response;
    const pending=request(`/v1/databases/${DB}/query`,'POST').then(value=>{response=value;});
    await vi.waitFor(()=>expect(response).toBeDefined(),{timeout:200});await pending;
    expect(upstream).toHaveBeenCalledTimes(1);expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('30');expect(response.headers.get('Access-Control-Expose-Headers')).toBe('Retry-After');
    await vi.advanceTimersByTimeAsync(30000);expect(upstream).toHaveBeenCalledTimes(1);
    expect(alerts).toHaveLength(0);await response.body.cancel();
  });
  it.each([
    {label:'body-only forty-five-second fallback',header:undefined,seconds:'45',reason:'public_api_request_rate_limit'},
    {label:'blocked connection with a short header',header:'2',seconds:'2',reason:'public_api_request_blocked'},
  ])('forwards a JSON429 $label once and preserves its exact body',async({header,seconds,reason})=>{
    vi.useFakeTimers();const body=JSON.stringify({object:'error',status:429,code:'rate_limited',message:'private synthetic query detail',
      additional_data:{retry_after:seconds,rate_limit_reason:reason}});
    upstream.mockImplementation(async()=>new Response(body,{status:429,headers:{'Content-Type':'application/json',...(header?{'Retry-After':header}:{})}}));
    let response;const pending=request(`/v1/databases/${DB}/query`,'POST').then(value=>{response=value;});
    await vi.waitFor(()=>expect(response).toBeDefined(),{timeout:200});await pending;
    expect(response.status).toBe(429);expect(response.headers.get('Retry-After')).toBe(seconds);
    expect(response.headers.get('Access-Control-Expose-Headers')).toBe('Retry-After');
    expect(await response.text()).toBe(body);expect(upstream).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(45000);expect(upstream).toHaveBeenCalledTimes(1);expect(alerts).toHaveLength(0);
  });
  it('bounds an oversized JSON429 metadata peek without deadlocking its original body',async()=>{
    vi.useFakeTimers();const body=JSON.stringify({object:'error',status:429,message:'synthetic oversized detail '.repeat(600)});
    let original,response;
    upstream.mockImplementation(async()=>{original=new Response(body,{status:429,headers:{'Content-Type':'application/json','Retry-After':'30'}});return original;});
    const pending=request(`/v1/databases/${DB}/query`,'POST').then(value=>{response=value;});
    try{
      await vi.waitFor(()=>expect(response).toBeDefined(),{timeout:200});await pending;
      expect(response.status).toBe(429);expect(response.headers.get('Retry-After')).toBe('30');
      expect(await response.text()).toBe(body);expect(upstream).toHaveBeenCalledTimes(1);expect(alerts).toHaveLength(0);
    }finally{
      if(!response&&original?.body&&!original.body.locked)await original.body.cancel().catch(()=>{});
      await pending;
    }
  });
});
