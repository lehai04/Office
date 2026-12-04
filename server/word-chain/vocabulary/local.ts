import {openVocabularyDatabase} from './node-store';
import {configureVocabulary,getVocabulary,tickVocabularySchedule} from './service';
import {hydrateVocabulary} from './core';
let initialized:Promise<void>|undefined;
export function initializeLocalVocabulary(){
 return initialized??=(async()=>{await hydrateVocabulary();
 const {persistence}=openVocabularyDatabase();
 configureVocabulary(persistence,String(process.env.OFFICE_VOCABULARY_ADMIN_IDS||'').split(',').map(s=>s.trim()).filter(Boolean));
 persistence.seed(getVocabulary().version.split(':')[0]);
 getVocabulary().checkpoint();
 const timer=setInterval(()=>tickVocabularySchedule(),60000);timer.unref();})();
}
