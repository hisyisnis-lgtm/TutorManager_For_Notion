import { useCallback, useMemo, useState } from 'react';
import DatePickerField from '../ui/DatePickerField.jsx';
import { useData } from '../../context/DataContext.jsx';
import useClassMonthSchedule from '../../hooks/useClassMonthSchedule.js';
import { formatTime, todayKST, toDatetimeLocal } from '../../utils/dateUtils.js';
import { isSpecialClassType } from '../../utils/classTypeKind.js';
import { specialClassTopic } from '../../utils/specialClassIdentity.js';
import { stripEmoji } from '../../utils/stringUtils.js';

/** Read-only schedule context; the final save still runs the normal conflict check. */
export default function ClassDatePickerField({ onOpenChange, onVisibleMonthChange, ...props }) {
  const { studentNameMap, classTypeMap } = useData();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => (props.value || todayKST()).slice(0, 7));
  const resource = useClassMonthSchedule(month, open);
  const events = useMemo(() => (resource.data || []).flatMap(cls => {
    if (!cls.datetime || !Number.isFinite(new Date(cls.datetime).getTime())) return [];
    const date = toDatetimeLocal(cls.datetime).slice(0, 10);
    const type = classTypeMap[cls.classTypeId];
    const special = isSpecialClassType(type);
    const names = (cls.studentIds || []).map(id => studentNameMap[id]).filter(Boolean).join(', ');
    const title = special
      ? specialClassTopic(cls.title || type.title || '특강', date)
      : names || cls.title || '학생 미정';
    const end = cls.endTime || (Number(cls.duration) > 0
      ? new Date(new Date(cls.datetime).getTime() + Number(cls.duration) * 60000).toISOString() : '');
    const cancelled = cls.notes?.includes('취소');
    const now = Date.now();
    const ongoing = !cancelled && end && now >= new Date(cls.datetime).getTime() && now < new Date(end).getTime();
    return [{ id: cls.id, date, startTime: formatTime(cls.datetime), endTime: end ? formatTime(end) : '', title,
      status: cancelled ? '취소' : ongoing ? '수업중' : stripEmoji(cls.status) }];
  }), [resource.data, studentNameMap, classTypeMap]);
  const handleOpenChange = useCallback(next => { setOpen(next); onOpenChange?.(next); }, [onOpenChange]);
  const handleMonthChange = useCallback(next => { setMonth(next); onVisibleMonthChange?.(next); }, [onVisibleMonthChange]);

  return <DatePickerField {...props} showSchedule events={events}
    eventsLoading={open && (resource.loading || resource.data === undefined || (resource.refreshing && resource.data.length === 0))}
    eventsRefreshing={resource.refreshing}
    eventsError={resource.error || resource.refreshError}
    onRetrySchedule={resource.refresh}
    onOpenChange={handleOpenChange} onVisibleMonthChange={handleMonthChange} />;
}
