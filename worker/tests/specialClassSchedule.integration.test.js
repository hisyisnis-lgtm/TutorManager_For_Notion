import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authorizeNotionRequest } from '../lib/notionScope.js';
import { SPECIAL_CLASS_SCHEDULE_CONDITION } from '../lib/specialClassScheduleSchema.js';

const CLASS_DB='314838fa-f2a6-81bc-8b67-d9e1c8fb7ecb',CATALOG_DB='314838fa-f2a6-81c3-b4e4-da87c48f9b43';
const PAYMENT_DB='314838fa-f2a6-8154-935b-edd3d2fbea83',PAGE='11111111-1111-4111-8111-111111111111';
const SPECIAL='22222222-2222-4222-8222-222222222222',REGULAR='33333333-3333-4333-8333-333333333333';
const allowed=new Set([CLASS_DB,CATALOG_DB,PAYMENT_DB].map(id=>id.replaceAll('-','')));
const relation=id=>({relation:[{id}]}),duration=name=>({select:{name}});
let schema,catalog,current,special,regular,notion;
async function authorize(properties,{method='POST',db=CLASS_DB,extra={}}={}){
  const url=new URL(`https://fixture.invalid/v1/pages${method==='POST'?'':`/${PAGE}`}`);
  return authorizeNotionRequest(new Request(url,{method,body:JSON.stringify({
    ...(method==='POST'?{parent:{database_id:db}}:{}),...(properties!==undefined?{properties}:{}),...extra,
  })}),url,notion,allowed);
}
beforeEach(()=>{
  schema={id:CLASS_DB,properties:{'수업 유형':{id:'egNl',type:'relation',relation:{database_id:CATALOG_DB}},
    '수업 시간(분)':{id:'minutes%3Aid',type:'select'},
    '시간 회차':{id:'hours',type:'formula',formula:{expression:`if(${SPECIAL_CLASS_SCHEDULE_CONDITION},0,toNumber(prop("수업 시간(분)"))/60)`}},
  }};
  catalog={id:CATALOG_DB,properties:{'수업 유형':{id:'%3BMQF',type:'select',select:{options:[{name:'특강'},{name:'1:1'}]}}}};
  current={object:'page',id:PAGE,parent:{database_id:CLASS_DB},properties:{
    '수업 유형':{...schema.properties['수업 유형'],...relation(SPECIAL)},
    '수업 시간(분)':{...schema.properties['수업 시간(분)'],...duration('90')},
  }};
  special={object:'page',id:SPECIAL,parent:{database_id:CATALOG_DB},properties:{'수업 유형':{type:'select',select:{name:'특강'}}}};
  regular={object:'page',id:REGULAR,parent:{database_id:CATALOG_DB},properties:{'수업 유형':{type:'select',select:{name:'1:1'}}}};
  notion=vi.fn(async(method,path)=>{
    if(method!=='GET')throw new Error('Boundary fixture allows reads only');
    if(path===`/databases/${CLASS_DB}`)return schema;
    if(path===`/databases/${CATALOG_DB}`)return catalog;
    if(path===`/pages/${PAGE}`)return current;
    if(path===`/pages/${SPECIAL}`)return special;
    if(path===`/pages/${REGULAR}`)return regular;
    if(path===`/databases/${PAYMENT_DB}`)return {properties:{
      '수업 종류':{id:'egNl',type:'relation'},'실제 결제 금액':{id:'amount',type:'number'},
      '환불 금액':{id:'refund',type:'number'},'시간 회차':{id:'hours',type:'number'},
    }};
    throw new Error('Unexpected boundary request');
  });
});

describe('강사 특강 수업과0시간 원장 준비 경계',()=>{
  it.each(['30','60','90','120','150','180'])('실제%s분 수업을 보존하며 여러 참가자와 한 특강 일정으로 등록한다',async minutes=>{
    const students={relation:[{id:PAGE},{id:REGULAR}]};
    const result=await authorize({'수업 유형':relation(SPECIAL),'수업 시간(분)':duration(minutes),학생:students});
    expect(result.ok).toBe(true);
    expect(result.body.properties).toMatchObject({'수업 유형':relation(SPECIAL),'수업 시간(분)':duration(minutes),학생:students});
    expect(result.body.properties).not.toHaveProperty('시간 회차');
    expect(notion.mock.calls.every(([method])=>method==='GET')).toBe(true);
  });
  it.each(['0','45','-1','300',90,null])('특강의 실제 수업 시간%s는 허용하지 않는다',async minutes=>{
    expect(await authorize({'수업 유형':relation(SPECIAL),'수업 시간(분)':duration(minutes)})).toMatchObject({ok:false,status:400});
  });
  it('실제 수업 시간이 없거나 타입·속성ID가 위장된 요청도 거부한다',async()=>{
    for(const value of [undefined,{number:90},{select:{id:'option-only'}},{select:{name:'90',id:'untrusted'}},
      {id:'egNl',select:{name:'90'}},{type:'number',select:{name:'90'}}]){
      expect(await authorize({'수업 유형':relation(SPECIAL),...(value?{'수업 시간(분)':value}:{})})).toMatchObject({ok:false,status:400});
    }
  });
  it('실제 수식이 미준비면 특강 생성과 동일관계의 메모·시간 수정도409로 막는다',async()=>{
    schema.properties['시간 회차'].formula.expression='toNumber(prop("수업 시간(분)"))/60';
    expect(await authorize({'수업 유형':relation(SPECIAL),'수업 시간(분)':duration('90')})).toMatchObject({ok:false,status:409});
    for(const fields of [{메모:{rich_text:[]}},{'수업 유형':relation(SPECIAL)},{'수업 시간(분)':duration('60')}]){
      expect(await authorize(fields,{method:'PATCH'})).toMatchObject({ok:false,status:409});
    }
  });
  it('동일 특강 메모 수정도 양쪽 실제 스키마를 새로 확인하고 저장된90분을 유지한다',async()=>{
    const result=await authorize({메모:{rich_text:[]}},{method:'PATCH'});
    expect(result.ok).toBe(true);
    expect(result.body.properties).toEqual({메모:{rich_text:[]}});
    expect(notion).toHaveBeenCalledWith('GET',`/databases/${CLASS_DB}`);
    expect(notion).toHaveBeenCalledWith('GET',`/databases/${CATALOG_DB}`);
    expect(current.properties['수업 시간(분)'].select.name).toBe('90');
  });
  it.each(['2026-11-30T15:00:00Z','2026-12-01T10:00:00+09:00'])('카탈로그 날짜와 KST 날짜가 같은%s 일정을 허용한다',async start=>{
    special.properties.특강일={date:{start:'2026-12-01'}};
    expect((await authorize({'수업 유형':relation(SPECIAL),'수업 시간(분)':duration('60'),'수업 일시':{date:{start}}})).ok).toBe(true);
  });
  it.each(['2026-12-01T15:00:00Z','2026-11-30T23:00:00+09:00','2026-02-30T08:00:00+09:00'])('다른 날짜 또는 잘못된%s 일정을 거부한다',async start=>{
    special.properties.특강일={date:{start:'2026-12-01'}};
    expect(await authorize({'수업 유형':relation(SPECIAL),'수업 시간(분)':duration('60'),'수업 일시':{date:{start}}})).toMatchObject({ok:false,status:400});
  });
  it('기존 메모 수정은 보존하지만 다른 날짜로 옮기는 수정은 특강 재선택을 요구한다',async()=>{
    special.properties.특강일={date:{start:'2026-12-01'}};
    current.properties['수업 일시']={id:'datetime',type:'date',date:{start:'2026-12-01T10:00:00+09:00'}};
    expect((await authorize({메모:{rich_text:[]}},{method:'PATCH'})).ok).toBe(true);
    expect(await authorize({'수업 일시':{date:{start:'2026-12-02T10:00:00+09:00'}}},{method:'PATCH'})).toMatchObject({ok:false,status:400});
    const result=await authorize({datetime:{date:{start:'2026-12-01T12:00:00+09:00'}}},{method:'PATCH'});
    expect(result.ok).toBe(true);
  });
  it('관계·시간의 실제 속성 ID 별칭도 똑같이 검증한다',async()=>{
    const result=await authorize({egNl:relation(SPECIAL),'minutes%253Aid':duration('60')});
    expect(result.ok).toBe(true);
    expect(result.body.properties['minutes%253Aid']).toEqual(duration('60'));
    expect(await authorize({egNl:relation(SPECIAL),'수업 유형':relation(SPECIAL),'수업 시간(분)':duration('60')})).toMatchObject({ok:false,status:400});
  });
  it('일반↔특강 변경은 허용하고 학생 시간 계산은 실제 관계와 수식에 맡긴다',async()=>{
    current.properties['수업 유형'].relation=[{id:REGULAR}];
    expect((await authorize({'수업 유형':relation(SPECIAL)},{method:'PATCH'})).ok).toBe(true);
    current.properties['수업 유형'].relation=[{id:SPECIAL}];
    const result=await authorize({'수업 유형':relation(REGULAR)},{method:'PATCH'});
    expect(result.ok).toBe(true);expect(result.body.properties).toEqual({'수업 유형':relation(REGULAR)});
  });
  it('archive-only 정리는 원장 미준비·기존 카탈로그 보관 상태와 관계없이 유지한다',async()=>{
    schema.properties['시간 회차'].formula.expression='1';special.archived=true;
    expect(await authorize(undefined,{method:'PATCH',extra:{archived:true}})).toMatchObject({ok:true,body:{archived:true}});
    expect(notion).toHaveBeenCalledTimes(1);
    expect(await authorize({'수업 시간(분)':duration('0')},{method:'PATCH',extra:{archived:true}})).toMatchObject({ok:false,status:409});
  });
  it('신규 선택에는 보관·다른DB·다른ID 카탈로그를 연결할 수 없다',async()=>{
    for(const changes of [{archived:true},{parent:{database_id:CLASS_DB}},{id:REGULAR}]){
      const original={...special};Object.assign(special,changes);
      expect(await authorize({'수업 유형':relation(SPECIAL),'수업 시간(분)':duration('60')})).toMatchObject({ok:false,status:409});
      special=original;
    }
  });
  it('일반 수업은 특강 원장 분기가 없어도 기존대로 저장하고 일반 결제의 특강 금지는 유지한다',async()=>{
    schema.properties['시간 회차'].formula.expression='1';
    expect((await authorize({'수업 유형':relation(REGULAR),'수업 시간(분)':duration('60')})).ok).toBe(true);
    expect(await authorize({'수업 종류':relation(SPECIAL),'실제 결제 금액':{number:50000},'시간 회차':{number:1}},{db:PAYMENT_DB}))
      .toMatchObject({ok:false,status:400});
  });
});
