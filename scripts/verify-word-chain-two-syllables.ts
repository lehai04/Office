import assert from 'node:assert/strict';
import {dictionary,start,submit,tick,type Room} from '../server/word-chain/engine';
for(const mode of ['classic','speed','versus'] as const){
 const r:Room={code:'TEST',name:'Test',host:'a',players:[{id:'a',name:'A',avatar:0,bot:false,score:0,lives:3},{id:'b',name:'Bot',avatar:6,bot:true,score:0,lives:3}],status:'waiting',mode,seconds:20,turn:0,deadline:0,botAt:0,current:'',history:[],used:[],round:0};
 start(r,1000);r.current='bầu trời';r.used=['bầu trời'];
 assert.throws(()=>submit(r,'trời',2000),/đúng 2 tiếng/);assert.throws(()=>submit(r,'trời xanh trong',2000),/đúng 2 tiếng/);
 submit(r,'TRỜI   XANH',2000);assert.equal(r.current,'trời xanh');
 if(mode!=='speed')r.turn=0;submit(r,'xanh lá',3000);assert.equal(r.current,'xanh lá');
 if(mode!=='speed'){tick(r,r.botAt+1);assert(r.history.filter(h=>h.kind==='word').every(h=>h.word.split(' ').length===2));}
}
assert([...dictionary].every(w=>w.split(' ').length===2));console.log('PASS: exactly 2 syllables in all modes and bot dictionary; trời xanh → xanh lá accepted; 1 or 3+ syllables rejected. Count:',dictionary.size);
