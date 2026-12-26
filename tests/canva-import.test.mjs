import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {handleCanva} from '../worker/canva-connector.mjs';
const origin='https://projectpress.example',base='/api/canva-import';
const env={CANVA_CLIENT_ID:'fictional-client',CANVA_CLIENT_SECRET:'mock-secret',PROJECTPRESS_SESSION_SECRET:'0123456789abcdefghijklmnopqrstuvwxyz'};
const fakeToken='fictional-rest-token';
const pptx=new Uint8Array(readFileSync(new URL('../client/templates/demo-poster.pptx',import.meta.url)));
const jar=res=>res.headers.getSetCookie().map(c=>c.split(';')[0]).filter(c=>!c.endsWith('=')).join('; ');
const req=(path,{user='owner',cookie='',method='GET',sameOrigin=true,headers={},body}={})=>new Request(origin+path,{method,headers:{...(user?{'oai-authenticated-user-id':user}:{}),...(cookie?{cookie}:{}),...(sameOrigin?{origin,referer:origin+'/#connections','sec-fetch-site':'same-origin'}:{}),...headers},body});
async function authorized(){
 const start=await handleCanva(req(base+'/connect'),env);assert.equal(start.status,303);
 const auth=new URL(start.headers.get('location'));
 assert.equal(auth.searchParams.get('scope'),'design:content:write');assert.equal(auth.searchParams.get('resource'),null);assert.equal(auth.searchParams.get('redirect_uri'),origin+base+'/callback');
 const result=await handleCanva(req(base+'/callback?code=mock-code&state='+auth.searchParams.get('state'),{cookie:jar(start)}),env,{fetcher:async(url,opts)=>{
  assert.equal(url,'https://api.canva.com/rest/v1/oauth/token');assert.equal(opts.headers.Authorization,'Basic '+btoa(env.CANVA_CLIENT_ID+':'+env.CANVA_CLIENT_SECRET));assert.equal(opts.body.get('redirect_uri'),origin+base+'/callback');assert.equal(opts.body.get('resource'),null);
  const challenge=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(opts.body.get('code_verifier')))).toString('base64url');assert.equal(challenge,auth.searchParams.get('code_challenge'));
  return Response.json({access_token:fakeToken,expires_in:3600,token_type:'bearer',scope:'design:content:write',refresh_token:'never-stored'});
 }});
 assert.equal(result.headers.get('location'),origin+'/?canvaImport=authorized#projects');
 assert.ok(result.headers.getSetCookie().every(x=>x.includes('Path=/api/canva-import;')&&x.includes('HttpOnly')));
 const cookie=jar(result);assert.ok(!cookie.includes(fakeToken));assert.ok(!cookie.includes('never-stored'));return cookie;
}
const uploadHeaders={'Content-Type':'application/octet-stream','X-ProjectPress-Import-Consent':'yes','X-ProjectPress-Import-Title':encodeURIComponent('Test poster – fictional')};
test('REST OAuth is separate from MCP and isolated per signed-in user',async()=>{
 const cookie=await authorized();
 assert.equal((await (await handleCanva(req(base+'/status',{cookie}),env)).json()).connected,true);
 assert.equal((await (await handleCanva(req('/api/canva/status',{cookie}),env)).json()).connected,false);
 assert.equal((await (await handleCanva(req(base+'/status',{cookie,user:'other'}),env)).json()).connected,false);
 assert.equal((await handleCanva(req(base+'/status',{user:''}),env)).status,401);
});
test('upload preserves exact reviewed PPTX bytes, waits for job, exposes verified editable link',async()=>{
 const cookie=await authorized();let uploads=0,polls=0;
 const start=await handleCanva(req(base+'/create',{cookie,method:'POST',headers:uploadHeaders,body:pptx}),env,{fetcher:async(url,opts)=>{
  uploads++;assert.equal(url,'https://api.canva.com/rest/v1/imports');assert.equal(opts.headers.Authorization,'Bearer '+fakeToken);assert.equal(opts.method,'POST');
  assert.deepEqual(opts.body,pptx);const meta=JSON.parse(opts.headers['Import-Metadata']);assert.equal(Buffer.from(meta.title_base64,'base64').toString('utf8'),'Test poster – fictional');assert.match(meta.mime_type,/presentationml/);
  return Response.json({job:{id:'job-fictional-1',status:'in_progress'}});
 }});
 assert.equal(start.status,200);const pending=await start.json();assert.equal(pending.status,'in_progress');assert.ok(pending.receipt&&!pending.receipt.includes(fakeToken));
 const progress=await handleCanva(req(base+'/progress',{cookie,method:'POST',headers:{'X-ProjectPress-Import-Receipt':pending.receipt}}),env,{fetcher:async(url,opts)=>{
  polls++;assert.equal(url,'https://api.canva.com/rest/v1/imports/job-fictional-1');assert.equal(opts.method,'GET');
  return Response.json({job:{id:'job-fictional-1',status:'success',result:{designs:[{title:'Test poster',urls:{edit_url:'https://www.canva.com/api/design/mock'},page_count:1}]}}});
 }});
 assert.equal(uploads,1);assert.equal(polls,1);assert.equal(progress.status,200);const done=await progress.json();assert.equal(done.status,'success');assert.equal(done.reviewRequired,true);assert.equal(done.designs[0].editUrl,'https://www.canva.com/api/design/mock');
});
test('rejects missing consent, wrong origin, invalid file, oversized upload, and foreign receipts',async()=>{
 const cookie=await authorized();let called=false;const fetcher=async()=>{called=true;throw Error('unexpected');};
 assert.equal((await handleCanva(req(base+'/create',{cookie,method:'POST',headers:{...uploadHeaders,'X-ProjectPress-Import-Consent':'no'},body:pptx}),env,{fetcher})).status,403);
 assert.equal((await handleCanva(req(base+'/create',{cookie,method:'POST',sameOrigin:false,headers:uploadHeaders,body:pptx}),env,{fetcher})).status,403);
 assert.equal((await handleCanva(req(base+'/create',{cookie,method:'POST',headers:uploadHeaders,body:new Uint8Array([1,2,3])}),env,{fetcher})).status,400);
 assert.equal((await handleCanva(req(base+'/create',{cookie,method:'POST',headers:{...uploadHeaders,'Content-Length':String(11*1024*1024)},body:pptx}),env,{fetcher})).status,413);
 assert.equal((await handleCanva(req(base+'/progress',{cookie,method:'POST',headers:{'X-ProjectPress-Import-Receipt':'fake'}}),env,{fetcher})).status,403);
 assert.equal(called,false);
});
test('provider failure does not return an untrusted URL or raw body; no automatic repeats',async()=>{
 const cookie=await authorized();let n=0;
 const r=await handleCanva(req(base+'/create',{cookie,method:'POST',headers:uploadHeaders,body:pptx}),env,{fetcher:async()=>{
  n++;return Response.json({job:{id:'mock-job',status:'success',result:{designs:[{urls:{edit_url:'https://evil.example/token'}}]}}});
 }});
 assert.equal(r.status,502);assert.equal(n,1);assert.ok(!(await r.text()).includes('evil.example'));
 const r2=await handleCanva(req(base+'/create',{cookie,method:'POST',headers:uploadHeaders,body:pptx}),env,{fetcher:async()=>new Response('private '+fakeToken,{status:500})});
 assert.equal(r2.status,502);assert.ok(!(await r2.text()).includes(fakeToken));
});
