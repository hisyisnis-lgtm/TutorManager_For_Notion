// 실제 수업시간과 구분되는 Notion 시간 회차 수식만으로 부족 표시를 계산한다.
export function calculateSessionWarnings(allSessions, studentPaid, now = new Date()) {
  // 호출 계약의 기준 시각 검증은 유지하되, 시간이 지났다는 이유로 미충당 수업을 숨기지 않는다.
  if (!Number.isFinite(new Date(now).getTime())) throw new Error('회차 부족 검사의 기준 시각을 확인할 수 없습니다.');
  const warnings = new Map(allSessions.map(session => [session.id, false]));
  const byStudent = new Map();

  for (const session of allSessions) {
    const properties = session.properties || {};
    const studentIds = [...new Set((properties['학생']?.relation || []).map(row => row.id))]
      .filter(id => studentPaid.has(id));
    const datetime = properties['수업 일시']?.date?.start;
    const timestamp = datetime ? Date.parse(datetime) : NaN;
    if (!studentIds.length || !Number.isFinite(timestamp)) continue;
    const hours = properties['시간 회차']?.formula?.number;
    // 0은 특강·무료·보강·취소의 유효한 차감값이다. 실제 수업시간으로 복구하지 않는다.
    if (typeof hours !== 'number' || !Number.isFinite(hours) || hours < 0) {
      throw new Error('수업 시간 회차 수식을 확인할 수 없어 부족 표시를 변경하지 않았습니다.');
    }
    if (hours === 0) continue;
    for (const id of studentIds) {
      if (!byStudent.has(id)) byStudent.set(id, []);
      byStudent.get(id).push({ id: session.id, timestamp, hours });
    }
  }

  for (const [studentId, paid] of studentPaid) {
    if (typeof paid !== 'number' || !Number.isFinite(paid)) {
      throw new Error('결제 시간 회차를 확인할 수 없어 부족 표시를 변경하지 않았습니다.');
    }
    const sessions = byStudent.get(studentId) || [];
    let remaining = paid;
    // 결제 시간은 오래된 수업부터 충당한다. 완료 수업도 결제 전까지 부족 표시를 유지한다.
    for (const session of sessions.sort((a, b) => a.timestamp - b.timestamp)) {
      // 여러 참가자 중 한 명이라도 부족하면 해당 수업의 경고를 유지한다.
      warnings.set(session.id, warnings.get(session.id) || remaining < session.hours);
      remaining -= session.hours;
    }
  }
  return warnings;
}
