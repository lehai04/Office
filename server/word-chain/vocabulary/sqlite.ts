import {baseEntries} from './core';
import type {LexiconSnapshot,VocabularyPersistence,VocabularyState} from './types';
export interface SqlDriver {
 exec(sql:string):void;
 all(sql:string,...params:(string|number|null)[]):Record<string,any>[];
 run(sql:string,...params:(string|number|null)[]):void;
 transaction<T>(fn:()=>T):T;
}
export const vocabularySchema=`
CREATE TABLE IF NOT EXISTS vocabulary_entries (normalized TEXT PRIMARY KEY, first TEXT NOT NULL, last TEXT NOT NULL, syllables INTEGER NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS vocabulary_first ON vocabulary_entries(first,syllables,status);
CREATE INDEX IF NOT EXISTS vocabulary_last ON vocabulary_entries(last,syllables,status);
CREATE INDEX IF NOT EXISTS vocabulary_status ON vocabulary_entries(status);
CREATE TABLE IF NOT EXISTS vocabulary_meta (id TEXT PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS vocabulary_revisions (version INTEGER PRIMARY KEY,word TEXT NOT NULL,data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS vocabulary_revision_word ON vocabulary_revisions(word,version);
CREATE TABLE IF NOT EXISTS vocabulary_versions (version TEXT NOT NULL,part INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(version,part));
`;
export class SqliteVocabularyPersistence implements VocabularyPersistence {
 private savedRevision=0;
 constructor(private sql:SqlDriver){
  sql.exec(vocabularySchema);
  const columns=sql.all('PRAGMA table_info(vocabulary_versions)');
  if(columns.length&&!columns.some(c=>c.name==='part'))sql.transaction(()=>{
   const old=sql.all('SELECT version,data FROM vocabulary_versions');
   sql.exec('ALTER TABLE vocabulary_versions RENAME TO vocabulary_versions_legacy');
   sql.exec('CREATE TABLE vocabulary_versions (version TEXT NOT NULL,part INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(version,part))');
   for(const row of old)for(let at=0;at<row.data.length;at+=131072)sql.run('INSERT INTO vocabulary_versions(version,part,data) VALUES (?,?,?)',row.version,at/131072,row.data.slice(at,at+131072));
   sql.exec('DROP TABLE vocabulary_versions_legacy');
  });
 }
 loadVersion(version:string):LexiconSnapshot|undefined{const rows=this.sql.all('SELECT data FROM vocabulary_versions WHERE version=? ORDER BY part',version);return rows.length?JSON.parse(rows.map(r=>r.data).join('')):undefined;}
 saveVersion(snapshot:LexiconSnapshot){const json=JSON.stringify(snapshot);this.sql.transaction(()=>{for(let at=0;at<json.length;at+=131072)this.sql.run('INSERT INTO vocabulary_versions(version,part,data) VALUES (?,?,?) ON CONFLICT(version,part) DO NOTHING',snapshot.version,at/131072,json.slice(at,at+131072));});}
 load():VocabularyState|undefined{
  const rows=this.sql.all("SELECT data FROM vocabulary_meta WHERE id LIKE 'state:%' ORDER BY CAST(substr(id,7) AS INTEGER)");
  const json=rows.length?rows.map(r=>r.data).join(''):this.sql.all("SELECT data FROM vocabulary_meta WHERE id='state'")[0]?.data;if(!json)return;
  const state=JSON.parse(json) as VocabularyState;
  state.history=this.sql.all('SELECT data FROM vocabulary_revisions ORDER BY version').map(r=>JSON.parse(r.data));
  state.overrides={};state.deleted=[];for(const h of state.history){if(h.after){state.overrides[h.word]=h.after;state.deleted=state.deleted.filter(w=>w!==h.word);}else{delete state.overrides[h.word];state.deleted.push(h.word);}}
  this.savedRevision=state.revision;return state;
 }
 seed(version:string){
  if(this.sql.all("SELECT data FROM vocabulary_meta WHERE id='seed'")[0]?.data===version)return;
  this.sql.transaction(()=>{
   for(const e of baseEntries().values())this.sql.run('INSERT INTO vocabulary_entries(normalized,first,last,syllables,status,data) VALUES (?,?,?,?,?,?) ON CONFLICT(normalized) DO UPDATE SET first=excluded.first,last=excluded.last,syllables=excluded.syllables,status=excluded.status,data=excluded.data WHERE NOT EXISTS (SELECT 1 FROM vocabulary_revisions r WHERE r.word=excluded.normalized)',e.normalized,e.first,e.last,e.syllables,e.status,JSON.stringify(e));
   this.sql.run("INSERT INTO vocabulary_meta(id,data) VALUES ('seed',?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",version);
  });
 }
 save(state:VocabularyState){
  this.sql.transaction(()=>{
   for(const h of state.history){if(h.version<=this.savedRevision)continue;
    this.sql.run('INSERT INTO vocabulary_revisions(version,word,data) VALUES (?,?,?) ON CONFLICT(version) DO UPDATE SET word=excluded.word,data=excluded.data',h.version,h.word,JSON.stringify(h));
    const e=state.overrides[h.word];if(e)this.sql.run('INSERT INTO vocabulary_entries(normalized,first,last,syllables,status,data) VALUES (?,?,?,?,?,?) ON CONFLICT(normalized) DO UPDATE SET first=excluded.first,last=excluded.last,syllables=excluded.syllables,status=excluded.status,data=excluded.data',e.normalized,e.first,e.last,e.syllables,e.status,JSON.stringify(e));else this.sql.run('DELETE FROM vocabulary_entries WHERE normalized=?',h.word);
   }
   const {history,overrides,...meta}=state;
   this.sql.run("DELETE FROM vocabulary_meta WHERE id='state' OR id LIKE 'state:%'");
   const json=JSON.stringify(meta);for(let at=0;at<json.length;at+=131072)this.sql.run('INSERT INTO vocabulary_meta(id,data) VALUES (?,?)','state:'+at/131072,json.slice(at,at+131072));
  });this.savedRevision=state.revision;
 }
}
