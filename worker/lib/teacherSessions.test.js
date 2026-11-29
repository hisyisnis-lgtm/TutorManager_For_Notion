import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localD1 } from '../tests/helpers/localD1.js';
import { createTeacherSession, verifyTeacherSession, revokeTeacherSession, cleanupTeacherSessions } from './teacherSessions.js';
import { signTypedToken, verifyTypedToken } from './auth.js';
import { SecurityStoreUnavailable } from './securityStore.js';

let local, env;
beforeEach(() => { local = localD1(); env = { GAME_DB: local.db, JWT_SECRET: 'synthetic-teacher-session-test-secret', AUTH_PASSWORD: 'synthetic-password' }; });
afterEach(() => local.close());

describe('server-backed teacher sessions', () => {
  it('revokes the signed bearer without revoking another device or student/game tokens', async () => {
    const first = await createTeacherSession(env), second = await createTeacherSession(env);
    const student = await signTypedToken(env.JWT_SECRET, 'student', 'personal:fixture', 600);
    const game = await signTypedToken(env.JWT_SECRET, 'game', 'fixture-user', 600);
    expect(await verifyTeacherSession(env, first)).toMatchObject({ role: 'teacher' });
    expect(await revokeTeacherSession(env, first)).toBe(true);
    expect(await verifyTeacherSession(env, first)).toBeNull();
    expect(await verifyTeacherSession(env, second)).toMatchObject({ role: 'teacher' });
    expect(await verifyTypedToken(env.JWT_SECRET, student, 'student')).not.toBeNull();
    expect(await verifyTypedToken(env.JWT_SECRET, game, 'game')).not.toBeNull();
    expect(await revokeTeacherSession(env, first)).toBe(false);
  });
  it('rejects correctly signed legacy, missing-row and wrong-domain tokens', async () => {
    const legacy = await signTypedToken(env.JWT_SECRET, 'teacher', 'teacher', 600, { role: 'teacher' });
    const missing = await signTypedToken(env.JWT_SECRET, 'teacher', 'teacher', 600, { role: 'teacher', sid: crypto.randomUUID() });
    const game = await signTypedToken(env.JWT_SECRET, 'game', 'fixture', 600);
    for (const token of [legacy, missing, game, 'invalid']) expect(await verifyTeacherSession(env, token)).toBeNull();
  });
  it('invalidates old sessions on a password change without rotating the signing root', async () => {
    const previous = await createTeacherSession(env);
    env.AUTH_PASSWORD = 'changed-synthetic-password';
    expect(await verifyTeacherSession(env, previous)).toBeNull();
    const current = await createTeacherSession(env);
    expect(await verifyTeacherSession(env, current)).not.toBeNull();
    await cleanupTeacherSessions(env);
    expect(local.sqlite.prepare('SELECT COUNT(*) AS count FROM teacher_sessions').get().count).toBe(1);
  });
  it.each(['verify', 'login'])('never revives password-A sessions after observing B and restoring A (%s)', async operation => {
    const previous = await createTeacherSession(env);
    const firstPassword = env.AUTH_PASSWORD;
    env.AUTH_PASSWORD = 'changed-synthetic-password';
    if (operation === 'verify') expect(await verifyTeacherSession(env, previous)).toBeNull();
    else await createTeacherSession(env);
    env.AUTH_PASSWORD = firstPassword;
    expect(await verifyTeacherSession(env, previous)).toBeNull();
    expect(await verifyTeacherSession(env, await createTeacherSession(env))).not.toBeNull();
  });
  it('denies issuance and reads if storage or its migration is unavailable', async () => {
    const token = await createTeacherSession(env);
    await expect(createTeacherSession({ ...env, GAME_DB: null })).rejects.toBeInstanceOf(SecurityStoreUnavailable);
    await expect(verifyTeacherSession({ ...env, GAME_DB: null }, token)).rejects.toBeInstanceOf(SecurityStoreUnavailable);
    local.sqlite.exec('DROP TABLE teacher_sessions');
    await expect(createTeacherSession(env)).rejects.toBeInstanceOf(SecurityStoreUnavailable);
    await expect(verifyTeacherSession(env, token)).rejects.toBeInstanceOf(SecurityStoreUnavailable);
  });
});
