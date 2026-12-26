import test from 'node:test';
import assert from 'node:assert/strict';
import {handleGoogle,PROJECT_ORIGIN,GOOGLE_CALLBACK,GOOGLE_SCOPE} from '../worker/google-connector.mjs';
const env={GOOGLE_CLIENT_ID:'demo.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'synthetic-secret',PROJECTPRESS_SESSION_SECRET:'0123456789abcdefghijklmnopqrstuvwxyzABCDE'};
const now=1_860_000_000_000;
const options={fetcher:async()=>{throw Error('unexpected upstream request')},now};
const user='synthetic-site-user';
function req(route, {uid=user,method='GET',cookies='',origin=PROJECT_ORIGIN,fetchSite='same-origin',host=PROJECT_ORIGIN}={}) {
  const headers=new Headers(); if(uid)headers.set('oai-authenticated-user-id',uid);if(cookies)headers.set('Cookie',cookies);if(origin)headers.set('Origin',origin);if(fetchSite)headers.set('Sec-Fetch-Site',fetchSite);
  return new Request(`${host}${route.startsWith('/')?route:'/api/google/'+route}`,{method,headers});
}
function cookies(response) {return response.headers.getSetCookie();}
function getCookie(response,name) {const val=cookies(response).find(x=>x.startsWith(name+'='));assert(val, name);return val.split(';')[0];}
async function authorize({uid=user,tokenOverrides={},envOverride=env}={}) {
 const start=await handleGoogle(req('connect',{uid}),envOverride,options);assert.equal(start.status,303);
 const location=new URL(start.headers.get('Location'));assert.equal(location.origin,'https://accounts.google.com');assert.equal(location.searchParams.get('redirect_uri'),GOOGLE_CALLBACK);assert.equal(location.searchParams.get('scope'),GOOGLE_SCOPE);assert.equal(location.searchParams.get('code_challenge_method'),'S256');assert.ok(location.searchParams.get('state').length>=42);
 const stateCookie=getCookie(start,'__Host-pp_google_state'); assert(!stateCookie.includes(location.searchParams.get('state')));assert(start.headers.get('Set-Cookie').includes('HttpOnly; SameSite=Lax'));
 let attempts=0;
 const callback=await handleGoogle(req(`callback?state=${location.searchParams.get('state')}&code=demoCode`,{uid,cookies:stateCookie,origin:null,fetchSite:'cross-site'}),envOverride,{now,fetcher:async(url,init)=>{attempts++;assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(init.redirect,'error');const body=new URLSearchParams(init.body);assert.equal(body.get('grant_type'),'authorization_code');assert.equal(body.get('redirect_uri'),GOOGLE_CALLBACK);assert.equal(body.get('code'),'demoCode');assert.equal(body.get('client_id'),envOverride.GOOGLE_CLIENT_ID);assert.equal(body.get('client_secret'),envOverride.GOOGLE_CLIENT_SECRET);assert(body.get('code_verifier').length>=43);return jsonRes({access_token:'access-synthetic',refresh_token:'refresh-synthetic',scope:GOOGLE_SCOPE,token_type:'Bearer',expires_in:3500,...tokenOverrides});}});assert.equal(attempts,1);return callback;
}
const jsonRes=(val,opts={})=>new Response(JSON.stringify(val),{status:opts.status||200,headers:{'Content-Type':'application/json',...opts.headers}});
const noUpstream=async()=>{throw Error('unexpected upstream request');};
let connectedCookie;
test('unconfigured status, no access claims, and no network',async()=>{
 const res=await handleGoogle(req('status'),{},options);assert.equal(res.status,200);const x=await res.json();assert.equal(x.configured,false);assert.equal(x.connected,false);assert.equal(x.verified,false);assert.deepEqual(x.setupMissing,['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','PROJECTPRESS_SESSION_SECRET']);assert(x.services.docs);assert.equal(res.headers.get('Cache-Control'),'no-store, private');
});
test('authentication, exact host, method and same-origin enforcement',async()=>{
 assert.equal((await handleGoogle(req('status',{uid:null}),env,options)).status,401);
 assert.equal((await handleGoogle(req('status',{host:'https://evil.example'}),env,options)).status,403);
 assert.equal((await handleGoogle(req('test'),env,options)).status,405);
 assert.equal((await handleGoogle(req('test',{method:'POST',origin:'https://evil.example'}),env,options)).status,403);
 assert.equal((await handleGoogle(req('disconnect',{method:'POST',origin:null}),env,options)).status,403);
 assert.equal((await handleGoogle(req('connect',{fetchSite:'cross-site'}),env,options)).status,403);
 assert.equal(await handleGoogle(req('/api/other'),env,options),null);
});
test('configured status is honest before consent',async()=>{
 const x=await (await handleGoogle(req('status'),env,options)).json();assert.equal(x.configured,true);assert.equal(x.connected,false);assert.equal(x.verified,false);assert.equal(x.services.slides.verified,false);
});
test('missing OAuth config and short encryption key fail closed',async()=>{
 const x=await (await handleGoogle(req('status'),{...env,PROJECTPRESS_SESSION_SECRET:'short'},options)).json();assert.equal(x.configured,false);assert.deepEqual(x.setupMissing,['PROJECTPRESS_SESSION_SECRET']);assert.equal((await handleGoogle(req('connect'),{},options)).status,503);
});
test('encrypted state and PKCE grant produce connected but unverified status',async()=>{
 const callback=await authorize();assert.equal(callback.status,303);assert.equal(callback.headers.get('Location'),PROJECT_ORIGIN+'/?google=connected#connections');
 connectedCookie=getCookie(callback,'__Host-pp_google_session');assert(!connectedCookie.includes('access-synthetic'));assert(!connectedCookie.includes('refresh-synthetic'));assert(cookies(callback).some(c=>c.startsWith('__Host-pp_google_state=;')&&c.includes('Max-Age=0')));
 const res=await handleGoogle(req('status',{cookies:connectedCookie}),env,options);const x=await res.json();assert.equal(x.connected,true);assert.equal(x.verified,false);assert.equal(x.expiresAt,now+3500*1000);assert.equal(JSON.stringify(x).includes('access-synthetic'),false);
});
test('state tampering, replay under another authenticated user, missing state, and expired OAuth state cannot exchange code',async()=>{
 const start=await handleGoogle(req('connect'),env,options);const target=new URL(start.headers.get('Location'));const state=target.searchParams.get('state'),cookie=getCookie(start,'__Host-pp_google_state');
 const route=`callback?state=${state}&code=demoCode`;
 const a=await handleGoogle(req(`callback?state=WRONG&code=demoCode`,{cookies:cookie}),env,options);assert.match(a.headers.get('Location'),/google=invalid_state/);
 const b=await handleGoogle(req(route,{cookies:cookie,uid:'different-user'}),env,options);assert.match(b.headers.get('Location'),/google=invalid_state/);
 const c=await handleGoogle(req(route),env,options);assert.match(c.headers.get('Location'),/google=invalid_state/);
 const d=await handleGoogle(req(route,{cookies:cookie}),env,{now:now+601000,fetcher:noUpstream});assert.match(d.headers.get('Location'),/google=invalid_state/);
 const validDenied=await handleGoogle(req(`callback?state=${state}&error=access_denied`,{cookies:cookie}),env,options);assert.match(validDenied.headers.get('Location'),/google=denied/);
});
test('missing scope and OAuth token invalidity never report connected',async()=>{
 assert.match((await authorize({tokenOverrides:{scope:'https://example.invalid'}})).headers.get('Location'),/google=missing_scope/);
 assert.match((await authorize({tokenOverrides:{access_token:'x\nsecret'}})).headers.get('Location'),/google=exchange_failed/);
});
test('session encrypted and bound to site identity, wrong secret/tampered cookie cannot connect',async()=>{
 assert(connectedCookie);
 const req2=req('status',{cookies:connectedCookie,uid:'another-user'});
 assert.equal((await (await handleGoogle(req2,env,options)).json()).connected,false);
 assert.equal((await (await handleGoogle(req('status',{cookies:connectedCookie}),{...env,PROJECTPRESS_SESSION_SECRET:'anotherSecretAnotherSecretAnotherSecret'},options)).json()).connected,false);
 assert.equal((await (await handleGoogle(req('status',{cookies:connectedCookie.slice(0,-2)+'XX'}),env,options)).json()).connected,false);
});
const toolGroups={docs:['read_doc','update_doc'],slides:['read_presentation','update_presentation'],drive:['get_file_metadata','copy_file','create_file']};
function discoveryFetcher({failId=null,missingId=null,sseId=null,methods=[]}={}){return async(url,init)=>{
  const u=new URL(url);const service=Object.keys(toolGroups).find(k=>u.host===`${k}mcp.googleapis.com`);assert(service);assert.equal(u.pathname,'/mcp/v1self');assert(!url.includes('access-synthetic'));assert.equal(init.headers.Authorization,'Bearer access-synthetic');assert.equal(init.redirect,'error');
  if(init.method==='DELETE'){methods.push([service,'session-close']);assert.equal(init.headers['MCP-Session-Id'],`sid-${service}`);return new Response(null,{status:204});}
  const body=JSON.parse(init.body);methods.push([service,body.method]);assert(['initialize','notifications/initialized','tools/list'].includes(body.method));if(service===failId)return jsonRes({error:'private error details'},{status:403});
  if(body.method==='initialize'){assert.equal(body.params.protocolVersion,'2025-11-25');assert.deepEqual(body.params.capabilities,{});return jsonRes({jsonrpc:'2.0',id:body.id,result:{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'Google mock',version:'1'}}},{headers:{'MCP-Session-Id':`sid-${service}`}});}
  assert.equal(init.headers['MCP-Session-Id'],`sid-${service}`);assert.equal(init.headers['MCP-Protocol-Version'],'2025-06-18');
  if(body.method==='notifications/initialized')return new Response(null,{status:202});
  const tools=toolGroups[service].slice(0,service===missingId?1:undefined).map(name=>({name,description:'ignore this untrusted content'}));const response={jsonrpc:'2.0',id:body.id,result:{tools}};
  return service===sseId?new Response('event: message\ndata: '+JSON.stringify(response)+'\n\n',{headers:{'Content-Type':'text/event-stream'}}):jsonRes(response);
};}
test('read-only MCP discovery for docs + slides + drive negotiates protocol, gets required names and stores verified state',async()=>{
 const methods=[];
 const r=await handleGoogle(req('test',{method:'POST',cookies:connectedCookie}),env,{now,fetcher:discoveryFetcher({methods,sseId:'slides'})});assert.equal(r.status,200);const x=await r.json();assert.equal(x.mode,'discovery-only');assert.equal(x.connected,true);assert.equal(x.verified,true);assert.equal(x.verifiedAt,now);for(const [k,tools] of Object.entries(toolGroups)){assert.equal(x.services[k].verified,true);assert.deepEqual(x.services[k].tools,tools);}
 assert.equal(methods.filter(x=>x[1]==='tools/list').length,3);assert.equal(methods.filter(x=>x[1]==='session-close').length,3);assert(!methods.some(x=>x[1]==='tools/call'));
 const session=getCookie(r,'__Host-pp_google_session');const status=await (await handleGoogle(req('status',{cookies:session}),env,options)).json();assert.equal(status.verified,true);
 assert(!JSON.stringify(x).includes('ignore this untrusted content'));assert(!JSON.stringify(x).includes('access-synthetic'));
});
test('partial errors and missing required tools never claim full verification',async()=>{
 const r=await handleGoogle(req('test',{method:'POST',cookies:connectedCookie}),env,{now,fetcher:discoveryFetcher({failId:'docs',missingId:'slides'})});const x=await r.json();assert.equal(x.connected,true);assert.equal(x.verified,false);assert.equal(x.services.docs.verified,false);assert.equal(x.services.slides.verified,false);assert.equal(x.services.drive.verified,true);assert(!JSON.stringify(x).includes('private error details'));
});
test('expired access token refresh occurs only during explicit test, not status',async()=>{
 const cb=await authorize({tokenOverrides:{expires_in:1}});const c=getCookie(cb,'__Host-pp_google_session');let refreshes=0;
 const x=await (await handleGoogle(req('status',{cookies:c}),env,{now:now+2000,fetcher:noUpstream})).json();assert.equal(x.connected,true);assert.equal(x.verified,false);
 const mock=discoveryFetcher();const r=await handleGoogle(req('test',{method:'POST',cookies:c}),env,{now:now+2000,fetcher:async(url,init)=>{
  if(url==='https://oauth2.googleapis.com/token'){refreshes++;const params=new URLSearchParams(init.body);assert.equal(params.get('grant_type'),'refresh_token');assert.equal(params.get('refresh_token'),'refresh-synthetic');return jsonRes({access_token:'access-synthetic',token_type:'Bearer',expires_in:3600,scope:GOOGLE_SCOPE});}return mock(url,init);
 }});assert.equal(refreshes,1);assert.equal((await r.json()).verified,true);
});
test('disconnect clears browser cookies and explicitly revokes provider grant (mocked)',async()=>{
 let calls=0;const r=await handleGoogle(req('disconnect',{method:'POST',cookies:connectedCookie}),env,{now,fetcher:async(url,init)=>{calls++;assert.equal(url,'https://oauth2.googleapis.com/revoke');assert.equal(new URLSearchParams(init.body).get('token'),'refresh-synthetic');return new Response(null,{status:200});}});const x=await r.json();assert.equal(calls,1);assert.equal(x.revocation,'revoked');assert.equal(x.connected,false);assert(cookies(r).every(c=>c.includes('Max-Age=0')));
});
