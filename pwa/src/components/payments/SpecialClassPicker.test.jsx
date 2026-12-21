import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SpecialClassPicker from './SpecialClassPicker.jsx';
import InlineTabs from '../ui/InlineTabs.jsx';
import { listSpecialClasses, createSpecialClass, updateSpecialClass } from '../../api/specialClasses.js';

vi.mock('../../api/specialClasses.js', async importOriginal => ({ ...await importOriginal(),
  listSpecialClasses: vi.fn(), createSpecialClass: vi.fn(), updateSpecialClass: vi.fn() }));
// Editor snapshots and save races use the field's controlled ISO callback boundary.
vi.mock('../classes/ClassDatePickerField.jsx', () => ({ default: ({ value, onChange, label = '날짜', disabled, id, min, max }) =>
  <input id={id} type="date" aria-label={label} value={value || ''} disabled={disabled} min={min} max={max}
    onChange={event => onChange(event.target.value)} /> }));
vi.mock('../ui/SelectField.jsx', () => ({ default: ({ options, value, onChange, placeholder, disabled }) =>
  <select aria-label={placeholder} value={value || ''} disabled={disabled} onChange={event => onChange(event.target.value)}>
    <option value="">{placeholder}</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select> }));
const first = { id: 'culture', name: '중국 문화 특강', date: '2026-11-30', amount: 120000, itemKind: '특강', active: true };
const second = { id: 'travel', name: '대만 여행 회화', date: '2026-12-05', amount: 100000, itemKind: '특강', active: true };
beforeEach(() => {
  vi.resetAllMocks();
  listSpecialClasses.mockResolvedValue([first, second]);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Non-mocked network denied'); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const combo = () => screen.getByRole('combobox');
async function ready() { await waitFor(() => expect(combo().disabled).toBe(false)); }
function type(name) { fireEvent.change(combo(), { target: { value: name } }); }
function enter() { fireEvent.keyDown(combo(), { key: 'Enter' }); }
function blur(relatedTarget = null) { fireEvent.blur(combo(), { relatedTarget }); }
function openOptions() { fireEvent.click(combo()); }
function fillEditor(dialog, values) {
  for (const [label, value] of Object.entries(values)) fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
}
const draft = name => ({ id: '', name, date: '', amount: null, active: true });

describe('원데이 수업료와 일회성 항목 구분', () => {
  const old = { id: 'old', name: '원데이클래스', date: '', amount: 70000, itemKind: '기타', active: true };

  it('0시간 상품은 제외하고, 같은 이름을 입력해도 Enter·blur·Tab으로 등록되지 않는다', async () => {
    const onChange = vi.fn(), onSwitch = vi.fn(), onPending = vi.fn();
    listSpecialClasses.mockResolvedValue([old, { ...old, id: 'book', name: '원데이클래스 교재' }]);
    render(<SpecialClassPicker catalogKind="기타" onChange={onChange} onPendingChange={onPending} onSwitchToTuition={onSwitch} />);
    await ready(); openOptions();
    expect(screen.getAllByRole('option').map(item => item.textContent)).toEqual(['원데이클래스 교재']);
    type('🔥원데이 클레스 (7만원)'); enter(); fireEvent.keyDown(combo(), { key: 'Tab' }); blur();
    expect(screen.getByRole('status').textContent).toContain('수업 1시간');
    expect(onPending).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: '수업료 결제로 전환' }));
    expect(onSwitch).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled();
    expect(createSpecialClass).not.toHaveBeenCalled();
    type('원데이클래스 교재'); enter();
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'book' }), { reason: 'select' });
  });

  it('기존 영수증에 연결된 원데이는 그 기록만 유지하고 전환을 강요하지 않는다', async () => {
    listSpecialClasses.mockResolvedValue([old]);
    const onChange = vi.fn();
    render(<SpecialClassPicker value={old.id} legacyName={old.name} onChange={onChange} />);
    await ready(); openOptions();
    expect(combo().value).toBe(old.name);
    expect(screen.getByRole('option').textContent).toContain('기존 선택');
    expect(screen.queryByText(/수업료 결제/)).toBeNull();
    expect(screen.queryByRole('button', { name: '결제 항목 수정' })).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('날짜와 종류로 구분하는 특강 선택', () => {
  const dated = { ...first, name: '2026.11.30 · 중국 문화 특강', topic: '중국 문화 특강' };
  it('같은 날짜·특강 종류만 표시하고 주제 입력은 그 날짜의 기존 ID로 해결한다', async () => {
    listSpecialClasses.mockResolvedValue([dated, { ...dated, id: 'later', date: '2026-12-05', name: '2026.12.05 · 중국 문화 특강' },
      { ...dated, id: 'materials', itemKind: '교재·자료' }]);
    const onChange = vi.fn();
    render(<SpecialClassPicker catalogKind="특강" catalogDate="2026-11-30" onChange={onChange} />);
    await ready(); openOptions();
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option').textContent).toBe(dated.name);
    type(' 중국   문화 특강 '); enter();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(dated, { reason: 'select' });
  });
  it('같은 주제라도 다른 날짜이면 새 날짜·주제 초안을 전달한다', async () => {
    listSpecialClasses.mockResolvedValue([dated]);
    const onChange = vi.fn();
    render(<SpecialClassPicker catalogKind="특강" catalogDate="2026-12-05" onChange={onChange} />);
    await ready(); type(dated.topic); enter();
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ id: '', name: dated.topic, topic: dated.topic,
      date: '2026-12-05', itemKind: '특강', amount: null, active: true }, { reason: 'draft' });
  });
  it('부모 날짜 변경은 이전 입력중 텍스트를 버리고 새 컨텍스트의 주제와 목록을 표시한다', async () => {
    const onPendingChange = vi.fn(), onChange = vi.fn();
    const view = render(<SpecialClassPicker catalogKind="특강" catalogDate="2026-11-30" draftName="중국 문화 특강" onChange={onChange} onPendingChange={onPendingChange} />);
    await ready(); type('입력 중인 옛 주제');
    view.rerender(<SpecialClassPicker catalogKind="특강" catalogDate="2026-12-05" draftName="중국 문화 특강" onChange={onChange} onPendingChange={onPendingChange} />);
    expect(combo().value).toBe('중국 문화 특강');
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    expect(onChange).not.toHaveBeenCalled();
  });
  it('날짜 접두사 포함120자 제한과 기존 무날짜 ID 선택은 각각 보존한다', async () => {
    const onChange = vi.fn();
    const view = render(<SpecialClassPicker catalogKind="특강" catalogDate="2026-11-30" onChange={onChange} />);
    await ready(); type('가'.repeat(108)); enter();
    expect(screen.getByText('특강 이름은 107자 이내로 입력해 주세요.')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    const legacy = { ...first, id: 'legacy', date: '', name: '날짜 없는 기존 특강' };
    view.rerender(<SpecialClassPicker value={legacy.id} legacyName={legacy.name} resolvedItem={legacy} onChange={onChange} />);
    expect(combo().value).toBe(legacy.name);
    expect(screen.getByRole('button', { name: '결제 항목 수정' })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('결제 항목 이름 초안과 기존 카탈로그 선택', () => {
  it('초기 목록은 기존 결제 이름과 선택을 onChange로 덮어쓰지 않는다', async () => {
    const onChange = vi.fn();
    render(<SpecialClassPicker value={first.id} legacyName="결제 당시 이름" onChange={onChange} />);
    await ready();
    expect(combo().value).toBe('결제 당시 이름');
    expect(listSpecialClasses).toHaveBeenCalledExactlyOnceWith({ includePaymentItems: true });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '결제 항목 수정' })).toBeTruthy();
  });

  it('연결 ID 없는 부모 draftName을 보여주고 초기 조회로 다시 커밋하지 않는다', async () => {
    listSpecialClasses.mockResolvedValue([]);
    const onChange = vi.fn();
    render(<SpecialClassPicker value="" draftName="저장 전 특강" onChange={onChange} />);
    await ready();
    expect(combo().value).toBe('저장 전 특강');
    expect(screen.getByText('결제 저장 시 새 결제 항목으로 등록돼요.')).toBeTruthy();
    expect(screen.queryByText('등록된 항목이 없어요')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '결제 항목 수정' })).toBeNull();
  });

  it('입력 중에는 부모를 초기화하지 않고 Enter 때 이름만 정리해 draft를 한 번 전달한다', async () => {
    const onChange = vi.fn(), onPendingChange = vi.fn();
    render(<SpecialClassPicker value={first.id} onChange={onChange} onPendingChange={onPendingChange} />);
    await ready();
    type('  새   회화 특강  ');
    expect(onChange).not.toHaveBeenCalled();
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByText('새 결제 항목은 결제와 함께 저장돼요')).toBeTruthy();
    expect(screen.queryByRole('option', { name: /추가$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '결제 항목 등록' })).toBeNull();
    enter();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(draft('새 회화 특강'), { reason: 'draft' });
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    blur();
    expect(onChange).toHaveBeenCalledOnce();
    expect(createSpecialClass).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('blur로 커밋한 새 이름은 부모 draftName으로 유지되고 재포커스·blur가 중복 커밋하지 않는다', async () => {
    const onChange = vi.fn();
    function Form() {
      const [selection, setSelection] = useState({ id: first.id, name: first.name });
      return <SpecialClassPicker value={selection.id} legacyName={selection.name} draftName={selection.id ? '' : selection.name}
        onChange={(item, meta) => { onChange(item, meta); setSelection(item); }} />;
    }
    render(<Form />);
    await ready();
    type('새 특강');
    fireEvent.pointerDown(document.body);
    expect(onChange).not.toHaveBeenCalled();
    blur();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(draft('새 특강'), { reason: 'draft' });
    expect(combo().value).toBe('새 특강');
    fireEvent.focus(combo()); blur();
    expect(onChange).toHaveBeenCalledOnce();
  });

  it.each(['Enter', 'blur'])('정규화 exact 이름은 %s 때 기존 실제 ID로 선택한다', async method => {
    const existing = { ...first, name: 'China Culture' };
    listSpecialClasses.mockResolvedValue([existing]);
    const onChange = vi.fn();
    render(<SpecialClassPicker onChange={onChange} />);
    await ready();
    type('  china   CULTURE ');
    if (method === 'Enter') enter(); else blur();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(existing, { reason: 'select' });
    expect(createSpecialClass).not.toHaveBeenCalled();
  });

  it('active option이 없으면 부분 일치 첫 결과 대신 입력한 이름을 draft로 확정한다', async () => {
    const onChange = vi.fn();
    render(<SpecialClassPicker onChange={onChange} />);
    await ready();
    type('중국');
    expect(screen.getByRole('option', { name: /중국 문화 특강/ })).toBeTruthy();
    enter();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(draft('중국'), { reason: 'draft' });
  });

  it('Arrow로 이동한 option의 Enter는 입력한 초안보다 기존 ID 선택을 우선한다', async () => {
    const onChange = vi.fn(), onPendingChange = vi.fn();
    render(<SpecialClassPicker onChange={onChange} onPendingChange={onPendingChange} />);
    await ready();
    type('중국');
    fireEvent.keyDown(combo(), { key: 'ArrowDown' });
    expect(document.getElementById(combo().getAttribute('aria-activedescendant')).textContent).toContain(first.name);
    enter();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(first, { reason: 'select' });
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
  });

  it('option으로 blur할 때는 draft를 커밋하지 않고 해당 클릭 선택만 전달한다', async () => {
    const onChange = vi.fn();
    render(<SpecialClassPicker onChange={onChange} />);
    await ready();
    type('여행');
    const option = screen.getByRole('option', { name: /대만 여행 회화/ });
    blur(option);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(second, { reason: 'select' });
  });

  it('빈 입력은 Enter·blur에도 pending을 유지하며 Escape로만 기존 선택을 복원한다', async () => {
    const onChange = vi.fn(), onPendingChange = vi.fn();
    render(<SpecialClassPicker value={first.id} onChange={onChange} onPendingChange={onPendingChange} />);
    await ready();
    type('');
    enter(); blur();
    expect(combo().value).toBe('');
    expect(onChange).not.toHaveBeenCalled();
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(combo(), { key: 'Escape' });
    expect(combo().value).toBe(first.name);
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
  });

  it('IME 조합 중 Enter는 확정하지 않고 조합 종료 후 Enter만 draft를 커밋한다', async () => {
    const onChange = vi.fn();
    render(<SpecialClassPicker onChange={onChange} />);
    await ready();
    fireEvent.compositionStart(combo());
    type('중국어 발음');
    fireEvent.keyDown(combo(), { key: 'Enter', keyCode: 229, isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.compositionEnd(combo());
    enter();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(draft('중국어 발음'), { reason: 'draft' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('두 번째 기존 선택은 입력이나 Arrow 없는 포커스·Enter로 첫 ID로 바뀌지 않는다', async () => {
    const onChange = vi.fn();
    render(<SpecialClassPicker value={second.id} onChange={onChange} />);
    await ready();
    fireEvent.focus(combo()); enter(); enter();
    expect(combo().value).toBe(second.name);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('외부 value·legacy·draftName 변화는 새 표시로 전환하고 초기 onChange는 호출하지 않는다', async () => {
    const onChange = vi.fn(), onPendingChange = vi.fn();
    const view = render(<SpecialClassPicker value={first.id} onChange={onChange} onPendingChange={onPendingChange} />);
    await ready();
    type('미완료 입력');
    view.rerender(<SpecialClassPicker value="" draftName="외부 초안" onChange={onChange} onPendingChange={onPendingChange} />);
    expect(combo().value).toBe('외부 초안');
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    view.rerender(<SpecialClassPicker value={second.id} legacyName="외부 선택" onChange={onChange} onPendingChange={onPendingChange} />);
    expect(combo().value).toBe('외부 선택');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('목록 실패 중에는 미조회 이름을 draft로 확정하지 않고 재시도 후 입력을 그대로 유지한다', async () => {
    listSpecialClasses.mockRejectedValueOnce(new Error('목록 조회 실패')).mockResolvedValueOnce([first, second]);
    const onChange = vi.fn(), onPendingChange = vi.fn();
    render(<SpecialClassPicker value={first.id} legacyName="결제 이름" onChange={onChange} onPendingChange={onPendingChange} />);
    await screen.findByText('목록 조회 실패');
    type('새 이름'); enter(); blur();
    expect(onChange).not.toHaveBeenCalled();
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await ready();
    expect(combo().value).toBe('새 이름');
    expect(onChange).not.toHaveBeenCalled();
    enter();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(draft('새 이름'), { reason: 'draft' });
  });

  it('정규화 exact가 여러 개면 첫 ID를 임의 선택하지 않고 목록 직접 선택을 요구한다', async () => {
    listSpecialClasses.mockResolvedValue([first, { ...second, name: '중국문화특강' }]);
    const onChange = vi.fn(), onPendingChange = vi.fn();
    render(<SpecialClassPicker onChange={onChange} onPendingChange={onPendingChange} />);
    await ready();
    type('중국 문화 특강'); enter();
    expect(screen.getByText('같은 이름의 결제 항목이 여러 개예요. 목록에서 선택해 주세요.')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    expect(fireEvent.keyDown(combo(), { key: 'Tab' })).toBe(true);
    fireEvent.click(screen.getAllByRole('option')[1]);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: second.id }), { reason: 'select' });
  });

  it('삭제·비활성·연결 전 legacy 선택을 보존하고 새 기존 항목을 명시적으로 선택할 수 있다', async () => {
    listSpecialClasses.mockResolvedValue([{ ...first, active: false }, second]);
    const onChange = vi.fn();
    const view = render(<SpecialClassPicker value={first.id} legacyName="기존 이름" onChange={onChange} />);
    await ready(); openOptions();
    expect(combo().value).toBe('기존 이름');
    expect(screen.getByText('기존 선택')).toBeTruthy();
    view.rerender(<SpecialClassPicker value="" legacyName="연결 전 이름" onChange={onChange} />);
    openOptions();
    fireEvent.click(screen.getByRole('option', { name: /대만 여행 회화/ }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(second, { reason: 'select' });
  });

  it('빈 목록에서도 이름을 입력하고 blur로 초안을 전달하며 등록 팝업은 만들지 않는다', async () => {
    listSpecialClasses.mockResolvedValue([]);
    const onChange = vi.fn();
    render(<SpecialClassPicker onChange={onChange} />);
    await screen.findByText('등록된 항목이 없어요');
    type('처음 여는 특강'); blur();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(draft('처음 여는 특강'), { reason: 'draft' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(createSpecialClass).not.toHaveBeenCalled();
  });

  it('수업 경로의 기존 특강 편집 문구와 최신 DTO 전달을 유지한다', async () => {
    const updated = { ...first, name: '중국 문화와 회화', amount: 130000 };
    updateSpecialClass.mockResolvedValue(updated);
    const onChange = vi.fn();
    render(<SpecialClassPicker value={first.id} onChange={onChange} saveContext="수업" />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '특강 정보 수정' }));
    const dialog = screen.getByRole('dialog', { name: '특강 정보 수정' });
    expect(listSpecialClasses).toHaveBeenCalledExactlyOnceWith({ includePaymentItems: false });
    expect(within(dialog).queryByLabelText('항목 종류 선택')).toBeNull();
    expect(within(dialog).getByText('항목 종류 · 특강')).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog).getByLabelText('특강 이름'));
    expect(within(dialog).getByLabelText('특강 날짜').value).toBe(first.date);
    fillEditor(dialog, { '특강 이름': updated.name });
    fireEvent.change(within(dialog).getByLabelText('기본 금액'), { target: { value: '130000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '수정 완료' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith(updated, { reason: 'updated' }));
    expect(updateSpecialClass).toHaveBeenCalledExactlyOnceWith(first.id, { name: updated.name, date: first.date, amount: 130000, active: true });
    expect(createSpecialClass).not.toHaveBeenCalled();
  });

  it('기존 특강 수정 실패는 입력을 유지하고 잘못된 금액은 API에 보내지 않는다', async () => {
    updateSpecialClass.mockRejectedValue(new Error('특강 수정 실패'));
    render(<SpecialClassPicker value={first.id} onChange={vi.fn()} />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '결제 항목 수정' }));
    const dialog = screen.getByRole('dialog');
    fillEditor(dialog, { '특강 이름': '수정 이름' });
    expect(within(dialog).getByLabelText('특강 날짜').value).toBe(first.date);
    fireEvent.change(within(dialog).getByLabelText('기본 금액'), { target: { value: '-1' } });
    fireEvent.submit(dialog.querySelector('form'));
    expect(updateSpecialClass).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('기본 금액'), { target: { value: '10000' } });
    fireEvent.submit(dialog.querySelector('form'));
    expect(await within(dialog).findByText('특강 수정 실패')).toBeTruthy();
    expect(within(dialog).getByLabelText('특강 이름').value).toBe('수정 이름');
  });

  it('동일 이름의 다른 종류는 옵션의 종류로 구분하고 명시적으로 선택한다', async () => {
    const materials = { ...first, id: 'materials', itemKind: '교재·자료', amount: 25000 };
    listSpecialClasses.mockResolvedValue([first, materials]);
    const onChange = vi.fn();
    render(<SpecialClassPicker onChange={onChange} />);
    await ready();
    type(first.name); enter();
    expect(onChange).not.toHaveBeenCalled();
    const option = screen.getByRole('option', { name: /중국 문화 특강.*교재·자료/ });
    expect(screen.getByRole('option', { name: /중국 문화 특강.*특강.*2026/ })).toBeTruthy();
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(materials, { reason: 'select' });
  });

  it.each(['특강', '교재·자료', '행사', '기타'])('결제 항목 수정에서 %s 종류를 선택해 API에 전달한다', async itemKind => {
    const updated = { ...first, itemKind };
    updateSpecialClass.mockResolvedValue(updated);
    const onChange = vi.fn();
    render(<SpecialClassPicker value={first.id} onChange={onChange} />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '결제 항목 수정' }));
    const dialog = screen.getByRole('dialog');
    const select = within(dialog).getByLabelText('항목 종류 선택');
    expect(within(select).getAllByRole('option').map(option => option.value)).toEqual(['', '특강', '교재·자료', '행사', '기타']);
    fireEvent.change(select, { target: { value: itemKind } });
    fireEvent.submit(dialog.querySelector('form'));
    await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith(updated, { reason: 'updated' }));
    expect(updateSpecialClass).toHaveBeenCalledExactlyOnceWith(first.id, {
      name: first.name, date: first.date, amount: first.amount, itemKind, active: true,
    });
  });

  it('수정 시 다른 종류의 동명 항목은 허용하고 같은 종류의 동명 항목은 막는다', async () => {
    const materials = { ...second, itemKind: '교재·자료' };
    listSpecialClasses.mockResolvedValue([first, materials]);
    updateSpecialClass.mockResolvedValue({ ...first, name: materials.name });
    render(<SpecialClassPicker value={first.id} onChange={vi.fn()} />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '결제 항목 수정' }));
    const dialog = screen.getByRole('dialog');
    fillEditor(dialog, { '특강 이름': materials.name });
    fireEvent.change(within(dialog).getByLabelText('항목 종류 선택'), { target: { value: '교재·자료' } });
    fireEvent.submit(dialog.querySelector('form'));
    expect(updateSpecialClass).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('항목 종류 선택'), { target: { value: '특강' } });
    fireEvent.submit(dialog.querySelector('form'));
    await waitFor(() => expect(updateSpecialClass).toHaveBeenCalledOnce());
    expect(updateSpecialClass).toHaveBeenCalledWith(first.id, expect.objectContaining({ name: materials.name, itemKind: '특강' }));
  });

  it('일정이 연결된 특강의 종류 변경이 409로 거절되면 서버 문구와 편집 입력을 유지한다', async () => {
    const message = '수업 일정에 연결된 특강은 다른 결제 항목 종류로 변경할 수 없습니다.';
    updateSpecialClass.mockRejectedValue(Object.assign(new Error(message), { status: 409 }));
    const onChange = vi.fn();
    render(<SpecialClassPicker value={first.id} onChange={onChange} />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '결제 항목 수정' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('항목 종류 선택'), { target: { value: '기타' } });
    fireEvent.submit(dialog.querySelector('form'));
    expect(await within(dialog).findByText(message)).toBeTruthy();
    expect(within(dialog).getByLabelText('항목 종류 선택').value).toBe('기타');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('중복 수정과 언마운트 뒤 도착한 수정 응답의 선택 변경을 막는다', async () => {
    let finish;
    updateSpecialClass.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const onChange = vi.fn();
    const view = render(<SpecialClassPicker value={first.id} onChange={onChange} />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '결제 항목 수정' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.submit(dialog.querySelector('form')); fireEvent.submit(dialog.querySelector('form'));
    expect(updateSpecialClass).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => finish({ ...first, name: '수정된 이름' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(listSpecialClasses).toHaveBeenCalledOnce();
  });

  it('409 복구는 초기 조회에서 자동 반영하지 않고 버튼 재조회 후 같은 ID의 최신 DTO를 전달한다', async () => {
    const latest = { ...first, name: '최신 문화 특강' };
    listSpecialClasses.mockResolvedValueOnce([first]).mockResolvedValueOnce([latest]);
    const onChange = vi.fn();
    render(<SpecialClassPicker value={first.id} legacyName={first.name} onChange={onChange} needsRefresh />);
    await ready();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '결제 항목 다시 불러오기' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith(latest, { reason: 'refreshed' }));
  });

  it('409 재조회에서 특강이 없으면 직접 선택 안내를 유지하고 다른 ID 선택을 허용한다', async () => {
    listSpecialClasses.mockResolvedValueOnce([first, second]).mockResolvedValueOnce([second]);
    const onChange = vi.fn();
    render(<SpecialClassPicker value={first.id} onChange={onChange} needsRefresh />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '결제 항목 다시 불러오기' }));
    await screen.findByText('현재 결제 항목을 사용할 수 없어요. 다른 결제 항목을 선택해 주세요.');
    expect(onChange).not.toHaveBeenCalled();
    openOptions();
    fireEvent.click(screen.getByRole('option', { name: /대만 여행 회화/ }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(second, { reason: 'select' });
  });

  it('409 명시적 재조회 실패도 기존 선택을 지키고 다시 시도할 수 있다', async () => {
    listSpecialClasses.mockResolvedValueOnce([first]).mockRejectedValueOnce(new Error('최신 특강 조회 실패')).mockResolvedValueOnce([first]);
    const onChange = vi.fn();
    render(<SpecialClassPicker value={first.id} onChange={onChange} needsRefresh />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '결제 항목 다시 불러오기' }));
    await screen.findByText('최신 특강 조회 실패');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '결제 항목 다시 불러오기' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith(first, { reason: 'refreshed' }));
  });

  it('부모가 보존한 실제 resolved DTO는 지연 목록에 없어도 표시·선택·수정에 즉시 사용한다', async () => {
    listSpecialClasses.mockResolvedValue([]);
    const created = { ...first, id: 'created', name: '방금 생성한 특강' };
    const onChange = vi.fn();
    render(<SpecialClassPicker value={created.id} legacyName={created.name} resolvedItem={created} onChange={onChange} />);
    await ready(); openOptions();
    expect(combo().value).toBe(created.name);
    expect(screen.getByRole('option', { name: /방금 생성한 특강/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: '결제 항목 수정' }).disabled).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('카탈로그 수정 결과는 이전 resolvedItem prop에 다시 덮이지 않는다', async () => {
    const updated = { ...first, name: '수정 완료 이름' };
    listSpecialClasses.mockResolvedValue([]);
    updateSpecialClass.mockResolvedValue(updated);
    const onChange = vi.fn();
    render(<SpecialClassPicker value={first.id} resolvedItem={first} onChange={onChange} />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '결제 항목 수정' }));
    fillEditor(screen.getByRole('dialog'), { '특강 이름': updated.name });
    fireEvent.submit(screen.getByRole('dialog').querySelector('form'));
    await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith(updated, { reason: 'updated' }));
    await ready();
    expect(combo().value).toBe(updated.name);
  });

  it('이름 길이 초과는 부모 초안으로 확정하지 않고 pending을 유지한다', async () => {
    const onChange = vi.fn(), onPendingChange = vi.fn();
    render(<SpecialClassPicker onChange={onChange} onPendingChange={onPendingChange} />);
    await ready();
    type('가'.repeat(121)); enter();
    expect(screen.getByText('결제 항목명은 120자 이내로 입력해 주세요.')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    expect(combo().maxLength).toBe(120);
  });

  it('forward Tab으로 초안을 커밋하면 늦게 나타난 실제 form 참가자 단계로 이어지고 홈 링크로 건너뛰지 않는다', async () => {
    const frames = [], onChange = vi.fn();
    vi.stubGlobal('requestAnimationFrame', callback => { frames.push(callback); return frames.length; });
    const rects = vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{ width: 100, height: 44 }]);
    function Form() {
      const [selection, setSelection] = useState(null);
      return <><form>
        <SpecialClassPicker value={selection?.id || ''} draftName={selection?.name || ''}
          onChange={(item, meta) => { onChange(item, meta); setSelection(item); }} />
        {selection && <section aria-label="참가자 단계">
          <input type="hidden" /><button hidden type="button">숨긴 버튼</button><button disabled type="button">비활성 버튼</button>
          <InlineTabs value="guest" tabs={[{ value: 'guest', label: '직접 입력' }, { value: 'student', label: '기존 학생' }]} onChange={() => {}} />
          <label>참가자 이름<input /></label>
        </section>}
      </form><nav><a href="#home">홈</a></nav></>;
    }
    try {
      render(<Form />);
      await ready();
      combo().focus(); type('새 특강');
      expect(screen.queryByRole('tab', { name: '직접 입력' })).toBeNull();
      expect(fireEvent.keyDown(combo(), { key: 'Tab', shiftKey: true })).toBe(true);
      expect(onChange).not.toHaveBeenCalled();
      expect(fireEvent.keyDown(combo(), { key: 'Tab' })).toBe(false);
      expect(onChange).toHaveBeenCalledExactlyOnceWith(draft('새 특강'), { reason: 'draft' });
      expect(document.activeElement).toBe(combo());
      await act(async () => frames.shift()());
      expect(document.activeElement).toBe(screen.getByRole('tab', { name: '직접 입력' }));
      expect(document.activeElement).not.toBe(screen.getByRole('link', { name: '홈' }));

      combo().focus(); type('다음 특강');
      fireEvent.keyDown(combo(), { key: 'Tab' });
      screen.getByRole('link', { name: '홈' }).focus();
      await act(async () => frames.shift()());
      expect(document.activeElement).toBe(screen.getByRole('link', { name: '홈' }));
    } finally { rects.mockRestore(); }
  });
});
