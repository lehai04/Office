import type {Lexicon} from './core';
import type {WordStat} from './types';
import {spellingKey} from './normalize';
const tail=(w:string)=>w.split(' ').at(-1)!;
export function chooseBotWord(lex:Lexicon,current:string,used:Set<string>,level:number,stats:Record<string,WordStat>,random=Math.random){
 const candidates=(syllable:string)=>[...new Set([...(lex.byFirst.get(syllable)||[]),...(lex.byFirst.get(spellingKey(syllable))||[])].map(w=>lex.aliases.get(w)||w))];
 const options=candidates(tail(current)).filter(w=>!used.has(w));if(!options.length)return;
 const replies=(w:string,extra?:string)=>candidates(tail(w)).filter(x=>x!==w&&x!==extra&&!used.has(x));
 const learned=(word:string)=>{const s=stats[word];return s&&s.uses>=3?(s.wins+1)/(s.uses+2):0.5;};
 const common=(word:string)=>{const e=lex.entries.get(word)!;return e.difficulty<=2||Boolean(stats[word]?.uses>=5);};
 let pool=level<=2?options.filter(common):options;
 if(!pool.length)pool=options;
 const ranked=pool.map(word=>({word,mobility:replies(word).length,learned:learned(word)}));
 if(level===1){ranked.sort((a,b)=>b.mobility-a.mobility||a.word.localeCompare(b.word,'vi'));const easy=ranked.slice(0,Math.max(1,Math.ceil(ranked.length/2)));return easy[Math.floor(random()*easy.length)].word;}
 if(level===2)return ranked[Math.floor(random()*ranked.length)].word;
 ranked.sort((a,b)=>a.mobility-b.mobility||b.learned-a.learned||a.word.localeCompare(b.word,'vi'));
 if(level<=4){const narrow=ranked.slice(0,Math.max(1,Math.ceil(ranked.length/(level-1))));return narrow[Math.floor(random()*narrow.length)].word;}
 // Three plies with explicit budgets: our move, opponent response, our best continuation.
 // The opponent is assumed to choose the response leaving us the fewest moves.
 let budget=1800;
 const finalists=ranked.slice(0,level===6?32:20).map(item=>{
  const humanReplies=replies(item.word);if(!humanReplies.length)return {...item,value:1e9};
  let worst=Infinity;
  for(const reply of humanReplies.slice(0,32)){
   if(--budget<0)break;
   const continuations=replies(reply,item.word);let best=-1e6;
   for(const continuation of continuations.slice(0,24)){if(--budget<0)break;const humanMobility=replies(continuation,item.word).filter(w=>w!==reply).length;best=Math.max(best,1000/(1+humanMobility)+learned(continuation)*10);}
   worst=Math.min(worst,best);
  }
  return {...item,value:(Number.isFinite(worst)?worst:-1e6)-item.mobility*.2+item.learned*8};
 });
 finalists.sort((a,b)=>b.value-a.value||a.mobility-b.mobility);return finalists[0].word;
}
