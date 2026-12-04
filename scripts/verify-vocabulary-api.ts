import {EventEmitter} from 'node:events';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {IncomingMessage,ServerResponse} from 'node:http';
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'office-vocabulary-api-'));
process.env.OFFICE_DATA_DIR=folder;
const {handleApiRequest}=await import('../server/officeServer');
const {configureVocabulary,getVocabulary}=await import('../server/word-chain/vocabulary/service');
const {openVocabularyDatabase}=await import('../server/word-chain/vocabulary/node-store');
const {hydrateVocabulary}=await import('../server/word-chain/vocabulary/core');await hydrateVocabulary();
const store=openVocabularyDatabase(path.join(folder,'words.sqlite'));
configureVocabulary(store.persistence);
async function api(url:string,token?:string,body?:unknown){
 const req=new EventEmitter() as IncomingMessage;req.url=url;req.method=body?'POST':'GET';req.headers={'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})};let status=200,text='';
 const res={get statusCode(){return status;},set statusCode(v:number){status=v;},setHeader(){},end(v=''){text+=v;}} as unknown as ServerResponse;
 const pending=handleApiRequest(req,res);setImmediate(()=>{if(body)req.emit('data',Buffer.from(JSON.stringify(body)));req.emit('end');});await pending;return {status,data:JSON.parse(text||'{}')};
}
try{
 const auth=await api('/api/auth/join',undefined,{roomCode:'VOCABAPI',nickname:'Test Admin',password:'test-vocab-password',createIfMissing:true});assert.equal(auth.status,200);
 const token=auth.data.session.sessionToken;process.env.OFFICE_VOCABULARY_ADMIN_IDS=auth.data.session.userId;
 const guest=await api('/api/auth/join',undefined,{roomCode:'VOCABAPI',nickname:'Test Guest',password:'test-vocab-password',createIfMissing:true});
 const endpoint='/api/rooms/VOCABAPI/word-chain/vocabulary';
 assert.equal((await api(endpoint)).status,401);
 const report=await api(endpoint,token);assert.equal(report.status,200);assert(report.data.canManage);assert(report.data.total>80000);
 const lookup=await api(endpoint+'?word='+encodeURIComponent('đỏ au'),token);assert(lookup.data.allowed);assert(lookup.data.entry.sources.length>1);
 const denied=await api(endpoint,guest.data.session.sessionToken,{action:'review',word:'đỏ au',patch:{status:'invalid'}});assert.equal(denied.status,403);
 const proposal=await api(endpoint,guest.data.session.sessionToken,{action:'suggest',word:'từ zzz',meaning:'Đề xuất kiểm thử',kind:'suggest'});assert.equal(proposal.status,200);
 const mine=await api(endpoint+'?view=suggestions',guest.data.session.sessionToken);assert.equal(mine.data.suggestions.length,1);assert(!JSON.stringify(mine.data).includes(guest.data.session.userId));
 const review=await api(endpoint,token,{action:'review',word:'từ zzz',patch:{status:'invalid'}});assert.equal(review.status,200);assert.equal(review.data.entry.status,'invalid');
 const history=await api(endpoint+'?view=history',token);assert(history.data.history.length>=2);
 const page=await api(endpoint+'?view=export&limit=20',token);assert.equal(page.data.entries.length,20);assert(page.data.entries.some((e:any)=>e.sources.length));
 const ownWords=getVocabulary();const pinned=ownWords.pinVersion();assert(store.persistence.loadVersion(pinned));
 console.log('PASS: authenticated vocabulary API, admin checks, actual source lookup, proposal privacy, review/history, paged export and SQLite pinned version.');
}finally{store.db.close();assert(path.resolve(folder).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(folder,{recursive:true,force:true});}
process.exit(0);
