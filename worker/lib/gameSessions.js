import { signTypedToken, verifyTypedToken } from './auth.js';
import { putChallenge, consumeChallenge, hasGameSession } from './securityStore.js';

const SESSION_SECONDS = 24 * 60 * 60;
const DELETE_SECONDS = 5 * 60;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

// D1의 만료 정리·해시 저장을 재사용한다. 이전 장기 토큰에는 sid가 없으므로 재로그인이 필요하다.
export async function createGameSession(env, userId) {
  const sid = crypto.randomUUID();
  const token = await signTypedToken(env.JWT_SECRET, 'game', userId, SESSION_SECONDS, { sid });
  await putChallenge(env, 'game-session', sid, userId, { active: true }, SESSION_SECONDS);
  return token;
}

export async function gameSession(request, env) {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') || '')?.[1];
  const claim = await verifyTypedToken(env.JWT_SECRET, token, 'game');
  if (!claim || !UUID.test(claim.sid) || claim.exp - claim.iat > SESSION_SECONDS) return null;
  return await hasGameSession(env, claim.sid, claim.sub) ? claim : null;
}

export async function revokeGameSession(env, claim) {
  return consumeChallenge(env, 'game-session', claim.sid, claim.sub);
}

// 같은 계정으로 다시 인증한 세션에서만 발급한다. 새 증명을 만들면 직전 증명은 폐기한다.
export async function issueGameDeletionProof(env, claim, authenticatedUserId) {
  if (authenticatedUserId !== claim.sub) return null;
  const proof = crypto.randomUUID();
  await putChallenge(env, 'game-delete', claim.sid, proof, { sub: claim.sub }, DELETE_SECONDS);
  return proof;
}

export async function consumeGameDeletionProof(env, claim, proof) {
  if (typeof proof !== 'string' || !UUID.test(proof)) return false;
  const saved = await consumeChallenge(env, 'game-delete', claim.sid, proof);
  return saved?.sub === claim.sub;
}
