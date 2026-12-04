import assert from 'node:assert/strict';
import {runWordChain,type WordChainRooms} from '../server/word-chain';
import {submit,pass} from '../server/word-chain/engine';
for(const requested of ['classic','speed','versus'] as const){
 const groups:WordChainRooms={},actor={id:'host',name:'Mây'};
 const cmd=(body:any,now=1000)=>runWordChain(groups,actor,'POST',new URLSearchParams(),body,now) as any;
 const made=cmd({action:'create',mode:requested,bot:true}),code=made.room.code;
 for(let i=0;i<8;i++)cmd({action:'bot',code});assert.equal(groups[code].players.length,10);assert.throws(()=>cmd({action:'bot',code}),/10/);
 groups[code].mode=requested;cmd({action:'start',code});const room=groups[code];
 assert.equal(room.mode,'classic');assert(room.players.every(p=>p.lives===1));assert.equal(room.seconds,20);
 room.current='học sinh';room.used=['học sinh'];room.players[0].score=90;submit(room,'sinh nhật',2000);
 assert.equal(room.players[0].score,100);assert.equal(room.status,'playing');assert.equal(room.turn,1);
 for(let i=0;i<9;i++)pass(room,3000+i);
 assert.equal(room.status,'finished');assert.equal(room.winnerId,actor.id);assert.equal(room.players.filter(p=>p.lives>0).length,1);
}
console.log('PASS: all legacy mode inputs use the same 20-second elimination rule, no score cap, 10-player limit and last-survivor victory.');
