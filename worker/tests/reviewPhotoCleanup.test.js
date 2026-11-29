import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupReviewPhotos, reviewPhotoKey } from '../lib/reviewPhotoCleanup.js';
import { localD1 } from './helpers/localD1.js';

let local, env;
const content = photoIds => JSON.stringify({ title: 'Sample review', photoIds });
const stage = (reviewId, deadline = 86400) => {
  const photoId = crypto.randomUUID();
  local.sqlite.prepare('INSERT INTO review_photos VALUES (?,?,unixepoch()+?)').run(photoId, reviewId, deadline);
  return photoId;
};
const insert = (reviewId, latestContent) => local.sqlite.prepare(`INSERT INTO reviews
  (id,latest_content,created_at,updated_at,idempotency_key_hash,request_hash,request_expires_at)
  VALUES (?, ?, 'test', 'test', ?, 'test', unixepoch()+86400)`).run(reviewId, latestContent, reviewId);
const expiry = photoId => local.sqlite.prepare('SELECT expires_at FROM review_photos WHERE id=?').get(photoId)?.expires_at;

beforeEach(() => {
  local = localD1();
  const migration = name => readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');
  local.sqlite.exec(migration('0007_reviews'));
  local.sqlite.exec(migration('0033_review_photos'));
  env = { GAME_DB: local.db, SITE_SHOP_FILES: { delete: vi.fn(async () => {}) } };
});
afterEach(() => local.close());

describe('review photo lifecycle', () => {
  it('preserves approved photos through a pending edit and hidden status, then removes detached photos and tombstones', async () => {
    const id = crypto.randomUUID(), first = stage(id), second = stage(id);
    insert(id, content([first]));
    local.sqlite.prepare("UPDATE reviews SET status='published',published_content=latest_content WHERE id=?").run(id);
    local.sqlite.prepare("UPDATE reviews SET status='hidden',latest_content=? WHERE id=?").run(content([second]), id);
    expect([expiry(first), expiry(second)]).toEqual([-1, -1]);
    expect(await cleanupReviewPhotos(env)).toEqual({ removed: 0 });

    local.sqlite.prepare("UPDATE reviews SET status='published',published_content=latest_content WHERE id=?").run(id);
    expect([expiry(first), expiry(second)]).toEqual([0, -1]);
    expect(await cleanupReviewPhotos(env)).toEqual({ removed: 1 });
    expect(env.SITE_SHOP_FILES.delete).toHaveBeenLastCalledWith([reviewPhotoKey(id, first)]);
    expect(expiry(first)).toBeUndefined();

    local.sqlite.prepare("UPDATE reviews SET status='deleted',latest_content=NULL,published_content=NULL WHERE id=?").run(id);
    expect(expiry(second)).toBe(0);
    expect(await cleanupReviewPhotos(env)).toEqual({ removed: 1 });
    expect(env.SITE_SHOP_FILES.delete).toHaveBeenLastCalledWith([reviewPhotoKey(id, second)]);
  });

  it('supports old JSON and rejects expired, detached, or cross-review photo references', async () => {
    const id = crypto.randomUUID(), otherId = crypto.randomUUID();
    const expired = stage(id, -5), unexpired = stage(id), foreign = stage(otherId);
    expect(() => insert(id, content([expired]))).toThrow('review_photo_unavailable');
    expect(() => insert(id, content([foreign]))).toThrow('review_photo_unavailable');
    insert(id, '{"title":"Legacy review"}');
    const update = local.sqlite.prepare('UPDATE reviews SET latest_content=? WHERE id=?');
    update.run(content([unexpired]), id);
    update.run(content([]), id);
    expect(() => update.run(content([unexpired]), id)).toThrow('review_photo_unavailable');
    expect(await cleanupReviewPhotos(env)).toEqual({ removed: 2 });
    expect(env.SITE_SHOP_FILES.delete.mock.calls[0][0].sort()).toEqual([reviewPhotoKey(id, expired), reviewPhotoKey(id, unexpired)].sort());
    expect(expiry(foreign)).toBeGreaterThan(0);
  });

  it('leaves the deletion index in place after a bucket failure and skips unexpectedly referenced records', async () => {
    const id = crypto.randomUUID(), saved = stage(id), orphan = stage(id, -5);
    insert(id, content([saved]));
    local.sqlite.prepare('UPDATE review_photos SET expires_at=0 WHERE id=?').run(saved);
    env.SITE_SHOP_FILES.delete.mockRejectedValueOnce(new Error('Temporary bucket failure'));
    await expect(cleanupReviewPhotos(env)).rejects.toThrow('Temporary bucket failure');
    expect(expiry(orphan)).toBeGreaterThan(0);
    expect(await cleanupReviewPhotos(env)).toEqual({ removed: 1 });
    expect(env.SITE_SHOP_FILES.delete).toHaveBeenLastCalledWith([reviewPhotoKey(id, orphan)]);
    expect(expiry(saved)).toBe(0);
  });
});
