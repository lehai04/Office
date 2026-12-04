import type {Lexicon} from './core';
export function analyzeGraph(lex:Lexicon){
 const nodes=[...new Set([...lex.byFirst.keys(),...lex.byLast.keys()])];
 const gaps=nodes.map(syllable=>({syllable,outgoing:lex.byFirst.get(syllable)?.length||0,incoming:lex.byLast.get(syllable)?.length||0})).filter(n=>n.incoming&&n.outgoing<=3).sort((a,b)=>a.outgoing-b.outgoing||b.incoming-a.incoming);
 const deadEnds=[...lex.words].filter(w=>!lex.byFirst.has(w.split(' ').at(-1)!));
 // Iterative DFS avoids stack overflow on large lexical graphs.
 const colors=new Map<string,number>(),parent=new Map<string,string>(),cycles:string[][]=[];
 for(const root of nodes){if(colors.has(root))continue;colors.set(root,1);const stack=[{node:root,i:0,edges:lex.byFirst.get(root)||[]}];
  while(stack.length){const frame=stack.at(-1)!;if(frame.i>=frame.edges.length){colors.set(frame.node,2);stack.pop();continue;}
   const word=frame.edges[frame.i++],next=word.split(' ').at(-1)!;
   if(colors.get(next)===1&&cycles.length<30){const at=stack.findIndex(f=>f.node===next);cycles.push([...stack.slice(at).map(f=>f.node),next]);}
   if(!colors.has(next)){parent.set(next,frame.node);colors.set(next,1);stack.push({node:next,i:0,edges:lex.byFirst.get(next)||[]});}
  }
 }
 // A long observed trail is a lower bound, never a claim to the NP-hard longest simple path.
 let longChain:string[]=[];
 for(const root of nodes.slice(0,120)){let node=root;const used=new Set<string>(),chain:string[]=[];
  for(let i=0;i<300;i++){const options=(lex.byFirst.get(node)||[]).filter(w=>!used.has(w));if(!options.length)break;options.sort((a,b)=>(lex.byFirst.get(b.split(' ').at(-1)!)?.length||0)-(lex.byFirst.get(a.split(' ').at(-1)!)?.length||0));const w=options[0];used.add(w);chain.push(w);node=w.split(' ').at(-1)!;}
  if(chain.length>longChain.length)longChain=chain;
 }
 return {version:lex.version,nodeCount:nodes.length,edgeCount:lex.words.size,gaps,deadEndCount:deadEnds.length,deadEnds:deadEnds.slice(0,100),cycles,longChain};
}
