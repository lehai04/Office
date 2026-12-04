import {Vocabulary,defaultVocabulary,hydrateVocabulary} from './core';
import {analyzeGraph} from './graph';
import {createJob,syncSources} from './pipeline';
import {normalizeVietnamese,validHeadword} from './normalize';
import type {Candidate,VocabularyPersistence,WordEntry} from './types';
import {discoverSources} from './discover';

let vocabulary=defaultVocabulary;
let adminIds=new Set<string>();
let defer=(work:Promise<unknown>)=>{void work.catch(console.error);};
let graphCache:{version:string;result:ReturnType<typeof analyzeGraph>}|undefined;
export function configureVocabulary(persistence?:VocabularyPersistence,admins:string[]=[],background?:typeof defer){
 vocabulary=persistence?new Vocabulary(persistence):defaultVocabulary;adminIds=new Set(admins);if(background)defer=background;
}
export const getVocabulary=()=>vocabulary;
export const canManageVocabulary=(id:string)=>adminIds.has(id)||String(process.env.OFFICE_VOCABULARY_ADMIN_IDS||'').split(',').map(s=>s.trim()).includes(id);
export function verifySuggestions(v:Vocabulary){
 let resolved=0;
 for(const s of v.state.suggestions){if(s.status!=='pending'||!['suggest','appeal'].includes(s.kind))continue;const found=v.lookup(s.word);if(found.allowed&&found.entry?.sources.some(e=>e.meanings.length)){
  s.status='resolved';s.result='Đã xác minh từ nguồn từ điển; áp dụng cho ván mới.';resolved++;
 }}v.save();return resolved;
}
export function startLearning(v:Vocabulary,action:string,ids?:string[]){
 const job=createJob(v,action);
 if(action==='learn')job.prioritySyllables=analyzeGraph(v.lexicon()).gaps.slice(0,30).map(g=>g.syllable);
 const work=(async()=>{try{await hydrateVocabulary();await syncSources(v,job,ids);verifySuggestions(v);job.status=job.errors.length?'failed':'completed';}catch(error){job.status='failed';job.errors.push(String(error));}finally{job.updatedAt=new Date().toISOString();v.save();}})();defer(work);return job;
}
export function tickVocabularySchedule(v=vocabulary,now=Date.now()){
 const schedule=v.state.schedule;
 if(schedule.enabled&&schedule.nextAt<=now&&!v.state.jobs.some(j=>j.status==='running'&&now-Date.parse(j.updatedAt)<600000)){
  schedule.nextAt=now+schedule.intervalHours*3600000;v.save();startLearning(v,'scheduled-sync');
 }return schedule.enabled?schedule.nextAt:undefined;
}
function safePatch(raw:Record<string,unknown>):Partial<WordEntry>{
 const patch:Record<string,unknown>={};
 for(const field of ['meanings','examples','variants','partOfSpeech','regions','domains','groups'])if(Array.isArray(raw[field]))patch[field]=(raw[field] as unknown[]).filter(x=>typeof x==='string').slice(0,50).map(x=>String(x).slice(0,2000));
 for(const field of ['playerAllowed','botAllowed'])if(typeof raw[field]==='boolean')patch[field]=raw[field];
 if(typeof raw.status==='string')patch.status=raw.status;
 if(typeof raw.difficulty==='number')patch.difficulty=Math.max(1,Math.min(6,Math.floor(raw.difficulty)));
 return patch as Partial<WordEntry>;
}
export function vocabularyAction(v:Vocabulary,userId:string,admin:boolean,method:string,q:URLSearchParams,b:Record<string,any>={}){
 if(method==='GET'){
  if(q.get('word')){const result=v.lookup(q.get('word')!);const stat=v.state.stats[result.canonical];return {...result,entry:result.entry&&{...result.entry,uses:stat?.uses||0,wins:stat?.wins||0},canManage:admin};}
  const view=q.get('view');
  if(view==='words'||view==='export'){
   const term=normalizeVietnamese(q.get('search')||''),status=q.get('status'),group=q.get('group');
   const offset=Math.max(0,Number(q.get('offset'))||0),limit=Math.max(1,Math.min(view==='export'?500:50,Number(q.get('limit'))||30));
   const found=[...v.entries().values()].filter(e=>(!term||e.normalized.includes(term))&&(!status||e.status===status)&&(!group||e.groups.includes(group as any)));
   return {total:found.length,offset,limit,version:v.version,entries:found.slice(offset,offset+limit).map(e=>({...e,uses:v.state.stats[e.normalized]?.uses||0,wins:v.state.stats[e.normalized]?.wins||0}))};
  }
  if(view==='suggestions')return {suggestions:v.state.suggestions.filter(s=>admin||s.userId===userId).slice(-100).reverse().map(({userId,...s})=>s)};
  if(view==='history'){if(!admin)throw Error('Chỉ quản trị viên được xem lịch sử kiểm duyệt.');return {history:v.state.history.slice(-100).reverse(),revision:v.state.revision};}
  return {...v.report(),canManage:admin,userId};
 }
 if(b.action==='suggest'){
  const kind=['suggest','invalid','spelling','appeal'].includes(b.kind)?b.kind:'suggest';
  const suggestion=v.suggest(String(b.word||''),String(b.meaning||''),String(b.reference||''),kind,userId);
  return {suggestion:{...suggestion,userId:undefined},message:'Đã ghi nhận để xác minh. Số lượt đề xuất không làm từ được tự động chấp nhận.'};
 }
 if(!admin)throw Error('Tài khoản chưa có quyền quản trị từ vựng.');
 if(b.action==='discover')return discoverSources(v);
 if(['sync','learn'].includes(b.action))return {job:startLearning(v,b.action,Array.isArray(b.sources)?b.sources:undefined)};
 if(b.action==='verify'){const resolved=verifySuggestions(v);return {resolved,message:`Đã đối chiếu kho hiện tại: ${resolved} đề xuất có căn cứ. Các mục còn lại tiếp tục chờ xác minh.`};}
 if(b.action==='analyze'){
  if(graphCache?.version!==v.version)graphCache={version:v.version,result:analyzeGraph(v.lexicon())};return graphCache.result;
 }
 if(b.action==='review')return {entry:v.review(String(b.word||''),safePatch(b.patch||{}),userId)};
 if(b.action==='resolve'){
  const item=v.state.suggestions.find(s=>s.id===b.id);if(!item)throw Error('Không tìm thấy đề xuất.');
  item.status='resolved';item.result=String(b.result||'Đã kiểm duyệt.').slice(0,2000);v.save();return {ok:true};
 }
 if(b.action==='rollback')return {version:v.rollback(Number(b.revision),userId)};
 if(b.action==='import'){
  if(!Array.isArray(b.entries)||b.entries.length>100)throw Error('Mỗi lần nhập tối đa 100 mục từ.');
  let added=0,rejected=0;
  for(const raw of b.entries){const word=String(raw.word||'');if(!validHeadword(word)){rejected++;continue;}
   // Imported claims are not evidence. Only approved collectors may supply trusted provenance.
   if(v.entries().has(normalizeVietnamese(word)))continue;
   const candidate:Candidate={word,meanings:Array.isArray(raw.meanings)?raw.meanings.filter((m:unknown)=>typeof m==='string').slice(0,10).map((m:string)=>m.slice(0,2000)):[]};const result=v.merge(candidate,[],`import:${userId}`);added+=Number(result.added);
  }return {added,rejected,message:'Mục mới được nhập vào hàng chờ; không tự động tin trạng thái hay nguồn do file khai báo.'};
 }
 if(b.action==='schedule'){
  const intervalHours=Math.max(1,Math.min(168,Number(b.intervalHours)||24));v.state.schedule={enabled:b.enabled===true,intervalHours,nextAt:Date.now()+intervalHours*3600000};v.save();return {schedule:v.state.schedule};
 }
 throw Error('Thao tác kho từ không hợp lệ.');
}
