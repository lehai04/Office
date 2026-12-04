import {defaultVocabulary,type Vocabulary} from './vocabulary/core';
import {chooseBotWord} from './vocabulary/bot';
import {spellingKey} from './vocabulary/normalize';
// Keep Worker startup light: construct the dictionary only when a caller uses it.
export const dictionary=new Proxy(new Set<string>(),{get(_target,key){const words=defaultVocabulary.lexicon().words;const value=Reflect.get(words,key,words);return typeof value==='function'?value.bind(words):value;}});
export const normalize=(s:string)=>s.normalize('NFC').trim().toLocaleLowerCase('vi').replace(/\s+/g,' ');
export const last=(s:string)=>s.split(' ').at(-1)!;
export type Player={id:string;token?:string;name:string;avatar:number;bot:boolean;score:number;lives:number};
export type Room={code:string;name:string;host:string;players:Player[];status:'waiting'|'playing'|'finished';mode?:'classic'|'speed'|'versus';speedEndsAt?:number;solo?:boolean;dictionaryVersion?:string;matchId?:string;seconds:number;turn:number;deadline:number;botAt:number;current:string;history:{word:string;name:string;kind:string;playerId?:string}[];used:string[];winner?:string;winnerId?:string;round:number};
const starts=['học sinh','bầu trời','hoa hồng','gia đình','bạn bè','niềm vui','mặt trời','yêu thương'];
function openingWord(r:Room,v:Vocabulary){
 const lex=v.lexicon(r.dictionaryVersion||v.version),bot=v.lexicon(r.dictionaryVersion||v.version,true);
 const choices=starts.filter(w=>lex.words.has(w)&&bot.words.has(w));
 const word=choices.length?choices[Math.floor(Math.random()*choices.length)]:[...lex.words].find(w=>bot.words.has(w)&&lex.byFirst.has(last(w)));
 if(!word)throw Error('Từ điển chưa có từ mở đầu hợp lệ cho ván này.');return word;
}
export function start(r:Room,now:number,v:Vocabulary=defaultVocabulary){
 r.dictionaryVersion=v.pinVersion();r.matchId=crypto.randomUUID();r.seconds=20;r.status='playing';r.round++;r.players.forEach(p=>{p.score=0;p.lives=r.mode==='classic'||!r.mode?3:1});r.turn=0;r.current=openingWord(r,v);r.used=[r.current];r.history=[{word:r.current,name:'Mây Hồng',kind:'start'}];r.winner=undefined;r.winnerId=undefined;r.speedEndsAt=r.mode==='speed'?now+120000:undefined;setClock(r,now);
}
export const botLevel=(r:Room)=>Math.min(6,1+Math.floor(r.history.filter(h=>h.kind==='word').length/20));
function setClock(r:Room,now:number){r.seconds=20;r.deadline=Math.min(now+r.seconds*1000,r.mode==='speed'?(r.speedEndsAt??now+120000):Infinity);r.botAt=now+2200+Math.random()*1800;}
export function finish(r:Room,v:Vocabulary=defaultVocabulary){
 r.status='finished';const alive=r.players.filter(p=>p.lives>0);
 const winner=(r.solo||r.mode==='versus')&&alive.length===1?alive[0]:[...r.players].sort((a,b)=>b.score-a.score||b.lives-a.lives)[0];r.winner=winner?.name;r.winnerId=winner?.id;
 v.recordMatch(r.matchId||`${r.code}:${r.round}`,r.history,r.players,r.winner,r.winnerId);
}
function next(r:Room,now:number,v:Vocabulary){
 const alive=r.players.filter(p=>p.lives>0);
 if(r.mode==='speed'){
  if(!alive.length){finish(r,v);return;}
  do{r.turn=(r.turn+1)%r.players.length;}while(r.players[r.turn].lives<=0);
  r.current=openingWord(r,v);r.used=[r.current];r.history.push({word:r.current,name:'Mây Hồng',kind:'start'});r.speedEndsAt=now+120000;setClock(r,now);return;
 }
 if(alive.length<=1||(!r.solo&&(!r.mode||r.mode==='classic')&&r.players.some(p=>p.score>=100))){finish(r,v);return;}
 do{r.turn=(r.turn+1)%r.players.length;}while(r.players[r.turn].lives<=0);setClock(r,now);
}
export function pass(r:Room,now:number,reason='bí từ',v:Vocabulary=defaultVocabulary){
 const p=r.players[r.turn];p.lives--;r.history.push({word:`${reason} · còn ${p.lives} lượt`,name:p.name,playerId:p.id,kind:'pass'});next(r,now,v);
}
export function submit(r:Room,word:string,now:number,v:Vocabulary=defaultVocabulary){
 word=normalize(word);
 if(word.split(' ').length!==2)throw Error('Mỗi lượt chỉ được nhập đúng 2 tiếng, ví dụ: trời xanh → xanh lá.');
 const found=v.lookup(word,r.dictionaryVersion||v.version,Boolean(r.players[r.turn]?.bot));
 if(!found.allowed){const expanded=v.lookup(word);throw Error(expanded.allowed?'Từ này đã được bổ sung, sẽ dùng được từ ván tiếp theo. Ván hiện tại giữ nguyên phiên bản từ điển.':'Từ chưa được xác minh hoặc không được phép trong luật chơi. Bạn có thể gửi đề xuất kèm nghĩa và nguồn để kiểm duyệt.');}
 word=found.canonical;
 if(spellingKey(word.split(' ')[0])!==spellingKey(last(r.current)))throw Error(`Từ tiếp theo phải bắt đầu bằng “${last(r.current)}”.`);
 if(r.used.includes(word))throw Error('Từ này đã được dùng trong ván rồi!');
 const p=r.players[r.turn];p.score+=10;r.current=word;r.used.push(word);r.history.push({word,name:p.name,playerId:p.id,kind:'word'});if(r.mode==='speed')setClock(r,now);else next(r,now,v);
}
export function tick(r:Room,now:number,v:Vocabulary=defaultVocabulary){
 let changed=false;
 for(let i=0;i<700&&r.status==='playing';i++){
 const p=r.players[r.turn];
 if(p.bot&&r.botAt<=now&&r.botAt<=r.deadline){
 const at=r.botAt;const lex=v.lexicon(r.dictionaryVersion||v.version,true);
 const choice=chooseBotWord(lex,r.current,new Set(r.used),r.solo?botLevel(r):2,v.state.stats);
 if(choice)submit(r,choice,at,v);else pass(r,at,'bí từ',v);
 changed=true;
 }else if(r.deadline<=now){const at=r.deadline;pass(r,at,'hết giờ',v);changed=true;}else break;
 }return changed;
}
export function publicRoom(r:Room){return {...r,players:r.players.map(({token,...p})=>p),used:undefined,botLevel:r.solo?botLevel(r):undefined};}
