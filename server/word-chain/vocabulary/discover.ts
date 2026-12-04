import type {Vocabulary} from './core';
export async function discoverSources(v:Vocabulary){
 const results=await Promise.allSettled([
  fetch('https://api.github.com/search/repositories?q=vietnamese+dictionary&sort=stars&per_page=20',{headers:{Accept:'application/vnd.github+json','User-Agent':'Office-Vocabulary-Research'},signal:AbortSignal.timeout(30000)}).then(async r=>{if(!r.ok)throw Error(`GitHub HTTP ${r.status}`);const data=await r.json();return data.items.map((item:any)=>({name:item.full_name,url:item.html_url,platform:'GitHub',license:item.license?.spdx_id||'Chưa rõ',checkedAt:new Date().toISOString(),status:'needs-review' as const}));}),
  fetch('https://huggingface.co/api/datasets?search=vietnamese%20dictionary&limit=20&full=true',{signal:AbortSignal.timeout(30000)}).then(async r=>{if(!r.ok)throw Error(`Hugging Face HTTP ${r.status}`);const data=await r.json();return data.map((item:any)=>({name:item.id,url:`https://huggingface.co/datasets/${item.id}`,platform:'Hugging Face',license:(item.tags||[]).filter((t:string)=>t.startsWith('license:')).join(', ')||'Chưa rõ',checkedAt:new Date().toISOString(),status:'needs-review' as const}));}),
 ]);
 const found=new Map((v.state.discoveredSources||[]).map(s=>[s.url,s]));const errors:string[]=[];
 for(const r of results)if(r.status==='fulfilled')for(const item of r.value)found.set(item.url,item);else errors.push(String(r.reason));
 v.state.discoveredSources=[...found.values()];v.save();return {found:found.size,errors,message:`Tìm thấy ${found.size} nguồn ứng viên. Cần kiểm tra dữ liệu, giấy phép và quan hệ sao chép trước khi tích hợp.`};
}
