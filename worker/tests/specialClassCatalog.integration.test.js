import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authorizeNotionRequest } from '../lib/notionScope.js';

const CATALOG_DB='314838fa-f2a6-81c3-b4e4-da87c48f9b43', CLASS_DB='314838fa-f2a6-81bc-8b67-d9e1c8fb7ecb';
const PAYMENT_DB='314838fa-f2a6-8154-935b-edd3d2fbea83', PAGE='11111111-1111-4111-8111-111111111111';
const TARGET='22222222-2222-4222-8222-222222222222';
const allowed=new Set([CATALOG_DB,CLASS_DB,PAYMENT_DB].map(id=>id.replaceAll('-','')));
const text=content=>[{text:{content}}];
const catalogInput=(extra={})=>({타이틀:{title:text('여행 중국어')},'수업 유형':{select:{name:'특강'}},'1인 단가':{number:50000},'시간(분)':{number:0},특강일:{date:{start:'2026-12-01'}},...extra});
let schema, current, target, notion, relatedClasses;
const typed=(values,properties=schema.properties)=>Object.fromEntries(Object.entries(values).map(([name,value])=>[name,{...properties[name],...value}]));
async function authorize(properties,{db=CATALOG_DB,method='POST',extra={}}={}){
  const url=new URL(`https://fixture.invalid/v1/pages${method==='POST'?'':`/${PAGE}`}`);
  const body={...(method==='POST'?{parent:{database_id:db}}:{}),...(properties!==undefined?{properties}:{}),...extra};
  return authorizeNotionRequest(new Request(url,{method,body:JSON.stringify(body)}),url,notion,allowed);
}
beforeEach(()=>{
  schema={properties:{타이틀:{id:'title',type:'title'},'수업 유형':{id:'kind%3Afield',type:'select',select:{options:[{name:'1:1 중국어'},{name:'특강'}]}},
    '1인 단가':{id:'unit',type:'number'},'시간(분)':{id:'duration',type:'number'},특강일:{id:'special-date',type:'date'}}};
  schema.properties['수업 유형'].select.options.push(...['교재·자료','행사','기타'].map(name=>({name})));
  current={object:'page',id:PAGE,parent:{database_id:CATALOG_DB},properties:typed(catalogInput())};
  target={object:'page',id:TARGET,parent:{database_id:CATALOG_DB},properties:typed(catalogInput())};
  relatedClasses={object:'list',results:[],has_more:false};
  notion=vi.fn(async(method,path)=>{
    if(method==='POST'&&path===`/databases/${CLASS_DB.replaceAll('-','')}/query`)return relatedClasses;
    if(method!=='GET')throw new Error('Read-only boundary fixture');
    if(path===`/databases/${CATALOG_DB}`)return schema;
    if(path===`/databases/${CLASS_DB}`)return {properties:{'수업 유형':{id:'class%3Atype',type:'relation'}}};
    if(path===`/databases/${PAYMENT_DB}`)return {properties:{
      '실제 결제 금액':{id:'amount',type:'number'},'환불 금액':{id:'refund',type:'number'},'시간 회차':{id:'hours',type:'number'},'수업 종류':{id:'class%3Atype',type:'relation'}}};
    if(path===`/pages/${PAGE}`)return current;
    if(path===`/pages/${TARGET}`)return target;
    throw new Error('Unexpected boundary request');
  });
});

describe('특강 카탈로그와 정규 시간 입력의 경계',()=>{
  it.each(['특강','교재·자료','행사','기타'])('원데이클래스를 %s로 새로 만들거나 이름을 바꿀 수 없다',async name=>{
    const fields={'수업 유형':{select:{name}},타이틀:{title:text('🔥원데이클래스 7만원')}};
    for(const input of [await authorize(catalogInput(fields)),await authorize(fields,{method:'PATCH'})]){
      expect(input).toMatchObject({ok:false,status:400,error:expect.stringContaining('수업료 결제')});
    }
  });
  it('기존 원데이 금액 항목의 변경 없는 이름, 별도 교재와 일반 원데이 수업은 보존한다',async()=>{
    current.properties=typed(catalogInput({'수업 유형':{select:{name:'기타'}},타이틀:{title:text('원데이클래스')},특강일:{date:null}}));
    expect((await authorize({'1인 단가':{number:70000}},{method:'PATCH'})).ok).toBe(true);
    expect((await authorize(catalogInput({'수업 유형':{select:{name:'교재·자료'}},타이틀:{title:text('원데이클래스 교재')}}))).ok).toBe(true);
    expect((await authorize(catalogInput({'수업 유형':{select:{name:'1:1 중국어'}},타이틀:{title:text('🔥원데이클래스')},'시간(분)':{number:60}}))).ok).toBe(true);
  });
  it('준비된 기존 수업 종류 DB에 특강을 등록하고 부분 수정은 전체 값과 병합한다',async()=>{
    const created=await authorize(catalogInput());
    expect(created.ok).toBe(true);
    expect(created.body.properties).toMatchObject({타이틀:{title:text('2026.12.01 · 여행 중국어')},'수업 유형':{select:{name:'특강'}},'1인 단가':{number:50000}});
    const changed=await authorize({'1인 단가':{number:60000}},{method:'PATCH'});
    expect(changed.ok).toBe(true);
    expect(changed.body.properties).toMatchObject({타이틀:{title:text('여행 중국어')},특강일:{date:{start:'2026-12-01'}},'1인 단가':{number:60000}});
  });
  it('특강 신규 등록의 날짜를 필수로 받고 날짜 접두사를 중복 생성하지 않는다',async()=>{
    for(const date of [null,{start:''}])expect(await authorize(catalogInput({특강일:{date}}))).toMatchObject({ok:false,status:400});
    const result=await authorize(catalogInput({타이틀:{title:text('2026.12.01 · 여행 중국어')}}));
    expect(result.body.properties.타이틀.title).toEqual(text('2026.12.01 · 여행 중국어'));
    expect(await authorize(catalogInput({타이틀:{title:text('가'.repeat(108))}}))).toMatchObject({ok:false,status:400});
  });
  it('날짜가 없는 기존 특강의 금액·이름 수정은 보존하되 이미 정한 날짜는 지우지 않는다',async()=>{
    expect(await authorize({특강일:{date:null}},{method:'PATCH'})).toMatchObject({ok:false,status:400});
    current.properties.특강일.date=null;
    const changed=await authorize({'1인 단가':{number:60000}},{method:'PATCH'});
    expect(changed.ok).toBe(true);
    expect(changed.body.properties).toMatchObject({타이틀:{title:text('여행 중국어')},특강일:{date:null}});
  });
  it('날짜를 바꿀 때 기존 제목의 날짜를 교체하고 연결 수업이 있으면 날짜를 보호한다',async()=>{
    current.properties.타이틀.title=text('2026.12.01 · 여행 중국어');
    const changed=await authorize({특강일:{date:{start:'2026-12-02'}}},{method:'PATCH'});
    expect(changed.ok).toBe(true);
    expect(changed.body.properties.타이틀.title).toEqual(text('2026.12.02 · 여행 중국어'));
    relatedClasses.results=[{id:'existing-schedule'}];
    expect(await authorize({특강일:{date:{start:'2026-12-02'}}},{method:'PATCH'})).toMatchObject({ok:false,status:409,error:expect.stringContaining('날짜는 변경할 수 없습니다')});
    expect(current.properties.특강일.date.start).toBe('2026-12-01');
  });
  it.each([
    ['타이틀',{title:[]}],['1인 단가',{number:-1}],['1인 단가',{number:0.5}],['1인 단가',{number:1000000001}],
    ['특강일',{date:{start:'2026-02-30'}}],['시간(분)',{number:-1}],['수업 유형',{select:{id:'unknown-option'}}],
  ])('잘못된 카탈로그 %s는 저장하지 않는다',async(name,value)=>{
    expect(await authorize(catalogInput({[name]:value}))).toMatchObject({ok:false,status:400});
  });
  it('카탈로그의 속성 ID 별칭을 검증하고 중복·위장 타입을 거부한다',async()=>{
    const aliased=catalogInput();delete aliased['수업 유형'];aliased[encodeURIComponent(schema.properties['수업 유형'].id)]={select:{name:'특강'}};
    expect((await authorize(aliased)).ok).toBe(true);
    for(const changed of [{[schema.properties['수업 유형'].id]:{select:{name:'특강'}}},
      {innocent:{id:schema.properties['수업 유형'].id,select:{name:'특강'}}},
      {'1인 단가':{type:'rich_text',number:50000}}]){
      expect(await authorize(catalogInput(changed))).toMatchObject({ok:false,status:400});
    }
  });
  it('특강 옵션이나 날짜 속성이 없으면409이며 일반 카탈로그 생성은 유지한다',async()=>{
    delete schema.properties.특강일;
    expect(await authorize(catalogInput())).toMatchObject({ok:false,status:409});
    expect((await authorize(catalogInput({'수업 유형':{select:{name:'1:1 중국어'}}}))).ok).toBe(true);
  });
  it.each(['특강','교재·자료','행사','기타'])('알려진%s의 선택값이 아직 준비되지 않았으면409를 반환한다',async name=>{
    schema.properties['수업 유형'].select.options=schema.properties['수업 유형'].select.options.filter(option=>option.name!==name);
    expect(await authorize(catalogInput({'수업 유형':{select:{name}}}))).toMatchObject({ok:false,status:409});
  });
  it('일반 수업 종류와 특강을 서로 재분류할 수 없다',async()=>{
    current.properties['수업 유형'].select={name:'1:1 중국어'};
    expect(await authorize(catalogInput(),{method:'PATCH'})).toMatchObject({ok:false,status:400});
    current.properties['수업 유형'].select={name:'특강'};
    expect(await authorize({'수업 유형':{select:{name:'1:1 중국어'}}},{method:'PATCH'})).toMatchObject({ok:false,status:400});
  });
  it.each(['교재·자료','행사','기타'])('%s도 같은 카탈로그에0분 금액 항목으로 등록한다',async name=>{
    const result=await authorize(catalogInput({'수업 유형':{select:{name}}}));
    expect(result.ok).toBe(true);
    expect(result.body.properties).toMatchObject({'수업 유형':{select:{name}},'시간(분)':{number:0}});
    expect(await authorize(catalogInput({'수업 유형':{select:{name}},'시간(분)':{number:60}}))).toMatchObject({ok:false,status:400});
  });
  it('임의의 유형을 새로 만들거나 일반↔금액 항목의 경계를 바꿀 수 없다',async()=>{
    expect(await authorize(catalogInput({'수업 유형':{select:{name:'가짜 유형'}}}))).toMatchObject({ok:false,status:400});
    current.properties['수업 유형'].select={name:'1:1 중국어'};
    for(const name of ['교재·자료','행사','기타','가짜 유형']){
      expect(await authorize({'수업 유형':{select:{name}}},{method:'PATCH'})).toMatchObject({ok:false,status:400});
    }
  });
  it('결제 전용 분류끼리의 변경과 특강 승격은 허용한다',async()=>{
    current.properties['수업 유형'].select={name:'교재·자료'};
    for(const name of ['행사','기타','특강']){
      const result=await authorize({'수업 유형':{select:{name}}},{method:'PATCH'});
      expect(result.ok).toBe(true);
      expect(result.body.properties['수업 유형']).toEqual({select:{name}});
    }
    expect(notion.mock.calls.some(([method])=>method==='POST')).toBe(false);
  });
  it('일정이 없는 특강은 결제 전용으로 변경하고 완료/취소 일정도 연결돼 있으면 막는다',async()=>{
    const fields={'수업 유형':{select:{name:'기타'}}};
    expect((await authorize(fields,{method:'PATCH'})).ok).toBe(true);
    expect(notion).toHaveBeenCalledWith('POST',`/databases/${CLASS_DB.replaceAll('-','')}/query`,{
      filter:{property:'수업 유형',relation:{contains:PAGE}},page_size:1,
    });
    for(const status of ['예정','완료','취소']){
      relatedClasses.results=[{object:'page',properties:{상태:{select:{name:status}}}}];
      expect(await authorize(fields,{method:'PATCH'})).toMatchObject({ok:false,status:409,error:'수업 일정에 연결된 특강은 다른 결제 항목 종류로 변경할 수 없습니다.'});
    }
  });
  it('특강 강등의 연결 조회 실패는 안전하게 중단하고 기존 유형을 보존한다',async()=>{
    relatedClasses={object:'error',status:503};
    expect(await authorize({'수업 유형':{select:{name:'교재·자료'}}},{method:'PATCH'})).toMatchObject({ok:false,status:502});
    expect(current.properties['수업 유형'].select.name).toBe('특강');
    const read=notion.getMockImplementation();
    notion.mockImplementation(async(method,...args)=>{if(method==='POST')throw new Error('upstream unavailable');return read(method,...args);});
    expect(await authorize({'수업 유형':{select:{name:'행사'}}},{method:'PATCH'})).toMatchObject({ok:false,status:502});
  });
  it.each(['교재·자료','행사','기타'])('%s는 일반 시간 충전과 수업 등록에 사용할 수 없다',async name=>{
    target.properties['수업 유형'].select={name};
    expect(await authorize({'수업 종류':{relation:[{id:TARGET}]},'실제 결제 금액':{number:50000},'시간 회차':{number:1}},{db:PAYMENT_DB})).toMatchObject({ok:false,status:400});
    expect(await authorize({'수업 유형':{relation:[{id:TARGET}]}},{db:CLASS_DB})).toMatchObject({ok:false,status:400});
  });
  it.each([[PAYMENT_DB,400],[CLASS_DB,409]])('특강 카탈로그의 일반 결제와 미준비 수업 DB %s를 차단한다',async(db,status)=>{
    const relation=db===PAYMENT_DB?'수업 종류':'수업 유형';
    const fields={[relation]:{relation:[{id:TARGET}]},...(db===PAYMENT_DB?{'실제 결제 금액':{number:50000},'시간 회차':{number:1}}:{})};
    expect(await authorize(fields,{db})).toMatchObject({ok:false,status});
  });
  it('정규 수업의 대상 변경도 차단하지만 관계 없는 기존 부분 수정은 카탈로그를 다시 읽지 않는다',async()=>{
    current={object:'page',id:PAGE,parent:{database_id:CLASS_DB},properties:{'수업 유형':{id:'class%3Atype',type:'relation',relation:[]}}};
    expect(await authorize({'수업 유형':{relation:[{id:TARGET}]}},{method:'PATCH'})).toMatchObject({ok:false,status:409});
    notion.mockClear();
    expect((await authorize({메모:{rich_text:text('기존 메모')}},{method:'PATCH'})).ok).toBe(true);
    expect(notion).toHaveBeenCalledTimes(1);
  });
  it('정규 결제의 대상 변경은 특강을 차단하고 기존 부분 환불은 보존한다',async()=>{
    current={object:'page',id:PAGE,parent:{database_id:PAYMENT_DB},properties:{
      '실제 결제 금액':{id:'amount',type:'number',number:50000},'환불 금액':{id:'refund',type:'number',number:0},
      '시간 회차':{id:'hours',type:'number',number:1},'수업 종류':{id:'class%3Atype',type:'relation',relation:[]}}};
    expect(await authorize({'수업 종류':{relation:[{id:TARGET}]}},{method:'PATCH'})).toMatchObject({ok:false,status:400});
    notion.mockClear();
    expect((await authorize({'환불 금액':{number:1000}},{method:'PATCH'})).ok).toBe(true);
    expect(notion).toHaveBeenCalledTimes(1);
  });
  it.each(['archived','foreign'])('정규 입력도 %s 수업 종류를 연결하지 못한다',async kind=>{
    if(kind==='archived')target.archived=true;else target.parent.database_id=CLASS_DB;
    expect(await authorize({'수업 유형':{relation:[{id:TARGET}]}},{db:CLASS_DB})).toMatchObject({ok:false,status:409});
  });
  it('정규 수업 관계의 ID 별칭도 검사하고 속성 위장으로 우회할 수 없다',async()=>{
    for(const [properties,status]of [[{'class%253Atype':{relation:[{id:TARGET}]}},409],
      [{innocent:{id:'class%3Atype',relation:[{id:TARGET}]}},400]]){
      expect(await authorize(properties,{db:CLASS_DB})).toMatchObject({ok:false,status});
    }
  });
});
