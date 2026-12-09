export const TOSS_INBOX = 'site_pg_webhook_inbox';
export const SHOP_INBOX = 'site_shop_webhook_inbox';
const RETRY_LIMIT = 8;
const CLAIM_SECONDS = 90;
const unix = () => Math.floor(Date.now() / 1000);
const now = () => new Date().toISOString();

export async function runnablePaymentWebhooks(db, table) {
  const result = await db.prepare(`SELECT id FROM ${table} WHERE state='pending' AND dead_lettered_at IS NULL
    AND retry_after<=?1 ORDER BY updated_at,id LIMIT 10`).bind(unix()).all();
  return result.results;
}

export async function processPaymentWebhook(db, table, id, process, classify, { recheckProcessed = false } = {}) {
  // retry_after reserves the row across callbacks, scheduled jobs, and isolates.
  const start = unix(), claim = start + CLAIM_SECONDS;
  const event = await db.prepare(`UPDATE ${table} SET state='pending',retry_after=?2,updated_at=?4
    WHERE id=?1 AND dead_lettered_at IS NULL AND
      ((state='pending' AND retry_after<=?3) OR (state='processed' AND ?5=1)) RETURNING *`)
    .bind(id, claim, start, now(), recheckProcessed ? 1 : 0).first();
  if (!event) return { status: 'skipped' };

  try {
    await process(event);
  } catch (error) {
    const { status, code } = classify(error);
    const finished = unix(), held = event.retry_attempts + 1 >= RETRY_LIMIT;
    const delay = status === 'configuration_required' || status === 'review_required'
      ? 3600 : Math.min(3600, 60 * 2 ** Math.min(event.retry_attempts, 6));
    await db.prepare(`UPDATE ${table} SET retry_attempts=retry_attempts+1,retry_after=?3,last_error_code=?4,
      updated_at=?5,dead_lettered_at=?6 WHERE id=?1 AND state='pending' AND retry_after=?2 AND dead_lettered_at IS NULL`)
      .bind(id, claim, held ? 0 : finished + delay, code, now(), held ? finished : null).run();
    return { status, code };
  }

  await db.prepare(`UPDATE ${table} SET state='processed',retry_attempts=0,retry_after=0,last_error_code=NULL,updated_at=?3
    WHERE id=?1 AND state='pending' AND retry_after=?2 AND dead_lettered_at IS NULL`).bind(id, claim, now()).run();
  return { status: 'processed' };
}

export async function heldPaymentWebhooks(db) {
  const rows = await db.prepare(`SELECT * FROM (
    SELECT w.id,'toss' AS provider,a.order_id,w.last_error_code,w.dead_lettered_at
      FROM site_pg_webhook_inbox w LEFT JOIN site_payment_attempts a ON a.pg_order_id=w.pg_order_id
      WHERE w.state='pending' AND w.dead_lettered_at IS NOT NULL
    UNION ALL
    SELECT id,payment_provider,order_id,last_error_code,dead_lettered_at FROM site_shop_webhook_inbox
      WHERE state='pending' AND dead_lettered_at IS NOT NULL
    ) ORDER BY dead_lettered_at,id LIMIT 100`).all();
  return rows.results.map(row => ({ id: row.id, provider: row.provider, orderId: row.order_id,
    reasonCode: row.last_error_code, heldAt: new Date(row.dead_lettered_at * 1000).toISOString() }));
}

export function requeueHeldPaymentWebhook(db, provider, id) {
  const table = provider === 'toss' ? TOSS_INBOX : SHOP_INBOX;
  const scope = provider === 'toss' ? '' : 'AND payment_provider=?3';
  const statement = db.prepare(`UPDATE ${table} SET retry_attempts=0,retry_after=0,last_error_code=NULL,
    dead_lettered_at=NULL,updated_at=?2 WHERE id=?1 AND state='pending' AND dead_lettered_at IS NOT NULL ${scope} RETURNING id`);
  return provider === 'toss' ? statement.bind(id, now()) : statement.bind(id, now(), provider);
}
