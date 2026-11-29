import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { siteD1 } from './helpers/siteD1.js';

const migration = readFileSync(new URL('../migrations/0032_site_signup_phone_auth.sql', import.meta.url), 'utf8');
const tables = ['site_members', 'site_sessions', 'site_member_identities', 'site_phone_challenges', 'site_phone_proofs',
  'site_phone_send_cooldowns', 'site_phone_daily_usage'];
let local;
const rows = () => Object.fromEntries(tables.map(table => [table, local.sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()]));
const schema = () => local.sqlite.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type,name").all();
function apply(sql) {
  local.sqlite.exec('BEGIN IMMEDIATE');
  try { local.sqlite.exec(sql); local.sqlite.exec('COMMIT'); }
  catch (error) { local.sqlite.exec('ROLLBACK'); throw error; }
}
function challenge(id, purpose, member, session) {
  local.sqlite.prepare(`INSERT INTO site_phone_challenges(id,phone_e164,phone_hash,purpose,member_id,session_id,csrf_hash,
    proof_hash,attempts,delivery_state,expires_at,consumed_at,consumption_id,created_at)
    VALUES(?,'+821012345678',?,?,?,?,'csrf','proof',2,'accepted',9999999999,NULL,NULL,'synthetic')`)
    .run(id, `hash-${id}`, purpose, member, session);
}
function proof(id, purpose, member, session) {
  local.sqlite.prepare(`INSERT INTO site_phone_proofs(token_hash,phone_e164,purpose,member_id,session_id,csrf_hash,expires_at,
    consumed_at,consumption_id,created_at) VALUES(?,'+821012345678',?,?,?,'csrf',9999999999,NULL,NULL,'synthetic')`)
    .run(id, purpose, member, session);
}
beforeEach(() => {
  local = siteD1({ memberGender: false });
  apply(readFileSync(new URL('../migrations/0028_site_phone_auth.sql', import.meta.url), 'utf8'));
  for (const status of ['pending', 'active']) {
    local.sqlite.prepare(`INSERT INTO site_members(id,status,name,member_code,customer_key,provider,provider_subject,created_at,updated_at)
      VALUES(?,?,?, ?,?,'google',?,'synthetic','synthetic')`).run(status, status, status, `CODE-${status}`, `CUSTOMER-${status}`, `GOOGLE-${status}`);
    local.sqlite.prepare("INSERT INTO site_member_identities VALUES('google',?,?,NULL,'synthetic')").run(`GOOGLE-${status}`, status);
  }
  for (const member of [null, 'pending', 'active']) {
    const id = member || 'anonymous';
    local.sqlite.prepare("INSERT INTO site_sessions VALUES(?,?,?, ?,9999999999,NULL,'synthetic')").run(id, `token-${id}`, 'csrf', member);
  }
  challenge('existing-signin-challenge', 'signin', null, 'anonymous');
  challenge('existing-link-challenge', 'link', 'active', 'active');
  proof('existing-signin-proof', 'signin', null, 'anonymous');
  proof('existing-link-proof', 'link', 'active', 'active');
  local.sqlite.exec("INSERT INTO site_phone_send_cooldowns VALUES('existing-phone-hash',9999999999); INSERT INTO site_phone_daily_usage VALUES('2026-11-03',4);");
});
afterEach(() => local.close());

describe('0032 signup phone purpose child-table migration', () => {
  it('preserves existing rows, parent schemas, identities, quota, indexes and foreign keys', () => {
    const beforeRows = rows(), parents = schema().filter(row => !row.name.startsWith('site_phone_') && !row.name.startsWith('idx_site_phone_'));
    const foreignKeys = Object.fromEntries(tables.map(table => [table, local.sqlite.prepare(`PRAGMA foreign_key_list(${table})`).all()]));
    apply(migration);
    expect(rows()).toEqual(beforeRows);
    expect(schema().filter(row => !row.name.startsWith('site_phone_') && !row.name.startsWith('idx_site_phone_'))).toEqual(parents);
    for (const table of tables) expect(local.sqlite.prepare(`PRAGMA foreign_key_list(${table})`).all(), table).toEqual(foreignKeys[table]);
    expect(local.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(local.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='index' AND name LIKE 'idx_site_phone_%' ORDER BY name").all())
      .toEqual([{ name: 'idx_site_phone_challenge_expiry' }, { name: 'idx_site_phone_proof_expiry' }]);
    for (const member of [null, 'pending']) {
      const id = member || 'anonymous';
      challenge(`signup-${id}`, 'signup', member, id); proof(`signup-${id}`, 'signup', member, id);
    }
    for (const [purpose, member, session] of [['signin', 'pending', 'pending'], ['link', null, 'anonymous'], ['unknown', null, 'anonymous']]) {
      expect(() => challenge(`invalid-challenge-${purpose}`, purpose, member, session)).toThrow(/CHECK constraint failed/);
      expect(() => proof(`invalid-proof-${purpose}`, purpose, member, session)).toThrow(/CHECK constraint failed/);
    }
    expect(local.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
  it('rolls the whole migration back if copying a child table fails', () => {
    const beforeRows = rows(), beforeSchema = schema();
    const copy = 'INSERT INTO site_phone_proofs_signup_next SELECT * FROM site_phone_proofs;';
    expect(() => apply(migration.replace(copy, `${copy}\n${copy}`))).toThrow(/UNIQUE constraint failed/);
    expect(rows()).toEqual(beforeRows); expect(schema()).toEqual(beforeSchema);
    expect(local.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});
