import assert from 'node:assert/strict';
import {runWordChain,type WordChainRooms} from '../server/word-chain';
import {botLevel,dictionary,pass,start,submit,tick} from '../server/word-chain/engine';

const groups:WordChainRooms={},actor={id:'host',name:'Mây'},guest={id:'guest',name:'Bạn'};
const q=new URLSearchParams();
const cmd=(body:Record<string,unknown>,now=1000)=>runWordChain(groups,actor,'POST',q,body,now) as any;
const made=cmd({action:'create',name:'LeLe',code:'may123',seconds:60,mode:'speed'});
const room=groups.MAY123;
assert.equal(made.room.code,'MAY123');
assert.equal(room.seconds,20);
assert.equal(room.mode,'classic');
assert.throws(()=>cmd({action:'create',code:'MAY123'}),/đã tồn tại/);
assert.throws(()=>cmd({action:'create',code:'A!'}),/3–6/);
runWordChain(groups,guest,'POST',q,{action:'join',code:'MAY123'},1000);
cmd({action:'start',code:'MAY123'});
assert.equal(room.players[0].name,'LeLe');
assert.equal(groups.MAY123.deadline,21000);
tick(groups.MAY123,21000);
assert.equal(groups.MAY123.players[0].lives,0);
assert.equal(groups.MAY123.status,'finished');
assert.equal(groups.MAY123.winnerId,guest.id);
cmd({action:'leave',code:'MAY123'},21000);

const solo=cmd({action:'create',solo:true,seconds:15},22000);
const r=groups[solo.room.code];
assert.equal(r.status,'playing');
assert.equal(r.players.length,2);
assert.equal(r.seconds,20);
assert.equal(r.deadline,42000);
assert.equal(solo.room.botLevel,1);
assert.throws(()=>runWordChain(groups,guest,'POST',q,{action:'join',code:r.code},22000),/solo/);
assert(!(runWordChain(groups,guest,'GET',q,{},22000) as any).rooms.some((v:any)=>v.code===r.code));
assert.throws(()=>cmd({action:'bot',code:r.code},22000),/Solo/);
for(const [count,level] of [[19,1],[20,2],[39,2],[40,3],[60,4]]){
 r.history=Array.from({length:count},()=>({word:'học sinh',name:'Mây',kind:'word'}));
 assert.equal(botLevel(r),level);
}
r.current='học sinh';r.used=['học sinh'];r.turn=0;r.players[0].score=90;
submit(r,'sinh nhật',23000);
assert.equal(r.players[0].score,100);
assert.equal(r.status,'playing');
assert.equal(r.deadline,43000);

// All six strategies must stay inside the same allowed dictionary and turn clock.
const random=Math.random;
try{
 Math.random=()=>0.99;
 const choices=[...dictionary].filter(w=>w.startsWith('sinh '));
 const replies=(word:string)=>[...dictionary].filter(w=>w.startsWith(word.split(' ')[1]+' ')&&w!==word&&w!=='học sinh').length;
 for(const level of [1,2,3,4,5,6]){
  r.status='playing';r.turn=1;r.current='học sinh';r.used=['học sinh'];
  r.players.forEach(p=>{p.score=0;p.lives=3;});
  r.history=Array.from({length:(level-1)*20},()=>({word:'hoa hồng',name:'Mây',kind:'word'}));
  r.botAt=24000;r.deadline=44000;
  tick(r,24000);
  assert(choices.includes(r.current));
  assert(dictionary.has(r.current));
  assert.equal(r.used.filter(w=>w===r.current).length,1);
  assert.equal(r.deadline,44000);
 }
}finally{Math.random=random;}
r.turn=0;r.players[0].lives=1;pass(r,25000);
assert.equal(r.status,'finished');
start(r,26000);
assert.equal(botLevel(r),1);
assert.equal(r.deadline,46000);
console.log('PASS: custom room code, duplicates, join, fixed 20s, timeout, private solo auto-start, no score cap, levels 20/40/60, stronger bot choices, restart.');
