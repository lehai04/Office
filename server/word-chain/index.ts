import {defaultVocabulary,type Vocabulary} from './vocabulary/core';
import { dictionary, start, submit, pass, tick, publicRoom, finish, type Room, type Player } from './engine';
export type WordChainRooms=Record<string,Room>;
const clean=(s:unknown,n=24)=>String(s||'').normalize('NFC').trim().slice(0,n);
export function runWordChain(groups:WordChainRooms,actor:{id:string;name:string},method:string,query:URLSearchParams,b:Record<string,any>={},now=Date.now(),v:Vocabulary=defaultVocabulary){
 const response=(r:Room,leave=false)=>({room:publicRoom(r),me:leave?null:r.players.find(p=>p.id===actor.id)?.id,now,words:v.lexicon().words.size});
 // Settle abandoned games before listing rooms or checking active membership.
 for(const r of Object.values(groups))if(r.players.some(p=>p.id===actor.id))tick(r,now,v);
 if(method==='GET'){
  const code=query.get('room')?.toUpperCase();
  if(!code)return {rooms:Object.values(groups).filter(r=>r.players.length>0&&(!r.solo||r.players.some(p=>p.id===actor.id))).map(r=>({code:r.code,name:r.name,count:r.players.length,status:r.status,seconds:r.seconds,mode:r.mode||'classic',joined:r.players.some(p=>p.id===actor.id)})),words:v.lexicon().words.size,recent:Object.values(groups).filter(r=>r.status==='finished'&&r.winner&&(!r.solo||r.players.some(p=>p.id===actor.id))).slice(-8).reverse().map(r=>({code:r.code,name:r.name,winner:r.winner,mode:r.mode||'classic',score:r.players.find(p=>p.name===r.winner)?.score??0}))};
  if(!Object.hasOwn(groups,code))throw Error('Không tìm thấy phòng. Kiểm tra lại mã nhé!');
  const r=groups[code];r.seconds=20;tick(r,now,v);return response(r);
 }
 const player=():Player=>({id:actor.id,name:clean(b.name)||actor.name,avatar:Math.max(0,Math.min(7,Math.floor(Number(b.avatar)||0))),bot:false,score:0,lives:3});
 if(b.action==='create'){
  if(Object.values(groups).some(r=>r.status==='playing'&&r.players.some(p=>p.id===actor.id)))throw Error('Bạn đang trong một ván khác. Rời phòng trước nhé!');
  if(Object.keys(groups).length>=200)throw Error('Văn phòng đang có nhiều phòng chơi. Hãy vào một phòng đang mở nhé!');
  const p=player();const requested=clean(b.code,100).toUpperCase();if(requested&&!/^[A-Z0-9]{3,6}$/.test(requested))throw Error('Mã phòng gồm 3–6 chữ cái hoặc chữ số.');if(requested&&Object.hasOwn(groups,requested))throw Error('Mã phòng đã tồn tại. Chọn mã khác hoặc vào phòng bằng mã này nhé!');let code=requested;while(!code){code=crypto.randomUUID().replace(/-/g,'').slice(0,6).toUpperCase();if(Object.hasOwn(groups,code))code='';}
  const r:Room={code,name:clean(b.roomName,36)||`Nhà của ${p.name}`,host:p.id,players:[p],mode:'classic',solo:b.solo===true,status:'waiting',seconds:20,turn:0,deadline:0,botAt:0,current:'',history:[],used:[],round:0};
  if(b.bot||r.solo)r.players.push({id:crypto.randomUUID(),name:'Mochi',avatar:6,bot:true,score:0,lives:3});if(r.solo)start(r,now,v);groups[code]=r;return response(r);
 }
 const code=clean(b.code,6).toUpperCase();if(!Object.hasOwn(groups,code))throw Error('Không tìm thấy phòng này.');
 // Validate against a copy: rejected commands must not partially alter a room.
 const r:Room=structuredClone(groups[code]);r.seconds=20;tick(r,now,v);let p=r.players.find(x=>x.id===actor.id);
 if(b.action==='join'){
  if(!p){if(r.solo)throw Error('Đây là ván solo với bot. Hãy tạo phòng để chơi cùng bạn bè nhé!');if(r.status==='playing')throw Error('Phòng đang chơi. Chờ ván tiếp theo nhé!');if(r.players.length>=10)throw Error('Phòng đã đủ 10 người rồi.');
   if(Object.values(groups).some(g=>g.code!==code&&g.status==='playing'&&g.players.some(x=>x.id===actor.id)))throw Error('Bạn đang chơi trong một phòng khác.');
   p=player();r.players.push(p);
  }
 }else{
  if(!p)throw Error('Bạn cần vào phòng trước.');
  if(b.action==='leave'){
   const currentId=r.players[r.turn]?.id;r.players=r.players.filter(x=>x.id!==p!.id);if(r.host===p.id)r.host=r.players.find(x=>!x.bot)?.id||'';
   if(!r.host){delete groups[code];return response({...r,players:[],status:'finished'},true);}
   if(r.status==='playing'){
    const index=r.players.findIndex(x=>x.id===currentId);r.turn=index>=0?index:Math.min(r.turn,r.players.length-1);
    if(index<0){let n=0;while(r.players[r.turn]?.lives===0&&n++<r.players.length)r.turn=(r.turn+1)%r.players.length;if(r.mode==='speed'){r.speedEndsAt=now+120000;r.used=[r.current];}r.deadline=now+r.seconds*1000;r.botAt=now+2500;}
    if(r.mode==='speed'?!r.players.some(x=>x.lives>0):r.players.filter(x=>x.lives>0).length<=1)finish(r,v);
   }
  }else if(['bot','removeBot','start'].includes(b.action)){
   if(r.solo&&b.action!=='start')throw Error('Solo chỉ chơi với một bot.');if(r.host!==p.id)throw Error('Chỉ chủ phòng mới thực hiện được nhé.');if(r.status==='playing')throw Error('Chờ ván kết thúc nhé.');
   if(b.action==='start'){if(r.players.length<2)throw Error('Cần ít nhất 2 người. Thêm bot để chơi ngay nhé!');start(r,now,v);}
   else if(b.action==='bot'){if(r.players.length>=10)throw Error('Phòng đã đủ 10 người.');const names=['Mochi','Bông','Mít','Bắp','Kem','Mây','Dâu','Gạo','Sữa'];r.players.push({id:crypto.randomUUID(),name:names[r.players.filter(x=>x.bot).length%9],avatar:6,bot:true,score:0,lives:3});}
   else r.players=r.players.filter(x=>!(x.bot&&x.id===b.playerId));
  }else if(b.action==='word'||b.action==='pass'){
   if(r.status!=='playing')throw Error('Ván chơi chưa bắt đầu hoặc đã kết thúc.');if(r.players[r.turn]?.id!==p.id)throw Error('Chưa đến lượt bạn, chờ chút nha!');
   if(b.action==='word')submit(r,clean(b.word,100),now,v);else pass(r,now,'bí từ',v);
  }else throw Error('Thao tác không hợp lệ.');
 }
 groups[code]=r;return response(r,b.action==='leave');
}
