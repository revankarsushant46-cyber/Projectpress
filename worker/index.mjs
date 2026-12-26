// ASSETS and the three independent adapters are injected deterministically by scripts/build-worker.py.
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(url.pathname.startsWith('/api/')){
   try{
    for(const handle of [handleModelKeyRequest,(req,e)=>handleModelRequest(req,e,{resolveModelConfig,consumeModelQuota}),handleGoogle,handleCanva]){
     const response=await handle(request,env);
     if(response)return response;
    }
   }catch{}
   return new Response(JSON.stringify({ok:false,error:'Unknown or unavailable ProjectPress API route.'}),{status:404,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
  }
  if(request.method!=='GET'&&request.method!=='HEAD')return new Response('Method not allowed',{status:405});
  const path=url.pathname==='/'?'/index.html':url.pathname;
  const asset=Object.hasOwn(ASSETS,path)?ASSETS[path]:null;
  if(!asset)return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});
  const headers={'Content-Type':asset.mime,'Cache-Control':path.endsWith('.html')||path.endsWith('.json')?'private, no-store':'private, max-age=300','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'};
  if(request.method==='HEAD')return new Response(null,{headers});
  const value=Uint8Array.from(atob(asset.base64),c=>c.charCodeAt(0));
  return new Response(value,{headers});
 }
};
