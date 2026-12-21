import { normalizeId } from './string.js';
import { validatePaymentProperties } from './paymentValidation.js';
import { checkSpecialPaymentSchema, checkSpecialClassSchema, isOneOffCatalogKind, isOneDayClassName, ONE_DAY_PAYMENT_GUIDE } from './specialPaymentSchema.js';
import { checkSpecialClassScheduleSchema } from './specialClassScheduleSchema.js';

const UUID = '[a-f0-9]{8}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{12}';
const databaseRoute = new RegExp(`^/v1/databases/(${UUID})(/query)?$`, 'i');
const pageRoute = new RegExp(`^/v1/pages/(${UUID})$`, 'i');
const failure = (status, error) => ({ ok: false, status, error });
const SITE_FINANCIAL_FIELDS=new Set(['웹 주문 항목 ID','결제 당시 단가','결제 당시 할인율','결제 출처']);
const PAYMENT_DB='314838faf2a68154935bedd3d2fbea83';
const STUDENT_DB='314838faf2a68143a6c7e59c50f3bbdb';
const CLASS_TYPE_DB='314838faf2a681c3b4e4da87c48f9b43';
const CLASS_DB='314838faf2a681bc8b67d9e1c8fb7ecb';
const CLASS_FIELDS={타이틀:'title','수업 유형':'select','1인 단가':'number','시간(분)':'number',특강일:'date'};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const compactId=value=>typeof value==='string'?normalizeId(value).toLowerCase():'';
const decodedKey=value=>{
  let key=String(value||'');
  for(let i=0;i<8;i++){try{const decoded=decodeURIComponent(key);if(decoded===key)break;key=decoded;}catch{break;}}
  return key;
};
function studentVipKeys(properties){
  const vip=properties?.VIP;
  if(!vip||vip.type!=='checkbox'||typeof vip.id!=='string')return null;
  return new Set(['VIP',vip.id,decodedKey(vip.id)]);
}
function vipEntries(properties,keys){
  return Object.entries(properties||{}).filter(([key,value])=>keys.has(key)||keys.has(decodedKey(key))
    ||value&&typeof value==='object'&&typeof value.id==='string'&&(keys.has(value.id)||keys.has(decodedKey(value.id))));
}
const propertyIds=properties=>new Set([...SITE_FINANCIAL_FIELDS].flatMap(name=>{
  const id=properties?.[name]?.id;if(!id)return[];
  try{return [id,decodeURIComponent(id)];}catch{return[id];}
}));
const touchesSiteFinancial=(properties,ids=new Set())=>Object.entries(properties||{}).some(([key,value])=>
  [key,decodedKey(key),value?.id,typeof value?.id==='string'?decodedKey(value.id):null]
    .some(name=>SITE_FINANCIAL_FIELDS.has(name)||ids.has(name)));
const hasWebsiteTrace=page=> (page?.properties?.['웹 주문 항목 ID']?.rich_text||[])
  .some(part=>String(part.plain_text||part.text?.content||'').trim().length>0);

export function pageInDatabase(page, allowedDbIds) {
  const id = page?.parent?.database_id;
  return typeof id === 'string' && allowedDbIds.has(normalizeId(id).toLowerCase());
}

function writeFields(properties,definitions,metadata){
  if(properties===undefined)return {ok:true,fields:new Map()};
  if(!record(properties))return failure(400,'속성을 확인해주세요.');
  const aliases=new Map(Object.keys(definitions).map(name=>[name,name]));
  for(const name of Object.keys(definitions)){
    const id=metadata?.[name]?.id;
    if(typeof id==='string'){
      const key=decodedKey(id);
      if(aliases.has(key)&&aliases.get(key)!==name)return failure(502,'속성 식별자를 확인할 수 없습니다.');
      aliases.set(key,name);
    }
  }
  const fields=new Map();
  for(const [key,value]of Object.entries(properties)){
    const name=aliases.get(decodedKey(key)),byId=typeof value?.id==='string'?aliases.get(decodedKey(value.id)):undefined;
    if(!name&&!byId)continue;
    const type=definitions[name];
    if(!name||byId&&byId!==name||fields.has(name)||!record(value)||!Object.hasOwn(value,type)
      ||Object.keys(value).some(part=>![type,'type','id'].includes(part))
      ||value.type!==undefined&&value.type!==type
      ||value.id!==undefined&&(typeof value.id!=='string'||aliases.get(decodedKey(value.id))!==name))return failure(400,'속성이 중복되거나 올바르지 않습니다.');
    fields.set(name,value[type]);
  }
  return {ok:true,fields};
}
function shortText(value){
  if(!Array.isArray(value)||value.length>100)return null;
  let text='';
  for(const part of value){
    const content=part?.text?.content??part?.plain_text;
    if(!record(part)||part.type!==undefined&&part.type!=='text'||typeof content!=='string')return null;
    text+=content;
  }
  text=text.trim();
  return text&&text.length<=120&&!/[\u0000-\u001f\u007f]/.test(text)?text:null;
}
function catalogDay(value){
  if(value==null)return null;
  if(!record(value)||typeof value.start!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value.start)
    ||value.end!=null||value.time_zone!=null||Object.keys(value).some(key=>!['start','end','time_zone'].includes(key)))return undefined;
  const time=new Date(`${value.start}T00:00:00.000Z`);
  return Number.isFinite(time.getTime())&&time.toISOString().slice(0,10)===value.start?value.start:undefined;
}
function catalogValues(properties){
  const name=shortText(properties?.타이틀?.title),amount=properties?.['1인 단가']?.number;
  const date=catalogDay(properties?.특강일?.date);
  if(Object.entries({타이틀:'title','수업 유형':'select','1인 단가':'number',특강일:'date'}).some(([field,type])=>properties?.[field]?.type!==undefined&&properties[field].type!==type)
    ||!isOneOffCatalogKind(properties?.['수업 유형']?.select?.name)||!name||date===undefined
    ||!Number.isSafeInteger(amount)||amount<0||amount>1_000_000_000)return null;
  return {name,date,amount,itemKind:properties['수업 유형'].select.name};
}
function catalogTopic(name,date){
  const prefix=date?`${date.replaceAll('-','.')} · `:'';
  return prefix&&name.startsWith(prefix)?name.slice(prefix.length).trim():name;
}
function scheduleDay(value){
  if(!record(value)||typeof value.start!=='string')return null;
  const start=value.start;
  if(/^\d{4}-\d{2}-\d{2}$/.test(start))return catalogDay({start});
  if(!catalogDay({start:start.slice(0,10)})||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(start))return null;
  const time=Date.parse(start);
  return Number.isFinite(time)?new Date(time+9*60*60*1000).toISOString().slice(0,10):null;
}
async function classTarget(notion,id,{allowArchived=false}={}){
  const page=await notion('GET',`/pages/${id}`);
  return page?.object==='page'&&compactId(page.id)===compactId(id)&&(allowArchived||!page.archived&&!page.in_trash)
    &&pageInDatabase(page,new Set([CLASS_TYPE_DB]))?page:null;
}
async function checkClassRelation(notion,properties,metadata,{name='수업 종류',current,special=false,changed=true}={}){
  const result=writeFields(properties,{[name]:'relation'},metadata);
  if(!result.ok)return result;
  if(!result.fields.has(name))return {ok:true};
  const relation=result.fields.get(name);
  if(!Array.isArray(relation)||relation.length>1||relation.some(item=>!record(item)||typeof item.id!=='string'||!new RegExp(`^${UUID}$`,'i').test(item.id)))return failure(400,'수업 종류를 확인해주세요.');
  const previous=current?.[name]?.relation||[];
  if(!changed||current&&relation.length===previous.length&&relation.every((item,index)=>compactId(item.id)===compactId(previous[index]?.id)))return {ok:true};
  if(!relation.length)return {ok:true};
  const target=await classTarget(notion,relation[0].id);
  if(!target)return failure(409,'선택한 수업 종류를 다시 확인해주세요.');
  if(!special)return isOneOffCatalogKind(target.properties?.['수업 유형']?.select?.name)
    ?failure(400,'일회성 결제 항목은 일반 시간 충전 결제로 등록할 수 없습니다.'):{ok:true};
  const catalog=catalogValues(target.properties);
  if(!catalog)return failure(409,'특강 정보를 확인한 뒤 다시 선택해주세요.');
  if(isOneDayClassName(catalog.name))return failure(400,ONE_DAY_PAYMENT_GUIDE);
  if(shortText(properties?.특강명?.rich_text)!==catalog.name||catalogDay(properties?.특강일?.date)!==catalog.date)
    return failure(409,'특강 정보가 변경되었어요. 특강을 다시 선택해주세요.');
  return {ok:true};
}
function archiveOnly(body){
  return body?.archived===true&&Object.keys(body).every(key=>['archived','properties'].includes(key))
    &&(body.properties===undefined||record(body.properties)&&Object.keys(body.properties).length===0);
}
async function checkScheduleWrite(notion,properties,metadata,{creating=false,current,schema,databaseId}={}){
  const result=writeFields(properties,{'수업 유형':'relation','수업 시간(분)':'select','수업 일시':'date'},metadata);
  if(!result.ok)return result;
  const previous=current?.['수업 유형']?.relation??[];
  const relation=result.fields.has('수업 유형')?result.fields.get('수업 유형'):creating?[]:previous;
  if(!Array.isArray(relation)||relation.length>1||relation.some(item=>!record(item)||typeof item.id!=='string'||!new RegExp(`^${UUID}$`,'i').test(item.id)))return failure(400,'수업 종류를 확인해주세요.');
  if(!relation.length)return {ok:true};
  const unchanged=!creating&&Array.isArray(previous)&&relation.length===previous.length
    &&relation.every((item,index)=>compactId(item.id)===compactId(previous[index]?.id));
  // An archived catalog can still classify an existing schedule. New selections
  // must remain active; deleting an old schedule never needs a schema migration.
  const target=await classTarget(notion,relation[0].id,{allowArchived:unchanged});
  if(!target)return failure(409,'선택한 수업 종류를 다시 확인해주세요.');
  const kind=target.properties?.['수업 유형']?.select?.name;
  if(isOneOffCatalogKind(kind)&&kind!=='특강')return failure(400,'결제 전용 항목은 수업 일정에 등록할 수 없습니다.');
  if(kind!=='특강')return {ok:true};
  const [calendarSchema,catalogSchema]=await Promise.all([
    schema??notion('GET',`/databases/${databaseId}`),
    notion('GET',`/databases/${target.parent.database_id}`),
  ]);
  if(!checkSpecialClassScheduleSchema(calendarSchema,catalogSchema).ok)return failure(409,'특강 일정의 시간 장부 설정이 준비되지 않았습니다.');
  const catalogDate=catalogDay(target.properties?.특강일?.date);
  // Existing memo-only edits and undated legacy catalogs remain usable. New
  // selections or a moved schedule must use this dated lecture's KST day.
  if(catalogDate&&(creating||!unchanged||result.fields.has('수업 일시'))){
    const datetime=result.fields.has('수업 일시')?result.fields.get('수업 일시'):current?.['수업 일시']?.date;
    if(scheduleDay(datetime)!==catalogDate)return failure(400,'수업 날짜가 선택한 특강 날짜와 다릅니다. 해당 날짜의 특강을 선택해주세요.');
  }
  const supplied=result.fields.has('수업 시간(분)');
  const duration=supplied?result.fields.get('수업 시간(분)'):current?.['수업 시간(분)']?.select;
  if(!record(duration)||!['30','60','90','120','150','180'].includes(duration.name)
    ||supplied&&Object.keys(duration).some(key=>key!=='name'))return failure(400,'실제 특강 수업 시간을 30·60·90·120·150·180분 중에서 선택해주세요.');
  return {ok:true};
}
function specialClassWrite(properties,metadata,{creating=false,current}={}){
  const entries=writeFields(properties,CLASS_FIELDS,metadata);
  if(!entries.ok)return entries;
  const category=entries.fields.has('수업 유형')?entries.fields.get('수업 유형'):creating?null:current?.['수업 유형']?.select;
  if(entries.fields.has('수업 유형')&&category!==null&&(!record(category)||Object.keys(category).some(key=>key!=='name')||typeof category.name!=='string'))return failure(400,'수업 유형을 확인해주세요.');
  if((creating||entries.fields.has('수업 유형'))&&category?.name&&!isOneOffCatalogKind(category.name)
    &&!metadata?.['수업 유형']?.select?.options?.some(option=>option.name===category.name))return failure(400,'등록된 항목 종류를 선택해주세요.');
  const special=isOneOffCatalogKind(category?.name),wasSpecial=isOneOffCatalogKind(current?.['수업 유형']?.select?.name);
  if(!creating&&special!==wasSpecial)return failure(400,'기존 수업 종류의 특강 구분은 변경할 수 없습니다.');
  if(!special)return {ok:true,properties};
  const merged={...current};
  for(const [name,value]of entries.fields)merged[name]={[CLASS_FIELDS[name]]:value};
  const values=catalogValues(merged),duration=merged['시간(분)']?.number??undefined;
  if(!values||duration!==undefined&&duration!==0)return failure(400,'결제 항목 이름·금액·일자를 확인해주세요. 일회성 항목의 충전 시간은 0분이어야 합니다.');
  if(values.itemKind==='특강'){
    const previousDate=catalogDay(current?.특강일?.date);
    if(!values.date&&(creating||current?.['수업 유형']?.select?.name!=='특강'||previousDate))return failure(400,'특강 날짜를 선택해주세요.');
    const topic=catalogTopic(catalogTopic(values.name,values.date),previousDate);
    const currentName=shortText(current?.타이틀?.title),currentTopic=currentName?catalogTopic(currentName,previousDate):null;
    const identityChanged=creating||current?.['수업 유형']?.select?.name!=='특강'||values.date!==previousDate||topic!==currentTopic;
    if(identityChanged&&values.date)values.name=`${values.date.replaceAll('-','.')} · ${topic}`;
    if(!topic||values.name.length>120)return failure(400,'특강 이름은 날짜를 포함해 120자 이내로 입력해주세요.');
  }
  // A legacy amount-only item can still be edited in place, but never recreated or renamed to a lesson.
  if((creating||values.name!==shortText(current?.타이틀?.title))&&isOneDayClassName(values.name))return failure(400,ONE_DAY_PAYMENT_GUIDE);
  const removed=new Set();
  const aliases=new Map(Object.keys(CLASS_FIELDS).map(name=>[name,name]));
  for(const name of Object.keys(CLASS_FIELDS))if(typeof metadata?.[name]?.id==='string')aliases.set(decodedKey(metadata[name].id),name);
  for(const key of Object.keys(properties||{}))if(aliases.has(decodedKey(key)))removed.add(key);
  return {ok:true,special:true,itemKind:values.itemKind,properties:{...Object.fromEntries(Object.entries(properties||{}).filter(([key])=>!removed.has(key))),
    타이틀:{title:[{text:{content:values.name}}]},'수업 유형':{select:{name:values.itemKind}},'1인 단가':{number:values.amount},
    특강일:{date:values.date?{start:values.date}:null},'시간(분)':{number:0}}};
}

async function guardSpecialIdentity(notion,current,nextKind,nextDate){
  if(current.properties?.['수업 유형']?.select?.name!=='특강')return {ok:true};
  const moving=nextKind==='특강'&&catalogDay(current.properties?.특강일?.date)!==nextDate;
  if(nextKind==='특강'&&!moving)return {ok:true};
  let related;
  try{
    related=await notion('POST',`/databases/${CLASS_DB}/query`,{
      filter:{property:'수업 유형',relation:{contains:current.id}},page_size:1,
    });
  }catch{return failure(502,'수업 일정 연결을 확인하지 못했습니다. 잠시 후 다시 시도해주세요.');}
  if(!record(related)||!Array.isArray(related.results)||!related.results.length&&related.has_more===true)
    return failure(502,'수업 일정 연결을 확인하지 못했습니다. 잠시 후 다시 시도해주세요.');
  if(related.results.length)return failure(409,moving?'수업 일정에 연결된 특강 날짜는 변경할 수 없습니다. 새 특강으로 등록해주세요.':'수업 일정에 연결된 특강은 다른 결제 항목 종류로 변경할 수 없습니다.');
  return {ok:true};
}

// Only API shapes used by this application are proxied. Resolve ownership on every
// page request; knowing an ID or querying some other allowed DB is not authority.
export async function authorizeNotionRequest(request, url, notion, allowedDbIds) {
  let body;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    try { body = await request.json(); } catch { return failure(400, 'JSON 형식이 올바르지 않습니다.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return failure(400, '요청 형식이 올바르지 않습니다.');
  }
  const db = url.pathname.match(databaseRoute);
  if (db) {
    if (!allowedDbIds.has(normalizeId(db[1]).toLowerCase())) return failure(403, '허용되지 않은 DB입니다.');
    if (db[2] ? request.method !== 'POST' : request.method !== 'GET') return failure(405, '허용되지 않은 메서드입니다.');
    return { ok: true, body };
  }
  if (url.pathname === '/v1/pages' && request.method === 'POST') {
    const parent = body?.parent;
    if (!parent || typeof parent.database_id !== 'string' || !allowedDbIds.has(normalizeId(parent.database_id).toLowerCase())
      || parent.page_id || parent.data_source_id || parent.workspace || (parent.type && parent.type !== 'database_id')) {
      return failure(403, '허용되지 않은 상위 DB입니다.');
    }
    if(touchesSiteFinancial(body.properties))return failure(403,'웹 결제 원장은 결제 서버에서 등록합니다.');
    const parentId=compactId(parent.database_id);
    if(parentId===CLASS_TYPE_DB||parentId===CLASS_DB){
      const schema=await notion('GET',`/databases/${parent.database_id}`);
      if(!schema?.properties)return failure(502,'수업 종류 DB 속성을 확인할 수 없습니다.');
      if(parentId===CLASS_TYPE_DB){
        const catalog=specialClassWrite(body.properties,schema.properties,{creating:true});
        if(!catalog.ok)return catalog;
        if(catalog.special&&!checkSpecialClassSchema(schema,{includePaymentItems:catalog.itemKind!=='특강'}).ok)return failure(409,'결제 항목 목록 DB 설정이 준비되지 않았습니다.');
        body={...body,properties:catalog.properties};
      }else{
        const target=await checkScheduleWrite(notion,body.properties,schema.properties,{creating:true,schema,databaseId:parent.database_id});
        if(!target.ok)return target;
      }
    }
    if(normalizeId(parent.database_id).toLowerCase()===STUDENT_DB){
      const schema=await notion('GET',`/databases/${parent.database_id}`),keys=studentVipKeys(schema?.properties);
      if(!keys)return failure(502,'학생 DB의 숙제 관리 속성을 확인할 수 없습니다.');
      if(vipEntries(body.properties,keys).some(([,value])=>!value||typeof value!=='object'||value.checkbox!==false
        ||value.type!==undefined&&value.type!=='checkbox'))return failure(403,'학생앱 제공과 숙제 관리는 학생앱 제공 설정에서 변경해주세요.');
    }
    if(normalizeId(parent.database_id).toLowerCase()===PAYMENT_DB){
      const schema=await notion('GET',`/databases/${parent.database_id}`);
      if(!schema?.properties)return failure(502,'결제 DB 속성을 확인할 수 없습니다.');
      const ids=propertyIds(schema.properties);
      if(touchesSiteFinancial(body.properties,ids))return failure(403,'웹 결제 추적 정보는 결제 서버에서 등록합니다.');
      const payment=validatePaymentProperties(body.properties,schema.properties,{creating:true});
      if(!payment.ok)return payment;
      if(payment.special&&!checkSpecialPaymentSchema(schema).ok)return failure(409,'특강 결제 DB 설정이 준비되지 않았습니다.');
      const target=await checkClassRelation(notion,payment.properties,schema.properties,{special:payment.special});
      if(!target.ok)return target;
      body={...body,properties:payment.properties};
    }
    return { ok: true, body };
  }
  const page = url.pathname.match(pageRoute);
  if (!page) return failure(403, '허용되지 않은 경로입니다.');
  if (request.method !== 'GET' && request.method !== 'PATCH') return failure(405, '허용되지 않은 메서드입니다.');
  if (body?.parent) return failure(403, '페이지 이동은 허용되지 않습니다.');
  const current = await notion('GET', `/pages/${page[1]}`);
  if (current?.object === 'error') return failure(current.status === 404 ? 404 : 502, '페이지를 확인할 수 없습니다.');
  if (!pageInDatabase(current, allowedDbIds)) return failure(403, '허용되지 않은 페이지입니다.');
  if(request.method==='PATCH'){
    if(normalizeId(current.parent.database_id).toLowerCase()===STUDENT_DB){
      const keys=studentVipKeys(current.properties);
      if(!keys)return failure(502,'학생 DB의 숙제 관리 속성을 확인할 수 없습니다.');
      const entries=vipEntries(body.properties,keys);
      if(entries.length){
        const [key,value]=entries[0],currentVip=current.properties.VIP.checkbox;
        if(typeof currentVip!=='boolean')return failure(502,'학생 DB의 숙제 관리 속성을 확인할 수 없습니다.');
        if(entries.length!==1||key!=='VIP'||!value||typeof value!=='object'||Array.isArray(value)
          ||Object.keys(value).some(name=>name!=='checkbox'&&name!=='type')
          ||typeof value.checkbox!=='boolean'||value.checkbox!==currentVip
          ||value.type!==undefined&&value.type!=='checkbox'){
          return failure(403,'학생앱 제공과 숙제 관리는 학생앱 제공 설정에서 변경해주세요.');
        }
        // Older teacher forms repeat VIP on every save. Remove an exact no-op
        // rather than forwarding it: a concurrent provision/OFF remains untouched.
        body={...body,properties:Object.fromEntries(Object.entries(body.properties).filter(([name])=>name!=='VIP'))};
      }
    }
    const reservedIds=propertyIds(current.properties);
    if(touchesSiteFinancial(body.properties,reservedIds)){
      return failure(403,'웹 결제 추적 정보와 스냅샷은 결제 서버에서 관리합니다.');
    }
    if(hasWebsiteTrace(current)){
      const memoId=current.properties?.['메모']?.id;
      if(Object.keys(body).some(key=>key!=='properties')||!body.properties||typeof body.properties!=='object'||Array.isArray(body.properties)
        ||Object.keys(body.properties).some(key=>key!=='메모'&&key!==memoId)){
        return failure(403,'웹 결제의 금액·환불·관계·삭제는 홈페이지 결제 관리에서 처리해주세요.');
      }
    }
    const currentId=compactId(current.parent.database_id);
    if(currentId===CLASS_TYPE_DB){
      const schema=await notion('GET',`/databases/${current.parent.database_id}`);
      if(!schema?.properties)return failure(502,'수업 종류 DB 속성을 확인할 수 없습니다.');
      const catalog=specialClassWrite(body.properties,schema.properties,{current:current.properties});
      if(!catalog.ok)return catalog;
      if(catalog.special){
        if(!checkSpecialClassSchema(schema,{includePaymentItems:catalog.itemKind!=='특강'}).ok)return failure(409,'결제 항목 목록 DB 설정이 준비되지 않았습니다.');
        const linked=await guardSpecialIdentity(notion,current,catalog.itemKind,catalogDay(catalog.properties.특강일.date));
        if(!linked.ok)return linked;
      }
      body={...body,properties:catalog.properties};
    }
    if(currentId===CLASS_DB&&!archiveOnly(body)){
      const target=await checkScheduleWrite(notion,body.properties,current.properties,{current:current.properties,databaseId:current.parent.database_id});
      if(!target.ok)return target;
    }
    if(normalizeId(current.parent.database_id).toLowerCase()===PAYMENT_DB&&!hasWebsiteTrace(current)){
      const payment=validatePaymentProperties(body.properties,current.properties);
      if(!payment.ok)return payment;
      if(payment.special){
        const schema=await notion('GET',`/databases/${current.parent.database_id}`);
        if(!checkSpecialPaymentSchema(schema).ok)return failure(409,'특강 결제 DB 설정이 준비되지 않았습니다.');
      }
      const target=await checkClassRelation(notion,payment.properties,current.properties,{current:current.properties,
        special:payment.special,changed:!payment.special||payment.specialTargetChanged});
      if(!target.ok)return target;
      body={...body,properties:payment.properties};
    }
  }
  return { ok: true, body, ...(request.method === 'GET' ? { page: current } : { currentPage: current }) };
}
