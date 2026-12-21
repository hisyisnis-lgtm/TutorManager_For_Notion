import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, Outlet, parsePath, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import ClassFormPage from './ClassFormPage.jsx';
import { createClass, updateClass, bulkCreateClasses } from '../api/classes.js';
import { getPage } from '../api/notionClient.js';
import { checkConflict, fetchTimeSlotsForTeacher } from '../api/bookingApi.js';
import { resolveSpecialClass } from '../api/specialClasses.js';
import { checkSpecialScheduleSetup } from '../api/specialClassSchedules.js';

const state = vi.hoisted(() => ({ refresh: vi.fn(), extraTypes: [], draftTopic: '즉석 특강', catalog: [
  { id: 'catalog1', name: '2026.12.09 · 현장 문화 특강', topic: '현장 문화 특강', date: '2026-12-09', amount: 120000, itemKind: '특강', active: true },
  { id: 'catalog2', name: '2026.12.10 · 다음 회화 특강', topic: '다음 회화 특강', date: '2026-12-10', amount: 90000, itemKind: '특강', active: true },
  { id: 'legacy', name: '지난 문화 특강', date: '', amount: 80000, itemKind: '특강', active: true },
] }));
vi.mock('../context/DataContext.jsx', () => ({ useData: () => ({
  students: [{ id: 'one', name: '도윤', status: '수강중' }, { id: 'two', name: '지민', status: '수강중' }],
  classTypes: [{ id: 'regular', title: '1:1 중국어', classType: '1:1', duration: 60, unitPrice: 50000 },
    { id: 'catalog1', title: '현장 문화 특강', classType: '특강', duration: 0, unitPrice: 120000 },
    { id: 'catalog2', title: '다음 회화 특강', classType: '특강', duration: 0, unitPrice: 90000 },
    { id: 'legacy', title: '지난 문화 특강', classType: '특강', duration: 0, unitPrice: 80000 },
    { id: 'materials', title: '교재 항목', classType: '교재·자료', duration: 60, unitPrice: 25000 },
    { id: 'event', title: '행사 항목', classType: '행사', duration: 60, unitPrice: 10000 },
    { id: 'other', title: '기타 항목', classType: '기타', duration: 60, unitPrice: 5000 }, ...state.extraTypes],
  remainingByStudent: { one: 8, two: 8 }, refresh: state.refresh,
}) }));
vi.mock('../api/classes.js', async importOriginal => ({ ...await importOriginal(), createClass: vi.fn(), updateClass: vi.fn(), bulkCreateClasses: vi.fn() }));
vi.mock('../api/notionClient.js', () => ({ getPage: vi.fn(), deletePage: vi.fn(), queryAll: vi.fn(), queryPage: vi.fn(), createPage: vi.fn(), updatePage: vi.fn(), getDatabase: vi.fn() }));
vi.mock('../api/bookingApi.js', () => ({ fetchTimeSlotsForTeacher: vi.fn(), checkConflict: vi.fn() }));
vi.mock('../api/specialClasses.js', () => ({ resolveSpecialClass: vi.fn(), checkSpecialClassSetup: vi.fn() }));
vi.mock('../api/specialClassSchedules.js', () => ({ checkSpecialScheduleSetup: vi.fn() }));
vi.mock('../hooks/useCachedResource.js', () => ({ invalidateCache: vi.fn() }));
// Keep form/date identity tests at the controlled value boundary; the real calendar has its own interaction suite.
vi.mock('../components/classes/ClassDatePickerField.jsx', () => ({ default: ({ value, onChange, label = '날짜', disabled, id, min, max }) =>
  <input id={id} type="date" aria-label={label} value={value || ''} disabled={disabled} min={min} max={max}
    onChange={event => onChange(event.target.value)} /> }));
vi.mock('../components/ui/SelectField.jsx', () => ({ default: ({ options, value, onChange, placeholder, disabled }) =>
  <select aria-label={placeholder} value={value || ''} disabled={disabled} onChange={event => onChange(event.target.value)}>
    <option value="">{placeholder}</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select> }));
vi.mock('../components/payments/SpecialClassPicker.jsx', () => ({ default: ({ value, onChange, onPendingChange, legacyName, draftName, resolvedItem, catalogKind, catalogDate }) => {
  const catalog = resolvedItem && !state.catalog.some(item => item.id === resolvedItem.id) ? [...state.catalog, resolvedItem] : state.catalog;
  const options = catalog.filter(item => item.id === value || ((!catalogKind || item.itemKind === catalogKind) && (!catalogDate || item.date === catalogDate)));
  return <div>
    <select aria-label="특강 선택" value={value || ''} onChange={event => onChange(options.find(item => item.id === event.target.value), { reason: 'select' })}>
      <option value="">{legacyName || draftName || '특강 선택'}</option>{options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    <button type="button" onClick={() => onChange({ id: '', name: state.draftTopic, topic: state.draftTopic, date: catalogDate || '', itemKind: catalogKind || '특강', amount: null, active: true }, { reason: 'draft' })}>새 특강 이름 확정</button>
    <button type="button" onClick={() => onPendingChange(true)}>다른 이름 입력 중</button>
    <button type="button" onClick={() => onPendingChange(false)}>기존 선택 복원</button>
  </div>;
} }));

const resolved = { id: 'created-catalog', name: '2026.12.09 · 즉석 정규화 특강', topic: '즉석 정규화 특강', date: '2026-12-09', amount: 0, itemKind: '특강', active: true };
const receipt = { id: 'class-one', properties: {
  제목: { title: [{ plain_text: '기존 특강 스냅샷' }] }, 학생: { relation: [{ id: 'one' }] },
  '수업 유형': { relation: [{ id: 'legacy' }] }, '수업 일시': { date: { start: '2026-12-08T17:30:00+09:00' } },
  '수업 시간(분)': { select: { name: '90' } }, 수강생: { rich_text: [{ plain_text: '미등록 수강생 A\n미등록 수강생 B' }] },
  '특이사항 메모': { rich_text: [{ plain_text: '기존 수업 메모' }] }, '수업 장소': { select: { name: '강남사무실' } },
} };
function ClassesArrival() {
  const location = useLocation(), navigationType = useNavigationType();
  return <p data-testid="class-arrival" data-state={JSON.stringify(location.state)} data-navigation-type={navigationType}>수업 목록 도착</p>;
}
function MetadataRefresh() {
  const navigate = useNavigate(), location = useLocation();
  return <button type="button" onClick={() => navigate(location.pathname + location.search, { replace: true, state: { classKind: 'regular', refreshed: true } })}>탐색 메타데이터 갱신</button>;
}
let router;
function open(path = '/classes/new', classKind = 'special', metadata = {}) {
  const target = { ...parsePath(path), state: classKind === null ? metadata : { ...metadata, classKind } };
  router = createMemoryRouter([{ element: <><MetadataRefresh /><Outlet /></>, children: [
    { path: '/classes', element: <ClassesArrival /> },
    { path: '/classes/new', element: <ClassFormPage /> },
    { path: '/classes/:id/edit', element: <ClassFormPage /> },
  ] }], { initialEntries: ['/classes', target] });
  render(<RouterProvider router={router} />);
}

it('수업 작성 중 나가기 확인에서 취소하면 날짜와 이름을 유지한다', async () => {
  open();
  await special(true);
  fireEvent.click(screen.getByRole('button', { name: '뒤로가기' }));
  const dialog = await screen.findByRole('dialog', { name: '작성 중인 내용을 두고 나갈까요?' });
  fireEvent.click(within(dialog).getByRole('button', { name: '계속 작성' }));
  expect(screen.getByLabelText('특강 날짜').value).toBe('2026-12-09');
  expect(screen.getByText(/즉석 특강/, { selector: 'span.font-semibold' })).toBeTruthy();
  expect(createClass).not.toHaveBeenCalled();
});
const form = () => document.querySelector('form');
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function special(draft = false, date = '2026-12-09') {
  change('특강 날짜', date);
  await waitFor(() => expect(checkSpecialScheduleSetup).toHaveBeenCalled());
  if (draft) fireEvent.click(screen.getByRole('button', { name: '새 특강 이름 확정' }));
  else change('특강 선택', 'catalog1');
}
function schedule(duration = '60') {
  const date = document.querySelector('input[type="date"]');
  if (!date.value) fireEvent.change(date, { target: { value: '2026-12-09' } });
  change('시', '10'); change('분', '30');
  fireEvent.click(screen.getByRole('button', { name: duration + '분', exact: true }));
}
beforeEach(() => {
  vi.resetAllMocks();
  state.extraTypes = [];
  state.draftTopic = '즉석 특강';
  createClass.mockResolvedValue({}); updateClass.mockResolvedValue({}); bulkCreateClasses.mockResolvedValue([]);
  getPage.mockResolvedValue(receipt);
  checkConflict.mockResolvedValue({ conflict: false, checkFailed: false });
  fetchTimeSlotsForTeacher.mockResolvedValue({ available: ['08:00', '10:30', '17:30'], busyIntervals: [] });
  checkSpecialScheduleSetup.mockResolvedValue(true);
  resolveSpecialClass.mockImplementation(async ({ date }) => ({ item: { ...resolved, date,
    name: `${date.replaceAll('-', '.')} · ${resolved.topic}` }, created: true }));
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('운영 네트워크 요청 금지'); }));
});
afterEach(() => { cleanup(); router?.dispose(); vi.unstubAllGlobals(); });

describe('특강 일정 등록과 일반 수업 회귀', () => {
  it.each(['regular', 'special'])('%s 수업의 연속 날짜·시간 변경은 최신 날짜와 시·분을 보존해 저장한다', async kind => {
    open('/classes/new', kind);
    if (kind === 'special') {
      expect(screen.queryByLabelText('특강 선택')).toBeNull();
      expect(screen.queryByLabelText('시')).toBeNull();
      await special();
    }
    else {
      change('선택하세요', 'regular');
      fireEvent.click(screen.getByRole('checkbox', { name: /도윤/ }));
      fireEvent.click(screen.getByRole('button', { name: '단일 수업' }));
    }
    const date = document.querySelector('input[type="date"]');
    if (kind === 'regular') {
      expect(screen.getByLabelText('시').disabled).toBe(true);
      expect(screen.getByLabelText('분').disabled).toBe(true);
    }
    fireEvent.change(date, { target: { value: '2026-12-09' } });
    expect(screen.getByLabelText('시').value).toBe('08');
    expect(screen.getByLabelText('분').value).toBe('00');
    act(() => {
      fireEvent.change(date, { target: { value: '2026-12-10' } });
      change('시', '10'); change('분', '30');
    });
    expect(date.value).toBe('2026-12-10');
    expect(screen.getByLabelText('시').value).toBe('10');
    expect(screen.getByLabelText('분').value).toBe('30');
    fireEvent.change(date, { target: { value: '2026-12-11' } });
    expect(screen.getByLabelText('시').value).toBe('10');
    expect(screen.getByLabelText('분').value).toBe('30');
    change('시', '11'); change('분', '45');
    expect(date.value).toBe('2026-12-11');
    fireEvent.click(screen.getByRole('button', { name: '60분', exact: true }));
    fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(createClass).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ datetime: '2026-12-11T11:45:00+09:00' }));
  });

  it.each(['regular', 'special'])('%s 날짜 삭제 뒤에는 부분 일시를 저장하지 않고 날짜 재선택 시 기본 시각으로 복구한다', async kind => {
    open('/classes/new', kind);
    if (kind === 'special') await special();
    else {
      change('선택하세요', 'regular');
      fireEvent.click(screen.getByRole('checkbox', { name: /도윤/ }));
      fireEvent.click(screen.getByRole('button', { name: '단일 수업' }));
    }
    schedule();
    const date = document.querySelector('input[type="date"]');
    fireEvent.change(date, { target: { value: '' } });
    expect(date.value).toBe('');
    if (kind === 'special') {
      expect(screen.queryByLabelText('시')).toBeNull();
      expect(screen.queryByLabelText('분')).toBeNull();
      expect(screen.queryByLabelText('특강 선택')).toBeNull();
    } else {
      expect(screen.getByLabelText('시').disabled).toBe(true);
      expect(screen.getByLabelText('분').disabled).toBe(true);
      expect(screen.getByLabelText('시').value).toBe('');
      expect(screen.getByLabelText('분').value).toBe('');
      act(() => { change('시', '10'); change('분', '30'); });
    }
    fireEvent.submit(form());
    expect(createClass).not.toHaveBeenCalled(); expect(resolveSpecialClass).not.toHaveBeenCalled();
    expect(date.value).toBe('');
    fireEvent.change(date, { target: { value: '2026-12-12' } });
    expect(screen.getByLabelText('시').value).toBe('08');
    expect(screen.getByLabelText('분').value).toBe('00');
    fireEvent.click(screen.getByRole('button', { name: '60분', exact: true }));
    fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(createClass).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ datetime: '2026-12-12T08:00:00+09:00' }));
  });

  it('일반 경로에는 일반 유형만 제공하고 특강 및 0분 카탈로그 상품을 표시하지 않는다', () => {
    open('/classes/new', 'regular');
    expect(screen.getByRole('heading', { name: '수업 추가' })).toBeTruthy();
    const options = within(screen.getByLabelText('선택하세요')).getAllByRole('option');
    expect(options.map(option => option.textContent)).toEqual(['선택하세요', '1:1 중국어 (시간당 50,000원)']);
    expect(screen.queryByRole('option', { name: /현장 문화 특강/ })).toBeNull();
    expect(checkSpecialScheduleSetup).not.toHaveBeenCalled();
  });

  it.each([
    { duration: '60', students: [], roster: '' },
    { duration: '90', students: [], roster: '미등록 하나\n미등록 둘' },
    { duration: '90', students: ['도윤', '지민'], roster: '미등록 참가자' },
  ])('기존 특강은 $duration 분과 등록 학생 $students·미등록 명단을 그대로 저장한다', async ({ duration, students, roster }) => {
    open(); await special();
    for (const name of students) fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(name) }));
    fireEvent.change(screen.getByPlaceholderText('참가자 이름을 입력하세요'), { target: { value: roster } });
    schedule(duration);
    fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(createClass).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ classTypeId: 'catalog1',
      studentIds: students.map(name => name === '도윤' ? 'one' : 'two'), roster, duration,
      title: '2026.12.09 · 현장 문화 특강', datetime: '2026-12-09T10:30:00+09:00' }));
    expect(checkConflict).toHaveBeenCalledWith('2026-12-09', '10:30', Number(duration), '');
    expect(resolveSpecialClass).not.toHaveBeenCalled();
    expect(bulkCreateClasses).not.toHaveBeenCalled();
  });

  it.each([{ conflict: true, conflictTime: '10:00' }, { checkFailed: true }])('충돌 또는 조회 불확실 $conflict/$checkFailed는 사용자 수락 전 카탈로그를 등록하지 않는다', async result => {
    checkConflict.mockResolvedValue(result);
    open(); await special(true); schedule('90');
    fireEvent.submit(form());
    let dialog = await screen.findByRole('dialog', { name: '기존 수업과 시간이 겹칩니다' });
    expect(resolveSpecialClass).not.toHaveBeenCalled(); expect(createClass).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: '시간 조정' }));
    expect(resolveSpecialClass).not.toHaveBeenCalled();
    fireEvent.submit(form());
    dialog = await screen.findByRole('dialog', { name: '기존 수업과 시간이 겹칩니다' });
    fireEvent.click(within(dialog).getByRole('button', { name: '그대로 등록' }));
    await screen.findByText('수업 목록 도착');
    expect(resolveSpecialClass).toHaveBeenCalledExactlyOnceWith({ name: '즉석 특강', date: '2026-12-09', amount: 0, itemKind: '특강' });
    expect(createClass).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ classTypeId: resolved.id, title: resolved.name, duration: '90', studentIds: [], roster: '' }));
  });

  it('카탈로그 해결 후 일정 저장 실패는 실제 ID를 보존해 재시도에서 중복 등록하지 않는다', async () => {
    createClass.mockRejectedValueOnce(new Error('일정 저장 실패'));
    open(); await special(true);
    fireEvent.change(screen.getByPlaceholderText('참가자 이름을 입력하세요'), { target: { value: '미등록 참가자' } });
    schedule('90'); fireEvent.submit(form());
    await screen.findByText('일정 저장 실패');
    expect(screen.getByLabelText('특강 선택').value).toBe(resolved.id);
    expect(resolveSpecialClass).toHaveBeenCalledOnce();
    fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(resolveSpecialClass).toHaveBeenCalledOnce(); expect(createClass).toHaveBeenCalledTimes(2);
    expect(createClass).toHaveBeenLastCalledWith(expect.objectContaining({ classTypeId: resolved.id, duration: '90', roster: '미등록 참가자' }));
  });

  it('같은 날짜·주제로 해결한 기존 특강 ID와 자동 제목을 일정에 재사용한다', async () => {
    state.draftTopic = '현장 문화 특강';
    resolveSpecialClass.mockResolvedValueOnce({ item: state.catalog[0], created: false });
    open(); await special(true); schedule();
    expect(document.querySelectorAll('input[type="date"]')).toHaveLength(1);
    expect(screen.getByText('등록 이름 ·').parentElement.textContent).toContain('2026.12.09 · 현장 문화 특강');
    fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(resolveSpecialClass).toHaveBeenCalledExactlyOnceWith({ name: '현장 문화 특강', date: '2026-12-09', amount: 0, itemKind: '특강' });
    expect(createClass).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ classTypeId: 'catalog1',
      title: '2026.12.09 · 현장 문화 특강', datetime: '2026-12-09T10:30:00+09:00' }));
  });

  it('날짜 변경은 이전 특강 ID를 해제하고 주제를 유지해 다른 날짜의 회차로 저장한다', async () => {
    resolveSpecialClass.mockResolvedValueOnce({ item: { ...state.catalog[0], id: 'next-day',
      name: '2026.12.10 · 현장 문화 특강', date: '2026-12-10' }, created: true });
    open(); await special();
    expect(screen.getByLabelText('특강 선택').value).toBe('catalog1');
    change('특강 날짜', '2026-12-10');
    expect(screen.getByLabelText('특강 선택').value).toBe('');
    expect(screen.getByLabelText('특강 선택').options[0].textContent).toBe('현장 문화 특강');
    expect(screen.getByText('등록 이름 ·').parentElement.textContent).toContain('2026.12.10 · 현장 문화 특강');
    expect(within(screen.getByLabelText('특강 선택')).queryByRole('option', { name: '2026.12.09 · 현장 문화 특강' })).toBeNull();
    schedule(); fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(resolveSpecialClass).toHaveBeenCalledExactlyOnceWith({ name: '현장 문화 특강', date: '2026-12-10', amount: 0, itemKind: '특강' });
    expect(createClass).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ classTypeId: 'next-day',
      title: '2026.12.10 · 현장 문화 특강', datetime: '2026-12-10T10:30:00+09:00' }));
  });

  it('기존 특강 편집은 카탈로그 기본 0분과 관계없이 저장된 90분·학생·명단·메모를 유지한다', async () => {
    open('/classes/class-one/edit');
    await waitFor(() => expect(screen.getByPlaceholderText('참가자 이름을 입력하세요').value).toBe('미등록 수강생 A\n미등록 수강생 B'));
    expect(screen.getByRole('checkbox', { name: /도윤/ }).checked).toBe(true);
    expect(screen.getByRole('button', { name: '90분', exact: true }).className).toContain('seg-on-neutral');
    fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(updateClass).toHaveBeenCalledExactlyOnceWith('class-one', expect.objectContaining({ classTypeId: 'legacy', title: '기존 특강 스냅샷',
      duration: '90', studentIds: ['one'], roster: '미등록 수강생 A\n미등록 수강생 B', noteMemo: '기존 수업 메모', datetime: '2026-12-08T17:30:00+09:00' }));
    expect(checkConflict).toHaveBeenCalledWith('2026-12-08', '17:30', 90, 'class-one');
    expect(resolveSpecialClass).not.toHaveBeenCalled();
  });

  it('UTC 자정 경계의 기존 특강은 한국 날짜로 표시하고 원래 ID·제목을 보존한다', async () => {
    getPage.mockResolvedValue({ ...receipt, properties: { ...receipt.properties,
      '수업 일시': { date: { start: '2026-12-08T15:05:00Z' } },
    } });
    open('/classes/class-one/edit');
    await waitFor(() => expect(screen.getByLabelText('특강 날짜').value).toBe('2026-12-09'));
    expect(screen.getByLabelText('특강 선택').value).toBe('legacy');
    expect(document.querySelectorAll('input[type="date"]')).toHaveLength(1);
    fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(updateClass).toHaveBeenCalledExactlyOnceWith('class-one', expect.objectContaining({ classTypeId: 'legacy',
      title: '기존 특강 스냅샷', datetime: '2026-12-09T00:05:00+09:00' }));
    expect(resolveSpecialClass).not.toHaveBeenCalled();
  });

  it('기존 특강 편집에서 새 이름을 확정해도 특강 상태를 유지하고 해결된 카탈로그로 수정한다', async () => {
    open('/classes/class-one/edit');
    await waitFor(() => expect(screen.getByPlaceholderText('참가자 이름을 입력하세요').value).toBe('미등록 수강생 A\n미등록 수강생 B'));
    fireEvent.click(screen.getByRole('button', { name: '새 특강 이름 확정' }));
    expect(screen.queryByLabelText('선택하세요')).toBeNull();
    expect(screen.getByLabelText('특강 선택').value).toBe('');
    expect(screen.getByPlaceholderText('참가자 이름을 입력하세요').value).toBe('미등록 수강생 A\n미등록 수강생 B');
    expect(screen.getByRole('button', { name: '90분', exact: true }).className).toContain('seg-on-neutral');
    fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(resolveSpecialClass).toHaveBeenCalledExactlyOnceWith({ name: '즉석 특강', date: '2026-12-08', amount: 0, itemKind: '특강' });
    expect(updateClass).toHaveBeenCalledExactlyOnceWith('class-one', expect.objectContaining({
      classTypeId: resolved.id, title: '2026.12.08 · 즉석 정규화 특강', duration: '90', studentIds: ['one'],
      roster: '미등록 수강생 A\n미등록 수강생 B', noteMemo: '기존 수업 메모', datetime: '2026-12-08T17:30:00+09:00',
    }));
    expect(createClass).not.toHaveBeenCalled();
  });

  it('특강 일정 스키마 미준비 상태는 버튼과 직접 form 제출을 모두 차단한다', async () => {
    checkSpecialScheduleSetup.mockResolvedValue(false);
    open(); await special(); schedule();
    await screen.findByRole('button', { name: '다시 확인' });
    expect(screen.getByRole('button', { name: '수업 추가', exact: true }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.submit(form());
    expect(createClass).not.toHaveBeenCalled(); expect(resolveSpecialClass).not.toHaveBeenCalled();
    expect(checkConflict).not.toHaveBeenCalled();
  });

  it('새 특강 이름 입력 중에는 이전 ID로 저장하지 않고 명시 복원 후에만 저장한다', async () => {
    open(); await special(); schedule();
    fireEvent.click(screen.getByRole('button', { name: '다른 이름 입력 중' }));
    fireEvent.submit(form());
    expect(createClass).not.toHaveBeenCalled(); expect(resolveSpecialClass).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('특강 이름 입력을 마치거나 목록에서 선택하세요.');
    fireEvent.click(screen.getByRole('button', { name: '기존 선택 복원' }));
    fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(createClass).toHaveBeenCalledWith(expect.objectContaining({ classTypeId: 'catalog1', title: '2026.12.09 · 현장 문화 특강' }));
  });

  it('일반 학생 수업은 단일 등록과 학생 제목·시간을 유지하고 특강 원장을 호출하지 않는다', async () => {
    open('/classes/new', 'regular'); change('선택하세요', 'regular');
    fireEvent.click(screen.getByRole('checkbox', { name: /도윤/ }));
    fireEvent.click(screen.getByRole('button', { name: '단일 수업' }));
    schedule('60'); fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(createClass).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ studentIds: ['one'], classTypeId: 'regular', title: '도윤', duration: '60' }));
    expect(createClass.mock.calls[0][0]).not.toHaveProperty('roster');
    expect(checkSpecialScheduleSetup).not.toHaveBeenCalled(); expect(resolveSpecialClass).not.toHaveBeenCalled();
  });

  it('특강 경로를 명시해 학생 문맥으로 넘어오면 프리셋 학생과 추가 학생·명단을 유지한다', async () => {
    open('/classes/new?studentId=one'); await special();
    expect(screen.getByRole('checkbox', { name: /도윤/ }).checked).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /지민/ }));
    schedule(); fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(createClass).toHaveBeenCalledWith(expect.objectContaining({ studentIds: ['one', 'two'], classTypeId: 'catalog1', duration: '60' }));
  });
});


describe('수업 종류 선택 경로와 편집 격리', () => {
  it('특강 경로는 날짜부터 선택한 뒤 해당 날짜의 이름 선택·입력을 표시한다', async () => {
    open();
    expect(screen.getByRole('heading', { name: '특강 추가' })).toBeTruthy();
    expect(screen.queryByLabelText('선택하세요')).toBeNull();
    expect(screen.getByLabelText('특강 날짜').value).toBe('');
    expect(screen.queryByLabelText('특강 선택')).toBeNull();
    fireEvent.submit(form());
    expect(screen.getByRole('alert').textContent).toBe('특강 날짜를 선택하세요.');
    expect(createClass).not.toHaveBeenCalled();
    change('특강 날짜', '2026-12-09');
    expect(screen.getByLabelText('특강 선택')).toBeTruthy();
    expect(within(screen.getByLabelText('특강 선택')).queryByRole('option', { name: /다음 회화 특강/ })).toBeNull();
    expect(within(screen.getByLabelText('특강 선택')).queryByRole('option', { name: /지난 문화 특강/ })).toBeNull();
    await waitFor(() => expect(checkSpecialScheduleSetup).toHaveBeenCalledOnce());
    expect(screen.queryByRole('button', { name: '단일 수업' })).toBeNull();
  });

  it.each([null, 'unsupported'])('종류가 %s이고 학생 문맥도 없으면 목록의 선택 시트로 replace한다', async classKind => {
    open('/classes/new', classKind, { returnTo: '/home' });
    const arrival = await screen.findByTestId('class-arrival');
    expect(arrival.dataset.navigationType).toBe('REPLACE');
    expect(JSON.parse(arrival.dataset.state)).toMatchObject({ openClassKindChoice: true, returnTo: '/home' });
    expect(form()).toBeNull();
    expect(checkSpecialScheduleSetup).not.toHaveBeenCalled();
    expect(createClass).not.toHaveBeenCalled();
  });

  it('학생 문맥의 직접 접근은 선택된 학생의 일반 수업 폼으로 진입한다', async () => {
    open('/classes/new?studentId=one', null);
    expect(screen.getByText('도윤 수업 추가')).toBeTruthy();
    expect(screen.queryByLabelText('특강 선택')).toBeNull();
    change('선택하세요', 'regular');
    expect(screen.queryByPlaceholderText('학생 이름 검색...')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '단일 수업' }));
    schedule('60'); fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(createClass).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ classTypeId: 'regular', studentIds: ['one'], title: '도윤' }));
    expect(checkSpecialScheduleSetup).not.toHaveBeenCalled();
  });

  it('현재 경로의 탐색 state 갱신이 입력 중인 특강 종류·이름을 초기화하지 않는다', async () => {
    open(); await special(true);
    fireEvent.click(screen.getByRole('button', { name: '탐색 메타데이터 갱신' }));
    expect(screen.queryByLabelText('선택하세요')).toBeNull();
    expect(screen.getByLabelText('특강 선택').options[0].textContent).toBe('즉석 특강');
    expect(screen.getByPlaceholderText('참가자 이름을 입력하세요')).toBeTruthy();
    expect(checkSpecialScheduleSetup).toHaveBeenCalledOnce();
  });

  it('일반 수업 편집은 탐색 state의 특강 선택과 무관하게 기존 유형으로 표시한다', async () => {
    getPage.mockResolvedValue({ ...receipt, properties: { ...receipt.properties,
      '수업 유형': { relation: [{ id: 'regular' }] }, 제목: { title: [{ plain_text: '도윤' }] },
    } });
    open('/classes/class-one/edit', 'special');
    await waitFor(() => expect(screen.getByLabelText('선택하세요').value).toBe('regular'));
    expect(screen.getByRole('heading', { name: '수업 편집' })).toBeTruthy();
    expect(screen.queryByLabelText('특강 선택')).toBeNull();
    expect(screen.getByRole('checkbox', { name: /도윤/ }).checked).toBe(true);
    expect(checkSpecialScheduleSetup).not.toHaveBeenCalled();
  });

  it('특강 편집은 종류 state가 없어도 가져온 기존 수업 타입으로 표시한다', async () => {
    open('/classes/class-one/edit', null);
    await waitFor(() => expect(screen.getByLabelText('특강 선택').value).toBe('legacy'));
    expect(screen.queryByLabelText('선택하세요')).toBeNull();
    expect(screen.queryByText('수업 목록 도착')).toBeNull();
  });

  it.each([
    { id: 'pair', title: '2:1 중국어', classType: '2:1', students: ['도윤', '지민'], duration: '60' },
    { id: 'group', title: '온라인그룹수업', classType: '그룹', students: [], duration: '60' },
    { id: 'consult', title: '무료상담', classType: '1:1', students: [], duration: '30' },
    { id: 'oneDay', title: '원데이클래스', classType: '1:1', students: ['도윤'], duration: '30' },
    { id: 'trial', title: '체험수업', classType: '1:1', students: ['도윤'], duration: '30' },
  ])('일반 경로의 $title 등록 동작을 유지한다', async type => {
    state.extraTypes = [{ ...type, unitPrice: 50000, duration: Number(type.duration) }];
    open('/classes/new', 'regular'); change('선택하세요', type.id);
    for (const name of type.students) fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(name) }));
    if (type.id === 'group' || type.id === 'pair') fireEvent.click(screen.getByRole('button', { name: '단일 수업' }));
    if (type.id === 'consult') fireEvent.change(screen.getByPlaceholderText('이름을 입력하세요 (노션 수업 제목)'), { target: { value: '외부 상담자' } });
    schedule(type.duration); fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(createClass).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ classTypeId: type.id,
      studentIds: type.students.map(name => name === '도윤' ? 'one' : 'two'), duration: type.duration }));
    expect(resolveSpecialClass).not.toHaveBeenCalled(); expect(checkSpecialScheduleSetup).not.toHaveBeenCalled();
  });

  it('두 원데이 수업은 가격을 구분하고 60분을 기본으로 선택한다', () => {
    state.extraTypes = [
      { id: 'day50', title: '🔥원데이클래스', classType: '1:1', unitPrice: 50000, duration: 60 },
      { id: 'day70', title: '🔥원데이클래스 (7만원)', classType: '1:1', unitPrice: 70000, duration: 60 },
      { id: 'old', title: '원데이클래스', classType: '기타', unitPrice: 70000, duration: 0 },
    ];
    open('/classes/new', 'regular');
    expect(screen.getAllByRole('option', { name: /원데이/ }).map(o => o.textContent))
      .toEqual(['🔥원데이클래스 · 50,000원 · 60분', '🔥원데이클래스 · 70,000원 · 60분']);
    change('선택하세요', 'day50');
    fireEvent.click(screen.getByRole('checkbox', { name: /도윤/ }));
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2026-12-09' } });
    expect(screen.getByRole('button', { name: '60분' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '30분' }));
    change('선택하세요', 'day70');
    expect(screen.getByRole('button', { name: '60분' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('일반 수업의 반복 등록은 종류 선택 이후에도 기존 일정 생성·충돌 검사를 유지한다', async () => {
    open('/classes/new', 'regular'); change('선택하세요', 'regular');
    fireEvent.click(screen.getByRole('checkbox', { name: /도윤/ }));
    fireEvent.click(screen.getByRole('button', { name: '반복 수업' }));
    fireEvent.click(screen.getByRole('button', { name: '수', exact: true }));
    const dates = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dates[0], { target: { value: '2026-12-07' } });
    fireEvent.change(dates[1], { target: { value: '2026-12-09' } });
    fireEvent.click(screen.getByRole('button', { name: '90분', exact: true }));
    fireEvent.submit(form()); await screen.findByText('수업 목록 도착');
    expect(bulkCreateClasses).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ classTypeId: 'regular', studentIds: ['one'], duration: '90', datetime: '2026-12-09T10:00:00+09:00' })]);
    expect(checkConflict).toHaveBeenCalledExactlyOnceWith('2026-12-09', '10:00', 90);
    expect(createClass).not.toHaveBeenCalled(); expect(resolveSpecialClass).not.toHaveBeenCalled();
  });
});
