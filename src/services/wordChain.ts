import { wordChainApi } from './officeApi';
import {vocabularyApi} from './officeApi';
export const vocabularyRequest=(room:string,token:string,query='',body?:Record<string,unknown>)=>vocabularyApi(room,token,query,body);
export async function wordChainRequest(room:string,token:string,query='',body?:Record<string,unknown>){
 const data=await wordChainApi(room,token,query,body);
 return {ok:true,json:async()=>data};
}
