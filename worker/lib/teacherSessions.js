import { base64url, signTypedToken, verifyTypedToken } from './auth.js';
import { SecurityStoreUnavailable } from './securityStore.js';

const encoder = new TextEncoder();
const SESSION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const TEACHER_SESSION_TTL = 30 * 24 * 60 * 60;

function ready(env) {
  if (!env.GAME_DB || !env.JWT_SECRET || !env.AUTH_PASSWORD) throw new SecurityStoreUnavailable();
}

// A password change invalidates existing teacher sessions without rotating the
// shared root signing key used by student and game authentication domains.
async function credentialHash(env) {
  ready(env);
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.JWT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key,
    encoder.encode(`teacher-session/credential/v1\n${env.AUTH_PASSWORD}`))));
}

export async function createTeacherSession(env, ttl = TEACHER_SESSION_TTL) {
  try {
    ready(env);
    if (!Number.isSafeInteger(ttl) || ttl <= 0 || ttl > TEACHER_SESSION_TTL) throw new SecurityStoreUnavailable();
    const id = crypto.randomUUID();
    const token = await signTypedToken(env.JWT_SECRET, 'teacher', 'teacher', ttl, { role: 'teacher', sid: id });
    const claims = await verifyTypedToken(env.JWT_SECRET, token, 'teacher');
    const version = await credentialHash(env);
    const saved = await env.GAME_DB.batch([
      env.GAME_DB.prepare('UPDATE teacher_sessions SET revoked_at=?1 WHERE credential_hash<>?2 AND revoked_at IS NULL')
        .bind(claims.iat, version),
      env.GAME_DB.prepare('INSERT INTO teacher_sessions(id,credential_hash,expires_at,created_at) VALUES(?1,?2,?3,?4)')
        .bind(id, version, claims.exp, claims.iat),
    ]);
    if (!saved?.[0]?.success || !saved?.[1]?.success) throw new SecurityStoreUnavailable();
    return token;
  } catch { throw new SecurityStoreUnavailable(); }
}

export async function verifyTeacherSession(env, token) {
  const claims = await verifyTypedToken(env.JWT_SECRET, token, 'teacher');
  // Deliberately reject the old stateless tokens, even when correctly signed.
  if (!claims || !SESSION_ID.test(claims.sid || '')) return null;
  try {
    const version = await credentialHash(env);
    const now = Math.floor(Date.now() / 1000);
    // Persist observed password changes before reading permission. Reverting a
    // password must not revive the old sessions that belonged to that password.
    const result = await env.GAME_DB.batch([
      env.GAME_DB.prepare('UPDATE teacher_sessions SET revoked_at=?1 WHERE credential_hash<>?2 AND revoked_at IS NULL')
        .bind(now, version),
      env.GAME_DB.prepare(`SELECT id FROM teacher_sessions
        WHERE id=?1 AND credential_hash=?2 AND expires_at=?3 AND expires_at>?4 AND revoked_at IS NULL`)
        .bind(claims.sid, version, claims.exp, now),
    ]);
    if (!result?.[0]?.success || !result?.[1]?.success) throw new SecurityStoreUnavailable();
    const row = result[1].results?.[0];
    return row?.id === claims.sid ? claims : null;
  } catch { throw new SecurityStoreUnavailable(); }
}

export async function revokeTeacherSession(env, token) {
  const claims = await verifyTeacherSession(env, token);
  if (!claims) return false;
  try {
    const row = await env.GAME_DB.prepare(`UPDATE teacher_sessions SET revoked_at=?1
      WHERE id=?2 AND credential_hash=?3 AND expires_at>?1 AND revoked_at IS NULL RETURNING id`)
      .bind(Math.floor(Date.now() / 1000), claims.sid, await credentialHash(env)).first();
    return row?.id === claims.sid;
  } catch { throw new SecurityStoreUnavailable(); }
}

export async function cleanupTeacherSessions(env) {
  try {
    ready(env);
    await env.GAME_DB.prepare('DELETE FROM teacher_sessions WHERE expires_at<=?1 OR revoked_at IS NOT NULL OR credential_hash<>?2')
      .bind(Math.floor(Date.now() / 1000), await credentialHash(env)).run();
  } catch { throw new SecurityStoreUnavailable(); }
}
