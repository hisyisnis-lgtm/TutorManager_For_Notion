import { afterEach } from 'vitest';
import { createTeacherSession } from '../../lib/teacherSessions.js';
import { localD1 } from './localD1.js';

const disposable = [];
afterEach(() => { for (const close of disposable.splice(0).reverse()) close(); });

// Existing integration fixtures use either localD1/siteD1 or a small isolated
// SQLite schema. Issue genuine server-backed sessions; never bypass validation.
export async function teacherSession(env, ttl = 600) {
  if (!env.AUTH_PASSWORD) {
    const previous = env.AUTH_PASSWORD;
    env.AUTH_PASSWORD = 'synthetic-teacher-session-fixture-only';
    disposable.push(() => { if (previous === undefined) delete env.AUTH_PASSWORD; else env.AUTH_PASSWORD = previous; });
  }
  if (!env.GAME_DB) {
    const local = localD1();
    env.GAME_DB = local.db;
    disposable.push(() => { delete env.GAME_DB; local.close(); });
  }
  await env.GAME_DB.prepare(`CREATE TABLE IF NOT EXISTS teacher_sessions (
    id TEXT PRIMARY KEY NOT NULL, credential_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
    revoked_at INTEGER, created_at INTEGER NOT NULL)`).run();
  return createTeacherSession(env, ttl);
}
