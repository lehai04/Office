import {hydrateVocabulary} from '../server/word-chain/vocabulary/core';
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {Vocabulary} from '../server/word-chain/vocabulary/core';
import {openVocabularyDatabase} from '../server/word-chain/vocabulary/node-store';
import {createJob,syncSources,type Download} from '../server/word-chain/vocabulary/pipeline';
import {discoverSources} from '../server/word-chain/vocabulary/discover';
import {analyzeGraph} from '../server/word-chain/vocabulary/graph';
import {seedManifest} from '../server/word-chain/vocabulary/seed';

await hydrateVocabulary();
const args=process.argv.slice(2),offline=args.includes('--offline');
const {db,persistence}=openVocabularyDatabase();
const v=new Vocabulary(persistence);persistence.seed(seedManifest.version);
const cache=path.resolve('server/word-chain/data/raw');fs.mkdirSync(cache,{recursive:true});
const cachedDownload:Download=async(source,state)=>{
 const file=path.join(cache,source.id+(source.dataUrl.endsWith('.gz')?'.gz':'.txt'));
 const partial=file+'.partial',headerFile=file+'.http.json';
 let meta:any={};try{meta=JSON.parse(fs.readFileSync(headerFile,'utf8'));}catch{}
 const cached=()=>new Response(Readable.toWeb(fs.createReadStream(file)) as ReadableStream<Uint8Array>,{headers:{...(meta.etag?{etag:meta.etag}:{}),...(meta.lastModified?{'last-modified':meta.lastModified}:{})}});
 if(offline){if(!fs.existsSync(file))throw Error('Chưa có bản tải cục bộ: '+source.id);return cached();}
 if(!state.syncedAt&&meta.sha256&&fs.existsSync(file))return cached();
 const size=fs.existsSync(partial)?fs.statSync(partial).size:0;
 const validator=meta.etag&&!meta.etag.startsWith('W/')?meta.etag:meta.lastModified;
 const headers:Record<string,string>={'User-Agent':'Office-VietnameseVocabulary/1.0'};
 if(size&&validator){headers.Range=`bytes=${size}-`;headers['If-Range']=validator;}
 else if(state.syncedAt&&state.etag)headers['If-None-Match']=state.etag;
 else if(state.syncedAt&&state.lastModified)headers['If-Modified-Since']=state.lastModified;
 const response=await fetch(source.dataUrl,{headers,signal:AbortSignal.timeout(180000)});
 if(response.status===304)return response;
 if(!response.ok||!response.body)throw Error(`HTTP ${response.status}`);
 const append=response.status===206&&size&&response.headers.get('content-range')?.startsWith(`bytes ${size}-`);
 if(response.status===206&&!append)throw Error('Range không khớp checkpoint tải.');
 meta={etag:response.headers.get('etag'),lastModified:response.headers.get('last-modified'),url:source.dataUrl,retrievedAt:new Date().toISOString()};
 fs.writeFileSync(headerFile,JSON.stringify(meta));
 const fd=fs.openSync(partial,append?'a':'w');let bytes=append?size:0;
 try{for await(const chunk of response.body as any){bytes+=chunk.length;if(bytes>180_000_000)throw Error('Nguồn vượt giới hạn tải 180 MB.');fs.writeSync(fd,chunk);}}finally{fs.closeSync(fd);}
 fs.renameSync(partial,file);
 meta.bytes=bytes;const hash=createHash('sha256');for await(const chunk of fs.createReadStream(file))hash.update(chunk);meta.sha256=hash.digest('hex');fs.writeFileSync(headerFile,JSON.stringify(meta));
 return cached();
};
try{
 if(args.includes('--discover'))console.log(JSON.stringify(await discoverSources(v),null,2));
 else if(!args.includes('--report')&&!args.includes('--analyze')){
  const ids=args.find(a=>a.startsWith('--sources='))?.slice(10).split(',');
  const job=createJob(v,'cli-sync');
  try{await syncSources(v,job,ids,cachedDownload);job.status=job.errors.length?'failed':'completed';}catch(error){job.status='failed';job.errors.push(String(error));}finally{job.updatedAt=new Date().toISOString();v.save();}
  console.log(JSON.stringify(job,null,2));if(job.errors.length)process.exitCode=1;
 }
 if(args.includes('--publish')){
  const result=spawnSync(process.execPath,['--import','tsx','scripts/build-vocabulary-seed.ts'],{stdio:'inherit'});
  if(result.status!==0)throw Error('Không xuất được seed.');
  const gameResult=spawnSync(process.execPath,['--import','tsx','scripts/build-vocabulary-game-index.ts'],{stdio:'inherit'});if(gameResult.status!==0)throw Error('Không xuất được chỉ mục game.');
  console.log('Đã xuất seed có nguồn. Khởi động lại máy chủ/build lại ứng dụng để nạp phiên bản mới.');
 }
 if(args.includes('--analyze')){
  const graph=analyzeGraph(v.lexicon());fs.mkdirSync('reports',{recursive:true});fs.writeFileSync('reports/vocabulary-graph.json',JSON.stringify(graph,null,2));console.log('Graph:',graph.nodeCount,'nodes,',graph.edgeCount,'edges,',graph.deadEndCount,'dead ends.');
 }
 const report=v.report();fs.mkdirSync('reports',{recursive:true});fs.writeFileSync('reports/vocabulary-quality.json',JSON.stringify({...report,generatedAt:new Date().toISOString(),seed:seedManifest},null,2));
 console.log(JSON.stringify({version:report.version,total:report.total,verified:report.verified,playable:report.playable,withMeanings:report.withMeanings,counts:report.counts},null,2));
}finally{db.close();}
