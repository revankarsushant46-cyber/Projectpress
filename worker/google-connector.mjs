/* ProjectPress: Google Workspace OAuth + read-only MCP capability discovery.
 * Official setup: https://developers.google.com/workspace/docs/api/guides/configure-mcp-server
 * Toolsets: https://developers.google.com/workspace/guides/mcp-server-tools
 * OAuth: https://developers.google.com/identity/protocols/oauth2/web-server
 * MCP transport: https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
 * Only discovery is implemented; this module NEVER calls tools/call.
 */
export const PROJECT_ORIGIN = 'https://projectpress.example';
export const GOOGLE_CALLBACK = `${PROJECT_ORIGIN}/api/google/callback`;
export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SECURE_KEYS = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'PROJECTPRESS_SESSION_SECRET'];
const OAUTH_STATE_COOKIE = '__Host-pp_google_state';
const SESSION_COOKIE = '__Host-pp_google_session';
const OAUTH_TTL = 600_000;
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;
const VERIFY_TTL = 24 * 60 * 60 * 1000;
const OAUTH_BASE = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_EP = 'https://oauth2.googleapis.com/token';
const REVOKE_EP = 'https://oauth2.googleapis.com/revoke';
const PROTOCOLS = new Set(['2025-11-25','2025-06-18','2025-03-26']);
const SERVICES = {
  docs: {name:'Google Docs', endpoint:'https://docsmcp.googleapis.com/mcp/v1self', required:['read_doc','update_doc']},
  slides: {name:'Google Slides', endpoint:'https://slidesmcp.googleapis.com/mcp/v1self', required:['read_presentation','update_presentation']},
  drive: {name:'Google Drive', endpoint:'https://drivemcp.googleapis.com/mcp/v1self', required:['get_file_metadata','copy_file','create_file']}
};
const enc = new TextEncoder(), dec = new TextDecoder();
function setupMissing(env) {
  return SECURE_KEYS.filter(key => {
    const v = env?.[key];
    return typeof v !== 'string' || v.trim() !== v || !v || v.length > 4096 || /[\r\n\0]/.test(v) || (key === 'PROJECTPRESS_SESSION_SECRET' && v.length < 32);
  });
}
function b64u(bytes) {
  return btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
}
function unb64u(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('bad cookie');
  return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-value.length%4)%4)), c=>c.charCodeAt(0));
}
function random() { return b64u(crypto.getRandomValues(new Uint8Array(32))); }
async function key(env) {
  // Strong random per-site deployment secret (minimum 32 characters); key never leaves Worker.
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(`ProjectPress.Google.session.v1\0${env.PROJECTPRESS_SESSION_SECRET}`)), {name:'AES-GCM'}, false, ['encrypt','decrypt']);
}
const aad = (name, uid) => enc.encode(`${PROJECT_ORIGIN}\0${name}\0${uid}`);
async function seal(name, uid, data, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(name,uid)}, await key(env), enc.encode(JSON.stringify(data))));
  const sealed = `${b64u(iv)}.${b64u(ciphertext)}`;
  if (sealed.length > 3600) throw new Error('session too long');
  return sealed;
}
async function unseal(name, uid, value, env) {
  if (!value || value.length>3600 || setupMissing(env).length) return null;
  try {
    const [nonce,cipher,extra]=value.split('.');
    if (extra !== undefined || !nonce || !cipher) return null;
    const iv = unb64u(nonce); if(iv.length!==12) return null;
    const data = await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad(name,uid)},await key(env),unb64u(cipher));
    const result=JSON.parse(dec.decode(data));
    return result && typeof result==='object' && !Array.isArray(result) ? result : null;
  } catch { return null; }
}
function readCookie(request, name) {
  const vals=(request.headers.get('cookie')||'').split(';').flatMap(v=>{
    const i=v.indexOf('=');return i>=0&&v.slice(0,i).trim()===name?[v.slice(i+1).trim()]:[];
  });
  return vals.length===1?vals[0]:null;
}
function cookie(name,value,maxAge) { return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0,Math.floor(maxAge))}`; }
function clearCookie(name) {return cookie(name,'',0);}
function headers() {return new Headers({'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});}
function json(body,status=200,cookies=[]) {
  const h=headers();h.set('Content-Type','application/json; charset=utf-8'); for(const c of cookies) h.append('Set-Cookie',c);
  return new Response(JSON.stringify(body), {status,headers:h});
}
function redirect(url,cookies=[]) {
  const h=headers();h.set('Location',url);for(const c of cookies) h.append('Set-Cookie',c);return new Response(null,{status:303,headers:h});
}
const home=(status,cookies=[])=>redirect(`${PROJECT_ORIGIN}/?google=${status}#connections`,cookies);
const authUser=request=>{const value=request.headers.get('oai-authenticated-user-id');return typeof value==='string'&&value.length>0&&value.length<300&&value.trim()===value?value:null;};
const safeToken=value=>typeof value==='string'&&value.length>0&&value.length<=2400&&/^[\x21-\x7e]+$/.test(value);
const includesScope=value=>typeof value==='string'&&value.split(/\s+/).includes(GOOGLE_SCOPE);
const validSession=(obj,now)=>obj?.kind==='google-session'&&Number.isFinite(obj?.until)&&obj.until>now&&obj.until<=now+SESSION_TTL&&Number.isFinite(obj.expires)&&includesScope(obj.scope)&&safeToken(obj.access)&&(!obj.refresh||safeToken(obj.refresh));
async function session(request,uid,env,now) {
  const s=await unseal(SESSION_COOKIE,uid,readCookie(request,SESSION_COOKIE),env);return validSession(s,now)?s:null;
}
function displayStatus(env,s,now,detail) {
  const missing=setupMissing(env),configured=!missing.length;
  const connected=Boolean(configured && s && (s.expires>now || s.refresh));
  const verifiedAt=Number.isFinite(s?.verifiedAt)&&s.verifiedAt<=now&&s.verifiedAt>now-VERIFY_TTL?s.verifiedAt:null;
  const services=Object.fromEntries(Object.entries(SERVICES).map(([id,service])=>{
    const result=connected&&verifiedAt?s?.services?.[id]:null;
    const available=Array.isArray(result?.tools)?service.required.filter(n=>result.tools.includes(n)):[];
    return [id,{name:service.name,verified:connected&&Boolean(result?.verified)&&available.length===service.required.length,tools:available,detail:typeof result?.detail==='string'?result.detail:connected?'Discovery not verified yet.':'Google authorization required.'}];
  }));
  const verified=connected&&Object.values(services).every(v=>v.verified);
  return {configured,connected,verified,verifiedAt:connected?verifiedAt:null,expiresAt:connected?s.expires:null,setupMissing:missing,services,mode:'discovery-only',details:detail||(!configured?'Add the Google OAuth client settings and a strong random session secret in Site secrets.':!connected?'Connect your Google account to authorize only files created or opened with ProjectPress.':verified?'MCP capability discovery verified. No document or slide has been opened or changed.':'Google consent recorded; run a connection test to verify MCP capabilities.')};
}
function sameOriginPost(request) {return request.headers.get('Origin')===PROJECT_ORIGIN && request.headers.get('Sec-Fetch-Site')!=='cross-site';}
async function boundedText(response,limit=512_000) {
  if (!response.body) return '';
  const reader=response.body.getReader();let size=0,text='';const decoder=new TextDecoder();
  try {while(true){const {value,done}=await reader.read();if(done)break;size+=value?.byteLength??0;if(size>limit)throw new Error('response too large');text+=decoder.decode(value,{stream:true});}text+=decoder.decode();return text;}
  finally {try{await reader.cancel();}catch{}}
}
async function boundedJSON(response,limit=512_000){return JSON.parse(await boundedText(response,limit));}
const outbound = (fetcher,url,options={}) => fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(12_000)});
async function tokenExchange(fetcher,env,params) {
  const res=await outbound(fetcher,TOKEN_EP,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body:new URLSearchParams({...params,client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET}).toString()});
  if(!res.ok) return {ok:false,http:res.status};
  const data=await boundedJSON(res,30_000);
  if(!safeToken(data.access_token)||String(data.token_type||'').toLowerCase()!=='bearer'||!Number.isFinite(Number(data.expires_in))||Number(data.expires_in)<=0||Number(data.expires_in)>86400) return {ok:false,http:502};
  return {ok:true,access:data.access_token,refresh:safeToken(data.refresh_token)?data.refresh_token:null,seconds:Number(data.expires_in),scope:data.scope};
}
async function parseRpc(res,id) {
  const contentType=(res.headers.get('Content-Type')||'').toLowerCase();
  if (contentType.includes('application/json')) {
    const val=await boundedJSON(res);
    if(val?.jsonrpc==='2.0'&&val.id===id&&val.result!==undefined&&!val.error)return val.result;
    throw new Error('invalid JSON-RPC response');
  }
  if (!contentType.includes('text/event-stream')||!res.body) throw new Error('unsupported MCP response');
  // Stream until matching JSON-RPC result; no indefinite read or arbitrary server request execution.
  const reader=res.body.getReader();let buffer='',data=[],bytes=0;const d=new TextDecoder();
  const flush=()=>{if(!data.length)return null;const content=data.join('\n');data=[];if(!content.trim())return null;let m;try{m=JSON.parse(content);}catch{return null;}if(m?.jsonrpc!=='2.0'||m.id!==id)return null;if(m.error||m.result===undefined)throw new Error('MCP error');return {value:m.result};};
  try {while(true){const {value,done}=await reader.read();if(done){buffer+=d.decode();if(buffer.startsWith('data:'))data.push(buffer.slice(5).trimStart());const last=flush();if(last)return last.value;break;}bytes+=value?.byteLength??0;if(bytes>512_000)throw new Error('MCP stream too large');buffer+=d.decode(value,{stream:true});let i;while((i=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,i).replace(/\r$/,'');buffer=buffer.slice(i+1);if(line===''){const match=flush();if(match)return match.value;}else if(line.startsWith('data:'))data.push(line.slice(5).replace(/^ /,''));}}
    throw new Error('no MCP result');
  } finally {try{await reader.cancel();}catch{}}
}
function rpcRequest(id,method,params){return {jsonrpc:'2.0',...(id!==null?{id}:{}),method,...(params?{params}:{})};}
async function discover(service,access,fetcher) {
  let sid=null,version=null;
  const h=(includeContent=true)=>({...includeContent?{'Content-Type':'application/json'}:{},Authorization:`Bearer ${access}`,Accept:'application/json, text/event-stream',...(sid?{'MCP-Session-Id':sid}:{}),...(version?{'MCP-Protocol-Version':version}:{})});
  async function send(body){const res=await outbound(fetcher,service.endpoint,{method:'POST',headers:h(),body:JSON.stringify(body)});if(!res.ok){const e=new Error('provider rejected request');e.status=res.status;throw e;}return res;}
  let success=false;
  try {
    const init=await send(rpcRequest(1,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'projectpress',version:'1.0.0'}}));
    const advertised=init.headers.get('MCP-Session-Id');if(advertised){if(advertised.length>1000||!/^[\x21-\x7e]+$/.test(advertised))throw new Error('invalid MCP session');sid=advertised;}
    const result=await parseRpc(init,1);if(!PROTOCOLS.has(result?.protocolVersion)||!result?.capabilities?.tools)throw new Error('unsupported MCP lifecycle');
    version=result.protocolVersion;
    const notified=await send(rpcRequest(null,'notifications/initialized'));if(notified.status!==202 && notified.status!==204) { // allow harmless empty 200 from compatible provider
      const body=await boundedText(notified,2000);if(body.trim())throw new Error('unexpected MCP initialization notification result');
    }
    let cursor, found=new Set();
    for(let n=0;n<5;n++){
      const res=await send(rpcRequest(2+n,'tools/list',cursor?{cursor}:{}));const listed=await parseRpc(res,2+n);
      if(!Array.isArray(listed?.tools)||listed.tools.length>1000)throw new Error('invalid MCP tool list');
      for(const t of listed.tools)if(service.required.includes(t?.name))found.add(t.name);
      if(service.required.every(n=>found.has(n))){success=true;return {verified:true,tools:[...found],detail:'Required tools found (capability discovery only).'};}
      cursor=listed.nextCursor;if(typeof cursor!=='string'||!cursor||cursor.length>2000)break;
    }
    return {verified:false,tools:[...found],detail:'Connection responded, but not all required tools were advertised.'};
  } catch(e) {return {verified:false,tools:[],detail:e?.status===401?'Google access expired or was denied. Reconnect.':e?.status===403?'Check that Google MCP services and the AI-agent OAuth client are enabled.':'MCP capability discovery could not be verified.'};}
  finally {
    if(sid&&version)try{await outbound(fetcher,service.endpoint,{method:'DELETE',headers:h(false)});}catch{} // close protocol session only; never a document mutation
  }
}
async function makeSessionCookie(uid,s,env,now) {return cookie(SESSION_COOKIE,await seal(SESSION_COOKIE,uid,s,env),(s.until-now)/1000);}
/** Handle only /api/google/* on the exact deployed origin. Returns null for unrelated routes. */
export async function handleGoogle(request,env,{fetcher=fetch,now=Date.now()}={}) {
  const url=new URL(request.url);if(!url.pathname.startsWith('/api/google/'))return null;
  if(url.origin!==PROJECT_ORIGIN)return json({error:'Untrusted host.'},403);
  const uid=authUser(request);if(!uid)return json({error:'Sign in to ProjectPress first.'},401);
  const route=url.pathname.slice('/api/google/'.length);
  const method=request.method.toUpperCase();
  const allowed={status:'GET',connect:'GET',callback:'GET',test:'POST',disconnect:'POST'};
  if(!Object.hasOwn(allowed,route))return json({error:'Unknown Google integration route.'},404);
  if(method!==allowed[route])return json({error:'Method not allowed.'},405);
  if(method==='POST'&&!sameOriginPost(request))return json({error:'Use the ProjectPress page to perform this action.'},403);
  const missing=setupMissing(env);
  let s=await session(request,uid,env,now);
  try {
    if(route==='status')return json(displayStatus(env,s,now));
    if(route==='disconnect'){
      let revocation='not_connected';
      if(s){try{const r=await outbound(fetcher,REVOKE_EP,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:s.refresh||s.access}).toString()});revocation=r.ok?'revoked':'not_confirmed';}catch{revocation='not_confirmed';}}
      return json({...displayStatus(env,null,now,revocation==='not_confirmed'?'Disconnected from this ProjectPress browser; Google revocation was not confirmed. Review access in your Google account.':'Google disconnected.'),revocation},200,[clearCookie(SESSION_COOKIE),clearCookie(OAUTH_STATE_COOKIE)]);
    }
    if(missing.length){return route==='callback'?home('not_configured',[clearCookie(OAUTH_STATE_COOKIE)]):json(displayStatus(env,null,now),503);}
    if(route==='connect'){
      if(request.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'Open Connect from ProjectPress.'},403);
      const state=random(),verifier=random(),challenge=b64u(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(verifier))));
      const saved=await seal(OAUTH_STATE_COOKIE,uid,{kind:'google-state',state,verifier,until:now+OAUTH_TTL},env);
      const target=new URL(OAUTH_BASE);for(const [k,v] of Object.entries({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:GOOGLE_CALLBACK,response_type:'code',scope:GOOGLE_SCOPE,state,code_challenge:challenge,code_challenge_method:'S256',access_type:'offline',prompt:'consent'}))target.searchParams.set(k,v);
      return redirect(target.toString(),[cookie(OAUTH_STATE_COOKIE,saved,OAUTH_TTL/1000)]);
    }
    if(route==='callback'){
      const expired=[clearCookie(OAUTH_STATE_COOKIE)];
      const state=await unseal(OAUTH_STATE_COOKIE,uid,readCookie(request,OAUTH_STATE_COOKIE),env);
      if(!state||state.kind!=='google-state'||!Number.isFinite(state.until)||state.until<=now||state.until>now+OAUTH_TTL||!state.state||url.searchParams.get('state')!==state.state||!state.verifier) return home('invalid_state',expired);
      if(url.searchParams.has('error'))return home('denied',expired);
      const code=url.searchParams.get('code');if(!code||code.length>4096||/[\r\n\0]/.test(code))return home('exchange_failed',expired);
      let token;try{token=await tokenExchange(fetcher,env,{grant_type:'authorization_code',code,redirect_uri:GOOGLE_CALLBACK,code_verifier:state.verifier});}catch{return home('exchange_failed',expired);}
      if(!token.ok)return home('exchange_failed',expired);
      if(!includesScope(token.scope))return home('missing_scope',expired);
      s={kind:'google-session',access:token.access,refresh:token.refresh,scope:token.scope,expires:now+token.seconds*1000,until:now+SESSION_TTL,verifiedAt:null,services:{}};
      try{return home('connected',[...expired,await makeSessionCookie(uid,s,env,now)]);}catch{return home('exchange_failed',expired);}
    }
    if(route==='test'){
      if(!s||(!s.refresh&&s.expires<=now+5000))return json(displayStatus(env,null,now,'Connect Google before testing.'),409,[clearCookie(SESSION_COOKIE)]);
      if(s.expires<=now+5000){
        let token;try{token=await tokenExchange(fetcher,env,{grant_type:'refresh_token',refresh_token:s.refresh});}catch{return json(displayStatus(env,s,now,'Google token refresh unavailable. Retry manually.'),503);}
        if(!token.ok){if(token.http===400||token.http===401||token.http===403)return json(displayStatus(env,null,now,'Google authorization expired. Reconnect.'),401,[clearCookie(SESSION_COOKIE)]);return json(displayStatus(env,s,now,'Google token refresh unavailable. Retry manually.'),503);}
        if(token.scope&&!includesScope(token.scope))return json(displayStatus(env,null,now,'The required Google permission is no longer granted.'),401,[clearCookie(SESSION_COOKIE)]);
        s={...s,access:token.access,refresh:token.refresh||s.refresh,scope:token.scope||s.scope,expires:now+token.seconds*1000};
      }
      const results=await Promise.all(Object.entries(SERVICES).map(async([id,service])=>[id,await discover(service,s.access,fetcher)]));
      s={...s,verifiedAt:now,services:Object.fromEntries(results)};
      const state=displayStatus(env,s,now);
      return json(state,200,[await makeSessionCookie(uid,s,env,now)]);
    }
  }catch{return route==='callback'?home('exchange_failed',[clearCookie(OAUTH_STATE_COOKIE)]):json({error:'Google integration unavailable. No document operation was attempted.'},503);}
  return json({error:'Unknown route.'},404);
}
