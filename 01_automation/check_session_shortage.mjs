// check_session_shortage.mjs
// 학생별 누적 결제 시간을 오래된 수업부터 충당하여,
// 결제 시간을 초과하는 수업에 '회차부족_감지' 체크박스를 설정합니다.
//
// 동작 규칙:
// - 완료·예정 수업: 날짜 순으로 누적하여 결제 초과 시 true, 추가 결제로 충당되면 false
// - 시간 회차 수식이 0인 특강·무료·보강·취소 수업: 항상 false

import { createNotionClient, runWithAlert, sleep, loadPaidSessions } from './notion_utils.mjs';
import { calculateSessionWarnings } from './session_shortage.mjs';
import { runNotionWebhookJob } from './notion_webhook_job.mjs';

const TOKEN = process.env.NOTION_TOKEN;
const CLASSES_DB = '314838fa-f2a6-81bc-8b67-d9e1c8fb7ecb';
const STUDENTS_DB = '314838fa-f2a6-8143-a6c7-e59c50f3bbdb';
const PAYMENTS_DB = '314838fa-f2a6-8154-935b-edd3d2fbea83';

if (!TOKEN) {
  console.error('NOTION_TOKEN 환경변수가 설정되지 않았습니다.');
  process.exit(1);
}

const { notion: api, queryAll } = createNotionClient(TOKEN);


async function main() {
  const now = new Date();

  // 1. 전체 학생 조회 → studentId: paid 맵
  const studentPages = await queryAll(STUDENTS_DB);
  const paidByStudent = await loadPaidSessions(queryAll, PAYMENTS_DB);
  const studentPaid = new Map(); // studentId → 결제 시간 회차 합계(환불 차감 반영)
  for (const s of studentPages) {
    studentPaid.set(s.id, paidByStudent.get(s.id) ?? 0);
  }
  console.log(`학생 ${studentPaid.size}명 조회 완료`);

  // 2. 전체 수업 조회 (수업 일시 오름차순)
  const allSessions = await queryAll(
    CLASSES_DB,
    undefined,
    [{ property: '수업 일시', direction: 'ascending' }]
  );
  console.log(`수업 ${allSessions.length}개 조회 완료`);

  // 3. 실제 차감 수식으로 계산을 마친 후에만 체크박스를 변경한다.
  const sessionWarnings = calculateSessionWarnings(allSessions, studentPaid, now);

  // 4. 체크박스 업데이트 (변경 필요한 항목만)
  let updated = 0;
  for (const session of allSessions) {
    const p = session.properties;
    const shouldWarn = sessionWarnings.get(session.id) ?? false;

    const current = p['회차부족_감지']?.checkbox ?? false;
    if (shouldWarn !== current) {
      await api('PATCH', `/pages/${session.id}`, {
        properties: { '회차부족_감지': { checkbox: shouldWarn } },
      });
      updated++;
      await sleep(350); // Notion API Rate Limit 대응 (초당 3회)
    }
  }

  console.log(`✅ 완료: ${updated}개 수업 업데이트`);
}

runWithAlert('check_session_shortage.mjs', () => runNotionWebhookJob('session-shortage-check', main));
