// SelectField 회귀 테스트 — antd Select를 Radix로 갈아끼우며 생긴 두 가지 함정을 고정한다.
//  1) Radix는 SelectItem의 value로 빈 문자열을 금지한다(런타임 에러). 우리 옵션엔 빈 문자열 항목이 있다.
//  2) onChange는 antd처럼 "값만" 넘겨야 한다 — 호출부들이 그 시그니처를 쓴다.
// 이 경로는 화면으로 확인할 수 없다: 유일한 호출부(ArchiveTab)가 pillMode라 Select 분기가 렌더되지 않는다.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import SelectField from './SelectField.jsx';
import { useState } from 'react';

afterEach(cleanup);
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });

const OPTIONS = [
  { value: '', label: '전체 기간' },
  { value: '2026-08', label: '2026년 8월' },
];

describe('SelectField', () => {
  it('빈 문자열 value 옵션이 있어도 렌더가 깨지지 않는다 (Radix 제약 회피)', () => {
    expect(() => render(<SelectField value="" onChange={() => {}} options={OPTIONS} />)).not.toThrow();
  });

  it('선택된 값이 빈 문자열이면 그 옵션의 라벨을 보여준다', () => {
    render(<SelectField value="" onChange={() => {}} options={OPTIONS} />);
    expect(screen.getByRole('combobox').textContent).toContain('전체 기간');
  });

  it('값이 있을 때만 지우기 버튼이 보이고, 누르면 빈 문자열을 돌려준다', () => {
    const onChange = vi.fn();
    const { rerender } = render(<SelectField value="" onChange={onChange} options={OPTIONS} allowClear />);
    expect(screen.queryByLabelText('선택 지우기')).toBeNull();

    rerender(<SelectField value="2026-08" onChange={onChange} options={OPTIONS} allowClear />);
    fireEvent.click(screen.getByLabelText('선택 지우기'));
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('allowClear가 없으면 값이 있어도 지우기 버튼을 만들지 않는다', () => {
    render(<SelectField value="2026-08" onChange={() => {}} options={OPTIONS} />);
    expect(screen.queryByLabelText('선택 지우기')).toBeNull();
  });

  it('신규 선택 후 지우면 undefined로 받더라도 선택한 라벨을 남기지 않는다', async () => {
    function Form() {
      const [value, setValue] = useState('');
      return <><label htmlFor="method">결제 수단</label><SelectField id="method" value={value || undefined}
        onChange={setValue} allowClear placeholder="선택하세요" options={[{ value: 'card', label: '카드' }]} />
        <output aria-label="저장할 수단">{value}</output></>;
    }
    render(<Form />);
    const field = screen.getByRole('combobox', { name: '결제 수단' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: '카드' }));
    await waitFor(() => expect(field.textContent).toBe('카드'));
    fireEvent.click(screen.getByRole('button', { name: '선택 지우기' }));
    expect(field.textContent).toBe('선택하세요');
    expect(document.activeElement).toBe(field);
    expect(screen.getByLabelText('저장할 수단').textContent).toBe('');
  });

  it('선택 없음과 빈 문자열 옵션을 서로 구분하고 이름을 실제 트리거에 전달한다', () => {
    const { rerender } = render(<SelectField aria-label="기간" value={undefined} placeholder="기간 선택" options={OPTIONS} />);
    expect(screen.getByRole('combobox', { name: '기간' }).textContent).toBe('기간 선택');
    rerender(<SelectField aria-label="기간" value="" placeholder="기간 선택" options={OPTIONS} />);
    expect(screen.getByRole('combobox', { name: '기간' }).textContent).toBe('전체 기간');
  });
});
