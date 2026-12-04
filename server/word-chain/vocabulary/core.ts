import compact from './game-seed.js';
const game=compact as {manifest:{version:string;createdAt:string;sources:Record<string,unknown>;firstSeen?:Record<string,string>};rows:[string,ReviewStatus,number,number,VocabularyGroup[],string[]][]};
const seedManifest=game.manifest;
import {normalizeVietnamese,spellingKey,unique,validHeadword} from './normalize';
import {sources} from './sources';
import {evidenceFor} from './collect';
import type {Candidate,Evidence,Revision,ReviewStatus,VocabularyGroup,VocabularyPersistence,VocabularyState,WordEntry,WordStat} from './types';

export const emptyState=():VocabularyState=>({revision:0,overrides:{},history:[],suggestions:[],sources:{},stats:{},matches:{},growth:[],jobs:[],schedule:{enabled:false,intervalHours:24,nextAt:0}});
const restrictedGroups:VocabularyGroup[]=['proper-name','slang','sensitive','idiom'];
const stamp=()=>new Date().toISOString();
function classify(c:Candidate):VocabularyGroup[]{
 const groups=new Set<VocabularyGroup>(c.groups||[]);
 const tags=(c.tags||[]).join(' ').toLowerCase();
 if(c.proper||/(proper|tên riêng|địa danh|nhân danh)/u.test(tags))groups.add('proper-name');
 if(/(slang|tiếng lóng)/u.test(tags))groups.add('slang');
 if(/(vulgar|offensive|derogatory|tục|thô tục)/u.test(tags))groups.add('sensitive');
 if(/(idiom|proverb|thành ngữ|tục ngữ)/u.test(tags))groups.add('idiom');
 if(/(dialect|regional|phương ngữ|địa phương)/u.test(tags)||(c.regions||[]).length)groups.add('dialect');
 if(/(archaic|obsolete|từ cổ|cổ ngữ)/u.test(tags))groups.add('archaic');
 if(/(sino-vietnamese|hán việt)/u.test(tags))groups.add('sino-vietnamese');
 if(/(reduplic|từ láy)/u.test(tags))groups.add('reduplicative');
 if((c.domains||[]).length)groups.add('technical');
 if(/(loanword|từ mượn)/u.test(tags))groups.add('loanword');
 return groups.size?[...groups]:['general'];
}
export function makeEntry(c:Candidate,evidence:Evidence[],old?:WordEntry):WordEntry{
 const normalized=normalizeVietnamese(c.word),parts=normalized.split(' '),now=stamp();
 const groups=[...new Set([...(old?.groups||[]),...classify(c)])];
 const ev=[...(old?.sources||[])];
 for(const item of evidence){const i=ev.findIndex(x=>x.sourceId===item.sourceId&&x.url===item.url);if(i<0)ev.push(item);else ev[i]={...item,meanings:unique([...ev[i].meanings,...item.meanings]),examples:unique([...ev[i].examples,...item.examples]),partOfSpeech:unique([...ev[i].partOfSpeech,...item.partOfSpeech]),tags:unique([...ev[i].tags,...item.tags])};}
 const meanings=unique([...(old?.meanings||[]),...(c.meanings||[]),...ev.flatMap(e=>e.meanings)]);
 const families=new Set(ev.map(e=>e.lineage));
 const dictionaryEvidence=ev.some(e=>sources.find(s=>s.id===e.sourceId)?.role==='dictionary'&&e.meanings.length>0);
 const confidence=Math.min(99,dictionaryEvidence?85+(families.size>1?10:0):families.size>1?80:ev.length?70:0);
 let status:ReviewStatus=dictionaryEvidence?'verified':ev.length?'high-confidence':'pending';
 if(groups.some(g=>restrictedGroups.includes(g)))status='restricted';
 const allowed=status==='verified'||status==='high-confidence';
 return {id:normalized,word:normalized,normalized,first:parts[0],last:parts.at(-1)!,syllables:parts.length,
 meanings,partOfSpeech:unique([...(old?.partOfSpeech||[]),...(c.partOfSpeech||[]),...ev.flatMap(e=>e.partOfSpeech)]),groups,
 variants:unique([...(old?.variants||[]),...(c.variants||[])]).map(normalizeVietnamese).filter(w=>w!==normalized&&validHeadword(w)),
 examples:unique([...(old?.examples||[]),...(c.examples||[]),...ev.flatMap(e=>e.examples)]),regions:unique([...(old?.regions||[]),...(c.regions||[])]),domains:unique([...(old?.domains||[]),...(c.domains||[])]),
 popularity:old?.popularity??null,difficulty:groups.some(g=>['archaic','dialect','technical','sino-vietnamese'].includes(g))?4:dictionaryEvidence?2:3,confidence,sources:ev,licenses:unique(ev.map(e=>e.license)),uses:old?.uses||0,wins:old?.wins||0,
 status,playerAllowed:allowed,botAllowed:allowed,manual:old?.manual||false,addedAt:old?.addedAt||now,updatedAt:now};
}
let baseline:Map<string,WordEntry>|undefined;
let baselineGeneration=0;
let hydration:Promise<void>|undefined;
type Catalog={manifest:{version:string};rows:[Candidate,string][]};
let metadataLoader:(()=>Promise<Catalog>)|undefined;
export function configureVocabularyMetadata(loader:()=>Promise<Catalog>){metadataLoader=loader;}
export function baseEntries(){
 if(baseline)return baseline;
 baseline=new Map();
 for(const [word,status,confidence,difficulty,groups,variants] of game.rows){const e=makeEntry({word},[]);Object.assign(e,{status,confidence,difficulty,groups,variants,playerAllowed:status==='verified'||status==='high-confidence',botAllowed:status==='verified'||status==='high-confidence',addedAt:seedManifest.firstSeen?.[word]||seedManifest.createdAt,updatedAt:seedManifest.createdAt});baseline.set(word,e);}
 return baseline;
}
export function hydrateVocabulary(){
 return hydration??=(async()=>{
  const {default:legacyWords}=await import('../dictionary');
  let seedRows:{candidate:Candidate;evidence:Evidence[]}[];
  if(metadataLoader){const catalog=await metadataLoader();if(catalog.manifest.version!==seedManifest.version)throw Error('Metadata chưa cùng phiên bản từ điển. Cập nhật frontend/catalog trước khi mở trung tâm.');seedRows=catalog.rows.map(([candidate,id])=>{const source=sources.find(s=>s.id===id&&s.enabled);if(!source)throw Error('Catalog chứa nguồn chưa được cho phép.');return {candidate,evidence:[evidenceFor(source,candidate,seedManifest.createdAt)]};});}
  else seedRows=(await import('./seed')).seedRows;
  const full=new Map<string,WordEntry>();const source=sources[0];
  for(const word of legacyWords){if(!validHeadword(word))continue;const e=makeEntry({word},[{sourceId:source.id,lineage:source.lineage,url:source.url,license:source.license,retrievedAt:'',meanings:[],examples:[],partOfSpeech:[],tags:[]}]);e.addedAt='';e.updatedAt='';full.set(e.normalized,e);}
  for(const row of seedRows){if(!validHeadword(row.candidate.word))continue;const key=normalizeVietnamese(row.candidate.word);const e=makeEntry(row.candidate,row.evidence,full.get(key));e.addedAt=seedManifest.firstSeen?.[key]||seedManifest.createdAt;e.updatedAt=seedManifest.createdAt;full.set(key,e);}
  if(!full.has('xanh lá')){const e=makeEntry({word:'xanh lá'},[]);Object.assign(e,{status:'high-confidence',manual:true,playerAllowed:true,botAllowed:true,confidence:70,addedAt:'',updatedAt:''});full.set(e.word,e);}
  baseline=full;baselineGeneration++;
 })().catch(error=>{hydration=undefined;throw error;});
}
export interface Lexicon {version:string;words:Set<string>;byFirst:Map<string,string[]>;byLast:Map<string,string[]>;aliases:Map<string,string>;entries:Map<string,WordEntry>;}
export class Vocabulary {
 state:VocabularyState;private cache=new Map<string,Lexicon>();private entryCache?:Map<string,WordEntry>;private generation=-1;private pinned=new Set<string>();
 constructor(public persistence?:VocabularyPersistence,state?:VocabularyState){this.state=state||persistence?.load()||emptyState();for(const [id,raw] of Object.entries(seedManifest.sources)){if(this.state.sources[id])continue;const source=raw as any;this.state.sources[id]={cursor:0,added:0,processed:source.processed||0,rejected:source.rejected||0,checksum:source.sha256,syncedAt:seedManifest.createdAt,error:source.error};}}
 get version(){return `${seedManifest.version}:${this.state.revision}`;}
 pinVersion(){
  const version=this.version;
  if(this.pinned.has(version))return version;
  if(this.persistence?.loadVersion?.(version)||this.state.snapshots?.[version]){this.pinned.add(version);return version;}
  const player=this.lexicon(version),bot=this.lexicon(version,true);
  const snapshot={version,rows:[...new Set([...player.words,...bot.words])].map(word=>[word,player.words.has(word),bot.words.has(word),player.entries.get(word)!.difficulty,player.entries.get(word)!.variants] as [string,boolean,boolean,number,string[]])};
  if(this.persistence?.saveVersion)this.persistence.saveVersion(snapshot);else{(this.state.snapshots??={})[version]=snapshot;this.save();}this.pinned.add(version);return version;
 }
 entries(){if(this.generation!==baselineGeneration){this.generation=baselineGeneration;this.entryCache=undefined;this.cache.clear();}if(!this.entryCache){this.entryCache=new Map([...baseEntries(),...Object.entries(this.state.overrides)]);for(const word of this.state.deleted||[])this.entryCache.delete(word);}return this.entryCache;}
 save(changedWords?:string[]){this.persistence?.save(this.state,changedWords);}
 private change(word:string,after:WordEntry|null,actor:string,persist=true){
  const before=this.entries().get(word)||null;this.state.revision++;
  const rev:Revision={version:this.state.revision,word,before,after,at:stamp(),actor};
  this.state.history.push(rev);
  if(after){this.state.overrides[word]=after;this.state.deleted=this.state.deleted?.filter(w=>w!==word);}else{delete this.state.overrides[word];(this.state.deleted??=[]).push(word);}
  if(this.entryCache){if(after)this.entryCache.set(word,after);else this.entryCache.delete(word);}
  this.cache.clear();if(persist)this.save([word]);
 }
 merge(c:Candidate,evidence:Evidence[],actor='pipeline',persist=true){
  if(!validHeadword(c.word))return {added:false,rejected:true};
  const key=normalizeVietnamese(c.word),old=this.entries().get(key);
  const e=makeEntry(c,evidence,old);
  // An automatic import may enrich a reviewed entry, but cannot overwrite the reviewer's decisions.
  if(old?.manual)for(const field of ['status','playerAllowed','botAllowed','groups','meanings','variants','difficulty','regions','domains'] as const)(e as any)[field]=old[field];
  const signature=(x:WordEntry)=>JSON.stringify({...x,updatedAt:'',uses:0,wins:0,sources:x.sources.map(s=>({...s,retrievedAt:''}))});
  if(!old||signature(old)!==signature(e))this.change(key,e,actor,persist);
  return {added:!old,rejected:false};
 }
 review(word:string,patch:Partial<WordEntry>,actor:string){
  const key=normalizeVietnamese(word);if(!validHeadword(key))throw Error('Mục từ chứa ký tự không hợp lệ.');
  const old=this.entries().get(key)||makeEntry({word:key},[]);
  const statuses:ReviewStatus[]=['verified','high-confidence','pending','disputed','invalid','restricted'];
  if(patch.status&&!statuses.includes(patch.status))throw Error('Trạng thái kiểm duyệt không hợp lệ.');
  const e={...old,...patch,id:key,word:key,normalized:key,first:old.first,last:old.last,syllables:old.syllables,manual:true,updatedAt:stamp()};
  if(e.status==='verified'&&!e.sources.some(s=>s.meanings.length&&sources.some(x=>x.id===s.sourceId&&x.role==='dictionary')))throw Error('Chưa có nguồn từ điển kèm nghĩa để đánh dấu đã xác minh.');
  if(!['verified','high-confidence'].includes(e.status))e.playerAllowed=e.botAllowed=false;
  this.change(key,e,actor);return e;
 }
 rollback(version:number,actor:string){
  if(!Number.isInteger(version)||version<0||version>this.state.revision)throw Error('Phiên bản không hợp lệ.');
  const original=this.state.history.filter(h=>h.version>version);
  const desired=new Map<string,WordEntry|null>();
  for(const h of [...original].reverse())desired.set(h.word,h.before);
  for(const [word,value] of desired)this.change(word,value,actor);
  return this.version;
 }
 lexicon(version=this.version,forBot=false,allowedGroups:VocabularyGroup[]=[]):Lexicon{
  this.entries();const key=version+':'+forBot+':'+[...allowedGroups].sort().join(',');const cached=this.cache.get(key);if(cached)return cached;
  const [seed,revisionText]=version.split(':');const revision=Number(revisionText);
  if(seed!==seedManifest.version){
   const saved=this.persistence?.loadVersion?.(version)||this.state.snapshots?.[version];if(!saved)throw Error('Không tìm thấy phiên bản từ điển của ván.');
   const entries=new Map<string,WordEntry>(),words=new Set<string>(),byFirst=new Map<string,string[]>(),byLast=new Map<string,string[]>(),aliases=new Map<string,string>();
   for(const [word,player,bot,difficulty,variants] of saved.rows){const e=makeEntry({word},[]);Object.assign(e,{status:'verified',playerAllowed:player,botAllowed:bot,difficulty,variants});entries.set(word,e);if(!(forBot?bot:player))continue;words.add(word);const first=byFirst.get(e.first)||[];first.push(word);byFirst.set(e.first,first);const last=byLast.get(e.last)||[];last.push(word);byLast.set(e.last,last);for(const variant of variants)aliases.set(variant,word);}
   const result={version,entries,words,byFirst,byLast,aliases};this.cache.set(key,result);return result;
  }
  if(!Number.isInteger(revision)||revision<0||revision>this.state.revision)throw Error('Không tìm thấy phiên bản từ điển của ván.');
  const entries=new Map(this.entries());
  for(let i=this.state.history.length-1;i>=0;i--){const h=this.state.history[i];if(h.version<=revision)break;if(h.before)entries.set(h.word,h.before);else entries.delete(h.word);}
  const words=new Set<string>(),byFirst=new Map<string,string[]>(),byLast=new Map<string,string[]>(),aliases=new Map<string,string>();
  for(const e of entries.values()){
   const restricted=e.groups.filter(g=>restrictedGroups.includes(g));
   const accepted=['verified','high-confidence'].includes(e.status)||(e.status==='restricted'&&restricted.length>0&&restricted.every(g=>allowedGroups.includes(g))&&e.confidence>=70);
   if(e.syllables!==2||!accepted||!(forBot?e.botAllowed:e.playerAllowed)||restricted.some(g=>!allowedGroups.includes(g)))continue;
   words.add(e.normalized);
   const first=byFirst.get(e.first)||[];first.push(e.normalized);byFirst.set(e.first,first);
   const last=byLast.get(e.last)||[];last.push(e.normalized);byLast.set(e.last,last);
  }
  // Only attested variants and old/new tone placement; never remove Vietnamese accents.
  for(const word of words){const e=entries.get(word)!;for(const v of e.variants)if(!words.has(v)&&!aliases.has(v))aliases.set(v,word);const spelling=spellingKey(word);if(spelling!==word&&words.has(spelling))aliases.set(word,spelling);}
  const lex={version,words,byFirst,byLast,aliases,entries};
  this.cache.set(key,lex);if(this.cache.size>16)this.cache.delete(this.cache.keys().next().value!);return lex;
 }
 lookup(word:string,version=this.version,forBot=false){const lex=this.lexicon(version,forBot),key=normalizeVietnamese(word),spelling=spellingKey(key),canonical=lex.aliases.get(key)||(lex.words.has(spelling)?spelling:key);return {entry:lex.entries.get(canonical),canonical,allowed:lex.words.has(canonical),version};}
 suggest(word:string,meaning:string,reference:string,kind:'suggest'|'invalid'|'spelling'|'appeal',userId:string){
  const key=normalizeVietnamese(word);if(!validHeadword(key))throw Error('Từ đề xuất chứa ký tự không hợp lệ.');
  const prior=this.state.suggestions.find(s=>s.word===key&&s.kind===kind&&s.userId===userId&&s.status==='pending');if(prior)return prior;
  if(this.state.suggestions.filter(s=>s.userId===userId&&s.createdAt>new Date(Date.now()-86400000).toISOString()).length>=30)throw Error('Bạn đã gửi đủ 30 đề xuất hôm nay.');
  if(reference&&!/^https:\/\//.test(reference))throw Error('Nguồn tham khảo cần là đường dẫn HTTPS.');
  const item={id:crypto.randomUUID(),word:key,meaning:meaning.slice(0,2000),reference:reference.slice(0,1000),kind,userId,createdAt:stamp(),status:'pending' as const};
  this.state.suggestions.push(item);if(!this.entries().has(key))this.merge({word:key},[],'player-proposal');this.save();return item;
 }
 recordMatch(id:string,history:{word:string;kind:string;playerId?:string}[],players:{id:string;bot:boolean;name:string}[],winner?:string,winnerId?:string){
  if(this.state.matches[id])return;this.state.matches[id]=true;
  let previous:string|undefined;
  for(const h of history){if(h.kind==='word'){
   const key=normalizeVietnamese(h.word),p=players.find(p=>p.id===h.playerId);const stat=this.state.stats[key]||{uses:0,wins:0,botUses:0,humanUses:0,botLosses:0,humanLosses:0};
   stat.uses++;if(winnerId?p?.id===winnerId:p?.name===winner)stat.wins++;if(p?.bot)stat.botUses++;else stat.humanUses++;this.state.stats[key]=stat;previous=key;
  }else if(h.kind==='pass'&&previous){const stat=this.state.stats[previous],p=players.find(p=>p.id===h.playerId);if(p?.bot)stat.botLosses++;else stat.humanLosses++;
   if(h===history.at(-1)&&(winnerId?p?.id!==winnerId:p?.name!==winner)){if(p?.bot)stat.botDefeats=(stat.botDefeats||0)+1;else stat.humanDefeats=(stat.humanDefeats||0)+1;}
  }}
  this.save();
 }
 report(){
  const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh'}),dates=new Map<string,string>();
  const localDate=(value:string)=>{let d=dates.get(value);if(!d){d=formatter.format(new Date(value));dates.set(value,d);}return d;};
  const all=[...this.entries().values()],today=formatter.format(new Date()),week=Date.now()-7*86400000;
  const counts=Object.fromEntries(['verified','high-confidence','pending','disputed','invalid','restricted'].map(s=>[s,all.filter(e=>e.status===s).length]));
  const total=all.length,verified=counts.verified;
  if(!this.state.growth.length)this.state.growth.push({date:today,total,verified});
  return {version:this.version,total,verified,counts,playable:this.lexicon().words.size,withMeanings:all.filter(e=>e.meanings.length).length,newToday:all.filter(e=>e.addedAt&&localDate(e.addedAt)===today).length,newWeek:all.filter(e=>Date.parse(e.addedAt)>week).length,pendingSuggestions:this.state.suggestions.filter(s=>s.status==='pending').length,
   growth:this.state.growth,sources:sources.map(s=>({...s,...this.state.sources[s.id]})),jobs:this.state.jobs.slice(-12),schedule:this.state.schedule,discoveredSources:this.state.discoveredSources||[],
   botLosses:Object.entries(this.state.stats).filter(([,s])=>s.botLosses).sort((a,b)=>b[1].botLosses-a[1].botLosses).slice(0,30),humanLosses:Object.entries(this.state.stats).filter(([,s])=>s.humanLosses).sort((a,b)=>b[1].humanLosses-a[1].humanLosses).slice(0,30)};
 }
 checkpoint(){const report=this.report(),date=new Date().toISOString().slice(0,10);const point={date,total:report.total,verified:report.verified};const i=this.state.growth.findIndex(p=>p.date===date);if(i<0)this.state.growth.push(point);else this.state.growth[i]=point;this.save();}
}
export const defaultVocabulary=new Vocabulary();
