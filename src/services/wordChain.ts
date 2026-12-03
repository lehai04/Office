import { wordChainApi } from './officeApi';
export async function wordChainRequest(room:string,token:string,query='',body?:Record<string,unknown>){
 const data=await wordChainApi(room,token,query,body);
 return {ok:true,json:async()=>data};
}
