import { describe, expect, it } from 'vitest';
import { checkSpecialClassScheduleSchema, SPECIAL_CLASS_SCHEDULE_CONDITION } from './specialClassScheduleSchema.js';

const CLASS_DB='314838fa-f2a6-81bc-8b67-d9e1c8fb7ecb', CATALOG_DB='314838fa-f2a6-81c3-b4e4-da87c48f9b43';
const original='if(prop("무료 수업") == 0, 0, toNumber(prop("수업 시간(분)")) / 60)';
const reference=id=>`{{notion:block_property:${id}:database:page}}`;
function fixtures(){
  return {calendar:{id:CLASS_DB,properties:{
    '수업 유형':{id:'egNl',type:'relation',relation:{database_id:CATALOG_DB}},
    '수업 시간(분)':{id:'duration',type:'select'},
    '시간 회차':{type:'formula',formula:{expression:`if(${SPECIAL_CLASS_SCHEDULE_CONDITION}, 0, ${original})`}},
  }},catalog:{id:CATALOG_DB,properties:{'수업 유형':{id:'%3BMQF',type:'select',select:{options:[{name:'1:1'},{name:'특강'}]}}}}};
}

describe('특강 수업의0시간 스키마 준비 검사',()=>{
  it('최상단 특강0분기와 관계·타입을 확인하고 원래 수식을 수정하지 않는다',()=>{
    const {calendar,catalog}=fixtures(),before=structuredClone(calendar);
    expect(checkSpecialClassScheduleSchema(calendar,catalog)).toEqual({ok:true,errors:[]});
    expect(calendar).toEqual(before);
  });
  it('snapshot single_property·expression 형식과 properties 직접 입력도 지원한다',()=>{
    const {calendar,catalog}=fixtures();
    calendar.properties['수업 유형']={id:'egNl',type:'single_property',database_id:CATALOG_DB};
    calendar.properties['시간 회차'].expression=calendar.properties['시간 회차'].formula.expression;
    delete calendar.properties['시간 회차'].formula;
    catalog.properties['수업 유형'].options=catalog.properties['수업 유형'].select.options;
    delete catalog.properties['수업 유형'].select;
    expect(checkSpecialClassScheduleSchema(calendar.properties,catalog.properties).ok).toBe(true);
  });
  it.each([
    [reference('egNl'),reference('%3BMQF')], [reference('egNl'),reference(';MQF')],
    ['prop("수업 유형")',reference('%3BMQF')], [reference('egNl'),'prop("수업 유형")'],
  ])('readable/raw 참조를 각각 관계와 카탈로그 ID로 확인한다', (outer,inner)=>{
    const {calendar,catalog}=fixtures();
    calendar.properties['시간 회차'].formula.expression=`if( ${outer}.some( current.${inner} == "특강" ), 0, ${original} )`;
    expect(checkSpecialClassScheduleSchema(calendar,catalog).ok).toBe(true);
  });
  it.each([
    `${reference('%3BMQF')}.some(current.${reference('egNl')} == "특강")`,
    `${reference('unknown')}.some(current.${reference('%3BMQF')} == "특강")`,
    `${reference('egNl')}.some(current.${reference('unknown')} == "특강")`,
    'prop("학생").some(current.prop("수업 유형") == "특강")',
    'prop("수업 유형").some(current.prop("수업 유형") != "특강")',
    `${SPECIAL_CLASS_SCHEDULE_CONDITION} or true`,
  ])('잘못된 참조 위치나 조건은 통과시키지 않는다: %s',condition=>{
    const {calendar,catalog}=fixtures();
    calendar.properties['시간 회차'].formula.expression=`if(${condition}, 0, ${original})`;
    expect(checkSpecialClassScheduleSchema(calendar,catalog).ok).toBe(false);
  });
  it.each([
    `if(${SPECIAL_CLASS_SCHEDULE_CONDITION}, 1, ${original})`,
    `if(true, 1, if(${SPECIAL_CLASS_SCHEDULE_CONDITION}, 0, ${original}))`,
    `if(${SPECIAL_CLASS_SCHEDULE_CONDITION}, 0, ${original}) + 1`,
    `if(${SPECIAL_CLASS_SCHEDULE_CONDITION}, 0, )`, '0', original,
  ])('특강 우회분기가 없거나 최상단이 아니면 준비되지 않은 상태다',expression=>{
    const {calendar,catalog}=fixtures();calendar.properties['시간 회차'].formula.expression=expression;
    expect(checkSpecialClassScheduleSchema(calendar,catalog).ok).toBe(false);
  });
  it.each(['foreign-calendar','foreign-catalog','foreign-relation','relation-type','category-type','duration-type','formula-type','option'])('실제 스키마 %s 오류는 닫힌 상태로 처리한다',kind=>{
    const {calendar,catalog}=fixtures();
    if(kind==='foreign-calendar')calendar.id=CATALOG_DB;
    if(kind==='foreign-catalog')catalog.id=CLASS_DB;
    if(kind==='foreign-relation')calendar.properties['수업 유형'].relation.database_id=CLASS_DB;
    if(kind==='relation-type')calendar.properties['수업 유형'].type='number';
    if(kind==='category-type')catalog.properties['수업 유형'].type='multi_select';
    if(kind==='duration-type')calendar.properties['수업 시간(분)'].type='number';
    if(kind==='formula-type')calendar.properties['시간 회차'].type='number';
    if(kind==='option')catalog.properties['수업 유형'].select.options={name:'특강'};
    expect(checkSpecialClassScheduleSchema(calendar,catalog).ok).toBe(false);
  });
  it('스키마가 없거나 잘못된 값이어도 예외나 준비 성공으로 처리하지 않는다',()=>{
    for(const value of [undefined,null,[],{}])expect(checkSpecialClassScheduleSchema(value,value).ok).toBe(false);
  });
});
