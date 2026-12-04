import fs from 'node:fs';
import {Readable} from 'node:stream';
import {createGunzip} from 'node:zlib';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {sources} from '../server/word-chain/vocabulary/sources';
import {parseSource} from '../server/word-chain/vocabulary/collect';
import {normalizeVietnamese,unique,validHeadword} from '../server/word-chain/vocabulary/normalize';
import type {Candidate} from '../server/word-chain/vocabulary/types';

const rows:[Candidate,string][]=[],counts:Record<string,unknown>={};
const previous=(await import('../server/word-chain/vocabulary/seed-data.js')).default as any;
const firstSeen:Record<string,string>={...previous.manifest.firstSeen};
for(const [candidate] of previous.rows)firstSeen[candidate.word]??=previous.manifest.createdAt;
const now=new Date().toISOString();
for(const id of ['viet74k','vntk','wiktionary-vi','wiktionary-en-vi','hunspell']){
 const source=sources.find(s=>s.id===id)!;
 const file=`server/word-chain/data/raw/${id==='vntk'&&!fs.existsSync('server/word-chain/data/raw/vntk.txt')?'vntk-sample':id}${id==='wiktionary-vi'?'.gz':'.txt'}`;
 if(!fs.existsSync(file)){counts[id]={error:'Không có file đã tải'};continue;}
 const candidates=new Map<string,Candidate>();let rejected=0,processed=0;
 const input=fs.createReadStream(file);const stream=id==='wiktionary-vi'?input.pipe(createGunzip()):input;
 try{for await(const c of parseSource(source,Readable.toWeb(stream) as ReadableStream<Uint8Array>)){
  processed++;if(!validHeadword(c.word)){rejected++;continue;}
  const key=normalizeVietnamese(c.word),old=candidates.get(key);
  if(old){for(const field of ['meanings','examples','partOfSpeech','tags','variants','regions','domains'] as const)old[field]=unique([...(old[field]||[]),...(c[field]||[])]);old.proper=old.proper||c.proper;}
  else candidates.set(key,{...c,word:key});
 }}catch(error){counts[id]={error:String(error),processed};continue;}
 for(const c of candidates.values()){rows.push([c,id]);firstSeen[c.word]||=now;}
 counts[id]={processed,unique:candidates.size,rejected,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
 console.log(id,counts[id]);
}
if(Object.values<any>(counts).some(s=>s.error))throw Error('Không xuất bản seed vì thiếu hoặc lỗi nguồn. Giữ nguyên seed hiện tại.');
const policyVersion='2026-12-04.1';
const sourcePolicies=sources.filter(s=>s.enabled).map(({id,license,lineage})=>({id,license,lineage}));
const json=JSON.stringify({rows,manifest:{version:createHash('sha256').update(JSON.stringify({rows,policyVersion,sourcePolicies})).digest('hex').slice(0,16),policyVersion,createdAt:now,sources:counts,firstSeen}});
fs.writeFileSync('server/word-chain/vocabulary/seed-data.js','export default JSON.parse('+JSON.stringify(json)+');\n');
fs.mkdirSync('public/vocabulary',{recursive:true});fs.writeFileSync('public/vocabulary/seed.json.gz',gzipSync(json));
console.log('seed rows:',rows.length,'bytes:',Buffer.byteLength(json));
