import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {handleCanva} from '../worker/canva-connector.mjs';

const ORIGIN='https://projectpress.example',BASE='/api/canva-import';
const ACCESS='fictional-access-token-A',REFRESH='fictional-refresh-token-A';
const config={CANVA_CLIENT_ID:'fictional-client',CANVA_CLIENT_SECRET:'fictional-secret',PROJECTPRESS_SESSION_SECRET:'mock-session-secret-not-real-0123456789'};
const pptx=new Uint8Array(readFileSync(new URL('../client/templates/demo-poster.pptx',import.meta.url)));
const uploadHeaders={'Content-Type':'application/octet-stream','X-ProjectPress-Import-Consent':'yes','X-ProjectPress-Import-Title':encodeURIComponent('Fictional poster')};
function setup(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../drizzle/0003_canva_import_authorizations.sql',import.meta.url),'utf8'));
 const env={...config,DB:{prepare(sql){return{bind(...args){return{async first(){return db.prepare(sql).get(...args)??null},async run(){return db.prepare(sql).run(...args)}}}}}}};
 return {env,db,row:user=>db.prepare('SELECT * FROM canva_import_authorizations WHERE user_id=?').get(user)};
}
function req(path,{user='owner',cookie='',method='GET',origin=ORIGIN,headers={},body}={}){
 return new Request(ORIGIN+path,{method,headers:{...(user?{'oai-authenticated-user-id':user}:{}),...(cookie?{cookie}:{}),...(origin?{origin,referer:ORIGIN+'/#connections','sec-fetch-site':origin===ORIGIN?'same-origin':'cross-site'}:{}),...headers},body});
}
const jar=r=>r.headers.getSetCookie().map(c=>c.split(';')[0]).filter(c=>!c.endsWith('=')).join('; ');
const status=async(env,user='owner',cookie='')=>JSON.parse(await (await handleCanva(req(BASE+'/status',{user,cookie}),env)).text());
async function authorize(env,{user='owner',expiresIn=3600,access=ACCESS,refresh=REFRESH}={}){
 const begin=await handleCanva(req(BASE+'/connect',{user}),env);
 assert.equal(begin.status,303);
 const state=new URL(begin.headers.get('location')).searchParams.get('state');
 const cb=await handleCanva(req(BASE+'/callback?code=fictional&state='+state,{user,cookie:jar(begin)}),env,{fetcher:async(url,opts)=>{
  assert.equal(url,'https://api.canva.com/rest/v1/oauth/token');assert.equal(opts.body.get('grant_type'),'authorization_code');
  return Response.json({access_token:access,refresh_token:refresh,token_type:'Bearer',expires_in:expiresIn,scope:'design:content:write'});
 }});
 assert.equal(cb.headers.get('location'),ORIGIN+'/?canvaImport=authorized#projects');
 return jar(cb);
}
const create=(env,fetcher,extras={})=>handleCanva(req(BASE+'/create',{method:'POST',headers:uploadHeaders,body:pptx,...extras}),env,{fetcher});
const success=()=>Response.json({job:{id:'fictional-design',status:'success',result:{designs:[{urls:{edit_url:'https://www.canva.com/design/example/edit'},page_count:1}]}}});
function refreshResponse(access='fictional-access-token-B',refresh='fictional-refresh-token-B',expiresIn=3600){
 return Response.json({access_token:access,refresh_token:refresh,token_type:'Bearer',expires_in:expiresIn,scope:'design:content:write'});
}

test('durable grant is encrypted at rest, does not use browser token cookies, survives sign-out and isolates identity',async()=>{
 const {env,row}=setup();
 const cookie=await authorize(env);
 assert.equal(cookie,''); const stored=row('owner');
 assert.equal(stored.state,'active');assert.match(stored.ciphertext,/^v1\./);
 assert.ok(!JSON.stringify(stored).includes(ACCESS)&&!JSON.stringify(stored).includes(REFRESH));
 assert.equal((await handleCanva(req(BASE+'/status',{user:''}),env)).status,401);
 const restored=await status(env);assert.equal(restored.connected,true);assert.equal(restored.persistent,true);assert.equal(restored.needsReconnect,false);
 assert.ok(!JSON.stringify(restored).includes(ACCESS)&&!JSON.stringify(restored).includes(REFRESH)&&!JSON.stringify(restored).includes(stored.ciphertext));
 assert.equal((await status(env,'other')).connected,false);assert.equal((await status(env,'other')).persistent,false);
 let calls=0;const r=await create(env,async(url,options)=>{calls++;assert.equal(url,'https://api.canva.com/rest/v1/imports');assert.equal(options.headers.Authorization,'Bearer '+ACCESS);return success();});
 assert.equal(r.status,200);assert.equal(calls,1);
});
test('near-expiry access automatically refreshes once before upload; rotated refresh token is persisted and used next time',async()=>{
 const {env,row}=setup();await authorize(env,{expiresIn:0.001});
 const old=row('owner').ciphertext;let requests=[];
 const fetcher=async(url,opts)=>{
  requests.push([url,opts.body instanceof URLSearchParams?opts.body.get('refresh_token'):opts.headers.Authorization]);
  if(url.endsWith('/oauth/token'))return refreshResponse('access-B','refresh-B',0.001);
  return success();
 };
 let r=await create(env,fetcher);assert.equal(r.status,200);
 assert.deepEqual(requests,[['https://api.canva.com/rest/v1/oauth/token',REFRESH],['https://api.canva.com/rest/v1/imports','Bearer access-B']]);
 assert.notEqual(row('owner').ciphertext,old);assert.equal(row('owner').refresh_lease,null);
 requests=[];r=await create(env,async(url,opts)=>{requests.push([url,opts.body instanceof URLSearchParams?opts.body.get('refresh_token'):opts.headers.Authorization]);return url.endsWith('/oauth/token')?refreshResponse('access-C','refresh-C'):success();});
 assert.equal(r.status,200);assert.deepEqual(requests,[['https://api.canva.com/rest/v1/oauth/token','refresh-B'],['https://api.canva.com/rest/v1/imports','Bearer access-C']]);
 assert.equal((await status(env)).connected,true);
});
test('concurrent requests acquire single-use atomic refresh lease; second request neither refreshes nor uploads',async()=>{
 const {env,row}=setup();await authorize(env,{expiresIn:1});
 let release,notify;const started=new Promise(r=>notify=r),hold=new Promise(r=>release=r);let refreshes=0,uploads=0;
 const first=create(env,async(url,opts)=>{
  if(url.endsWith('/oauth/token')){refreshes++;notify();await hold;return refreshResponse();}
  uploads++;return success();
 });
 await started;
 assert.ok(row('owner').refresh_lease);assert.equal((await status(env)).refreshPending,true);
 const second=await create(env,async()=>{throw new Error('Concurrent provider call not allowed');});
 assert.equal(second.status,409);
 release();assert.equal((await first).status,200);assert.equal(refreshes,1);assert.equal(uploads,1);assert.equal(row('owner').refresh_lease,null);
});
test('failed or ambiguous rotation requires explicit reconnect, stale leases never reuse a single-use token',async()=>{
 for(const kind of ['invalid','network','missing-rotation','stale']){
  const {env,db,row}=setup();await authorize(env,{expiresIn:1});
  if(kind==='stale')db.prepare('UPDATE canva_import_authorizations SET refresh_lease=?,refresh_started_at=? WHERE user_id=?').run('abandoned',Date.now()-31_000,'owner');
  let calls=0;
  const run=async()=>create(env,async(url)=>{calls++;assert.ok(url.endsWith('/oauth/token'));if(kind==='network')throw new Error('connection reset');if(kind==='missing-rotation')return Response.json({access_token:'fictional-new-access',expires_in:3600,token_type:'Bearer'});return new Response('private '+REFRESH,{status:400});});
  const first=await run();assert.equal(first.status,kind==='stale'?409:401);assert.ok(!(await first.text()).includes(REFRESH));
  assert.equal(row('owner').state,'reconnect');const state=await status(env);assert.equal(state.needsReconnect,true);assert.equal(state.connected,false);
  const again=await run();assert.equal(again.status,409);assert.equal(calls,kind==='stale'?0:1);
 }
});
test('disconnect removes durable ciphertext, attempts provider refresh lineage revoke, blocks old cookie replay and permits reauthorization',async()=>{
 const {env,row}=setup();const legacy=await authorize(config);await authorize(env);
 let calls=0;const removed=await handleCanva(req(BASE+'/disconnect',{method:'POST'}),env,{fetcher:async(url,opts)=>{
  calls++;assert.equal(url,'https://api.canva.com/rest/v1/oauth/revoke');assert.equal(opts.body.get('token'),REFRESH);return Response.json({});
 }});
 assert.equal(removed.status,200);assert.equal((await removed.json()).revokedAtProvider,true);assert.equal(calls,1);assert.equal(row('owner').state,'disconnected');assert.equal(row('owner').ciphertext,'');
 assert.equal((await status(env,'owner',legacy)).connected,false);
 assert.equal((await create(env,async()=>{throw new Error('must not upload after disconnect');},{cookie:legacy})).status,409);
 await authorize(env);assert.equal((await status(env)).connected,true);
});
test('disconnect wins over in-flight refresh; fresh token is not persisted or used',async()=>{
 const {env,row}=setup();await authorize(env,{expiresIn:1});
 let release,notify;const started=new Promise(r=>notify=r),hold=new Promise(r=>release=r);let uploads=0;
 const first=create(env,async(url)=>{if(url.endsWith('/oauth/token')){notify();await hold;return refreshResponse();}uploads++;return success();});
 await started;assert.ok(row('owner').refresh_lease);
 const removed=await handleCanva(req(BASE+'/disconnect',{method:'POST'}),env,{fetcher:async()=>new Response(null,{status:500})});
 assert.equal(removed.status,200);assert.equal((await removed.json()).revokedAtProvider,false);
 release();assert.equal((await first).status,409);assert.equal(uploads,0);assert.equal(row('owner').state,'disconnected');assert.equal(row('owner').ciphertext,'');
});
test('key rotation or ciphertext tamper is fail-closed; invalid import/CSRF never refreshes the provider',async()=>{
 const {env,row,db}=setup();await authorize(env,{expiresIn:1});
 let calls=0;const never=async()=>{calls++;throw Error('unexpected provider request');};
 assert.equal((await create(env,never,{headers:{...uploadHeaders,'X-ProjectPress-Import-Consent':'no'}})).status,403);
 assert.equal((await create(env,never,{origin:'https://evil.test'})).status,403);
 assert.equal((await create(env,never,{body:new Uint8Array([1,2,3])})).status,400);
 assert.equal(calls,0);
 const rotated={...env,PROJECTPRESS_SESSION_SECRET:'different-fictional-secret-0123456789'};
 assert.equal((await status(rotated)).needsReconnect,true);assert.equal((await create(rotated,never)).status,409);
 db.prepare('UPDATE canva_import_authorizations SET ciphertext=? WHERE user_id=?').run(row('owner').ciphertext.slice(0,-20)+'aaaaaaaaaaaaaaaaaaaa','owner');
 assert.equal((await status(env)).needsReconnect,true);assert.equal((await create(env,never)).status,409);assert.equal(calls,0);
});
test('disconnect also wins over an in-flight OAuth callback; no durable grant is resurrected',async()=>{
 const {env,row}=setup();await authorize(env);
 const start=await handleCanva(req(BASE+'/connect'),env);
 const state=new URL(start.headers.get('location')).searchParams.get('state');
 let notify,release;const started=new Promise(r=>notify=r),hold=new Promise(r=>release=r);
 const cb=handleCanva(req(BASE+'/callback?code=fictional-reconnect&state='+state,{cookie:jar(start)}),env,{fetcher:async()=>{notify();await hold;return refreshResponse();}});
 await started;
 assert.equal((await handleCanva(req(BASE+'/disconnect',{method:'POST'}),env,{fetcher:async()=>Response.json({})})).status,200);
 release();const response=await cb;
 assert.match(response.headers.get('location'),/canvaImport=token-failed/);
 assert.equal(row('owner').state,'disconnected');assert.equal(row('owner').ciphertext,'');assert.equal((await status(env)).connected,false);
});
