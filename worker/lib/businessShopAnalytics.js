const DAY = 86400000;

export async function readBusinessShop(db, { days, now }) {
  if (!db) throw new Error('교재 결제 기록 연결이 필요합니다.');
  const iso = time => new Date(time).toISOString();
  const end = iso(now);
  const boundary = iso(now - days * DAY);
  const start = iso(now - 2 * days * DAY);
  // 승인과 환불은 각각 확정 시각에 반영한다. 지출처럼 두 기간 중 어느 쪽에도 중복 포함하지 않는다.
  const { results } = await db.prepare(`
    WITH activity AS (
      SELECT created_at AS at, 'order' AS kind, 0 AS value
      FROM site_shop_orders WHERE pg_environment = 'live' AND created_at >= ?1 AND created_at < ?3
      UNION ALL
      SELECT approved_at, 'paid', amount
      FROM site_shop_orders
      WHERE pg_environment = 'live' AND status IN ('paid', 'partially_refunded', 'refunded')
        AND approved_at >= ?1 AND approved_at < ?3
      UNION ALL
      SELECT r.approved_at, 'refund', r.approved_amount
      FROM site_shop_refunds r JOIN site_shop_orders o ON o.id = r.order_id
      WHERE o.pg_environment = 'live' AND r.state = 'completed' AND r.approved_amount > 0
        AND r.approved_at >= ?1 AND r.approved_at < ?3
    )
    SELECT CASE WHEN at < ?2 THEN 'previous' ELSE 'current' END AS period,
      kind, COUNT(*) AS count, SUM(value) AS amount
    FROM activity GROUP BY period, kind
  `).bind(start, boundary, end).all();
  if (!Array.isArray(results)) throw new Error('교재 결제 집계 응답을 확인할 수 없습니다.');
  const empty = () => ({ ordersCreated: 0, paidOrders: 0, grossAmount: 0, refunds: 0, refundedAmount: 0, netAmount: 0 });
  const report = { status: 'ready', current: empty(), previous: empty() };
  for (const row of results) {
    const { period, kind, count, amount } = row;
    if (!['previous', 'current'].includes(period) || !['order', 'paid', 'refund'].includes(kind)
      || !Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(amount) || amount < 0) {
      throw new Error('교재 결제 집계 응답을 확인할 수 없습니다.');
    }
    const value = report[period];
    if (kind === 'order') value.ordersCreated = count;
    if (kind === 'paid') { value.paidOrders = count; value.grossAmount = amount; }
    if (kind === 'refund') { value.refunds = count; value.refundedAmount = amount; }
  }
  for (const value of [report.current, report.previous]) value.netAmount = value.grossAmount - value.refundedAmount;
  return report;
}
