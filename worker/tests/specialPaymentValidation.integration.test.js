import { teacherSession } from './helpers/teacherSessionFixture.js';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { signTypedToken } from '../lib/auth.js';
import { buildSpecialPaymentSchemaPlan, checkSpecialPaymentSchema } from '../lib/specialPaymentSchema.js';

const baseline = JSON.parse(readFileSync(new URL('../../03_data/notion_schema/수강료_결제_내역.json', import.meta.url), 'utf8'));
const DB = baseline.id, PAGE = '11111111-1111-4111-8111-111111111111', STUDENT = '22222222-2222-4222-8222-222222222222';
const CLASS_TYPE_DB='314838fa-f2a6-81c3-b4e4-da87c48f9b43', TARGET='33333333-3333-4333-8333-333333333333';
const OTHER_TARGET='44444444-4444-4444-8444-444444444444';
const SECRET = 'isolated-special-payment-validation';
const env = { JWT_SECRET: SECRET, NOTION_TOKEN: 'synthetic-special-payment-only' };
const ctx = { waitUntil: promise => promise.catch(() => {}) };
const text = content => [{ text: { content } }];
let token, schema, page, catalog, writes, reads;
function readySchema() {
  const result = structuredClone(baseline), plan = buildSpecialPaymentSchemaPlan(result);
  expect(plan.blockers).toEqual([]);
  for (const [name, change] of Object.entries(plan.patch.properties)) {
    result.properties[name] = { ...result.properties[name], type: Object.keys(change)[0], ...change,
      id: result.properties[name]?.id || `special%3A${Object.keys(result.properties).length}` };
  }
  expect(checkSpecialPaymentSchema(result).ok).toBe(true);
  return result;
}
function special(overrides = {}) {
  return { '결제 구분': { select: { name: '특강' } }, 특강명: { rich_text: text('여행 중국어 특강') },
    특강일: { date: { start: '2026-12-12' } }, '특강 금액': { number: 100000 },
    타이틀: { title: text('참가자') }, 전화번호: { phone_number: '010-0000-0000' },
    학생: { relation: [] }, '수업 종류': { relation: [{id:TARGET}] }, '할인 적용': { relation: [] },
    '시간 회차': { number: 0 }, '실제 결제 금액': { number: 80000 }, '환불 금액': { number: 0 }, ...overrides };
}
function current(properties = {}) {
  const values = { '실제 결제 금액': { number: 100000 }, '환불 금액': { number: 0 }, '시간 회차': { number: 2 },
    '결제 구분': { select: null }, ...properties };
  return { object: 'page', id: PAGE, parent: { database_id: DB }, properties: Object.fromEntries(
    Object.entries(schema.properties).map(([name, field]) => [name, { id: field.id,
      type: field.type === 'dual_property' ? 'relation' : field.type, ...values[name] }])) };
}
const send = (properties, { method = 'POST', extra = {}, bearer = token } = {}) => worker.fetch(new Request(
  `https://fixture.invalid/v1/pages${method === 'POST' ? '' : '/' + PAGE}`, { method,
    headers: { Origin: 'http://localhost:5173', Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...(method === 'POST' ? { parent: { database_id: DB } } : {}),
      ...(properties !== undefined ? { properties } : {}), ...extra }),
  }), env, ctx);

beforeEach(async () => {
  token = await teacherSession(env, 600);
  schema = readySchema(); page = current(); writes = []; reads = [];
  catalog={object:'page',id:TARGET,parent:{database_id:CLASS_TYPE_DB},properties:{
    타이틀:{title:text('여행 중국어 특강')},'수업 유형':{select:{name:'특강'}},'1인 단가':{number:100000},특강일:{date:{start:'2026-12-12'}}}};
  vi.stubGlobal('fetch', vi.fn(async (raw, init = {}) => {
    const url = new URL(raw), method = init.method || 'GET';
    if (url.origin !== 'https://api.notion.com') throw new Error('Unmocked network denied');
    if (method === 'GET') {
      reads.push(url.pathname);
      if (url.pathname === `/v1/databases/${DB}`) return Response.json(schema);
      if (url.pathname === `/v1/pages/${PAGE}`) return Response.json(page);
      if (url.pathname === `/v1/pages/${TARGET}`) return Response.json(catalog);
      if (url.pathname === `/v1/pages/${OTHER_TARGET}`) return Response.json({...catalog,id:OTHER_TARGET});
    }
    if (['POST', 'PATCH'].includes(method) && url.pathname.startsWith('/v1/pages')) {
      const body = JSON.parse(init.body); writes.push(body);
      return Response.json({ ...page, properties: { ...page.properties, ...body.properties } });
    }
    throw new Error('Unexpected mocked request');
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('수동 특강 결제의 Worker 저장 경계', () => {
  it.each(['특강','교재·자료','행사','기타'])('과거 %s 원데이 항목은 신규 결제와 다른 결제의 재연결을 막는다', async kind => {
    const name = kind === '특강' ? '2026.12.12 · 원데이클래스' : '원데이클래스';
    catalog.properties['수업 유형'].select.name = kind;
    catalog.properties.타이틀.title = text(name);
    const input = special({ 특강명: { rich_text: text(name) }, 학생: { relation: [{ id: STUDENT }] } });
    page = current(special({ '수업 종류': { relation: [{ id: OTHER_TARGET }] } }));
    for (const method of ['POST', 'PATCH']) {
      const response = await send(input, { method });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain('수업료 결제');
    }
    expect(writes).toEqual([]);
  });
  it('기존 원데이 일회성 결제는 원래 이름과 0시간을 유지하며 환불할 수 있다', async () => {
    const snapshot = { rich_text: text('원데이클래스') };
    page = current(special({ 특강명: snapshot, 특강일: { date: null } }));
    expect((await send({ '환불 금액': { number: 10000 } }, { method: 'PATCH' })).status).toBe(200);
    expect(writes[0].properties).toMatchObject({ '환불 금액': { number: 10000 }, '시간 회차': { number: 0 }, 특강명: snapshot });
    expect(reads).not.toContain(`/v1/pages/${TARGET}`);
  });
  it.each([50000, 70000])('일반 원데이 %i원은 학생과 1시간을 그대로 저장한다', async amount => {
    catalog.properties = { 타이틀: { title: text('🔥원데이클래스') }, '수업 유형': { select: { name: '1:1' } },
      '1인 단가': { number: amount }, '시간(분)': { number: 60 } };
    const input = { 학생: { relation: [{ id: STUDENT }] }, '수업 종류': { relation: [{ id: TARGET }] },
      '실제 결제 금액': { number: amount }, '시간 회차': { number: 1 } };
    expect((await send(input)).status).toBe(200);
    expect(writes[0].properties).toMatchObject(input);
  });
  it.each(['교재·자료','행사','기타'])('%s도 기존 일회성 장부로 저장하고 시간을 충전하지 않는다', async itemKind => {
    catalog.properties['수업 유형'].select.name=itemKind;
    expect((await send(special())).status).toBe(200);
    expect(writes[0].properties).toMatchObject({'결제 구분':{select:{name:'특강'}},'시간 회차':{number:0},
      '특강 금액':{number:100000},'수업 종류':{relation:[{id:TARGET}]}});
  });
  it('미등록 참가자의 결제를 선택한 특강과 연결하고 할인·충전 시간은 비운다', async () => {
    const input = special(); delete input['시간 회차'];
    expect((await send(input)).status).toBe(200);
    expect(writes[0].properties).toMatchObject({ '시간 회차': { number: 0 }, '특강 금액': { number: 100000 },
      '실제 결제 금액': { number: 80000 }, 학생: { relation: [] }, '수업 종류': { relation: [{id:TARGET}] }, '할인 적용': { relation: [] } });
  });
  it('기존 학생도 참가자명 스냅샷을 저장하고 전화번호·특강일은 선택할 수 있다', async () => {
    catalog.properties.특강일.date=null;
    expect((await send(special({ 학생: { relation: [{ id: STUDENT }] }, 전화번호: { phone_number: null }, 특강일: { date: null } }))).status).toBe(200);
    expect(writes[0].properties.타이틀).toEqual({ title: text('참가자') });
    expect(writes[0].properties.특강일).toEqual({ date: null });
  });
  it.each([
    ['타이틀', { title: text(' ') }], ['특강명', { rich_text: [] }], ['전화번호', { phone_number: null }],
    ['전화번호', { phone_number: 'missing' }], ['학생', { relation: [{ id: STUDENT }, { id: PAGE }] }],
    ['학생', { relation: [{ id: 'invalid' }] }], ['수업 종류', { relation: [{ id: PAGE },{id:STUDENT}] }],
    ['학생', { relation: null }], ['수업 종류', { relation: null }],
    ['수업 종류', {relation:[]}],
    ['할인 적용', { relation: [{ id: PAGE }] }], ['시간 회차', { number: 1 }],
    ['특강 금액', { number: null }], ['특강 금액', { number: -1 }], ['특강 금액', { number: 0.5 }],
    ['특강 금액', { number: 1000000001 }], ['특강일', { date: { start: '2026-02-30' } }],
    ['특강 금액', { number: '100000' }], ['특강명', { rich_text: text('제목\n위조') }],
    ['환불 금액', { number: 80001 }], ['실제 결제 금액', { number: -1 }],
  ])('잘못된 특강 %s 입력을 원격 쓰기 전에 차단한다', async (name, value) => {
    expect((await send(special({ [name]: value }))).status).toBe(400);
    expect(writes).toEqual([]);
  });
  it('0원 특강과 전액·부분 환불을 허용하고 부분 PATCH는 전체 저장값과 합쳐 검증한다', async () => {
    expect((await send(special({ '특강 금액': { number: 0 }, '실제 결제 금액': { number: 0 } }))).status).toBe(200);
    page = current(special());
    for (const amount of [20000, 80000, null]) {
      expect((await send({ '환불 금액': { number: amount } }, { method: 'PATCH' })).status).toBe(200);
      expect(writes.at(-1).properties).toMatchObject({ '환불 금액': { number: amount }, '시간 회차': { number: 0 },
        '특강 금액': { number: 100000 }, '특강명': { rich_text: text('여행 중국어 특강') } });
    }
  });
  it('구분과 메타데이터의 실제 속성 ID·중첩 인코딩 별칭을 정규화한다', async () => {
    const input = special();
    for (const name of ['결제 구분', '특강명', '특강일', '특강 금액']) {
      input[encodeURIComponent(schema.properties[name].id)] = input[name]; delete input[name];
    }
    expect((await send(input)).status).toBe(200);
    expect(writes[0].properties['결제 구분']).toEqual({ select: { name: '특강' } });
  });
  it('속성 중복·위장 ID·잘못된 타입·select ID로 구분 우회를 차단한다', async () => {
    for (const changed of [
      { [schema.properties['결제 구분'].id]: { select: { name: '특강' } } },
      { innocent: { id: schema.properties['결제 구분'].id, select: { name: '특강' } } },
      { '결제 구분': { type: 'number', select: { name: '특강' } } },
      { '결제 구분': { select: { id: 'unknown-option' } } },
      { '결제 구분': { select: { name: '특강' }, rich_text: [] } },
      { '특강 금액': { id: schema.properties['특강명'].id, number: 1 } },
      { 특강명: { rich_text: text('특강'), type: 'title' } },
    ]) expect((await send(special(changed))).status).toBe(400);
    expect(writes).toEqual([]);
  });
  it('기존 일반 결제를 특강으로 바꾸거나 특강 구분을 지울 수 없다', async () => {
    expect((await send(special(), { method: 'PATCH' })).status).toBe(400);
    page = current(special());
    for (const select of [null, { name: '일반' }]) {
      expect((await send({ '결제 구분': { select } }, { method: 'PATCH' })).status).toBe(400);
    }
    expect(writes).toEqual([]);
  });
  it('준비되지 않은 실제 DB 수식은 생성·부분 수정·보관을409로 차단하지만 일반 결제는 허용한다', async () => {
    schema.properties['유효 시간 회차'] = { type: 'formula', formula: { expression: '1' } };
    expect((await send(special())).status).toBe(409);
    page = current(special());
    expect((await send({ '환불 금액': { number: 1000 } }, { method: 'PATCH' })).status).toBe(409);
    expect((await send(undefined, { method: 'PATCH', extra: { archived: true } })).status).toBe(409);
    expect(writes).toEqual([]);
    expect(reads.filter(path => path === `/v1/databases/${DB}`)).toHaveLength(3);
    expect((await send({ '실제 결제 금액': { number: 100000 }, '시간 회차': { number: 2 } })).status).toBe(200);
  });
  it('홈페이지 결제의 추적·스냅샷과 수정 경계는 유지한다', async () => {
    page = current(special());
    page.properties['웹 주문 항목 ID'] = { id: 'webtrace', type: 'rich_text', rich_text: text('fixture-web-item') };
    expect((await send({ '특강 금액': { number: 50000 } }, { method: 'PATCH' })).status).toBe(403);
    expect((await send(special({ '결제 당시 단가': { number: 0 } }))).status).toBe(403);
    expect(writes).toEqual([]);
    expect((await send({ 메모: { rich_text: text('웹 메모') } }, { method: 'PATCH' })).status).toBe(200);
  });
  it('특강을 이용한 웹 추적 필드의 인코딩·위장 ID 쓰기도 차단한다', async () => {
    const definition = { id: 'web-unit', type: 'number', number: {} };
    schema.properties['결제 당시 단가'] = definition;
    page = current(special());
    for (const changed of [
      { [encodeURIComponent('결제 당시 단가')]: { number: 0 } },
      { innocent: { id: 'web-unit', number: 0 } },
      { 'web-unit': { number: 0 } },
    ]) for (const method of ['POST', 'PATCH']) {
      expect((await send(method === 'POST' ? special(changed) : changed, { method })).status).toBe(403);
    }
    expect(writes).toEqual([]);
  });
  it('특강 대상은 실제 카탈로그이며 이름·날짜 변경 충돌은409로 안내하고 금액 조정은 허용한다',async()=>{
    for(const changed of [{특강명:{rich_text:text('다른 이름')}},{특강일:{date:null}}]){
      expect((await send(special(changed))).status).toBe(409);
    }
    expect(writes).toEqual([]);
    expect((await send(special({'특강 금액':{number:90000}}))).status).toBe(200);
    expect(writes[0].properties['특강 금액']).toEqual({number:90000});
  });
  it.each(['other-db','archived','regular','invalid-amount'])('선택 대상 %s를 신규 특강 결제로 저장하지 않는다',async kind=>{
    if(kind==='other-db')catalog.parent.database_id=DB;
    if(kind==='archived')catalog.archived=true;
    if(kind==='regular')catalog.properties['수업 유형'].select.name='1:1 중국어';
    if(kind==='invalid-amount')catalog.properties['1인 단가'].number=-1;
    expect((await send(special())).status).toBe(409);
    expect(writes).toEqual([]);
  });
  it('같은 카탈로그의 이름·일자가 바뀌어도 기존 결제 스냅샷과 환불을 유지한다',async()=>{
    page=current(special());
    catalog.archived=true;
    catalog.properties.타이틀.title=text('변경된 특강');catalog.properties.특강일.date={start:'2027-01-01'};
    expect((await send({특강명:{rich_text:text('변경된 특강')},특강일:{date:{start:'2027-01-01'}},'환불 금액':{number:1000}},{method:'PATCH'})).status).toBe(200);
    expect(writes[0].properties).toMatchObject({특강명:{rich_text:text('여행 중국어 특강')},특강일:{date:{start:'2026-12-12'}},'환불 금액':{number:1000}});
    expect(reads).not.toContain(`/v1/pages/${TARGET}`);
  });
  it('카탈로그가 특강에서 교재로 재분류돼도 과거 결제 스냅샷·환불은 유지한다',async()=>{
    page=current(special());catalog.properties['수업 유형'].select.name='교재·자료';
    catalog.properties.타이틀.title=text('현재 교재명');
    expect((await send({'환불 금액':{number:1000}},{method:'PATCH'})).status).toBe(200);
    expect(writes[0].properties).toMatchObject({'결제 구분':{select:{name:'특강'}},특강명:{rich_text:text('여행 중국어 특강')},'시간 회차':{number:0}});
    expect(reads).not.toContain(`/v1/pages/${TARGET}`);
  });
  it('카탈로그 연결 없이 저장된 과거 특강도 환불·메모 수정이 가능하다',async()=>{
    page=current(special({'수업 종류':{relation:[]}}));
    expect((await send({'환불 금액':{number:1000},메모:{rich_text:text('기존 특강')}},{method:'PATCH'})).status).toBe(200);
    expect(writes[0].properties['수업 종류']).toEqual({relation:[]});
    expect(reads).not.toContain(`/v1/pages/${TARGET}`);
  });
  it('다른 특강으로 변경할 때는 새 카탈로그 스냅샷이 일치해야 한다',async()=>{
    page=current(special());
    catalog.properties.타이틀.title=text('다른 특강');catalog.properties.특강일.date={start:'2027-01-01'};
    const relation={'수업 종류':{relation:[{id:OTHER_TARGET}]}};
    expect((await send(relation,{method:'PATCH'})).status).toBe(409);
    expect(writes).toEqual([]);
    expect((await send({...relation,특강명:{rich_text:text('다른 특강')},특강일:{date:{start:'2027-01-01'}}},{method:'PATCH'})).status).toBe(200);
    expect(writes[0].properties).toMatchObject({...relation,특강명:{rich_text:text('다른 특강')}});
    expect(writes[0].properties.특강일).toEqual({date:{start:'2027-01-01'}});
  });
});
