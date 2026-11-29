const CLEANUP_BATCH_SIZE = 24;

export const reviewPhotoKey = (reviewId, photoId) => `reviews/photos/v1/${reviewId}/${photoId}`;

export async function cleanupReviewPhotos(env) {
  const db = env.GAME_DB, bucket = env.SITE_SHOP_FILES;
  if (!db || typeof bucket?.delete !== 'function') return { removed: 0 };

  const { results } = await db.prepare(`SELECT p.id,p.review_id FROM review_photos p
    LEFT JOIN reviews r ON r.id=p.review_id
    WHERE p.expires_at BETWEEN 0 AND unixepoch()
      AND NOT EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(r.latest_content) THEN r.latest_content END, '$.photoIds') WHERE value=p.id)
      AND NOT EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(r.published_content) THEN r.published_content END, '$.photoIds') WHERE value=p.id)
    ORDER BY p.expires_at,p.id LIMIT ?1`).bind(CLEANUP_BATCH_SIZE).all();
  if (!results.length) return { removed: 0 };

  // Retain the index rows until R2 confirms deletion. If the final D1 write fails,
  // repeating R2 deletion is safe and the same objects are selected next time.
  await bucket.delete(results.map(({ id, review_id }) => reviewPhotoKey(review_id, id)));
  const placeholders = results.map(() => '?').join(',');
  const deleted = await db.prepare(`DELETE FROM review_photos
    WHERE expires_at BETWEEN 0 AND unixepoch() AND id IN (${placeholders})`)
    .bind(...results.map(({ id }) => id)).run();
  return { removed: deleted.meta.changes };
}
