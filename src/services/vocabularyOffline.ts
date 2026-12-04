import {Vocabulary} from '../../server/word-chain/vocabulary/core';
import type {VocabularyState} from '../../server/word-chain/vocabulary/types';

let database:Promise<IDBDatabase>|undefined;
function open(){
 return database??=new Promise((resolve,reject)=>{
  const request=indexedDB.open('office-vietnamese-vocabulary',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('states');
  request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
 });
}
export async function withOfflineVocabulary<T>(scope:string,fn:(v:Vocabulary)=>T):Promise<T>{
 const run=async()=>{
  const db=await open();
  const state=await new Promise<VocabularyState|undefined>((resolve,reject)=>{const request=db.transaction('states').objectStore('states').get(scope);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  const v=new Vocabulary(undefined,state);
  let result!:T;let failed=false;let failure:unknown;
  try{result=fn(v);}catch(error){failed=true;failure=error;}
  await new Promise<void>((resolve,reject)=>{const tx=db.transaction('states','readwrite');tx.objectStore('states').put(v.state,scope);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
  if(failed)throw failure;
  return result;
 };
 return navigator.locks?navigator.locks.request('vocabulary:'+scope,run):run();
}
