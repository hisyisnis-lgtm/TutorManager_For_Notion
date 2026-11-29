import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import * as miniflare from 'miniflare';
import { fileURLToPath } from 'node:url';

describe('review password hashing in the actual Worker runtime', () => {
  it('runs the production native KDF and isolated pepper within workerd limits', async () => {
    const output = await build({ stdin: { sourcefile: 'review-runtime-fixture.js', resolveDir: fileURLToPath(new URL('../', import.meta.url)),
      contents: `import { hashReviewPassword } from './lib/reviews.js';
        export default { async fetch() {
          const first = await hashReviewPassword('synthetic-review-password', 'synthetic-pepper-a');
          const repeated = await hashReviewPassword('synthetic-review-password', 'synthetic-pepper-a', first.salt);
          const otherPepper = await hashReviewPassword('synthetic-review-password', 'synthetic-pepper-b', first.salt);
          return Response.json({ saltLength: first.salt.length, hashLength: first.hash.length,
            iterations: first.iterations, stable: first.hash === repeated.hash, isolated: first.hash !== otherPepper.hash });
        } };` }, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022' });
    const options = { cf: false, modules: true, script: output.outputFiles[0].text, compatibilityDate: '2026-04-27' };
    // Wrangler's installed simulator may be v4 or its v5 compatibility adapter.
    const runtime = new miniflare.Miniflare(typeof miniflare.convertV4MiniflareOptions === 'function'
      ? miniflare.convertV4MiniflareOptions(options) : options);
    try {
      const response = await runtime.dispatchFetch('http://review-runtime.invalid/');
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ saltLength: 22, hashLength: 43, iterations: 100000, stable: true, isolated: true });
    } finally { await runtime.dispose(); }
  }, 30_000);
});

describe('administrator photo edits in actual workerd D1', () => {
  it('adds exactly one audit entry for competing edits with the same version', async () => {
    const output = await build({ stdin: { sourcefile: 'review-photo-runtime-fixture.js',
      resolveDir: fileURLToPath(new URL('../', import.meta.url)), contents: `
        import { editAdminReviewPhotos } from './lib/reviews.js';
        let ready = 0;
        async function waitForBothEdits() {
          ready++;
          for (let attempt = 0; ready < 2 && attempt < 100; attempt++) await scheduler.wait(10);
          if (ready < 2) throw new Error('Both requests must reach the CAS with the same version');
          return null;
        }
        export default { async fetch(request, env) {
          return editAdminReviewPhotos(request, env, env.GAME_DB, 'fixture-review', {}, waitForBothEdits);
        } };` }, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022' });
    const options = { cf: false, modules: true, script: output.outputFiles[0].text, compatibilityDate: '2026-04-27',
      d1Databases: { GAME_DB: 'isolated-review-photos' } };
    const runtime = new miniflare.Miniflare(miniflare.convertV4MiniflareOptions ? miniflare.convertV4MiniflareOptions(options) : options);
    try {
      const db = await runtime.getD1Database('GAME_DB');
      for (const file of ['0007_reviews', '0033_review_photos']) {
        const migration = readFileSync(new URL(`../migrations/${file}.sql`, import.meta.url), 'utf8');
        const statements = migration.replace(/^--[^\n]*\n/gm, '').trim().split(/;\s*\n\s*(?=CREATE)/);
        await db.batch(statements.map(sql => db.prepare(sql)));
      }
      const photoId = crypto.randomUUID();
      await db.prepare(`INSERT INTO review_photos(id,review_id,expires_at) VALUES (?1,'fixture-review',unixepoch()+60)`).bind(photoId).run();
      await db.prepare(`INSERT INTO reviews (id,latest_content,created_at,updated_at,idempotency_key_hash,request_hash,request_expires_at)
        VALUES ('fixture-review', ?1, 'fixture', 'fixture', 'fixture-key', 'fixture-hash', unixepoch()+60)`)
        .bind(JSON.stringify({ body: 'fixture', photoIds: [photoId] })).run();
      const send = () => runtime.dispatchFetch('http://review-runtime.invalid/reviews/admin/fixture-review/photos', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: 1, photoIds: [] }),
      });
      const responses = await Promise.all([send(), send()]);
      expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
      const { review } = await responses.find(response => response.ok).json();
      expect(review).toMatchObject({ version: 2, photoIds: [], moderationHistory: [{ action: 'edit_photos', version: 2 }] });
      expect((await db.prepare('SELECT action,version FROM review_moderation_log').all()).results).toEqual([{ action: 'edit_photos', version: 2 }]);
      expect(await db.prepare('SELECT expires_at FROM review_photos').first()).toEqual({ expires_at: 0 });
    } finally { await runtime.dispose(); }
  }, 30_000);
});
