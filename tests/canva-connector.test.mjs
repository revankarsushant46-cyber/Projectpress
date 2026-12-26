import assert from 'node:assert/strict';
import {test} from 'node:test';
import {handleCanva} from '../worker/canva-connector.mjs';

const origin='https://projectpress.example';
const client='mock-canva-client';
const secret='mock-config-only';
const environment={CANVA_CLIENT_ID:client,CANVA_CLIENT_SECRET:secret,PROJECTPRESS_SESSION_SECRET:'0123456789abcdefghijklmnopqrstuvwxyz'};
const mockToken='mock-approved-owner-token';
const route=(path,{user='owner1',cookie='',method='GET',sameOrigin=true}={})=>{
  const headers=new Headers();
  if(user)headers.set('oai-authenticated-user-id',user);
  if(cookie)headers.set('cookie',cookie);
  if(sameOrigin){headers.set('referer',origin+'/#connections');headers.set('origin',origin);headers.set('sec-fetch-site','same-origin');}
  return new Request(origin+path,{method,headers});
};
const jar=res=>res.headers.getSetCookie().map(c=>c.split(';')[0]).filter(c=>!c.endsWith('=')).join('; ');
const parse=res=>res.json();
async function start(env=environment) {
  const begin=await handleCanva(route('/api/canva/connect'),env);
  assert.equal(begin.status,303);
  assert.ok(begin.headers.getSetCookie().every(c=>c.includes('HttpOnly')&&c.includes('Secure')&&c.includes('SameSite=Lax')));
  return {state:new URL(begin.headers.get('location')).searchParams.get('state'),cookie:jar(begin),begin};
}
async function authorize({token=mockToken,env=environment}={}) {
  const {state,cookie,begin}=await start(env);
  const auth=new URL(begin.headers.get('location'));
  const response=await handleCanva(route('/api/canva/callback?code=mockcode&state='+state,{cookie}),env,{fetcher:async(url,opts)=>{
    assert.equal(url,'https://api.canva.com/auth/v1/oauth/token');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers.Authorization,'Basic '+btoa(env.CANVA_CLIENT_ID+':'+env.CANVA_CLIENT_SECRET));
    assert.equal(opts.body.get('grant_type'),'authorization_code');
    assert.equal(opts.body.get('redirect_uri'),origin+'/api/canva/callback');
    const verifier=opts.body.get('code_verifier');
    const challenge=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))).toString('base64url');
    assert.equal(challenge,auth.searchParams.get('code_challenge'));
    return Response.json({access_token:token,refresh_token:'mock-never-retained',token_type:'Bearer',expires_in:3600});
  }});
  assert.equal(response.status,303);
  assert.equal(response.headers.get('location'),origin+'/?canva=authorized#connections');
  const authCookie=jar(response);
  assert.ok(!authCookie.includes(token));
  assert.ok(!authCookie.includes('mock-never-retained'));
  return authCookie;
}
function mockMcp({sse=false,deny=false}={}) {
  let step=0;
  return {calls:()=>step,fetcher:async(url,opts)=>{
    assert.equal(url,'https://api.canva.com/connect/v1/mcp');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers.Authorization,'Bearer '+mockToken);
    const body=JSON.parse(opts.body); step++;
    if(deny)return new Response(null,{status:401});
    if(step===1){
      assert.equal(body.method,'initialize');
      return Response.json({jsonrpc:'2.0',id:1,result:{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'mock'}}},{headers:{'Mcp-Session-Id':'mock-session'}});
    }
    assert.equal(opts.headers['Mcp-Session-Id'],'mock-session');
    assert.equal(opts.headers['MCP-Protocol-Version'],'2025-06-18');
    if(step===2){
      assert.equal(body.method,'notifications/initialized');
      return new Response(null,{status:202});
    }
    assert.equal(body.method,'tools/list');
    const result={jsonrpc:'2.0',id:body.id,result:{tools:[{name:'get-design'},{name:'search-designs'}]}};
    return sse?new Response('event: message\ndata: '+JSON.stringify(result)+'\n\n',{headers:{'content-type':'text/event-stream'}}):Response.json(result);
  }};
}
test('uncategorized routes omitted, authentication and setup required',async()=>{
  assert.equal(await handleCanva(new Request(origin+'/api/model/status'),{}),null);
  assert.equal((await handleCanva(route('/api/canva/status',{user:''}),{})).status,401);
  const status=await parse(await handleCanva(route('/api/canva/status'),{}));
  assert.equal(status.configured,false); assert.equal(status.connected,false);
  assert.equal(status.verified,false);assert.equal(status.setupMissing.length,3);
  assert.equal((await handleCanva(route('/api/canva/connect',{sameOrigin:false}),environment)).status,403);
});
test('OAuth uses explicit same-origin initiation, exact callback, resource, high entropy PKCE',async()=>{
  const {state,cookie,begin}=await start();
  assert.ok(state.length>=43);
  const auth=new URL(begin.headers.get('location'));
  assert.equal(auth.origin,'https://www.canva.com');
  assert.equal(auth.pathname,'/api/oauth/authorize');
  assert.equal(auth.searchParams.get('code_challenge_method'),'S256');
  assert.equal(auth.searchParams.get('resource'),'https://api.canva.com/connect/v1/mcp');
  assert.ok(!cookie.includes(state));
  let attempted=false;
  const bad=await handleCanva(route('/api/canva/callback?state=invalid&code=bad',{cookie}),environment,{fetcher:async()=>{attempted=true;throw Error('Unexpected');}});
  assert.equal(attempted,false);
  assert.match(bad.headers.get('location'),/authorization-failed/);
  const stolen=await handleCanva(route('/api/canva/callback?state='+state+'&code=bad',{cookie,user:'other'}),environment,{fetcher:async()=>{attempted=true;throw Error('Unexpected');}});
  assert.equal(attempted,false);assert.match(stolen.headers.get('location'),/authorization-failed/);
});
test('access token is encrypted, owner-bound, not verified before MCP discovery',async()=>{
  const cookie=await authorize();
  const status=await parse(await handleCanva(route('/api/canva/status',{cookie}),environment));
  assert.equal(status.configured,true);assert.equal(status.connected,true);assert.equal(status.verified,false);
  const stolen=await parse(await handleCanva(route('/api/canva/status',{cookie,user:'other'}),environment));
  assert.equal(stolen.connected,false);
  const tampered=await parse(await handleCanva(route('/api/canva/status',{cookie:cookie.slice(0,-15)+'abcdefghijklmn'}),environment));
  assert.equal(tampered.connected,false);
});
test('long token cookie chunking',async()=>{
  const cookie=await authorize({token:'x'.repeat(4096)});
  assert.ok(cookie.includes('__Secure-pp_canva_session_2='));
  const status=await parse(await handleCanva(route('/api/canva/status',{cookie}),environment));
  assert.equal(status.connected,true);
});
test('actual protocol handshake and read-only tool discovery with JSON and SSE responses',async()=>{
  for(const sse of [false,true]){
    const cookie=await authorize(), mock=mockMcp({sse});
    const response=await handleCanva(route('/api/canva/test',{cookie,method:'POST'}),environment,{fetcher:mock.fetcher});
    assert.equal(response.status,200);
    const result=await parse(response);
    assert.equal(result.verified,true);assert.equal(result.ok,true);
    assert.deepEqual(result.toolNames,['get-design','search-designs']);
    assert.equal(mock.calls(),3);
    const status=await parse(await handleCanva(route('/api/canva/status',{cookie:jar(response)}),environment));
    assert.equal(status.verified,true);assert.equal(status.toolCount,2);
  }
});
test('CSRF, expired provider session and disconnect',async()=>{
  const cookie=await authorize(), mock=mockMcp({deny:true});
  const csrf=await handleCanva(route('/api/canva/test',{cookie,method:'POST',sameOrigin:false}),environment,{fetcher:mock.fetcher});
  assert.equal(csrf.status,403);assert.equal(mock.calls(),0);
  const invalid=await handleCanva(route('/api/canva/test',{cookie,method:'POST'}),environment,{fetcher:mock.fetcher});
  assert.equal(invalid.status,401);assert.equal((await parse(invalid)).verified,false);
  const disconnected=await handleCanva(route('/api/canva/disconnect',{cookie,method:'POST'}),environment);
  assert.ok(disconnected.headers.getSetCookie().every(v=>v.includes('Max-Age=0')));
  const result=await parse(disconnected);
  assert.equal(result.connected,false);assert.equal(result.revokedAtProvider,false);
});
test('provider redirect/errors never expose tokens and cannot acquire status',async()=>{
  const cookie=await authorize();
  const failed=await handleCanva(route('/api/canva/test',{cookie,method:'POST'}),environment,{fetcher:async()=>Response.json({jsonrpc:'2.0',id:1,error:{code:-32600,message:'secret '+mockToken}})});
  assert.equal(failed.status,502);
  const text=await failed.text();
  assert.ok(!text.includes(mockToken));assert.equal(JSON.parse(text).verified,false);
  const wrongOrigin=await handleCanva(new Request('https://evil.test/api/canva/status',{headers:{'oai-authenticated-user-id':'owner'}}),environment);
  assert.equal(wrongOrigin.status,403);
});

test('legacy handshake rejection permits a read-only modern MCP tool list',async()=>{
  const cookie=await authorize(); let calls=0;
  const r=await handleCanva(route('/api/canva/test',{cookie,method:'POST'}),environment,{fetcher:async(url,opts)=>{
    calls++; const body=JSON.parse(opts.body);
    assert.equal(url,'https://api.canva.com/connect/v1/mcp');
    assert.equal(opts.headers.Authorization,'Bearer '+mockToken);
    if(calls===1){assert.equal(body.method,'initialize');return new Response(null,{status:500});}
    assert.equal(body.method,'tools/list');
    assert.equal(opts.headers['Mcp-Method'],'tools/list');
    assert.equal(opts.headers['MCP-Protocol-Version'],'2026-07-28');
    assert.equal(opts.headers['Mcp-Session-Id'],undefined);
    assert.equal(body.params._meta['io.modelcontextprotocol/protocolVersion'],'2026-07-28');
    assert.deepEqual(body.params._meta['io.modelcontextprotocol/clientCapabilities'],{});
    return Response.json({jsonrpc:'2.0',id:body.id,result:{tools:[{name:'search-designs'}]}});
  }});
  assert.equal(r.status,200);assert.equal(calls,2);
  const result=await r.json();assert.equal(result.protocolVersion,'2026-07-28');assert.equal(result.verified,true);
});

test('both transport failures report safe stage and HTTP codes without raw body',async()=>{
  const cookie=await authorize(); let calls=0;
  const r=await handleCanva(route('/api/canva/test',{cookie,method:'POST'}),environment,{fetcher:async()=>{
    return new Response('DO NOT EXPOSE '+mockToken,{status:++calls===1?500:400});
  }});
  const s=await r.text();
  assert.equal(r.status,502);assert.equal(calls,2);assert.match(s,/handshake · HTTP 500; modern tool list · HTTP 400/);
  assert.ok(!s.includes(mockToken));assert.ok(!s.includes('DO NOT EXPOSE'));
  const status=await parse(await handleCanva(route('/api/canva/status',{cookie:jar(r)}),environment));
  assert.equal(status.connected,true);assert.equal(status.verified,false);
});

test('rate limits and auth failures are never retried with alternate protocols',async()=>{
  const cookie=await authorize(); let calls=0;
  const r=await handleCanva(route('/api/canva/test',{cookie,method:'POST'}),environment,{fetcher:async()=>{calls++;return new Response('rate limit',{status:429});}});
  assert.equal(calls,1);assert.equal(r.status,502);assert.match((await r.json()).error,/HTTP 429/);
});
