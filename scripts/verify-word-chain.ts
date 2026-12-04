import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'office-word-chain-test-'));
process.env.OFFICE_DATA_DIR=dataDir;
const {handleApiRequest}=await import('../server/officeServer');
const {runWordChain}=await import('../server/word-chain');
const {normalize,tick}=await import('../server/word-chain/engine');
const {default:words}=await import('../server/word-chain/dictionary');
async function api(url:string,token?:string,body?:unknown){
 const req=new EventEmitter() as IncomingMessage;req.url=url;req.method=body?'POST':'GET';req.headers={'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})};
 let status=200,text='';const res={get statusCode(){return status;},set statusCode(v:number){status=v;},setHeader(){},end(v=''){text+=v;}} as unknown as ServerResponse;
 const pending=handleApiRequest(req,res);setImmediate(()=>{if(body)req.emit('data',Buffer.from(JSON.stringify(body)));req.emit('end');});await pending;return {status,data:JSON.parse(text||'{}')};
}
const office='WORDTEST';
const sessions=[];
for(let i=0;i<12;i++){const r=await api('/api/auth/join',undefined,{roomCode:office,nickname:'Người '+i,password:'word-test-123',avatarGender:'female',createIfMissing:true});assert.equal(r.status,200);sessions.push(r.data.session);}
const endpoint='/api/rooms/'+office+'/word-chain';
assert.equal((await api(endpoint)).status,401);
const foreign=await api('/api/auth/join',undefined,{roomCode:'OTHERWORD',nickname:'Ngoài phòng',password:'word-test-123',createIfMissing:true});assert.equal((await api(endpoint,foreign.data.session.sessionToken)).status,403);
const owner=sessions[0].sessionToken;
const made=await api(endpoint,owner,{action:'create',name:'Mây riêng',roomName:'Vườn từ',bot:true,seconds:15});assert.equal(made.status,200);const code=made.data.room.code;assert.equal(made.data.me,sessions[0].userId);assert.equal(made.data.room.players[0].name,'Mây riêng');assert.equal(made.data.room.players.length,2);
assert.equal((await api(endpoint,sessions[1].sessionToken,{action:'start',code})).status,400);
const started=await api(endpoint,owner,{action:'start',code});assert.equal(started.data.room.status,'playing');
assert.equal((await api(endpoint,owner,{action:'word',code,word:'từ bịa xyzxyz'})).status,400);
const first=started.data.room.current,syllable=first.split(' ').at(-1);const choice=words.find(w=>w.split(' ').length===2&&w.startsWith(syllable+' ')&&w!==first)!;
const sent=await api(endpoint,owner,{action:'word',code,word:choice});assert.equal(sent.data.room.players[0].score,10);assert.equal(sent.data.room.turn,1);
assert.equal((await api(endpoint,owner,{action:'pass',code})).status,400);
const restored=JSON.parse(fs.readFileSync(path.join(dataDir,'db.json'),'utf8'));assert(restored.wordChain);assert(!JSON.stringify(sent.data.room).includes('token'));
const secondOwner=sessions[1].sessionToken;const other=await api(endpoint,secondOwner,{action:'create',name:'Phòng hai'});const code2=other.data.room.code;
const joined=await Promise.all(sessions.slice(2).map((s,i)=>api(endpoint,s.sessionToken,{action:'join',code:code2,name:'Bạn '+i})));assert.equal(joined.filter(r=>r.status===200).length,9);assert.equal(joined.filter(r=>r.status===400).length,1);
const full=await api(endpoint+'?room='+code2,owner);assert.equal(full.data.room.players.length,10);assert.equal((await api(endpoint+'?room='+code,owner)).data.room.players.length,2);
assert.equal((await api(endpoint,sessions[2].sessionToken,{action:'bot',code:code2})).status,400);
const left=await api(endpoint,secondOwner,{action:'leave',code:code2});assert.equal(left.data.room.players.length,9);assert.notEqual(left.data.room.host,sessions[1].userId);
assert.equal(normalize('SINH   NHẬT'),'sinh nhật');
const groups:any={};let r:any=runWordChain(groups,{id:'u',name:'u'},'POST',new URLSearchParams(),{action:'create',bot:true},1000);const c=r.room.code;runWordChain(groups,{id:'u',name:'u'},'POST',new URLSearchParams(),{action:'start',code:c},1000);assert(tick(groups[c],1000000));assert.equal(groups[c].status,'finished');
console.log('PASS: Office auth/membership, biệt danh riêng, nhiều phòng, bot, từ điển, lượt, +10 điểm, 10 người đồng thời, quyền chủ phòng, lưu bền vững, chuẩn hóa dấu, kết thúc khi hết giờ.');
// Delete only the test directory created above inside the OS temp directory.
assert(path.resolve(dataDir).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(dataDir,{recursive:true,force:true});
process.exit(0);
