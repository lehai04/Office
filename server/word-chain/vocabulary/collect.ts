import type {Candidate,Source} from './types';
import {unique} from './normalize';
const strings=(a:unknown):string[]=>Array.isArray(a)?a.flatMap(x=>typeof x==='string'?[x]:[]):[];
export function parseWiktextract(item:any):Candidate|undefined{
 if(item.lang_code!=='vi'||typeof item.word!=='string')return;
 const senses=Array.isArray(item.senses)?item.senses:[];
 const tags=unique([...strings(item.tags),...strings(item.raw_tags),...senses.flatMap((s:any)=>[...strings(s.tags),...strings(s.raw_tags),...strings(s.categories)])]);
 return {word:item.word,sourceWord:item.word,meanings:unique(senses.flatMap((s:any)=>strings(s.glosses))),examples:unique(senses.flatMap((s:any)=>(s.examples||[]).flatMap((e:any)=>typeof e.text==='string'?[e.text]:[]))),partOfSpeech:[item.pos||''].filter(Boolean),tags,proper:item.pos==='name',
 variants:unique((item.forms||[]).filter((f:any)=>(f.tags||[]).some((t:string)=>/alternative|variant|orthograph/.test(t))).map((f:any)=>f.form).filter((s:unknown)=>typeof s==='string')),
 regions:tags.filter(t=>/northern|southern|central|hanoi|hue|nam bộ|bắc bộ|trung bộ/i.test(t)),domains:unique(senses.flatMap((s:any)=>strings(s.topics)))};
}
export async function* parseSource(source:Source,body:ReadableStream<Uint8Array>):AsyncGenerator<Candidate>{
 const decoder=new TextDecoder();const bytes=body.getReader();
 const reader={async read(){const result=await bytes.read();return {done:result.done,value:result.done?decoder.decode():decoder.decode(result.value,{stream:true})};},releaseLock(){bytes.releaseLock();}};let pending='';
 if(source.format==='json-dictionary'||source.format==='wikipedia'){
  let text='';for(;;){const {done,value}=await reader.read();if(done)break;text+=value;if(text.length>80_000_000)throw Error('Nguồn JSON vượt giới hạn 80 MB.');}
  const data=JSON.parse(text);
  if(source.format==='wikipedia'){for(const page of Object.values<any>(data.query?.pages||{}))if(page.title)yield {word:page.title,proper:true,tags:['context-only']};return;}
  for(const [word,values] of Object.entries<any>(data)){const senses=Array.isArray(values)?values:[];yield {word,meanings:unique(senses.map(s=>s.definition).filter((s:unknown)=>typeof s==='string')),examples:unique(senses.map(s=>s.example).filter((s:unknown)=>typeof s==='string')),partOfSpeech:unique(senses.map(s=>s.pos).filter((s:unknown)=>typeof s==='string')),tags:unique(senses.flatMap(s=>strings(s.tags)))};}return;
 }
 const parse=(line:string):Candidate|undefined=>{
  if(!line.trim())return;
  if(source.format==='wiktextract')return parseWiktextract(JSON.parse(line));
  if(source.format==='jsonl'){const d=JSON.parse(line);if(typeof d.word!=='string')return;return {word:d.word,meanings:strings(d.meanings),examples:strings(d.examples),tags:strings(d.tags)};}
  if(source.format==='hunspell'){if(/^\d+$/.test(line.trim()))return;return {word:line.split('/')[0].trim()};}
  return {word:line.trim(),proper:line!==line.toLocaleLowerCase('vi')};
 };
 try{for(;;){const {done,value}=await reader.read();if(done)break;pending+=value;let at;
  while((at=pending.indexOf('\n'))>=0){const line=pending.slice(0,at).replace(/\r$/,'');pending=pending.slice(at+1);const c=parse(line);if(c)yield c;}
  if(pending.length>4_000_000)throw Error('Dòng dữ liệu vượt giới hạn.');
 }if(pending.trim()){const c=parse(pending);if(c)yield c;}}
 finally{reader.releaseLock();}
}
export function evidenceFor(source:Source,c:Candidate,at=new Date().toISOString()){
 return {sourceId:source.id,lineage:source.lineage,url:source.format==='wiktextract'?`https://${source.id==='wiktionary-vi'?'vi':'en'}.wiktionary.org/wiki/${encodeURIComponent(c.sourceWord||c.word)}`:source.url,license:source.license,retrievedAt:at,meanings:c.meanings||[],examples:c.examples||[],partOfSpeech:c.partOfSpeech||[],tags:c.tags||[]};
}
