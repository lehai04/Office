import words from './dictionary';
export const dictionary=new Set(words);
export const normalize=(s:string)=>s.normalize('NFC').trim().toLocaleLowerCase('vi').replace(/\s+/g,' ');
export const last=(s:string)=>s.split(' ').at(-1)!;
export type Player={id:string;token?:string;name:string;avatar:number;bot:boolean;score:number;lives:number};
export type Room={code:string;name:string;host:string;players:Player[];status:'waiting'|'playing'|'finished';seconds:number;turn:number;deadline:number;botAt:number;current:string;history:{word:string;name:string;kind:string;playerId?:string}[];used:string[];winner?:string;round:number};
const starts=['học sinh','bầu trời','hoa hồng','gia đình','bạn bè','niềm vui','mặt trời','yêu thương'];
export function start(r:Room,now:number){
 r.status='playing';r.round++;r.players.forEach(p=>{p.score=0;p.lives=3});r.turn=0;r.current=starts[Math.floor(Math.random()*starts.length)];r.used=[r.current];r.history=[{word:r.current,name:'Mây Hồng',kind:'start'}];r.winner=undefined;setClock(r,now);
}
function setClock(r:Room,now:number){r.deadline=now+r.seconds*1000;r.botAt=now+2200+Math.random()*1800;}
function next(r:Room,now:number){
 const alive=r.players.filter(p=>p.lives>0);
 if(alive.length<=1||r.players.some(p=>p.score>=100)){
 r.status='finished';r.winner=[...r.players].sort((a,b)=>b.score-a.score||b.lives-a.lives)[0]?.name;return;
 }
 do{r.turn=(r.turn+1)%r.players.length;}while(r.players[r.turn].lives<=0);setClock(r,now);
}
export function pass(r:Room,now:number,reason='bí từ'){
 const p=r.players[r.turn];p.lives--;r.history.push({word:`${reason} · còn ${p.lives} lượt`,name:p.name,playerId:p.id,kind:'pass'});next(r,now);
}
export function submit(r:Room,word:string,now:number){
 word=normalize(word);
 if(!dictionary.has(word))throw Error('Từ này chưa có trong từ điển. Thử một từ hoặc cụm từ khác nhé!');
 if(word.split(' ')[0]!==last(r.current))throw Error(`Từ tiếp theo phải bắt đầu bằng “${last(r.current)}”.`);
 if(r.used.includes(word))throw Error('Từ này đã được dùng trong ván rồi!');
 const p=r.players[r.turn];p.score+=10;r.current=word;r.used.push(word);r.history.push({word,name:p.name,playerId:p.id,kind:'word'});next(r,now);
}
export function tick(r:Room,now:number){
 let changed=false;
 for(let i=0;i<40&&r.status==='playing';i++){
 const p=r.players[r.turn];
 if(p.bot&&r.botAt<=now){
 const at=r.botAt;const options=words.filter(w=>w.startsWith(last(r.current)+' ')&&!r.used.includes(w));
 if(options.length){const friendly=options.filter(w=>w.length<20);const pool=friendly.length?friendly:options;submit(r,pool[Math.floor(Math.random()*pool.length)],at);}else pass(r,at);
 changed=true;
 }else if(r.deadline<=now){const at=r.deadline;pass(r,at,'hết giờ');changed=true;}else break;
 }return changed;
}
export function publicRoom(r:Room){return {...r,players:r.players.map(({token,...p})=>p),used:undefined};}
