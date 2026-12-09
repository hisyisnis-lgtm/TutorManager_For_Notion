import { readBusinessShop } from './businessShopAnalytics.js';

// 운영 원기록을 집계한다. 익명 방문 ID와 학생/게임 계정을 연결하지 않는다.
const DAY = 86400000;
const CONSULT_DB = '324838fa-f2a6-815d-99a7-ff165e8f78aa';
const PAYMENT_DB = '314838fa-f2a6-8154-935b-edd3d2fbea83';
const MAX_RECORDS = 5000;
const READ_BUDGET_MS = 20000;
const REQUEST_GAP_MS = 350;
const readTimeout = () => new Error('운영 기록 조회 시간이 초과됐습니다. 다시 시도해주세요.');

// 수동 운영 집계 한 번의 상담·결제 pagination이 같은 예산/요청 간격을 공유한다.
// 테스트의 집계 기준일(options.now)과 실제 경과 시간(clock)을 분리한다.
function createReadBudget({ clock = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const deadline = clock() + READ_BUDGET_MS;
  let lastStarted = null;
  const remaining = () => {
    const ms = deadline - clock();
    if (ms <= 0) throw readTimeout();
    return ms;
  };
  return {
    async pace() {
      const gap = lastStarted === null ? 0 : Math.max(0, REQUEST_GAP_MS - (clock() - lastStarted));
      if (gap >= remaining()) throw readTimeout();
      if (gap) await sleep(gap);
      remaining();
      lastStarted = clock();
    },
    async run(operation, maxMs = 15000) {
      const timeoutMs = Math.min(maxMs, remaining());
      const controller = new AbortController();
      let timer;
      const timeout = new Promise((_resolve, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(readTimeout()); }, timeoutMs);
      });
      try {
        const value = await Promise.race([operation(controller.signal), timeout]);
        remaining();
        return value;
      } finally { clearTimeout(timer); }
    },
  };
}
const key = value => String(value || '').replaceAll('-', '').toLowerCase();
const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
function time(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)) return null;
  const stamp = Date.parse(value.length === 10 ? `${value}T00:00:00+09:00` : value);
  return Number.isFinite(stamp) ? stamp : null;
}
const kstDay = stamp => new Date(stamp + 9 * 3600000).toISOString().slice(0, 10);
function uniquePages(pages) {
  return [...new Map(pages.filter(p => p?.id && !p.archived && !p.in_trash).map(p => [key(p.id), p])).values()];
}
function relations(property) {
  if (property?.has_more) throw new Error('관계 기록을 모두 확인할 수 없습니다.');
  return [...new Set((property?.relation || []).map(item => key(item.id)).filter(Boolean))];
}

export function summarizeOperations(consultPages, paymentPages, { days = 7, now = Date.now() } = {}) {
  const quality = { undatedConsults: 0, createdTimeFallback: 0, uncertainPaymentRecords: 0, uncertainStudents: 0, ambiguousConsults: 0, ambiguousPayments: 0 };
  const consults = uniquePages(consultPages).map(page => {
    const p = page.properties || {};
    const applied = time(p['신청 일시']?.date?.start);
    const at = applied ?? time(page.created_time);
    if (at === null) quality.undatedConsults++;
    else if (applied === null) quality.createdTimeFallback++;
    const students = relations(p['학생']);
    if (students.length > 1) quality.ambiguousConsults++;
    return { id: key(page.id), at, dateOnly: applied !== null && p['신청 일시'].date.start.length === 10,
      student: students.length === 1 ? students[0] : null, closed: p['상태']?.select?.name === '불발' };
  });
  const paid = [], uncertainStudents = new Set();
  for (const page of uniquePages(paymentPages)) {
    const p = page.properties || {};
    const students = relations(p['학생']);
    const hours = number(p['시간 회차']?.number);
    const received = number(p['실제 결제 금액']?.number);
    const expected = number(p['결제 금액']?.formula?.number);
    const refunded = number(p['환불 금액']?.number) ?? 0;
    const at = time(p['결제일']?.date?.start);
    // 미납/부분납부/시간 없는 수납은 수업 등록으로 세지 않는다.
    if (received === 0 || hours === 0 || (received !== null && expected !== null && received < expected)) continue;
    if (students.length > 1) {
      quality.ambiguousPayments++;
      students.forEach(student => uncertainStudents.add(student));
      continue;
    }
    if (received === null || hours === null || expected === null || received < 0 || hours < 0 || expected <= 0 || at === null || !students.length) {
      quality.uncertainPaymentRecords++;
      students.forEach(student => uncertainStudents.add(student));
      continue;
    }
    if (at >= now) continue;
    for (const student of students) paid.push({ id: key(page.id), student, at, dateOnly: p['결제일'].date.start.length === 10, fullyRefunded: refunded >= received });
  }
  quality.uncertainStudents = uncertainStudents.size;
  // 같은 학생의 여러 결제는 최초 1건만. 시각을 모르는 기록이 있으면 '첫' 등록을 단정하지 않는다.
  const firstPayments = new Map();
  for (const payment of paid.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))) {
    if (!uncertainStudents.has(payment.student) && !firstPayments.has(payment.student)) firstPayments.set(payment.student, payment);
  }
  const consultsByStudent = new Map();
  for (const c of consults) {
    if (!c.student || c.at === null || c.closed) continue;
    if (!consultsByStudent.has(c.student)) consultsByStudent.set(c.student, []);
    consultsByStudent.get(c.student).push(c);
  }
  for (const list of consultsByStudent.values()) list.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  const attributed = new Map(), attributedStudents = new Set();
  for (const payment of firstPayments.values()) {
    // 명시된 학생 relation만 사용한다. 결제에 시각이 없으면 같은 KST 날짜까지
    // 일자 단위로 연결하고 실제 선후 시각을 확인하지 못했음을 별도로 표시한다.
    const match = (consultsByStudent.get(payment.student) || []).find(c => c.at < now && (
      payment.dateOnly ? kstDay(c.at) <= kstDay(payment.at) : c.at <= payment.at));
    if (match) {
      attributed.set(match.id, { ...payment, sameDayOrderUnknown: (payment.dateOnly || match.dateOnly) && kstDay(match.at) === kstDay(payment.at) });
      attributedStudents.add(payment.student);
    }
  }
  const period = (start, end) => {
    const cohort = consults.filter(c => c.at !== null && c.at >= start && c.at < end);
    const registrations = [...firstPayments.values()].filter(p => p.at >= start && p.at < end);
    const converted = cohort.filter(c => attributed.has(c.id));
    return {
      consultations: cohort.length,
      closedConsultations: cohort.filter(c => c.closed).length,
      convertedConsultations: converted.length,
      sameDayOrderUnknown: converted.filter(c => attributed.get(c.id).sameDayOrderUnknown).length,
      conversionRate: cohort.length ? converted.length / cohort.length : null,
      firstRegistrations: registrations.length,
      fullyRefundedFirstRegistrations: registrations.filter(p => p.fullyRefunded).length,
      registrationsWithoutConsult: registrations.filter(p => !attributedStudents.has(p.student)).length,
      // 운영 원기록에 채널이 없으므로 방문 채널을 추측하여 붙이지 않는다.
      unknownSourceConsultations: cohort.length,
    };
  };
  const start = now - days * DAY;
  return { status: 'ready', ...period(start, now), previous: period(start - days * DAY, start), quality,
    source: 'unknown', windowStart: new Date(start).toISOString() };
}

export function summarizeMemberActivity(rows, { days = 7, now = Date.now() } = {}) {
  const start = now - days * DAY;
  let updatedAccounts = 0, laterDayAccounts = 0, newAccounts = 0, invalidRecords = 0;
  // ID·닉네임·게임 내용은 조회하지 않는다. 한 행은 현재 남아 있는 회원 계정 하나다.
  for (const row of rows) {
    const created = time(row.created_at), seen = time(row.last_seen_at);
    if (created === null || seen === null || seen < created || created >= now || seen >= now) { invalidRecords++; continue; }
    if (created >= start) newAccounts++;
    if (seen >= start) {
      updatedAccounts++;
      if (kstDay(seen) > kstDay(created)) laterDayAccounts++;
    }
  }
  return { status: 'ready', updatedAccounts, laterDayAccounts, newAccounts, invalidRecords, timezone: 'Asia/Seoul' };
}

async function readJson(response, signal) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('기록 응답을 읽을 수 없습니다.');
  const decoder = new TextDecoder();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  let text = '', size = 0;
  try {
    while (true) {
      if (signal.aborted) throw readTimeout();
      const { value, done } = await reader.read();
      if (signal.aborted) throw readTimeout();
      if (done) break;
      size += value.byteLength;
      if (size > 4 * 1024 * 1024) { await reader.cancel(); throw new Error('기록 조회량이 상한을 넘었습니다.'); }
      text += decoder.decode(value, { stream: true });
    }
    return { data: JSON.parse(text + decoder.decode()), bytes: size };
  } finally { signal.removeEventListener('abort', cancel); reader.releaseLock(); }
}

export async function queryOperationPages(token, database, fetcher = fetch, runtime = {}) {
  if (!token) throw new Error('운영 기록 연결이 필요합니다.');
  const budget = runtime.budget ?? createReadBudget(runtime);
  const pages = [], cursors = new Set();
  let cursor, requests = 0, bytes = 0;
  do {
    if (++requests > 50) throw new Error('전체 이력을 확인할 수 있는 조회 상한을 넘었습니다.');
    await budget.pace();
    const decoded = await budget.run(async signal => {
      const response = await fetcher(`https://api.notion.com/v1/databases/${database}/query`, {
        method: 'POST', redirect: 'manual', signal,
        headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
        body: JSON.stringify({ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }),
      });
      if (!response.ok) { await response.body?.cancel(); throw new Error('운영 기록을 불러오지 못했습니다.'); }
      return readJson(response, signal);
    });
    bytes += decoded.bytes;
    if (bytes > 8 * 1024 * 1024) throw new Error('전체 이력을 확인할 수 있는 조회 용량을 넘었습니다.');
    const result = decoded.data;
    if (!Array.isArray(result.results) || typeof result.has_more !== 'boolean') throw new Error('운영 기록 응답을 확인할 수 없습니다.');
    // 응답에 따라온 이름·전화·본문·메모·첨부를 페이지 사이에 보존하지 않는다.
    pages.push(...result.results.map(page => {
      const p = page.properties || {};
      return { id: page.id, archived: page.archived, in_trash: page.in_trash, created_time: page.created_time,
        properties: {
          '학생': { relation: (p['학생']?.relation || []).map(r => ({ id: r.id })), has_more: p['학생']?.has_more },
          '신청 일시': { date: { start: p['신청 일시']?.date?.start } },
          '상태': { select: { name: p['상태']?.select?.name } },
          '결제일': { date: { start: p['결제일']?.date?.start } },
          '시간 회차': { number: p['시간 회차']?.number },
          '실제 결제 금액': { number: p['실제 결제 금액']?.number },
          '결제 금액': { formula: { number: p['결제 금액']?.formula?.number } },
          '환불 금액': { number: p['환불 금액']?.number },
        } };
    }));
    if (pages.length > MAX_RECORDS) throw new Error('전체 이력을 확인할 수 있는 조회 상한을 넘었습니다.');
    cursor = result.has_more ? result.next_cursor : null;
    if (result.has_more && (!cursor || cursors.has(cursor))) throw new Error('기록 페이지를 모두 확인할 수 없습니다.');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return pages;
}

export async function queryOperationalAnalytics(env, options, fetcher = fetch, runtime = {}) {
  const budget = createReadBudget(runtime);
  const businessOnly = options.scope === 'business';
  const [business, members, shop] = await Promise.allSettled([
    (async () => {
      const consults = await queryOperationPages(env.NOTION_TOKEN, CONSULT_DB, fetcher, { budget });
      const payments = await queryOperationPages(env.NOTION_TOKEN, PAYMENT_DB, fetcher, { budget });
      return summarizeOperations(consults, payments, options);
    })(),
    businessOnly ? Promise.resolve(null) : (async () => {
      if (!env.GAME_DB) throw new Error('회원 기록 연결이 필요합니다.');
      // D1은 AbortSignal을 받지 않지만, 늦은 결과가 HTTP 응답을 무한히 붙잡지 않게 한다.
      const result = await budget.run(() => env.GAME_DB.prepare('SELECT created_at, last_seen_at FROM game_users LIMIT 5001').all(), READ_BUDGET_MS);
      if (!Array.isArray(result.results) || result.results.length > MAX_RECORDS) throw new Error('회원 기록 조회 상한을 넘었습니다.');
      return summarizeMemberActivity(result.results, options);
    })(),
    businessOnly ? budget.run(() => readBusinessShop(env.GAME_DB, { days: options.days, now: options.now ?? Date.now() }), 5000) : Promise.resolve(null),
  ]);
  return { days: options.days, generatedAt: new Date(options.now ?? Date.now()).toISOString(),
    business: business.status === 'fulfilled' ? business.value : { status: 'unavailable', message: '상담·등록 원기록을 모두 확인하지 못했습니다. 연결과 기록 상태를 확인한 뒤 다시 시도해주세요.' },
    ...(businessOnly ? {
      shop: shop.status === 'fulfilled' ? shop.value : { status: 'unavailable', message: '교재 결제 기록을 불러오지 못했습니다.' },
    } : {
      members: members.status === 'fulfilled' ? members.value : { status: 'unavailable', message: '게임 회원 기록을 불러오지 못했습니다. 다시 시도해주세요.' },
    }),
  };
}
