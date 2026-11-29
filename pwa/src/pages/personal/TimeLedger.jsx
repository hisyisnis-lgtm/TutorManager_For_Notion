import { useState } from 'react';
import { Button } from '../../components/shadcn/button.jsx';
import SectionHeading from '../../components/ui/SectionHeading.jsx';
import { formatDuration } from '../../utils/dateUtils.js';
import { TEXT_PRIMARY, TEXT_SECONDARY, TEXT_TERTIARY, BG_CARD, PRIMARY_BG, BORDER_SUBTLE } from '../../constants/theme.js';

const hoursText = hours => Number.isFinite(hours) ? formatDuration(hours * 60) : '확인 필요';
const dateText = date => date && Number.isFinite(Date.parse(date))
  ? new Date(date).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' }) : '날짜 미등록';
const exemptions = { cancelled: '취소', makeup: '보강', free: '무료 수업' };

function LedgerRow({ row }) {
  const payment = row.kind === 'payment';
  const label = payment ? '충전 기록' : exemptions[row.exemption] || (row.state === 'scheduled' ? '예정 수업' : row.state === 'used' ? '사용한 수업' : '수업 기록');
  return (
    <li style={{ padding: '12px 0', borderTop: `1px solid ${BORDER_SUBTLE}`, listStyle: 'none' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY }}>{label}</span>
        <span style={{ fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY, flexShrink: 0 }} className="tabular-nums">
          {payment ? hoursText(row.effectiveHours) : hoursText(row.hours)}
        </span>
      </div>
      <p style={{ margin: '4px 0 0', fontSize: 12, color: TEXT_TERTIARY }}>{dateText(row.date)}</p>
      {payment && <p style={{ margin: '4px 0 0', fontSize: 13, color: TEXT_SECONDARY }}>
        등록 {hoursText(row.hours)} · 현재 반영 {hoursText(row.effectiveHours)}
      </p>}
      {payment && row.reductionKind === 'refund' && <p style={{ margin: '4px 0 0', fontSize: 13, color: TEXT_SECONDARY }}>
        환불로 줄어든 시간 {hoursText(row.reductionHours)} · {dateText(row.refundDate)}
      </p>}
      {payment && row.reductionKind === 'unreflected' && <p style={{ margin: '4px 0 0', fontSize: 13, color: TEXT_SECONDARY }}>
        반영 대기 {hoursText(row.reductionHours)} · 충전 확인 후 반영돼요.
      </p>}
      {payment && row.reductionKind === 'unknown' && <p style={{ margin: '4px 0 0', fontSize: 13, color: TEXT_SECONDARY }}>
        등록 시간과 반영 시간의 차이를 선생님께 확인해주세요.
      </p>}
      {!payment && row.hours === 0 && <p style={{ margin: '4px 0 0', fontSize: 13, color: TEXT_SECONDARY }}>차감되지 않은 수업이에요.</p>}
    </li>
  );
}

export default function TimeLedger({ ledger }) {
  const [visible, setVisible] = useState(10);
  if (!ledger) return (
    <section style={{ marginBottom: 24 }} aria-label="수업 시간 내역">
      <SectionHeading>수업 시간 내역</SectionHeading>
      <p style={{ fontSize: 14, color: TEXT_SECONDARY }}>시간 내역을 아직 확인하지 못했어요. 새로고침 후 다시 확인해주세요.</p>
    </section>
  );
  const { summary, rows, issues } = ledger;
  return (
    <section style={{ marginBottom: 24 }} aria-label="수업 시간 내역">
      <SectionHeading>수업 시간 내역</SectionHeading>
      <div style={{ padding: 16, background: BG_CARD, borderRadius: 12, boxShadow: 'var(--shadow-border)' }}>
        <dl style={{ margin: 0 }}>
          {[
            ['남은 수업 시간(예정 포함)', summary.remainingHours],
            ['예정 수업', summary.scheduledHours],
          ].map(([label, hours]) => <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0' }}>
            <dt style={{ fontSize: 13, color: TEXT_SECONDARY }}>{label}</dt>
            <dd className="tabular-nums" style={{ margin: 0, flexShrink: 0, fontSize: 16, fontWeight: 600, color: TEXT_PRIMARY }}>{hoursText(hours)}</dd>
          </div>)}
        </dl>
        <p style={{ margin: '8px 0 0', fontSize: 12, lineHeight: 1.6, color: TEXT_SECONDARY }}>
          남은 시간에는 예정된 수업이 포함돼요.
        </p>
        {summary.remainingHours < 0 && <p style={{ margin: '8px 0 0', fontSize: 13, color: TEXT_SECONDARY }}>
          반영된 충전보다 수업 시간이 많아요. 선생님께 시간 내역을 확인해주세요.
        </p>}
        <p style={{ margin: '12px 0 0', fontSize: 13, color: TEXT_SECONDARY }}>
          반영된 충전 {hoursText(summary.creditedHours)} · 사용한 시간 {hoursText(summary.completedHours)}
        </p>
      </div>
      {ledger.status === 'needs_review' && <div role="status" style={{ marginTop: 12, padding: 12, borderRadius: 12, background: PRIMARY_BG, color: TEXT_PRIMARY }}>
        <p style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>기록 확인이 필요해요</p>
        {issues.includes('usage_mismatch') && <p style={{ margin: '6px 0 0', fontSize: 13 }}>
          수업 기록과 사용 합계에 {hoursText(Math.abs(summary.differenceHours))} 차이가 있어요. 선생님께 과거 기록을 확인해주세요.
        </p>}
        {issues.includes('missing_dates') && <p style={{ margin: '6px 0 0', fontSize: 13 }}>날짜가 등록되지 않은 기록이 있어요.</p>}
        {issues.some(issue => issue.endsWith('_unconfirmed')) && <p style={{ margin: '6px 0 0', fontSize: 13 }}>일부 시간의 반영 내역을 확인하지 못했어요.</p>}
      </div>}
      <p style={{ margin: '12px 0', fontSize: 12, lineHeight: 1.6, color: TEXT_TERTIARY }}>
        현재 등록된 기록 기준이에요. 이전에 지워지거나 빠진 기록은 확인되지 않을 수 있어요. 시간은 소수 둘째 자리까지 표시해요.
      </p>
      {!rows.length ? <p style={{ fontSize: 14, color: TEXT_SECONDARY }}>아직 등록된 시간 내역이 없어요.</p> : <>
        <ul aria-label="충전과 수업 기록" style={{ margin: 0, padding: '0 12px', background: BG_CARD, borderRadius: 12 }}>
          {rows.slice(0, visible).map(row => <LedgerRow key={`${row.kind}:${row.id}`} row={row} />)}
        </ul>
        {visible < rows.length && <Button variant="outline" className="mt-3 w-full" onClick={() => setVisible(count => count + 20)}>
          이전 기록 더 보기 ({rows.length - visible}건)
        </Button>}
      </>}
    </section>
  );
}
