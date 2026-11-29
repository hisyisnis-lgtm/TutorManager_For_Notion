import { Link } from 'react-router-dom';
import { CaretRightIcon } from '@phosphor-icons/react';
import { refundSessions, formatSessions, isSpecialPayment, isTimePayment, paymentDisplayAmount } from '../../api/payments.js';
import { formatKRW } from '../../utils/dateUtils.js';
import { stripEmoji } from '../../utils/stringUtils.js';
import { specialClassTopic } from '../../utils/specialClassIdentity.js';
import { TEXT_PRIMARY, TEXT_SECONDARY, STATUS_ERROR_TEXT } from '../../constants/theme.js';

export default function PaymentCard({ payment, studentNameMap, classTypeMap, hideStudentName = false }) {
  const studentName = payment.studentIds.map(id => studentNameMap[id]).filter(Boolean).join(', ');
  const displayName = studentName || payment.guestName || payment.note || '학생 없음';
  const special = isSpecialPayment(payment);
  const timePayment = isTimePayment(payment);
  const classTypeName = special ? payment.specialName || '결제 항목' : payment.classTypeId ? classTypeMap[payment.classTypeId]?.title : null;
  const titleHasItemDate = special && specialClassTopic(classTypeName, payment.specialDate) !== classTypeName.trim();
  const itemDate = special && payment.specialDate && !titleHasItemDate ? '항목 일자 ' + payment.specialDate.replaceAll('-', '.') : null;
  const amount = formatKRW(paymentDisplayAmount(payment));
  const hours = timePayment ? formatSessions(payment.sessionCount) + '시간 · ' : '';
  const date = payment.paymentDate?.replaceAll('-', '.') || '';
  const title = hideStudentName ? hours + amount : stripEmoji(displayName);
  const status = payment.refundAmount > 0 ? ((payment.actualAmount || 0) > payment.refundAmount ? '부분환불' : '전액환불') : stripEmoji(payment.paymentStatus || '완료');
  return <li className="border-b border-gray-200 last:border-b-0">
    <Link to={'/payments/' + payment.id} className="block px-4 py-3.5">
      <span className="flex items-center justify-between gap-3">
        <span className="min-w-0 text-base font-semibold leading-[26px]" style={{ color: TEXT_PRIMARY }}>{title}</span>
        <CaretRightIcon size={18} weight="bold" style={{ color: TEXT_SECONDARY }} />
      </span>
      {!hideStudentName && <p className="mt-1 text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>{hours + amount}{classTypeName ? ' · ' + stripEmoji(classTypeName) : ''}</p>}
      {special && (hideStudentName || itemDate) && <p className="mt-1 text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>{[hideStudentName ? stripEmoji(classTypeName) : null, itemDate].filter(Boolean).join(' · ')}</p>}
      <p className="mt-1 text-sm leading-[22px] tabular-nums" style={{ color: TEXT_SECONDARY }}>{[date ? (special ? '결제일 ' : '') + date : null, payment.paymentMethod].filter(Boolean).join(' · ')}</p>
      <p className="mt-1 text-xs leading-[18px]" style={{ color: payment.unpaid > 0 ? STATUS_ERROR_TEXT : TEXT_SECONDARY }}>{status}{payment.unpaid > 0 ? ' · 미수금 ' + formatKRW(payment.unpaid) : ''}</p>
      {payment.refundAmount > 0 && <p className="mt-1 text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>환불 −{formatKRW(payment.refundAmount)}{timePayment && refundSessions(payment) > 0 ? ' · ' + formatSessions(refundSessions(payment)) + '시간' : ''}</p>}
    </Link>
  </li>;
}
