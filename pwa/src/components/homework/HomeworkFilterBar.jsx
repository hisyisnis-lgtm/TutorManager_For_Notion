import SearchInput from '../ui/SearchInput.jsx';
import SelectField from '../ui/SelectField.jsx';
import { TEXT_PRIMARY, BG_SECTION_ALT, BG_CARD,
  TEXT_SECONDARY } from '../../constants/theme.js';

/**
 * HomeworkFilterBar — 숙제 검색 + 월별/상태별 필터
 * 강사용 StudentHomeworkPage, 학생용 PersonalPage 공용
 *
 * props:
 *   searchText / onSearchChange
 *   searchType: 'title' | 'content'  — 검색 타입 (pillMode에서만 표시)
 *   onSearchTypeChange
 *   filterMonth / onMonthChange
 *   filterStatus / onStatusChange
 *   availableMonths: string[]  — 'YYYY-MM' 형식, 내림차순
 *   hideStatus: bool           — 상태 Select 숨김 (기본 false)
 *   pillMode: bool             — 월 필터를 pill 칩으로 표시 (기본 false)
 *   showSearchType: bool       — 검색 타입 토글 표시 (기본 false)
 */
export default function HomeworkFilterBar({
  searchText,
  onSearchChange,
  searchType = 'title',
  onSearchTypeChange,
  filterMonth,
  onMonthChange,
  filterStatus,
  onStatusChange,
  availableMonths = [],
  hideStatus = false,
  pillMode = false,
  showSearchType = false }) {

  const monthOptions = [
    { value: '', label: '전체 기간' },
    ...availableMonths.map((m) => {
      const [y, mo] = m.split('-');
      return { value: m, label: `${y}년 ${Number(mo)}월` };
    }),
  ];

  const statusOptions = [
    { value: '', label: '전체 상태' },
    { value: '미제출', label: '미제출' },
    { value: '제출완료', label: '제출완료' },
    { value: '피드백완료', label: '피드백완료' },
  ];

  const searchPlaceholder = searchType === 'content' ? '숙제 내용 검색' : '숙제 이름 검색';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* 검색 + 검색 타입 토글 */}
      <div style={{ display: 'flex', gap: 6 }}>
        <SearchInput
          placeholder={searchPlaceholder}
          value={searchText}
          onChange={(e) => onSearchChange(e.target.value)}
          className="flex-1"
        />
        {showSearchType && onSearchTypeChange && (
          <div role="group" aria-label="검색 범위" style={{ display: 'flex', borderRadius: 12, overflow: 'hidden', flexShrink: 0 }}>
            {[{ value: 'title', label: '제목' }, { value: 'content', label: '내용' }].map(({ value, label }) => (
              <button
                key={value}
                type="button"
                onClick={() => onSearchTypeChange(value)}
                aria-pressed={searchType === value}
                style={{
                  height: 48, padding: '0 12px', border: 'none', cursor: 'pointer',
                  fontSize: 14, fontWeight: searchType === value ? 600 : 400,
                  background: searchType === value ? BG_SECTION_ALT : 'transparent',
                  color: searchType === value ? TEXT_PRIMARY : TEXT_SECONDARY,
                  transition: 'background 150ms ease-out, color 150ms ease-out',
                  WebkitTapHighlightColor: 'transparent' }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 월 필터 — pill 칩 모드 */}
      {pillMode && availableMonths.length >= 1 && (
        <div style={{
          display: 'flex', gap: 4, overflowX: 'auto', background: BG_SECTION_ALT, borderRadius: 12,
          scrollbarWidth: 'none', msOverflowStyle: 'none', padding: 4 }}>
          {['', ...availableMonths].map((m) => {
            const isActive = filterMonth === m;
            let label = '전체';
            if (m) {
              label = m.replace('-', '.');
            }
            return (
              <button
                key={m}
                type="button"
                onClick={() => onMonthChange(m)}
                aria-pressed={isActive}
                className=""
                style={{
                  flexShrink: 0,
                  minHeight: 44, padding: '0 14px', borderRadius: 8,
                  border: 'none',
                  background: isActive ? BG_CARD : 'transparent',
                  color: isActive ? TEXT_PRIMARY : TEXT_SECONDARY,
                  fontSize: 13, fontWeight: isActive ? 600 : 400,
                  cursor: 'pointer',
                  WebkitTapHighlightColor: 'transparent',
                  transitionProperty: 'background, color, border-color',
                  transitionDuration: '150ms',
                  transitionTimingFunction: 'ease-out' }}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      {/* 월 + 상태 필터 — Select 드롭다운 모드 */}
      {!pillMode && (
        <div style={{ display: 'flex', gap: 8 }}>
          <SelectField
            value={filterMonth}
            onChange={onMonthChange}
            options={monthOptions}
            className="flex-1"
          />
          {!hideStatus && (
            <SelectField
              value={filterStatus}
              onChange={onStatusChange}
              options={statusOptions}
              className="flex-1"
            />
          )}
        </div>
      )}
    </div>
  );
}
