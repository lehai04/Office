import {Vocabulary} from './core';
import {sources} from './sources';
import {evidenceFor,parseSource} from './collect';
import type {Candidate,Job,Source} from './types';
export type Download=(source:Source,state:{etag?:string;lastModified?:string;syncedAt?:string})=>Promise<Response>;
export const downloadSource:Download=async(source,state)=>fetch(source.dataUrl,{headers:{'User-Agent':'Office-VietnameseVocabulary/1.0 (dictionary sync)',...(state.syncedAt&&state.etag?{'If-None-Match':state.etag}:{}),...(state.syncedAt&&state.lastModified?{'If-Modified-Since':state.lastModified}:{})},signal:AbortSignal.timeout(180000)});
export async function syncSources(v:Vocabulary,job:Job,ids?:string[],download:Download=downloadSource,onCandidate?:(c:Candidate,source:Source)=>void){
 const chosen=sources.filter(s=>ids?ids.includes(s.id):s.enabled);
 const priority=new Set(job.prioritySyllables||[]);
 if(priority.size)chosen.sort((a,b)=>Number(b.role==='dictionary')-Number(a.role==='dictionary')||b.trust-a.trust);
 if(!chosen.length)throw Error('Không có nguồn dữ liệu được chọn.');
 for(const source of chosen){
  const state=v.state.sources[source.id]??={cursor:0,added:0,processed:0,rejected:0};
  job.sourceId=source.id;job.updatedAt=new Date().toISOString();v.save();
  try{
   if(!source.enabled||!source.dataUrl)throw Error('Nguồn chưa được phê duyệt hoặc chưa có bộ trích xuất phù hợp.');
   const response=await download(source,state);state.checkedAt=new Date().toISOString();
   if(response.status===304){state.error=undefined;v.save();continue;}
   if(!response.ok||!response.body)throw Error(`HTTP ${response.status}`);
   // A completed changed source starts from zero; an interrupted identical source replays to its checkpoint.
   const etag=response.headers.get('etag'),modified=response.headers.get('last-modified');
   const same=Boolean((etag&&etag===state.etag)||(modified&&modified===state.lastModified));
   const resume=!state.syncedAt&&same?state.cursor:0;
   state.etag=etag||undefined;state.lastModified=modified||undefined;state.syncedAt=undefined;
   let stream=response.body;
   if(source.dataUrl.endsWith('.gz')&&!response.headers.get('content-encoding')?.includes('gzip'))stream=stream.pipeThrough(new DecompressionStream('gzip'));
   let i=0,newWords=0,rejected=0;
   // Batch writes preserve crash recovery without one durable transaction per headword.
   const persistence=v.persistence;
   let batch:Candidate[]=[];let committed=resume;
   const flush=()=>{
    if(priority.size)batch.sort((a,b)=>Number(priority.has(b.word.toLocaleLowerCase('vi').split(' ')[0]))-Number(priority.has(a.word.toLocaleLowerCase('vi').split(' ')[0])));
    for(const c of batch){const result=v.merge(c,[evidenceFor(source,c)],'pipeline',false);newWords+=Number(result.added);rejected+=Number(result.rejected);job.processed++;job.added+=Number(result.added);job.rejected+=Number(result.rejected);onCandidate?.(c,source);}
    batch=[];committed=i;
   };
   try{for await(const c of parseSource(source,stream)){
    i++;if(i<=resume)continue;batch.push(c);
    if(batch.length>=500){flush();state.cursor=committed;state.processed=committed;state.added+=newWords;state.rejected+=rejected;newWords=0;rejected=0;job.updatedAt=new Date().toISOString();persistence?.save(v.state);await new Promise(resolve=>setTimeout(resolve,0));}
   }flush();}finally{state.cursor=committed;state.processed=committed;state.added+=newWords;state.rejected+=rejected;v.save();}
   state.syncedAt=new Date().toISOString();state.cursor=0;state.error=undefined;
  }catch(error){state.error=error instanceof Error?error.message:String(error);job.errors.push(`${source.name}: ${state.error}`);}
  v.save();
 }
 v.checkpoint();
}
export function createJob(v:Vocabulary,action:string){
 if(v.state.jobs.some(j=>j.status==='running'&&Date.now()-Date.parse(j.updatedAt)<600000))throw Error('Đang có tác vụ thu thập. Vui lòng chờ hoàn tất.');
 for(const j of v.state.jobs)if(j.status==='running'){j.status='failed';j.errors.push('Phiên thu thập bị gián đoạn; chạy lại để tiếp tục từ checkpoint.');}
 const now=new Date().toISOString(),job:Job={id:crypto.randomUUID(),action,status:'running',processed:0,added:0,rejected:0,startedAt:now,updatedAt:now,errors:[]};v.state.jobs.push(job);v.save();return job;
}
