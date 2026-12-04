import allWords from './dictionary';
// Standard color phrase supplied by the user; absent from upstream Viet74K.
const words=[...new Set([...allWords.filter(w=>w.split(' ').length===2),'xanh lá'])];
export const dictionary=new Set(words);
const byFirst=new Map<string,string[]>();for(const w of words){const first=w.split(' ')[0];const list=byFirst.get(first)||[];list.push(w);byFirst.set(first,list);}
export const normalize=(s:string)=>s.normalize('NFC').trim().toLocaleLowerCase('vi').replace(/\s+/g,' ');
export const last=(s:string)=>s.split(' ').at(-1)!;
export type Player={id:string;token?:string;name:string;avatar:number;bot:boolean;score:number;lives:number};
export type Room={code:string;name:string;host:string;players:Player[];status:'waiting'|'playing'|'finished';mode?:'classic'|'speed'|'versus';speedEndsAt?:number;seconds:number;turn:number;deadline:number;botAt:number;current:string;history:{word:string;name:string;kind:string;playerId?:string}[];used:string[];winner?:string;round:number};
const starts=['học sinh','bầu trời','hoa hồng','gia đình','bạn bè','niềm vui','mặt trời','yêu thương'];
export function start(r:Room,now:number){
 r.status='playing';r.round++;r.players.forEach(p=>{p.score=0;p.lives=r.mode==='classic'||!r.mode?3:1});r.turn=0;r.current=starts[Math.floor(Math.random()*starts.length)];r.used=[r.current];r.history=[{word:r.current,name:'Mây Hồng',kind:'start'}];r.winner=undefined;r.speedEndsAt=r.mode==='speed'?now+120000:undefined;setClock(r,now);
}
function setClock(r:Room,now:number){r.deadline=Math.min(now+r.seconds*1000,r.mode==='speed'?(r.speedEndsAt??now+120000):Infinity);r.botAt=now+2200+Math.random()*1800;}
export function finish(r:Room){
 r.status='finished';const alive=r.players.filter(p=>p.lives>0);
 r.winner=r.mode==='versus'&&alive.length===1?alive[0].name:[...r.players].sort((a,b)=>b.score-a.score||b.lives-a.lives)[0]?.name;
}
function next(r:Room,now:number){
 const alive=r.players.filter(p=>p.lives>0);
 if(r.mode==='speed'){
  if(!alive.length){finish(r);return;}
  do{r.turn=(r.turn+1)%r.players.length;}while(r.players[r.turn].lives<=0);
  r.current=starts[Math.floor(Math.random()*starts.length)];r.used=[r.current];r.history.push({word:r.current,name:'Mây Hồng',kind:'start'});r.speedEndsAt=now+120000;setClock(r,now);return;
 }
 if(alive.length<=1||((!r.mode||r.mode==='classic')&&r.players.some(p=>p.score>=100))){finish(r);return;}
 do{r.turn=(r.turn+1)%r.players.length;}while(r.players[r.turn].lives<=0);setClock(r,now);
}
export function pass(r:Room,now:number,reason='bí từ'){
 const p=r.players[r.turn];p.lives--;r.history.push({word:`${reason} · còn ${p.lives} lượt`,name:p.name,playerId:p.id,kind:'pass'});next(r,now);
}
export function submit(r:Room,word:string,now:number){
 word=normalize(word);
 if(word.split(' ').length!==2)throw Error('Mỗi lượt chỉ được nhập đúng 2 tiếng, ví dụ: trời xanh → xanh lá.');
 if(!dictionary.has(word))throw Error('Từ này chưa có trong từ điển. Thử một từ hoặc cụm từ khác nhé!');
 if(word.split(' ')[0]!==last(r.current))throw Error(`Từ tiếp theo phải bắt đầu bằng “${last(r.current)}”.`);
 if(r.used.includes(word))throw Error('Từ này đã được dùng trong ván rồi!');
 const p=r.players[r.turn];p.score+=10;r.current=word;r.used.push(word);r.history.push({word,name:p.name,playerId:p.id,kind:'word'});if(r.mode==='speed')setClock(r,now);else next(r,now);
}
export function tick(r:Room,now:number){
 let changed=false;
 for(let i=0;i<700&&r.status==='playing';i++){
 const p=r.players[r.turn];
 if(p.bot&&r.botAt<=now&&r.botAt<=r.deadline){
 const at=r.botAt;const options=(byFirst.get(last(r.current))||[]).filter(w=>!r.used.includes(w));
 if(options.length){const friendly=options.filter(w=>w.length<20);const pool=friendly.length?friendly:options;submit(r,pool[Math.floor(Math.random()*pool.length)],at);}else pass(r,at);
 changed=true;
 }else if(r.deadline<=now){const at=r.deadline;pass(r,at,'hết giờ');changed=true;}else break;
 }return changed;
}
export function publicRoom(r:Room){return {...r,players:r.players.map(({token,...p})=>p),used:undefined};}
