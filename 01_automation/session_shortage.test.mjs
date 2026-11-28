import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateSessionWarnings } from './session_shortage.mjs';

const now = new Date('2026-11-28T12:00:00+09:00');
const past = '2026-11-27T10:00:00+09:00';
const early = '2026-11-29T10:00:00+09:00';
const late = '2026-11-30T10:00:00+09:00';
const paid = amount => new Map([['student', amount]]);
const lesson = (id, hours, date = early, studentIds = ['student'], extra = {}) => ({ id, properties: {
  학생: { relation: studentIds.map(id => ({ id })) },
  '수업 일시': { date: date ? { start: date } : null },
  '시간 회차': { formula: { number: hours } },
  '수업 시간(분)': { select: { name: '120' } },
  '무료 수업': { rollup: { number: 50000 } },
  ...extra,
} });

test('정규 수업은 완료분을 빼고 예정일 순으로 누적하며 정확히 남은 시간은 부족하지 않다', () => {
  const sessions = [lesson('late', 1.5, late), lesson('past', 1.5, past), lesson('early', 2)];
  assert.deepEqual(Object.fromEntries(calculateSessionWarnings(sessions, paid(3.5), now)), {
    late: true, past: false, early: false,
  });
});

test('실제 시간이 있어도 특강·무료·보강·취소의 차감 수식0은 시간을 소비하지 않는다', () => {
  const zero = [
    lesson('special', 0),
    lesson('free', 0, early, ['student'], { '무료 수업': { rollup: { number: 0 } } }),
    lesson('makeup', 0, early, ['student'], { 특이사항: { select: { name: '🟠 보강' } } }),
    lesson('cancelled', 0, early, ['student'], { 특이사항: { select: { name: '🚫 취소' } } }),
  ];
  const sessions = [...zero, lesson('regular', 1, late)];
  assert.deepEqual([...calculateSessionWarnings(sessions, paid(1), now).values()], [false, false, false, false, false]);
  assert.equal(calculateSessionWarnings([zero[0], lesson('used', 2, past)], paid(0), now).get('special'), false);
});

test('차감 수식을 사용하므로 실제120분 수업도0.5시간 차감이면0.5시간만 소비한다', () => {
  const sessions = [lesson('first', 0.5), lesson('second', 0.5, late)];
  assert.deepEqual([...calculateSessionWarnings(sessions, paid(1), now).values()], [false, false]);
});

test('여러 참가자 중 한 명이라도 부족하면 공통 수업에 경고한다', () => {
  const students = new Map([['student', 4], ['second', 1], ['third', 5]]);
  const sessions = [lesson('past-second', 1, past, ['second']), lesson('shared', 1, early, ['student', 'second', 'third'])];
  assert.equal(calculateSessionWarnings(sessions, students, now).get('shared'), true);
  students.set('second', 2);
  assert.equal(calculateSessionWarnings(sessions, students, now).get('shared'), false);
});

test('완료·날짜 없는 수업·미등록 참가자 일정은 경고하지 않는다', () => {
  const sessions = [lesson('past', 1, past), lesson('now', 1, now.toISOString()),
    lesson('undated', 2, null), lesson('guest', 2, early, []), lesson('unknown', 2, early, ['unknown'])];
  assert.deepEqual([...calculateSessionWarnings(sessions, paid(0), now).values()], [false, false, false, false, false]);
});

test('기존 메타데이터가 없어도 유효한 차감 수식이 있으면 계산하며 입력은 변경하지 않는다', () => {
  const session = lesson('regular', 1);
  delete session.properties['무료 수업'];
  delete session.properties['수업 시간(분)'];
  const original = structuredClone(session);
  assert.equal(calculateSessionWarnings([session], paid(0), now).get('regular'), true);
  assert.deepEqual(session, original);
});

test('누락·문자·음수·비유한 수식은 실제시간이나0으로 대체하지 않고 쓰기 전 실패한다', () => {
  for (const invalid of [undefined, null, '1', -1, NaN, Infinity]) {
    assert.throws(() => calculateSessionWarnings([lesson('invalid', invalid)], paid(1), now), /수업 시간 회차 수식/);
  }
});

test('미확인 결제합계와 기준시각도 정상 부족 판정으로 위장하지 않는다', () => {
  assert.throws(() => calculateSessionWarnings([lesson('regular', 1)], paid(NaN), now), /결제 시간 회차/);
  assert.throws(() => calculateSessionWarnings([], paid(1), 'invalid-date'), /기준 시각/);
});
