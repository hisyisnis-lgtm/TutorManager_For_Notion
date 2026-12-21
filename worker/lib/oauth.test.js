import { describe, it, expect } from 'vitest';
import {
  isSocialProvider,
  buildAuthorizeUrl,
  callbackUrl,
  decodeJwtPayload,
  extractGoogleIdentity,
  extractKakaoIdentity,
  socialUserKey,
  isAllowedRedirect,
  redirectPrefixes,
  appendCodeFragment,
  DEFAULT_REDIRECT_PREFIXES,
  signAuthState as rawSignAuthState,
  verifyAuthState,
  pkceChallenge,
} from './oauth.js';
const CHALLENGE = 'c'.repeat(43);
const TRANSACTION = 't'.repeat(43);
const signAuthState = (secret, data, ttl) => rawSignAuthState(secret, { challenge: CHALLENGE, transaction: TRANSACTION, ...data }, ttl);

describe('isSocialProvider', () => {
  it('google·kakao만 허용', () => {
    expect(isSocialProvider('google')).toBe(true);
    expect(isSocialProvider('kakao')).toBe(true);
    expect(isSocialProvider('naver')).toBe(false);
    expect(isSocialProvider('')).toBe(false);
    expect(isSocialProvider(undefined)).toBe(false);
  });
});

describe('buildAuthorizeUrl', () => {
  it('google: scope 포함', () => {
    const u = new URL(buildAuthorizeUrl({ provider: 'google', clientId: 'CID', redirectUri: 'https://w.dev/game/auth/google/callback', state: 'st1' }));
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(u.searchParams.get('client_id')).toBe('CID');
    expect(u.searchParams.get('redirect_uri')).toBe('https://w.dev/game/auth/google/callback');
    expect(u.searchParams.get('response_type')).toBe('code');
    expect(u.searchParams.get('state')).toBe('st1');
    expect(u.searchParams.get('scope')).toBe('openid profile');
  });
  it('kakao: scope 없음', () => {
    const u = new URL(buildAuthorizeUrl({ provider: 'kakao', clientId: 'K', redirectUri: 'https://w.dev/game/auth/kakao/callback', state: 's' }));
    expect(u.origin + u.pathname).toBe('https://kauth.kakao.com/oauth/authorize');
    expect(u.searchParams.has('scope')).toBe(false);
  });
  it('알 수 없는 제공자는 throw', () => {
    expect(() => buildAuthorizeUrl({ provider: 'x', clientId: 'a', redirectUri: 'b', state: 'c' })).toThrow();
  });
});

describe('callbackUrl', () => {
  it('origin + 고정 경로', () => {
    expect(callbackUrl('https://w.dev', 'google')).toBe('https://w.dev/game/auth/google/callback');
    expect(callbackUrl('https://w.dev', 'kakao')).toBe('https://w.dev/game/auth/kakao/callback');
  });
});

describe('decodeJwtPayload', () => {
  it('유효 JWT payload 디코드 — UTF-8 한글 이름 round-trip', () => {
    const payload = { sub: '123', name: '홍길동', exp: 9999999999 };
    // 실제 JWT처럼 UTF-8 바이트 → base64url 인코딩(한글 포함).
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let bin = ''; bytes.forEach((b) => { bin += String.fromCharCode(b); });
    const b64 = btoa(bin).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    const jwt = `hdr.${b64}.sig`;
    expect(decodeJwtPayload(jwt)).toEqual(payload);
  });
  it('잘못된 입력은 null', () => {
    expect(decodeJwtPayload('')).toBe(null);
    expect(decodeJwtPayload('onlyonepart')).toBe(null);
    expect(decodeJwtPayload('a.@@@.c')).toBe(null);
    expect(decodeJwtPayload(null)).toBe(null);
  });
});

describe('extractGoogleIdentity', () => {
  it('sub·name 추출', () => {
    expect(extractGoogleIdentity({ sub: '42', name: 'Kim' })).toEqual({ socialId: '42', nickname: 'Kim' });
  });
  it('name 없으면 given_name, 그것도 없으면 null', () => {
    expect(extractGoogleIdentity({ sub: '7', given_name: 'Gil' })).toEqual({ socialId: '7', nickname: 'Gil' });
    expect(extractGoogleIdentity({ sub: '7' })).toEqual({ socialId: '7', nickname: null });
  });
  it('sub 없으면 null', () => {
    expect(extractGoogleIdentity({ name: 'x' })).toBe(null);
    expect(extractGoogleIdentity(null)).toBe(null);
  });
});

describe('extractKakaoIdentity', () => {
  it('id는 문자열화, 닉네임은 kakao_account 우선', () => {
    expect(extractKakaoIdentity({ id: 555, kakao_account: { profile: { nickname: '카톡닉' } } }))
      .toEqual({ socialId: '555', nickname: '카톡닉' });
  });
  it('properties.nickname 폴백', () => {
    expect(extractKakaoIdentity({ id: 1, properties: { nickname: '구닉' } }))
      .toEqual({ socialId: '1', nickname: '구닉' });
  });
  it('id 없으면 null, 닉네임 없으면 null 유지', () => {
    expect(extractKakaoIdentity({})).toBe(null);
    expect(extractKakaoIdentity({ id: 9 })).toEqual({ socialId: '9', nickname: null });
  });
});

describe('socialUserKey', () => {
  it('제공자 네임스페이스 결합', () => {
    expect(socialUserKey('kakao', '555')).toBe('kakao:555');
    expect(socialUserKey('google', '42')).toBe('google:42');
  });
});

describe('isAllowedRedirect', () => {
  const prefixes = DEFAULT_REDIRECT_PREFIXES;
  it('등록한 운영 출처와 게임별 경로만 허용한다', () => {
    expect(isAllowedRedirect('https://tiantian-chinese.pages.dev/game/tone', prefixes)).toBe(true);
    expect(isAllowedRedirect('https://tiantianchinese.com/game/tone', prefixes)).toBe(true);
    expect(isAllowedRedirect('https://tiantianchinese.com/game/tone/', prefixes)).toBe(true);
    expect(isAllowedRedirect('https://tiantianchinese.pages.dev/game/tone/', prefixes)).toBe(true);
    expect(isAllowedRedirect('https://tiantianchinese.com.evil.test/game/tone/', prefixes)).toBe(false);
    expect(isAllowedRedirect('http://tiantianchinese.com/game/tone/', prefixes)).toBe(false);
    expect(isAllowedRedirect('capacitor://localhost/', prefixes)).toBe(true);
    expect(isAllowedRedirect('https://localhost/index.html', prefixes)).toBe(true);
    expect(isAllowedRedirect('https://tiantianchinese.com/game/tone-finder/', prefixes, 'finder')).toBe(true);
    expect(isAllowedRedirect('https://tiantianchinese.com/game/tone', prefixes, 'finder')).toBe(false);
    for (const url of [
      'https://tiantianchinese.com/game/tone-finder/', 'https://tiantianchinese.com/account/',
      'https://tiantianchinese.com:8443/game/tone', 'https://name@tiantianchinese.com/game/tone',
      'https://tiantianchinese.com/game/tone?q=x', 'https://tiantianchinese.com/game/tone#x',
      'capacitor://localhost/x', 'http://localhost:5173/game/tone', 'https://localhost:5173/game/tone',
    ]) expect(isAllowedRedirect(url, prefixes)).toBe(false);
  });
  it('허용 목록 밖·빈값은 false(오픈 리다이렉트 차단)', () => {
    expect(isAllowedRedirect('https://evil.example.com', prefixes)).toBe(false);
    expect(isAllowedRedirect('', prefixes)).toBe(false);
    expect(isAllowedRedirect(null, prefixes)).toBe(false);
    // prefix가 부분일치라도 시작이 아니면 차단
    expect(isAllowedRedirect('https://evil.com/https://localhost', prefixes)).toBe(false);
  });
  it('접미사 부착 도메인 차단(토큰 탈취 방지) — startsWith 경계 취약점 회귀', () => {
    // 허용 도메인을 접두어로 가진 공격자 도메인: startsWith였으면 통과했음
    expect(isAllowedRedirect('https://tiantian-chinese.pages.dev.evil.com/game', prefixes)).toBe(false);
    expect(isAllowedRedirect('http://localhost.evil.com/game', prefixes)).toBe(false);
    // 다른 프로토콜(http)로 허용 호스트 위장
    expect(isAllowedRedirect('http://tiantian-chinese.pages.dev/game', prefixes)).toBe(false);
    // 상대·형식오류 URL 거부
    expect(isAllowedRedirect('//evil.com', prefixes)).toBe(false);
    expect(isAllowedRedirect('/game/tone', prefixes)).toBe(false);
  });
});

describe('redirectPrefixes', () => {
  it('기본값 + env 확장 병합', () => {
    const out = redirectPrefixes({ GAME_AUTH_REDIRECTS: 'tiantiantone://, https://staging.example.com' });
    expect(out).toContain('https://tiantian-chinese.pages.dev');
    expect(out).not.toContain('tiantiantone://');
    expect(out).toContain('https://staging.example.com');
  });
  it('localhost 개발 포트와 별도 지정한 포트는 개발 환경에서만 허용한다', () => {
    const prod = { GAME_AUTH_REDIRECTS: 'http://localhost:5197,https://localhost:5198' };
    const dev = redirectPrefixes({ ...prod, SITE_ENVIRONMENT: 'development' });
    for (const url of ['http://localhost:5173/game/tone', 'http://localhost:5197/game.html', 'https://localhost:5198/game/tone/']) {
      expect(isAllowedRedirect(url, dev)).toBe(true);
      expect(isAllowedRedirect(url, redirectPrefixes(prod))).toBe(false);
    }
    expect(isAllowedRedirect('http://localhost:1234/game/tone', dev)).toBe(false);
  });
  it('env 없으면 기본값만', () => {
    expect(redirectPrefixes({})).toEqual(DEFAULT_REDIRECT_PREFIXES);
    expect(redirectPrefixes(undefined)).toEqual(DEFAULT_REDIRECT_PREFIXES);
  });
});

describe('appendCodeFragment', () => {
  it('일회 교환 코드와 transaction만 fragment로 반환', () => {
    expect(appendCodeFragment('https://w.dev/game', 'ABC', 'tx')).toBe('https://w.dev/game#login_code=ABC&login_tx=tx');
    expect(appendCodeFragment('https://w.dev/game#x=1', 'A B', 'tx')).toBe('https://w.dev/game#x=1&login_code=A%20B&login_tx=tx');
  });
});

describe('signAuthState / verifyAuthState — 무상태 서명 state', () => {
  const SECRET = 'test-secret-key';
  it('round-trip: 서명한 state를 검증하면 provider·redirect 복원', async () => {
    const state = await signAuthState(SECRET, { provider: 'kakao', redirect: 'http://localhost:5178/game/tone' });
    const out = await verifyAuthState(SECRET, state);
    expect(out).toEqual({ provider: 'kakao', redirect: 'http://localhost:5178/game/tone', challenge: CHALLENGE, transaction: TRANSACTION });
  });
  it('탈퇴 목적을 서명하며 다른 목적과 우체국 탈퇴 조합은 거부한다', async () => {
    const request = { provider: 'google', redirect: 'https://tiantianchinese.com/game/tone', intent: 'delete' };
    const state = await signAuthState(SECRET, request);
    expect(await verifyAuthState(SECRET, state)).toEqual({ ...request, challenge: CHALLENGE, transaction: TRANSACTION });
    await expect(signAuthState(SECRET, { ...request, intent: 'unknown' })).rejects.toThrow();
    await expect(signAuthState(SECRET, { ...request, app: 'finder' })).rejects.toThrow();
  });
  it('state는 URL-safe(base64url) — +/= 없음', async () => {
    const state = await signAuthState(SECRET, { provider: 'google', redirect: 'https://tiantian-chinese.pages.dev/game/tone' });
    expect(state).not.toMatch(/[+/=]/);
    expect(state.split('.')).toHaveLength(2);
  });
  it('다른 시크릿·변조된 state는 null(위조 차단)', async () => {
    const state = await signAuthState(SECRET, { provider: 'kakao', redirect: 'http://localhost/game' });
    expect(await verifyAuthState('wrong-secret', state)).toBe(null);
    const [body] = state.split('.');
    expect(await verifyAuthState(SECRET, `${body}.AAAA`)).toBe(null);   // 서명 변조
    // payload 변조(서명 불일치)
    const forged = `${btoa(JSON.stringify({ p: 'kakao', r: 'https://evil.com', exp: 9999999999 })).replace(/=+$/, '')}.${state.split('.')[1]}`;
    expect(await verifyAuthState(SECRET, forged)).toBe(null);
  });
  it('만료된 state는 null (ttl 음수)', async () => {
    const state = await signAuthState(SECRET, { provider: 'kakao', redirect: 'http://localhost/game' }, -1);
    expect(await verifyAuthState(SECRET, state)).toBe(null);
  });
  it('형식 오류·빈 시크릿은 null', async () => {
    expect(await verifyAuthState(SECRET, '')).toBe(null);
    expect(await verifyAuthState(SECRET, 'onlyonepart')).toBe(null);
    expect(await verifyAuthState('', 'a.b')).toBe(null);
  });
  it('BFF 검증에는 Google issuer/audience/expiry/nonce가 모두 맞아야 한다', () => {
    const expected = { audience: 'our-client', nonce: 'our-transaction' };
    const claim = { sub: '42', iss: 'https://accounts.google.com', aud: 'our-client', exp: Math.floor(Date.now() / 1000) + 600, nonce: 'our-transaction' };
    expect(extractGoogleIdentity(claim, expected)?.socialId).toBe('42');
    for (const bad of [{ aud: 'other-client' }, { nonce: 'other-transaction' }, { exp: 0 }, { iss: 'https://attacker.test' }]) {
      expect(extractGoogleIdentity({ ...claim, ...bad }, expected)).toBeNull();
    }
  });
  it('브라우저에 결합되지 않은 state 발급 거부', async () => {
    await expect(rawSignAuthState(SECRET, { provider: 'google', redirect: 'https://localhost/game' })).rejects.toThrow();
  });
  it('S256는 RFC 7636 테스트 벡터와 일치하고 잘못된 verifier는 거부', async () => {
    expect(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(await pkceChallenge('short')).toBeNull();
  });
});
