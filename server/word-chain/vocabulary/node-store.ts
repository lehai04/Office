import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {SqliteVocabularyPersistence,type SqlDriver} from './sqlite';
export function openVocabularyDatabase(file=path.resolve(process.env.OFFICE_DATA_DIR||'server/data','vocabulary.sqlite')){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const db=new DatabaseSync(file);db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
 const driver:SqlDriver={exec:sql=>db.exec(sql),all:(sql,...params)=>db.prepare(sql).all(...params),run:(sql,...params)=>{db.prepare(sql).run(...params);},transaction(fn){db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(error){db.exec('ROLLBACK');throw error;}}};
 return {db,persistence:new SqliteVocabularyPersistence(driver)};
}
