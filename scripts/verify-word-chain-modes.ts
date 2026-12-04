import assert from 'node:assert/strict';
import {runWordChain,type WordChainRooms} from '../server/word-chain';
import {submit,pass,tick} from '../server/word-chain/engine';
for(const mode of ['classic','speed','versus'] as const){
 const groups:WordChainRooms={};const actor={id:'host',name:'Mây'};const cmd=(b:any,t=1000)=>runWordChain(groups,actor,'POST',new URLSearchParams(),b,t) as any;
 const created=cmd({action:'create',mode,bot:true});const code=created.room.code;assert.equal(groups[code].mode,'classic');groups[code].mode=mode;
 for(let i=0;i<8;i++)cmd({action:'bot',code});assert.equal(groups[code].players.length,10);assert.throws(()=>cmd({action:'bot',code}),/10/);
 cmd({action:'start',code});let r=groups[code];assert.equal(r.players[0].lives,mode==='classic'?3:1);
 r.current='học sinh';r.used=['học sinh'];submit(r,'sinh nhật',2000);assert.equal(r.players[0].score,10);assert.equal(r.turn,mode==='speed'?0:1);
 if(mode==='speed'){
  const limit=r.speedEndsAt;assert.equal(r.deadline,22000);assert.equal(r.speedEndsAt,limit);pass(r,3000);assert.equal(r.turn,1);assert.equal(r.players[0].lives,0);assert.equal(r.used.length,1);assert.equal(r.speedEndsAt,123000);
  tick(r,3000000);assert.equal(r.status,'finished');assert(r.players.every(p=>p.lives===0));
 }else if(mode==='versus'){
  r.players[0].score=90;for(let i=0;i<9;i++)pass(r,3000+i);assert.equal(r.status,'finished');assert.equal(r.winner,'Mây');
  const g:WordChainRooms={};const a:any=runWordChain(g,actor,'POST',new URLSearchParams(),{action:'create',mode,bot:true},1000);g[a.room.code].mode='versus';runWordChain(g,actor,'POST',new URLSearchParams(),{action:'start',code:a.room.code},1000);const v=g[a.room.code];v.players[0].score=100;pass(v,2000);assert.equal(v.winner,'Mochi');
 }else assert.equal(r.players[0].lives,3);
}
console.log('PASS: cả 3 chế độ, 10 người + bot, Siêu Tốc nối liên tục/chuỗi riêng/giới hạn 2 phút, Đối Kháng loại trực tiếp và người sống cuối thắng.');

