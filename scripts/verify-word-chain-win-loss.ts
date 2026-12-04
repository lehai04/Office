import assert from 'node:assert/strict';
import {runWordChain,type WordChainRooms} from '../server/word-chain';
import {defaultVocabulary} from '../server/word-chain/vocabulary/core';
import {tick,start,submit} from '../server/word-chain/engine';

const q=new URLSearchParams(),host={id:'host',name:'Chủ phòng'},guest={id:'guest',name:'Đối thủ'};
function setup(solo=false){
 const groups:WordChainRooms={};
 const cmd=(body:Record<string,unknown>,at=1000,actor=host)=>runWordChain(groups,actor,'POST',q,body,at) as any;
 const made=cmd({action:'create',solo});const code=made.room.code;
 if(!solo){cmd({action:'join',code},1000,guest);cmd({action:'start',code});}
 return {groups,cmd,code,get room(){return groups[code];}};
}

// The first pass loses the match even when the conceding player has more points.
for(const solo of [false,true]){
 const game=setup(solo);game.room.players[0].score=999;
 const result=game.cmd({action:'pass',code:game.code},2000);
 assert.equal(result.room.status,'finished');assert.equal(result.room.players[0].lives,0);
 assert.equal(result.room.winnerId,result.room.players[1].id);
 assert.equal(result.room.lastLoss.reason,'bí từ');
 assert.throws(()=>game.cmd({action:'word',code:game.code,word:'sinh nhật'},2001),/kết thúc/);
 start(game.room,3000);assert.equal(game.room.status,'playing');assert(game.room.players.every(p=>p.lives===1));assert.equal(game.room.lastLoss,undefined);
}

// Before the deadline, invalid words do not extend time or lose immediately.
const boundary=setup();boundary.room.current='học sinh';boundary.room.used=['học sinh'];
assert.throws(()=>boundary.cmd({action:'word',code:boundary.code,word:'xyz xyz'},20999));
assert.equal(boundary.room.status,'playing');assert.equal(boundary.room.deadline,21000);
assert.throws(()=>boundary.cmd({action:'word',code:boundary.code,word:'sinh nhật'},21000),/kết thúc/);
assert.equal(boundary.room.status,'finished');assert.equal(boundary.room.winnerId,guest.id);
assert.equal(boundary.room.lastLoss?.reason,'hết giờ');assert.equal(boundary.room.players[0].score,0);

// No score-based win remains in ordinary rooms.
const points=setup();points.room.players[0].score=90;points.room.current='học sinh';points.room.used=['học sinh'];
submit(points.room,'sinh nhật',2000);assert.equal(points.room.players[0].score,100);assert.equal(points.room.status,'playing');assert.equal(points.room.turn,1);
points.cmd({action:'pass',code:points.code},3000,guest);assert.equal(points.room.winnerId,host.id);

// A bot with no legal answer loses at its first decision; score cannot rescue it.
const stuck=setup(true),lex=defaultVocabulary.lexicon();
const deadEnd=[...lex.words].find(w=>!lex.byFirst.has(w.split(' ').at(-1)!));assert(deadEnd);
stuck.room.turn=1;stuck.room.current=deadEnd;stuck.room.used=[deadEnd];stuck.room.botAt=2000;stuck.room.players[1].score=999;
tick(stuck.room,2000);assert.equal(stuck.room.status,'finished');assert.equal(stuck.room.winnerId,host.id);assert.equal(stuck.room.players[1].lives,0);

// At exactly 20s timeout wins over a bot response scheduled at the same instant.
const botDeadline=setup(true);botDeadline.room.turn=1;botDeadline.room.botAt=21000;
tick(botDeadline.room,21000);assert.equal(botDeadline.room.status,'finished');assert.equal(botDeadline.room.winnerId,host.id);assert.equal(botDeadline.room.lastLoss?.reason,'hết giờ');

// With 3+ players, eliminate immediately and award victory to the last survivor.
const multi=setup(),third={id:'third',name:'Người thứ ba'};
multi.cmd({action:'leave',code:multi.code},1000,guest);
multi.cmd({action:'join',code:multi.code},1000,guest);
multi.cmd({action:'join',code:multi.code},1000,third);
multi.cmd({action:'start',code:multi.code},1000);
multi.room.players[0].score=999;multi.room.players[1].score=100;
multi.cmd({action:'pass',code:multi.code},2000);assert.equal(multi.room.status,'playing');assert.equal(multi.room.players[0].lives,0);assert.equal(multi.room.turn,1);
multi.cmd({action:'pass',code:multi.code},3000,guest);assert.equal(multi.room.status,'finished');assert.equal(multi.room.winnerId,third.id);

// Already-open games from the previous release also lose on the first failure.
const restored=setup();restored.room.players.forEach(p=>p.lives=3);
restored.cmd({action:'pass',code:restored.code},2000);assert.equal(restored.room.status,'finished');assert.equal(restored.room.winnerId,guest.id);
console.log('PASS: first-pass and first-timeout loss, correct opponent winner regardless of score, exact deadline, bot dead end/timeout, no 100-point win, multiplayer elimination, restart and restored games.');
