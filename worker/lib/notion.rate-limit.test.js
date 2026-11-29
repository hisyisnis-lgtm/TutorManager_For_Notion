import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeNotion, NotionRateLimitError, NotionResponseError, notionRetryAfterSeconds } from './notion.js';

const limited=(seconds,extra={})=>Response.json({object:'error',status:429,code:'rate_limited',
  message:'private synthetic upstream detail',...extra},{status:429,...(seconds===undefined?{}:{headers:{'Retry-After':seconds}})});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();});

describe('Notion Retry-After authority',()=>{
  it.each([['0',0],['2',2],['30',30],[' 45 ',45],['0002',2]])('accepts whole seconds %s', (input,expected)=>{
    expect(notionRetryAfterSeconds(input)).toBe(expected);
  });
  it.each([undefined,null,45,'','-1','0.5','NaN','Infinity','9007199254740992','Wed, 21 Oct 2026 07:28:00 GMT'])('rejects non-integer Retry-After %s',input=>{
    expect(notionRetryAfterSeconds(input)).toBeNull();
  });
  it('never retries a two-second header early, including strict mode',async()=>{
    vi.useFakeTimers();const beforeRequest=vi.fn();
    const fetch=vi.fn().mockResolvedValueOnce(limited('2')).mockResolvedValueOnce(Response.json({id:'recovered'}));vi.stubGlobal('fetch',fetch);
    const pending=makeNotion('synthetic-only',{strict:true,beforeRequest})('GET','/pages/synthetic');
    const checked=expect(pending).resolves.toEqual({id:'recovered'});
    await vi.advanceTimersByTimeAsync(0);expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1999);expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);await checked;
    expect(fetch).toHaveBeenCalledTimes(2);expect(beforeRequest).toHaveBeenCalledTimes(2);
  });
  it.each([false,true])('returns a long thirty-second limit immediately after one attempt (strict=%s)',async strict=>{
    vi.useFakeTimers();const fetch=vi.fn(async()=>limited('30'));vi.stubGlobal('fetch',fetch);
    const error=await makeNotion('synthetic-only',{strict})('GET','/pages/synthetic').catch(error=>error);
    expect(error).toBeInstanceOf(NotionResponseError);expect(error).toBeInstanceOf(NotionRateLimitError);
    expect(error).toMatchObject({status:429,retryAfter:30,retryable:true});
    expect(error.message).not.toContain('private');expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30000);expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('uses the whole-seconds body fallback when the response header is absent',async()=>{
    vi.useFakeTimers();const fetch=vi.fn(async()=>limited(undefined,{additional_data:{retry_after:'45',rate_limit_reason:'public_api_request_rate_limit'}}));vi.stubGlobal('fetch',fetch);
    await expect(makeNotion('synthetic-only')('GET','/pages/synthetic')).rejects.toMatchObject({status:429,retryAfter:45,retryable:true});
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('does not retry a blocked connection even when its Retry-After is short',async()=>{
    vi.useFakeTimers();const fetch=vi.fn(async()=>limited('2',{additional_data:{retry_after:'2',rate_limit_reason:'public_api_request_blocked'}}));vi.stubGlobal('fetch',fetch);
    await expect(makeNotion('synthetic-only')('GET','/pages/synthetic')).rejects.toMatchObject({status:429,retryAfter:2,retryable:false});
    await vi.advanceTimersByTimeAsync(30000);expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('checks write authorization again after the exact short rate-limit wait',async()=>{
    vi.useFakeTimers();let allowed=true;
    const fetch=vi.fn(async()=>{allowed=false;return limited('2');});vi.stubGlobal('fetch',fetch);
    const denial=new Error('synthetic permission revoked');
    const beforeRequest=vi.fn(()=>{if(!allowed)throw denial;});
    const pending=makeNotion('synthetic-only',{strict:true,beforeRequest})('PATCH','/pages/synthetic',{});
    const checked=expect(pending).rejects.toBe(denial);
    await vi.advanceTimersByTimeAsync(1999);expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);await checked;
    expect(beforeRequest).toHaveBeenCalledTimes(2);expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('cancels an oversized rate-limit body and preserves its safe header',async()=>{
    const cancel=vi.fn();const fetch=vi.fn(async()=>new Response(new ReadableStream({
      start(controller){controller.enqueue(new TextEncoder().encode('private'.repeat(1400)));},cancel,
    }),{status:429,headers:{'Retry-After':'30'}}));vi.stubGlobal('fetch',fetch);
    const error=await makeNotion('synthetic-only')('GET','/pages/synthetic').catch(error=>error);
    expect(error).toMatchObject({status:429,retryAfter:30,retryable:true});
    expect(cancel).toHaveBeenCalledTimes(1);expect(fetch).toHaveBeenCalledTimes(1);expect(error.message).not.toContain('private');
  });
});
