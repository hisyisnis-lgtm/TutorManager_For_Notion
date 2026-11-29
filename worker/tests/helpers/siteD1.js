import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

// D1's batch is a sequential SQL transaction, not Promise.all independent writes.
export function siteD1({ signupPhoneAuth = false, memberGender = true } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  sqlite.exec(readFileSync(new URL('../../migrations/0042_teacher_sessions.sql', import.meta.url), 'utf8'));
  for (const migration of ['0001_game_users.sql','0002_security_state.sql','0007_reviews.sql','0008_site_auth.sql','0009_site_commerce.sql','0010_site_payment_metadata.sql','0025_site_student_members.sql','0026_site_member_identities.sql','0027_student_app_homework_sync.sql']) {
    sqlite.exec(readFileSync(new URL(`../../migrations/${migration}`,import.meta.url),'utf8'));
  }
  if (signupPhoneAuth) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      for (const migration of ['0028_site_phone_auth.sql', '0032_site_signup_phone_auth.sql']) {
        sqlite.exec(readFileSync(new URL(`../../migrations/${migration}`, import.meta.url), 'utf8'));
      }
      sqlite.exec('COMMIT');
    } catch (error) { sqlite.exec('ROLLBACK'); sqlite.close(); throw error; }
  }
  // 0028 rebuilds site_members with SELECT *, so append new columns only after that historical migration.
  if (memberGender) sqlite.exec(readFileSync(new URL('../../migrations/0038_site_member_gender.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../../migrations/0043_student_app_avatars.sql', import.meta.url), 'utf8'));
  const db = { prepare(sql) {
    const statement=sqlite.prepare(sql);
    const bound=(args=[])=>{
      const execute=()=>{
        const results=statement.columns().length?statement.all(...args):[];
        const meta=results.length||statement.columns().length?{changes:sqlite.prepare('SELECT changes() AS count').get().count}:statement.run(...args);
        return {success:true,results,meta};
      };
      return {bind:(...params)=>bound(params), first:async()=>statement.get(...args)??null,
        all:async()=>({success:true,results:statement.all(...args)}),run:async()=>execute(),_execute:execute};
    };return bound();
  },batch:async statements=>{
    sqlite.exec('BEGIN IMMEDIATE');
    try{const results=statements.map(statement=>statement._execute());sqlite.exec('COMMIT');return results;}
    catch(error){sqlite.exec('ROLLBACK');throw error;}
  }};
  return {db,sqlite,close:()=>sqlite.close()};
}
