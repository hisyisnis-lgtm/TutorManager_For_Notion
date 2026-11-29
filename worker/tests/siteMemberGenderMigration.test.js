import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { siteD1 } from './helpers/siteD1.js';

describe('0038 optional member gender migration', () => {
  it('preserves existing member and session data, leaves gender unset and rejects unrecognized values', () => {
    const local = siteD1({ signupPhoneAuth: true, memberGender: false });
    try {
      local.sqlite.prepare(`INSERT INTO site_members(id,status,name,member_code,customer_key,provider,provider_subject,
        terms_accepted_at,privacy_accepted_at,created_at,updated_at)
        VALUES('existing','active','기존 회원','EXISTING-CODE','EXISTING-CUSTOMER','google','EXISTING-SUBJECT',
          'synthetic','synthetic','synthetic','synthetic')`).run();
      local.sqlite.prepare("INSERT INTO site_sessions VALUES('existing-session','synthetic-token','synthetic-csrf','existing',9999999999,NULL,'synthetic')").run();
      const before = local.sqlite.prepare("SELECT * FROM site_members WHERE id='existing'").get();
      const session = local.sqlite.prepare("SELECT * FROM site_sessions WHERE id='existing-session'").get();
      local.sqlite.exec(readFileSync(new URL('../migrations/0038_site_member_gender.sql', import.meta.url), 'utf8'));
      const { gender, ...after } = local.sqlite.prepare("SELECT * FROM site_members WHERE id='existing'").get();
      expect(gender).toBeNull();
      expect(after).toEqual(before);
      expect(local.sqlite.prepare("SELECT * FROM site_sessions WHERE id='existing-session'").get()).toEqual(session);
      for (const value of ['male', 'female', null]) {
        local.sqlite.prepare("UPDATE site_members SET gender=? WHERE id='existing'").run(value);
        expect(local.sqlite.prepare("SELECT gender FROM site_members WHERE id='existing'").get().gender).toBe(value);
      }
      expect(() => local.sqlite.prepare("UPDATE site_members SET gender='guessed' WHERE id='existing'").run()).toThrow();
      expect(local.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { local.close(); }
  });
});
