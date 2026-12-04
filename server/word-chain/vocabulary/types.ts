export type ReviewStatus = 'verified'|'high-confidence'|'pending'|'disputed'|'invalid'|'restricted';
export type VocabularyGroup = 'general'|'proper-name'|'slang'|'sensitive'|'idiom'|'dialect'|'archaic'|'sino-vietnamese'|'reduplicative'|'technical'|'loanword';
export interface Evidence {
 sourceId:string; lineage:string; url:string; license:string; retrievedAt:string;
 meanings:string[]; examples:string[]; partOfSpeech:string[]; tags:string[];
}
export interface WordEntry {
 id:string; word:string; normalized:string; first:string; last:string; syllables:number;
 meanings:string[]; partOfSpeech:string[]; groups:VocabularyGroup[]; variants:string[];
 examples:string[]; regions:string[]; domains:string[]; popularity:number|null; difficulty:number;
 confidence:number; sources:Evidence[]; licenses:string[]; uses:number; wins:number;
 status:ReviewStatus; playerAllowed:boolean; botAllowed:boolean; manual:boolean;
 addedAt:string; updatedAt:string;
}
export interface Candidate {word:string; sourceWord?:string; meanings?:string[]; examples?:string[]; partOfSpeech?:string[]; tags?:string[]; variants?:string[]; regions?:string[]; domains?:string[]; groups?:VocabularyGroup[]; proper?:boolean;}
export interface Source {
 id:string; name:string; url:string; dataUrl:string; license:string; licenseUrl:string;
 attribution:string; lineage:string; format:'wordlist'|'json-dictionary'|'wiktextract'|'hunspell'|'jsonl'|'wikipedia';
 role:'dictionary'|'wordlist'|'context'; enabled:boolean; trust:number; notes:string;
}
export interface SourceState {etag?:string; lastModified?:string; checkedAt?:string; syncedAt?:string; checksum?:string; cursor:number; added:number; processed:number; rejected:number; error?:string;}
export interface Suggestion {id:string; word:string; meaning:string; reference:string; kind:'suggest'|'invalid'|'spelling'|'appeal'; userId:string; createdAt:string; status:'pending'|'resolved'; result?:string;}
export interface WordStat {uses:number; wins:number; botUses:number; humanUses:number; botLosses:number; humanLosses:number;botDefeats?:number;humanDefeats?:number;}
export interface Revision {version:number; word:string; before:WordEntry|null; after:WordEntry|null; at:string; actor:string;}
export interface LexiconSnapshot {version:string;rows:[string,boolean,boolean,number,string[]][];}
export interface Job {id:string; action:string; status:'running'|'completed'|'failed'; sourceId?:string; prioritySyllables?:string[]; processed:number; added:number; rejected:number; startedAt:string; updatedAt:string; errors:string[];}
export interface VocabularyState {
 revision:number; overrides:Record<string,WordEntry>; history:Revision[]; suggestions:Suggestion[];
 deleted?:string[];
 snapshots?:Record<string,LexiconSnapshot>;
 sources:Record<string,SourceState>; stats:Record<string,WordStat>; matches:Record<string,boolean>;
 growth:{date:string; total:number; verified:number}[]; jobs:Job[];
 schedule:{enabled:boolean; intervalHours:number; nextAt:number};
 discoveredSources?:{name:string;url:string;platform:string;license:string;checkedAt:string;status:'needs-review'}[];
}
export interface VocabularyPersistence {load():VocabularyState|undefined; save(state:VocabularyState,changedWords?:string[]):void;loadVersion?(version:string):LexiconSnapshot|undefined;saveVersion?(snapshot:LexiconSnapshot):void;}
