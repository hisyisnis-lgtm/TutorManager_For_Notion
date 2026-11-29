// Execute production SQL against an isolated SQLite database; no network or real bindings.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function localD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../../migrations/0002_security_state.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../../migrations/0001_game_users.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../../migrations/0003_notification_followups.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../../migrations/0004_finder_users.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../../migrations/0042_teacher_sessions.sql', import.meta.url), 'utf8'));
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const bound = (args = []) => {
        const execute = () => statement.columns().length
          ? { success: true, results: statement.all(...args), meta: { changes: sqlite.prepare('SELECT changes() AS count').get().count } }
          : { success: true, results: [], meta: statement.run(...args) };
        return {
          bind: (...params) => bound(params),
          first: async () => statement.get(...args) ?? null,
          all: async () => ({ success: true, results: statement.all(...args) }),
          run: async () => execute(),
          _execute: execute,
        };
      };
      return bound();
    },
    batch: async statements => {
      sqlite.exec('BEGIN IMMEDIATE');
      try { const results = statements.map(statement => statement._execute()); sqlite.exec('COMMIT'); return results; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  return { db, sqlite, close: () => sqlite.close() };
}
