// ProjectPress Canva MCP: OAuth authorization code + PKCE, user-scoped access.
// Official Canva developer quickstart: https://www.canva.dev/docs/apps/quickstart/?app-surface=Canva+for+AI+assistants
// Authorization metadata: https://www.canva.com/.well-known/oauth-authorization-server
// This is the MCP OAuth endpoint, NOT the REST API's different token endpoint.
const CANVA_ORIGIN = 'https://projectpress.example';
const CANVA_MCP = 'https://api.canva.com/connect/v1/mcp';
const CANVA_AUTHORIZE = 'https://www.canva.com/api/oauth/authorize';
const CANVA_TOKEN = 'https://api.canva.com/auth/v1/oauth/token';
const CANVA_CALLBACK = CANVA_ORIGIN + '/api/canva/callback';
const CANVA_RETURN = CANVA_ORIGIN + '/#connections';
const CANVA_STATE = '__Secure-pp_canva_state';
const CANVA_SESSION = '__Secure-pp_canva_session_';
const CANVA_MAX_CHUNKS = 3;
const CANVA_CHUNK = 2500;
const CANVA_TIMEOUT = 12000;
const CANVA_MAX_BODY = 2 * 1024 * 1024;
const CANVA_PROTOCOL = '2025-11-25';
const CANVA_MODERN_PROTOCOL = '2026-07-28';
const CANVA_SUPPORTED_PROTOCOLS = new Set(['2025-11-25','2025-06-18','2025-03-26','2024-11-05']);

function canvaHeaders(extra = {}) {
  return new Headers({'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',...extra});
}
function canvaJson(body, status=200, cookies=[]) {
  const h = canvaHeaders({'Content-Type':'application/json; charset=utf-8'});
  cookies.forEach(v=>h.append('Set-Cookie',v));
  return new Response(JSON.stringify(body),{status,headers:h});
}
function canvaRedirect(target, cookies=[]) {
  const h = canvaHeaders({Location:target});
  cookies.forEach(v=>h.append('Set-Cookie',v));
  return new Response(null,{status:303,headers:h});
}
function canvaCookie(key,value,maxAge,path='/api/canva') {
  return key+'='+value+'; Path='+path+'; Max-Age='+Math.max(0,Math.floor(maxAge))+'; Secure; HttpOnly; SameSite=Lax';
}
function canvaClearSession() {
  return Array.from({length:CANVA_MAX_CHUNKS},(_,i)=>canvaCookie(CANVA_SESSION+i,'',0));
}
function canvaCookies(request) {
  const kv=Object.create(null);
  for (const part of (request.headers.get('cookie')||'').split(';')) {
    const i=part.indexOf('=');
    if (i<=0) continue;
    const name=part.slice(0,i).trim();
    if (name in kv) {kv[name]='';continue;}
    kv[name]=part.slice(i+1).trim();
  }
  return kv;
}
function canvaBase64(bytes) {
  let s='';for(let i=0;i<bytes.length;i++)s+=String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function canvaUnbase64(s) {
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]+$/.test(s)||s.length>CANVA_CHUNK*CANVA_MAX_CHUNKS) throw new Error('Bad encrypted cookie');
  const b=atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4));
  return Uint8Array.from(b,c=>c.charCodeAt(0));
}
const canvaEncoder = new TextEncoder();
const canvaDecoder = new TextDecoder('utf-8',{fatal:true});
function canvaRnd(n) {return canvaBase64(crypto.getRandomValues(new Uint8Array(n)));}
function canvaUser(req) {
  const user=req.headers.get('oai-authenticated-user-id');
  return typeof user==='string'&&user.length>0&&user.length<=256?user:null;
}
function canvaConfig(env) {
  const required=['CANVA_CLIENT_ID','CANVA_CLIENT_SECRET','PROJECTPRESS_SESSION_SECRET'];
  const missing=required.filter(k=>typeof env[k]!=='string'||!env[k].trim());
  if (!missing.includes('PROJECTPRESS_SESSION_SECRET') && env.PROJECTPRESS_SESSION_SECRET.length<32) missing.push('PROJECTPRESS_SESSION_SECRET (32+ random characters)');
  return {configured:missing.length===0,setupMissing:missing};
}
async function canvaKey(env) {
  const bytes=await crypto.subtle.digest('SHA-256',canvaEncoder.encode('ProjectPress Canva OAuth v1:'+env.PROJECTPRESS_SESSION_SECRET));
  return crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,['encrypt','decrypt']);
}
function canvaAad(env,user,purpose) {
  return canvaEncoder.encode(JSON.stringify([CANVA_ORIGIN,env.CANVA_CLIENT_ID,user,purpose]));
}
async function canvaSeal(env,user,purpose,obj) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const ct=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:canvaAad(env,user,purpose)},await canvaKey(env),canvaEncoder.encode(JSON.stringify(obj))));
  const packed=new Uint8Array(iv.length+ct.length);packed.set(iv);packed.set(ct,iv.length);
  return canvaBase64(packed);
}
async function canvaOpen(env,user,purpose,encrypted) {
  try {
    const bytes=canvaUnbase64(encrypted);
    if(bytes.length<29)return null;
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:canvaAad(env,user,purpose)},await canvaKey(env),bytes.slice(12));
    const obj=JSON.parse(canvaDecoder.decode(plain));
    if(!obj||!Number.isSafeInteger(obj.expiresAt)||obj.expiresAt<=Date.now())return null;
    return obj;
  }catch{return null;}
}
async function canvaSession(req,env,user,prefix=CANVA_SESSION,purpose='session') {
  const c=canvaCookies(req);
  let encrypted='';
  for(let i=0;i<CANVA_MAX_CHUNKS;i++) {
    const chunk=c[prefix+i];
    if(!chunk){if(i===0||Array.from({length:CANVA_MAX_CHUNKS-i-1},(_,j)=>c[prefix+i+j+1]).some(Boolean))return null;break;}
    if(chunk.length>CANVA_CHUNK)return null;
    encrypted+=chunk;
  }
  const session=await canvaOpen(env,user,purpose,encrypted);
  if(!session||typeof session.accessToken!=='string'||!session.accessToken||session.accessToken.length>4096)return null;
  return session;
}
async function canvaSessionCookies(env,user,session,prefix=CANVA_SESSION,purpose='session',path='/api/canva') {
  const value=await canvaSeal(env,user,purpose,session);
  if(value.length>CANVA_CHUNK*CANVA_MAX_CHUNKS)throw new Error('Session too large');
  const ttl=(session.expiresAt-Date.now())/1000;
  return Array.from({length:CANVA_MAX_CHUNKS},(_,i)=>{const part=value.slice(i*CANVA_CHUNK,(i+1)*CANVA_CHUNK);return canvaCookie(prefix+i,part,part?ttl:0,path);});
}
function canvaSameOriginPost(req) {
  return req.headers.get('origin')===CANVA_ORIGIN && !['cross-site','same-site'].includes(req.headers.get('sec-fetch-site'));
}
function canvaConnectInitiated(req) {
  if(req.headers.get('sec-fetch-site')==='cross-site'||req.headers.get('sec-fetch-site')==='same-site')return false;
  try {return new URL(req.headers.get('referer')).origin===CANVA_ORIGIN;}catch{return req.headers.get('sec-fetch-site')==='same-origin';}
}
function canvaBasic(env) {
  return 'Basic '+btoa(env.CANVA_CLIENT_ID+':'+env.CANVA_CLIENT_SECRET);
}
async function canvaLimitedText(response, limit=CANVA_MAX_BODY) {
  if(!response.body)return '';
  const reader=response.body.getReader(), decoder=new TextDecoder();
  let s='',size=0;
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>limit)throw new Error('Response too large');
      s+=decoder.decode(value,{stream:true});
    }
    return s+decoder.decode();
  }finally{reader.cancel().catch(()=>{});}
}
async function canvaProviderJson(fetcher,url,options,timeout=CANVA_TIMEOUT) {
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),timeout);
  try{
    const res=await fetcher(url,{...options,redirect:'error',signal:controller.signal});
    if(!res.ok)throw Object.assign(new Error('Canva provider HTTP '+res.status),{status:res.status});
    return JSON.parse(await canvaLimitedText(res,32*1024));
  }finally{clearTimeout(timer);}
}
function canvaRpcMatch(json,id) {
  if(!json||json.jsonrpc!=='2.0'||json.id!==id)return null;
  if(json.error||!Object.prototype.hasOwnProperty.call(json,'result')){const err=new Error('Canva MCP returned an error.');if(Number.isInteger(json.error?.code))err.rpcCode=json.error.code;throw err;}
  return json.result;
}
async function canvaReadRpc(res,id) {
  if((res.headers.get('content-type')||'').includes('text/event-stream')){
    if(!res.body)throw new Error('No event stream');
    const reader=res.body.getReader(),decoder=new TextDecoder();
    let size=0,buffer='';
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done){buffer+=decoder.decode();break;}
        size+=value.byteLength;if(size>CANVA_MAX_BODY)throw new Error('MCP stream exceeds limit');
        buffer+=decoder.decode(value,{stream:true});buffer=buffer.replace(/\r\n/g,'\n');
        let end;while((end=buffer.indexOf('\n\n'))>=0){
          const event=buffer.slice(0,end);buffer=buffer.slice(end+2);
          const d=event.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).replace(/^ /,'')).join('\n');
          if(!d)continue;
          let parsed;try{parsed=JSON.parse(d);}catch{continue;}
          const match=canvaRpcMatch(parsed,id);
          if(match!==null)return match;
        }
      }
      throw new Error('No matching MCP event');
    }finally{reader.cancel().catch(()=>{});}
  }
  const json=JSON.parse(await canvaLimitedText(res));
  const match=canvaRpcMatch(json,id);
  if(match===null)throw new Error('Unexpected MCP result');
  return match;
}
async function canvaRpc(fetcher,token,sessionId,protocol,payload) {
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),CANVA_TIMEOUT);
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
  if(sessionId)headers['Mcp-Session-Id']=sessionId;
  if(protocol)headers['MCP-Protocol-Version']=protocol;
  if(protocol===CANVA_MODERN_PROTOCOL)headers['Mcp-Method']=payload.method;
  try{
    const response=await fetcher(CANVA_MCP,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',...payload}),signal:controller.signal,redirect:'error'});
    if(!response.ok){const err=new Error('Canva MCP HTTP '+response.status);err.status=response.status;throw err;}
    if(payload.id===undefined){response.body?.cancel().catch(()=>{});return null;}
    const receivedId=response.headers.get('Mcp-Session-Id');
    if(receivedId && (!/^[\x21-\x7e]{1,256}$/.test(receivedId) || (sessionId && receivedId!==sessionId)))throw new Error('Unexpected MCP session');
    return {result:await canvaReadRpc(response,payload.id),sessionId:receivedId||sessionId||null};
  }catch(err){err.stage=payload.method;throw err;}finally{clearTimeout(timer);}
}
async function canvaList(fetcher,token,sessionId,protocol,modern=false){
  const names=[];let cursor=null;
  for(let page=0;page<3;page++){
    const params=cursor?{cursor}:{};
    if(modern)params._meta={'io.modelcontextprotocol/protocolVersion':protocol,'io.modelcontextprotocol/clientInfo':{name:'ProjectPress',version:'0.1.1'},'io.modelcontextprotocol/clientCapabilities':{}};
    const reply=await canvaRpc(fetcher,token,sessionId,protocol,{id:2+page,method:'tools/list',params});
    if(!Array.isArray(reply.result?.tools))throw Object.assign(new Error('Invalid Canva MCP tool list'),{stage:'tools/list'});
    for(const tool of reply.result.tools){
      if(typeof tool?.name==='string'&&/^[A-Za-z0-9_.:-]{1,100}$/.test(tool.name))names.push(tool.name);
    }
    cursor=reply.result.nextCursor;
    if(!cursor)break;
    if(typeof cursor!=='string'||cursor.length>1024)throw Object.assign(new Error('Invalid MCP pagination'),{stage:'tools/list'});
  }
  if(!names.length)throw Object.assign(new Error('No Canva tools discovered'),{stage:'tools/list'});
  return {toolNames:[...new Set(names)].slice(0,80),toolCount:new Set(names).size,morePages:!!cursor,protocolVersion:protocol};
}
function canvaDiagnostic(err){
  // Narrow, non-sensitive diagnostics only; never expose provider bodies, URLs, tokens or user data.
  const stages={'initialize':'handshake','notifications/initialized':'session start','tools/list':'tool list'};
  const parts=[stages[err?.stage]||'connection'];
  if(Number.isInteger(err?.status)&&err.status>=400&&err.status<=599)parts.push('HTTP '+err.status);
  else if(Number.isInteger(err?.rpcCode)&&err.rpcCode>=-32768&&err.rpcCode<=-1)parts.push('RPC '+err.rpcCode);
  else if(err?.name==='AbortError')parts.push('timeout');
  else if(err?.name==='TypeError')parts.push('network/response error');
  else parts.push('unexpected response');
  return parts.join(' · ');
}
async function canvaDiscover(fetcher,token){
  try{
    const init=await canvaRpc(fetcher,token,null,null,{id:1,method:'initialize',params:{protocolVersion:CANVA_PROTOCOL,capabilities:{},clientInfo:{name:'ProjectPress',version:'0.1.1'}}});
    const protocol=init.result?.protocolVersion;
    if(!CANVA_SUPPORTED_PROTOCOLS.has(protocol)||!init.result?.capabilities?.tools)throw Object.assign(new Error('Canva did not advertise compatible MCP tools'),{stage:'initialize',compatibility:true});
    await canvaRpc(fetcher,token,init.sessionId,protocol,{method:'notifications/initialized'});
    return await canvaList(fetcher,token,init.sessionId,protocol);
  }catch(legacy){
    // The 2026-07-28 protocol removed initialize and sessions. Try only the
    // read-only stateless tool list when an older handshake is rejected.
    // Do not retry auth errors, rate limits, timeouts or transport failures.
    if(!(legacy.compatibility||['initialize','notifications/initialized'].includes(legacy.stage)&&([400,404,405,406,415,422,500,501].includes(legacy.status)||[-32600,-32601,-32602,-32022].includes(legacy.rpcCode))))throw legacy;
    try{return await canvaList(fetcher,token,null,CANVA_MODERN_PROTOCOL,true);}
    catch(modern){modern.legacyDiagnostic=canvaDiagnostic(legacy);throw modern;}
  }
}
function canvaStateStatus(config,session) {
  const verified=!!session?.verifiedAt;
  return {...config,connected:!!session,verified,expiresAt:session?.expiresAt||null,verifiedAt:session?.verifiedAt||null,toolCount:session?.toolCount||0,
    details:!config.configured?'Create a Canva developer app with Canva MCP enabled and add the server credentials.':!session?'Ready to authorize your Canva account.':verified?'MCP tool discovery verified for this browser session; editing has not been tested.':'Canva authorization received. Run a read-only tool-discovery check.',
    planNote:'Canva Pro or higher is required for resizing, autofill and brand templates.',callbackUrl:CANVA_CALLBACK,setupUrl:'https://www.canva.dev/docs/apps/mcp/access/'};
}
export async function handleCanva(request,env,{fetcher=fetch}={}){
  const url=new URL(request.url);
  if(url.pathname.startsWith('/api/canva-import/'))return handleCanvaImport(request,env,fetcher);
  if(!url.pathname.startsWith('/api/canva/'))return null;
  if(url.origin!==CANVA_ORIGIN)return canvaJson({ok:false,error:'Wrong ProjectPress origin.'},403);
  const user=canvaUser(request);if(!user)return canvaJson({ok:false,error:'Sign in to ProjectPress first.'},401);
  const config=canvaConfig(env);
  const get=request.method==='GET',post=request.method==='POST';
  const route=url.pathname.slice('/api/canva/'.length);
  const session=config.configured?await canvaSession(request,env,user):null;
  if(route==='status'&&get)return canvaJson(canvaStateStatus(config,session));
  if(route==='connect'&&get){
    if(!canvaConnectInitiated(request))return canvaJson({ok:false,error:'Start the Canva connection from the ProjectPress Connections page.'},403);
    if(!config.configured)return canvaJson({ok:false,...canvaStateStatus(config,null)},503);
    const state=canvaRnd(32), verifier=canvaRnd(64), challenge=canvaBase64(new Uint8Array(await crypto.subtle.digest('SHA-256',canvaEncoder.encode(verifier))));
    const sealed=await canvaSeal(env,user,'state',{state,verifier,expiresAt:Date.now()+600000});
    const destination=new URL(CANVA_AUTHORIZE);
    destination.search=new URLSearchParams({client_id:env.CANVA_CLIENT_ID,redirect_uri:CANVA_CALLBACK,response_type:'code',code_challenge:challenge,code_challenge_method:'S256',state,resource:CANVA_MCP});
    // Canva MCP is enabled separately from REST APIs; app's MCP consent drives tool access. Do not request REST scopes.
    return canvaRedirect(destination.toString(),[canvaCookie(CANVA_STATE,sealed,600)]);
  }
  if(route==='callback'&&get){
    const clear=[canvaCookie(CANVA_STATE,'',0)];
    if(!config.configured)return canvaRedirect(CANVA_ORIGIN+'/?canva=setup-required#connections',clear);
    const pending=await canvaOpen(env,user,'state',canvaCookies(request)[CANVA_STATE]);
    const state=url.searchParams.get('state'),code=url.searchParams.get('code');
    if(!pending||pending.state!==state||typeof code!=='string'||!code||code.length>4096||url.searchParams.has('error')){
      return canvaRedirect(CANVA_ORIGIN+'/?canva=authorization-failed#connections',clear);
    }
    try{
      const token=await canvaProviderJson(fetcher,CANVA_TOKEN,{method:'POST',headers:{Authorization:canvaBasic(env),'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({grant_type:'authorization_code',code,code_verifier:pending.verifier,redirect_uri:CANVA_CALLBACK,resource:CANVA_MCP})});
      if(typeof token.access_token!=='string'||!token.access_token||token.access_token.length>4096||!Number.isFinite(token.expires_in)||token.expires_in<=0||String(token.token_type||'bearer').toLowerCase()!=='bearer')throw new Error('Invalid token response');
      // Keep access token only. Long-lived refresh tokens are deliberately not retained in a browser cookie.
      const newSession={accessToken:token.access_token,expiresAt:Date.now()+Math.floor(Math.min(token.expires_in,14400)*1000),verifiedAt:null,toolCount:0};
      return canvaRedirect(CANVA_ORIGIN+'/?canva=authorized#connections',[...clear,...await canvaSessionCookies(env,user,newSession)]);
    }catch{return canvaRedirect(CANVA_ORIGIN+'/?canva=token-failed#connections',clear);}
  }
  if((route==='test'||route==='disconnect')&&post){
    if(!canvaSameOriginPost(request))return canvaJson({ok:false,error:'Same-origin request required.'},403);
    if(route==='disconnect'){
      // Local disconnection only. OAuth metadata does not advertise revocation for this MCP auth endpoint.
      // Don't claim consent was revoked. No refresh token is stored or used.
      return canvaJson({ok:true,connected:false,verified:false,revokedAtProvider:false,details:'ProjectPress removed its local Canva access. To revoke your account consent as well, remove this app in Canva settings.'},200,[...canvaClearSession(),canvaCookie(CANVA_STATE,'',0)]);
    }
    if(!config.configured||!session)return canvaJson({ok:false,...canvaStateStatus(config,session)},409);
    try{
      const tools=await canvaDiscover(fetcher,session.accessToken);
      const next={...session,verifiedAt:Date.now(),toolCount:tools.toolCount};
      return canvaJson({ok:true,...canvaStateStatus(config,next),...tools},200,await canvaSessionCookies(env,user,next));
    }catch(err){
      if(err.status===401||err.status===403)return canvaJson({ok:false,...canvaStateStatus(config,null),error:'Canva rejected authorization. Reconnect your account.'},401,canvaClearSession());
      const next={...session,verifiedAt:null,toolCount:0};
      return canvaJson({ok:false,...canvaStateStatus(config,next),error:'Canva MCP verification failed ('+(err.legacyDiagnostic?err.legacyDiagnostic+'; modern ':'')+canvaDiagnostic(err)+'). No editor changes were made.'},502,await canvaSessionCookies(env,user,next));
    }
  }
  return canvaJson({ok:false,error:'Unknown Canva route or method.'},404);
}

// Independent REST file import; never reuses the MCP token or state cookie.
// Canva REST: https://www.canva.dev/docs/apps/rest-apis/reference/design-imports/
const CI_PATH='/api/canva-import', CI_CALLBACK=CANVA_ORIGIN+CI_PATH+'/callback';
const CI_STATE='__Secure-pp_canva_import_state', CI_SESSION='__Secure-pp_canva_import_session_';
const CI_TOKEN='https://api.canva.com/rest/v1/oauth/token', CI_URL='https://api.canva.com/rest/v1/imports';
const CI_SCOPE='design:content:write', CI_MIME='application/vnd.openxmlformats-officedocument.presentationml.presentation';
const CI_SIZE=10*1024*1024;
const CI_REVOKE='https://api.canva.com/rest/v1/oauth/revoke';
const CI_REFRESH_EARLY=60_000, CI_REFRESH_LEASE=30_000;
const CI_MAX_CIPHERTEXT=16000;
class CanvaImportError extends Error {
  constructor(status,message,code){super(message);this.status=status;this.code=code;}
}
function ciFail(status,message,code){throw new CanvaImportError(status,message,code);}
function ciStorageReady(env){return !!env?.DB&&typeof env.DB.prepare==='function';}
function ciTokenValid(value){return typeof value==='string'&&value.length>0&&value.length<=4096&&!/[\s\x00-\x1f\x7f]/.test(value);}
async function ciKey(env){
  // Separate, versioned encryption key for durable import credentials. The
  // cookie cipher remains untouched for backward compatibility.
  const input=await crypto.subtle.importKey('raw',canvaEncoder.encode(env.PROJECTPRESS_SESSION_SECRET),'HKDF',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:canvaEncoder.encode('ProjectPress:canva-import-vault:v1'),info:canvaEncoder.encode(CANVA_ORIGIN)},input,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
function ciAad(env,user){return canvaEncoder.encode(JSON.stringify(['projectpress.canva-import.v1',CANVA_ORIGIN,env.CANVA_CLIENT_ID,user,CI_SCOPE]));}
function ciUnb64(s){
  if(typeof s!=='string'||!s.length||s.length>CI_MAX_CIPHERTEXT||!/^[A-Za-z0-9_-]+$/.test(s))throw new Error('Invalid encrypted grant');
  return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
}
async function ciSealGrant(env,user,grant){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:ciAad(env,user),tagLength:128},await ciKey(env),canvaEncoder.encode(JSON.stringify(grant)));
  return 'v1.'+canvaBase64(iv)+'.'+canvaBase64(new Uint8Array(bytes));
}
async function ciOpenGrant(env,user,row){
  try{
    const [version,iv64,body64,extra]=row.ciphertext.split('.');
    if(version!=='v1'||extra!==undefined)throw new Error('Invalid grant version');
    const iv=ciUnb64(iv64),bytes=ciUnb64(body64);
    if(iv.byteLength!==12||bytes.byteLength<16)throw new Error('Invalid encrypted grant');
    const result=JSON.parse(canvaDecoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:ciAad(env,user),tagLength:128},await ciKey(env),bytes)));
    if(!ciTokenValid(result.accessToken)||!(result.refreshToken===null||ciTokenValid(result.refreshToken))||!Number.isSafeInteger(result.expiresAt)||result.expiresAt<=0||result.scope!==CI_SCOPE)throw new Error('Invalid stored grant');
    return result;
  }catch{ciFail(503,'Your saved Canva authorization is unavailable. Disconnect or reconnect it.','grant_unavailable');}
}
async function ciRow(env,user){
  return env.DB.prepare('SELECT ciphertext,revision,state,refresh_lease,refresh_started_at FROM canva_import_authorizations WHERE user_id=?1').bind(user).first();
}
async function ciStoreGrant(env,user,grant,expectedRevision){
  const encrypted=await ciSealGrant(env,user,grant),revision=canvaRnd(18),now=Date.now();
  // The callback may race with a new OAuth flow, refresh or disconnect.
  // Compare and swap against the revision captured when consent began.
  const saved=expectedRevision===null
    ? await env.DB.prepare(`INSERT INTO canva_import_authorizations(user_id,ciphertext,revision,updated_at,state,refresh_lease,refresh_started_at)
      VALUES(?1,?2,?3,?4,'active',NULL,NULL) ON CONFLICT(user_id) DO NOTHING RETURNING revision`).bind(user,encrypted,revision,now).first()
    : await env.DB.prepare(`UPDATE canva_import_authorizations SET ciphertext=?3,revision=?4,updated_at=?5,state='active',refresh_lease=NULL,refresh_started_at=NULL
      WHERE user_id=?1 AND revision=?2 RETURNING revision`).bind(user,expectedRevision,encrypted,revision,now).first();
  if(!saved)ciFail(409,'Canva authorization changed. Start a new connection.','grant_changed');
}
async function ciMarkReconnect(env,user,row,lease=null){
  // A stale concurrent request must not invalidate a newer OAuth grant.
  await env.DB.prepare(`UPDATE canva_import_authorizations SET state='reconnect',refresh_lease=NULL,refresh_started_at=NULL,updated_at=?3
    WHERE user_id=?1 AND revision=?2 AND (refresh_lease IS ?4)`).bind(user,row.revision,Date.now(),lease).run();
}
async function ciLookup(request,env,user,config){
  if(!config.configured)return {session:null,row:null,persistent:false,needsReconnect:false};
  if(ciStorageReady(env)){
    const row=await ciRow(env,user);
    if(row){
      if(row.state==='disconnected')return {session:null,row,persistent:false,needsReconnect:false};
      if(row.state==='reconnect')return {session:null,row,persistent:false,needsReconnect:true};
      let session;
      try{session=await ciOpenGrant(env,user,row);}catch(error){return {session:null,row,persistent:false,needsReconnect:true,warning:error.message};}
      if(row.refresh_lease&&(!Number.isSafeInteger(row.refresh_started_at)||Date.now()-row.refresh_started_at>=CI_REFRESH_LEASE)){
        // The previous request may have rotated Canva's one-time refresh
        // token before it crashed. Never submit that token a second time.
        await ciMarkReconnect(env,user,row,row.refresh_lease);
        return {session:null,row,persistent:false,needsReconnect:true};
      }
      if(session.expiresAt<=Date.now()&&!session.refreshToken)return {session:null,row,persistent:false,needsReconnect:true};
      return {session,row,persistent:!!session.refreshToken,needsReconnect:false};
    }
  }
  // Pre-migration cookies still work until they expire; there is no refresh
  // token in them. A durable row, including a disconnect tombstone, always wins.
  const session=await canvaSession(request,env,user,CI_SESSION,'canva-import-session');
  return {session,row:null,persistent:false,needsReconnect:false};
}
function ciParseToken(token,{requireRefresh=false}={}){
  if(!ciTokenValid(token?.access_token)||!Number.isFinite(token.expires_in)||token.expires_in<=0||String(token.token_type||'bearer').toLowerCase()!=='bearer'||(typeof token.scope==='string'&&!token.scope.split(/\s+/).includes(CI_SCOPE)))throw new Error('Invalid token or scope');
  if(requireRefresh&&!ciTokenValid(token.refresh_token))throw new Error('Missing rotated refresh token');
  return {accessToken:token.access_token,refreshToken:ciTokenValid(token.refresh_token)?token.refresh_token:null,expiresAt:Date.now()+Math.floor(Math.min(token.expires_in,14400)*1000),scope:CI_SCOPE};
}
async function ciRefresh(env,user,context,fetcher){
  const {session,row}=context;
  // Old cookie sessions have no renewable authorization. Use them unchanged
  // until they expire; require consent again instead of guessing credentials.
  if(!row||!session?.refreshToken)return session;
  if(session.expiresAt>Date.now()+CI_REFRESH_EARLY)return session;
  if(row.refresh_lease)ciFail(409,'Canva authorization is refreshing. Try again in a moment.','refresh_pending');
  const lease=canvaRnd(18),now=Date.now();
  const acquired=await env.DB.prepare(`UPDATE canva_import_authorizations SET refresh_lease=?3,refresh_started_at=?4
    WHERE user_id=?1 AND revision=?2 AND state='active' AND refresh_lease IS NULL RETURNING revision`)
    .bind(user,row.revision,lease,now).first();
  if(!acquired)ciFail(409,'Canva authorization changed. Try again.','refresh_pending');
  let fresh;
  try{
    const result=await canvaProviderJson(fetcher,CI_TOKEN,{method:'POST',headers:{Authorization:canvaBasic(env),'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:session.refreshToken,scope:CI_SCOPE})});
    fresh=ciParseToken(result,{requireRefresh:true});
    if(fresh.refreshToken===session.refreshToken)throw new Error('Refresh token did not rotate.');
    const encrypted=await ciSealGrant(env,user,fresh);
    const revision=canvaRnd(18);
    const saved=await env.DB.prepare(`UPDATE canva_import_authorizations SET ciphertext=?4,revision=?5,updated_at=?6,refresh_lease=NULL,refresh_started_at=NULL
      WHERE user_id=?1 AND revision=?2 AND state='active' AND refresh_lease=?3 RETURNING revision`)
      .bind(user,row.revision,lease,encrypted,revision,Date.now()).first();
    if(!saved){
      // Disconnect or reauthorization won the race. Never use or resurrect
      // the freshly issued credentials.
      ciFail(409,'Canva authorization changed. Reconnect or try again.','grant_changed');
    }
    context.row={...row,revision,refresh_lease:null,refresh_started_at:null};
    context.session=fresh;
    return fresh;
  }catch(error){
    // A refresh token is single-use. An ambiguous network/parse/save failure
    // may mean Canva consumed it. Fail closed: explicit consent will recover.
    // If the grant has changed, this conditional operation affects no row.
    await ciMarkReconnect(env,user,row,lease);
    if(error instanceof CanvaImportError)throw error;
    ciFail(401,'Canva authorization could not be renewed safely. Reconnect the account.','reconnect_required');
  }
}
async function ciDisconnect(env,user,context,fetcher){
  let revokedAtProvider=false;
  let token=context.session?.refreshToken||null;
  if(ciStorageReady(env)){
    const row=context.row;
    // If the grant was already flagged reconnect, it may still contain a
    // refresh token worth revoking. Decryption failure is not an excuse to
    // retain local credentials.
    if(row&&row.state!=='disconnected'&&!token){
      try{const grant=await ciOpenGrant(env,user,row);token=grant.refreshToken;}catch{}
    }
    await env.DB.prepare(`INSERT INTO canva_import_authorizations(user_id,ciphertext,revision,updated_at,state,refresh_lease,refresh_started_at)
      VALUES(?1,'',?2,?3,'disconnected',NULL,NULL)
      ON CONFLICT(user_id) DO UPDATE SET ciphertext='',revision=excluded.revision,updated_at=excluded.updated_at,state='disconnected',refresh_lease=NULL,refresh_started_at=NULL`)
      .bind(user,canvaRnd(18),Date.now()).run();
    // Revocation is meaningful only for a refresh token/lineage. If a
    // refresh was in flight, its rotation may have made the token stale.
    // Report provider confirmation truthfully and do not retry.
    if(token){
      try{
        await canvaProviderJson(fetcher,CI_REVOKE,{method:'POST',headers:{Authorization:canvaBasic(env),'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({token})});
        // When a rotation was in flight or unconfirmed, this older token may
        // no longer represent the active lineage. Do not overstate revocation.
        revokedAtProvider=row?.state==='active'&&!row.refresh_lease;
      }catch{}
    }
  }
  return {ok:true,connected:false,persistent:false,needsReconnect:false,revokedAtProvider,
    details:revokedAtProvider?'Canva import permission was disconnected and provider revocation confirmed.':'ProjectPress removed its local import permission. To revoke provider consent as well, remove the app in your Canva settings.'};
}
const ciCookie=(key,value,maxAge)=>canvaCookie(key,value,maxAge,CI_PATH);
const ciClear=()=>Array.from({length:CANVA_MAX_CHUNKS},(_,i)=>ciCookie(CI_SESSION+i,'',0));
function ciRedirect(status,cookies=[]){return canvaRedirect(CANVA_ORIGIN+'/?canvaImport='+status+'#projects',cookies);}
function ciError(message,status=400,cookies=[]){return canvaJson({ok:false,error:message},status,cookies);}
function ciStatus(config,context){
  const session=context.session;
  return {ok:true,...config,connected:!!session,expiresAt:session?.expiresAt||null,persistent:context.persistent,
    needsReconnect:context.needsReconnect,refreshPending:!!context.row?.refresh_lease&&!context.needsReconnect,
    ...(context.warning?{warning:context.warning}:{}),scope:CI_SCOPE,callbackUrl:CI_CALLBACK,maxBytes:CI_SIZE};
}
function ciBase64(bytes){let s='';for(let i=0;i<bytes.length;i++)s+=String.fromCharCode(bytes[i]);return btoa(s);}
async function ciReadFile(req){
  const len=req.headers.get('content-length');
  if(len!==null&&(!/^\d+$/.test(len)||Number(len)>CI_SIZE))throw new Error('PPTX must be 10 MB or smaller.');
  if(!req.body)throw new Error('Choose a PPTX file.');
  let size=0;const chunks=[],reader=req.body.getReader();
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>CI_SIZE)throw new Error('PPTX must be 10 MB or smaller.');chunks.push(value);}}
  finally{reader.cancel().catch(()=>{});}
  const bytes=new Uint8Array(size);let pos=0;for(const c of chunks){bytes.set(c,pos);pos+=c.byteLength;}return bytes;
}
function ciIsPptx(bytes){
  // Check bounded ZIP central-directory entries without decompression.
  // Reject encrypted, ZIP64, split archive, macro and traversal entries.
  if(bytes.length<22)return false;
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let end=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===bytes.length){end=i;break;}}
  if(end<0||v.getUint16(end+4,true)!==0||v.getUint16(end+6,true)!==0)return false;
  const count=v.getUint16(end+10,true),size=v.getUint32(end+12,true),offset=v.getUint32(end+16,true);
  if(!count||count>3000||v.getUint16(end+8,true)!==count||offset+size!==end)return false;
  let pos=offset,presentation=false,types=false;
  for(let i=0;i<count;i++){
    if(pos+46>end||v.getUint32(pos,true)!==0x02014b50||(v.getUint16(pos+8,true)&1))return false;
    const nl=v.getUint16(pos+28,true),extra=v.getUint16(pos+30,true),comment=v.getUint16(pos+32,true),local=v.getUint32(pos+42,true);
    if(!nl||pos+46+nl+extra+comment>end||local+30>offset||v.getUint32(local,true)!==0x04034b50)return false;
    let name;try{name=canvaDecoder.decode(bytes.subarray(pos+46,pos+46+nl));}catch{return false;}
    if(name.startsWith('/')||name.includes('\\')||name.split('/').includes('..')||/vbaProject\.bin$/i.test(name))return false;
    if(name==='ppt/presentation.xml')presentation=true;if(name==='[Content_Types].xml')types=true;
    pos+=46+nl+extra+comment;
  }
  return pos===end&&presentation&&types;
}
function ciEditLink(value){
  try{const u=new URL(value);if(u.protocol==='https:'&&!u.username&&!u.password&&['www.canva.com','canva.com'].includes(u.hostname)&&u.pathname.startsWith('/'))return u.href;}catch{}
  return null;
}
const CI_FAILURES=new Set(['design_creation_throttled','design_import_throttled','duplicate_import','internal_error','invalid_file','fetch_failed']);
async function ciJob(env,user,data,expectedId=null){
  const job=data?.job;
  if(typeof job?.id!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(job.id)||expectedId&&job.id!==expectedId||!['in_progress','success','failed'].includes(job.status))throw new Error('Unexpected import job response');
  if(job.status==='failed')return {ok:true,status:'failed',reason:CI_FAILURES.has(job.error?.code)?job.error.code:'import_failed'};
  if(job.status==='in_progress')return {ok:true,status:'in_progress',receipt:await canvaSeal(env,user,'canva-import-job',{id:job.id,expiresAt:Date.now()+1800000})};
  const designs=Array.isArray(job.result?.designs)?job.result.designs.slice(0,20).map(x=>({designId:typeof x?.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x.id)?x.id:null,title:typeof x?.title==='string'?x.title.slice(0,100):'Canva design',editUrl:ciEditLink(x?.urls?.edit_url),pageCount:Number.isSafeInteger(x?.page_count)?x.page_count:null})).filter(x=>x.editUrl):[];
  if(!designs.length)throw new Error('No verified Canva edit link');
  return {ok:true,status:'success',designs,reviewRequired:true};
}
async function ciProviderError(err,env,user,context){
  if(err.status===401||err.status===403){
    if(context.row)await ciMarkReconnect(env,user,context.row);
    return ciError('Canva rejected the import permission. Reconnect Canva import and approve design creation.',401,ciClear());
  }
  if(err.status===429)return ciError('Canva rate limit reached. Wait before trying again.',429);
  return ciError('Canva import service did not confirm the result'+(Number.isInteger(err.status)?' (HTTP '+err.status+')':'')+'. Check your Canva designs before starting another import.',502);
}
async function handleCanvaImport(request,env,fetcher){
  const url=new URL(request.url);
  if(url.origin!==CANVA_ORIGIN)return ciError('Wrong ProjectPress origin.',403);
  const user=canvaUser(request);if(!user)return ciError('Sign in to ProjectPress first.',401);
  const config=canvaConfig(env),route=url.pathname.slice(CI_PATH.length+1);
  // GET status does not renew permissions or access Canva. Only a confirmed
  // create/progress request may refresh an already approved REST grant.
  let context;
  try{context=await ciLookup(request,env,user,config);}catch{return ciError('Secure Canva authorization storage is unavailable.',503);}
  if(request.method==='GET'&&route==='status')return canvaJson(ciStatus(config,context));
  if(request.method==='GET'&&route==='connect'){
    if(!canvaConnectInitiated(request))return ciError('Start from ProjectPress Connections.',403);
    if(!config.configured)return ciError('Canva owner configuration incomplete.',503);
    const state=canvaRnd(32),verifier=canvaRnd(64),challenge=canvaBase64(new Uint8Array(await crypto.subtle.digest('SHA-256',canvaEncoder.encode(verifier))));
    const sealed=await canvaSeal(env,user,'canva-import-state',{state,verifier,expiresAt:Date.now()+600000,
      durable:ciStorageReady(env),grantRevision:context.row?.revision||null});
    const destination=new URL(CANVA_AUTHORIZE);
    destination.search=new URLSearchParams({client_id:env.CANVA_CLIENT_ID,redirect_uri:CI_CALLBACK,response_type:'code',code_challenge:challenge,code_challenge_method:'S256',state,scope:CI_SCOPE});
    return canvaRedirect(destination.toString(),[ciCookie(CI_STATE,sealed,600)]);
  }
  if(request.method==='GET'&&route==='callback'){
    const clear=[ciCookie(CI_STATE,'',0)];
    if(!config.configured)return ciRedirect('not-configured',clear);
    const pending=await canvaOpen(env,user,'canva-import-state',canvaCookies(request)[CI_STATE]);
    const state=url.searchParams.get('state'),code=url.searchParams.get('code');
    if(!pending||pending.state!==state||typeof code!=='string'||!code||code.length>4096||url.searchParams.has('error'))return ciRedirect('authorization-failed',clear);
    const expectedRevision=pending.grantRevision??null;
    if(pending.durable===true&&!ciStorageReady(env))return ciRedirect('not-configured',clear);
    if(ciStorageReady(env)&&expectedRevision!==(context.row?.revision||null))return ciRedirect('authorization-failed',clear);
    try{
      const token=await canvaProviderJson(fetcher,CI_TOKEN,{method:'POST',headers:{Authorization:canvaBasic(env),'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({grant_type:'authorization_code',code,code_verifier:pending.verifier,redirect_uri:CI_CALLBACK})});
      const next=ciParseToken(token);
      if(ciStorageReady(env)){
        await ciStoreGrant(env,user,next,expectedRevision);
        return ciRedirect('authorized',[...clear,...ciClear()]);
      }
      // Development or legacy hosts without durable storage retain only
      // short-lived access; never put a refresh token into a browser cookie.
      const legacy={accessToken:next.accessToken,expiresAt:next.expiresAt};
      return ciRedirect('authorized',[...clear,...await canvaSessionCookies(env,user,legacy,CI_SESSION,'canva-import-session',CI_PATH)]);
    }catch(err){return ciRedirect('token-failed',clear);}
  }
  if(request.method!=='POST'||!['create','progress','disconnect'].includes(route))return ciError('Unknown Canva import route.',404);
  if(!canvaSameOriginPost(request))return ciError('Same-origin request required.',403);
  if(route==='disconnect'){
    try{return canvaJson(await ciDisconnect(env,user,context,fetcher),200,[...ciClear(),ciCookie(CI_STATE,'',0)]);}
    catch{return ciError('Could not confirm removal of the saved Canva permission. Try disconnecting again.',503);}
  }
  if(!context.session)return ciError(context.needsReconnect?'Reconnect Canva import to renew the authorization.':'Connect the separate Canva import permission first.',409);
  if(route==='create'){
    if(request.headers.get('X-ProjectPress-Import-Consent')!=='yes'||request.headers.get('content-type')!=='application/octet-stream')return ciError('Approve sending this PPTX to Canva first.',403);
    let title;try{title=decodeURIComponent(request.headers.get('X-ProjectPress-Import-Title')||'').trim();}catch{return ciError('Invalid poster title.');}
    if(!title||Array.from(title).length>50||/[\u0000-\u001f\u007f]/.test(title))return ciError('Enter a title of 1–50 characters.');
    let bytes;try{bytes=await ciReadFile(request);}catch(err){return ciError(err.message,413);}
    if(!ciIsPptx(bytes))return ciError('Choose a valid, non-macro PPTX file.');
    let session;try{session=await ciRefresh(env,user,context,fetcher);}catch(err){
      return err instanceof CanvaImportError?ciError(err.message,err.status):ciError('Secure Canva authorization storage is unavailable.',503);
    }
    try{
      const result=await canvaProviderJson(fetcher,CI_URL,{method:'POST',headers:{Authorization:'Bearer '+session.accessToken,'Content-Type':'application/octet-stream',Accept:'application/json','Import-Metadata':JSON.stringify({title_base64:ciBase64(canvaEncoder.encode(title)),mime_type:CI_MIME})},body:bytes},30000);
      return canvaJson(await ciJob(env,user,result));
    }catch(err){return ciProviderError(err,env,user,context);}
  }
  const receipt=request.headers.get('X-ProjectPress-Import-Receipt');
  const ref=await canvaOpen(env,user,'canva-import-job',receipt);
  if(!ref||typeof ref.id!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(ref.id))return ciError('Import receipt expired or not valid for this user.',403);
  let session;try{session=await ciRefresh(env,user,context,fetcher);}catch(err){
    return err instanceof CanvaImportError?ciError(err.message,err.status):ciError('Secure Canva authorization storage is unavailable.',503);
  }
  try{return canvaJson(await ciJob(env,user,await canvaProviderJson(fetcher,CI_URL+'/'+encodeURIComponent(ref.id),{method:'GET',headers:{Authorization:'Bearer '+session.accessToken,Accept:'application/json'}}),ref.id));}catch(err){return ciProviderError(err,env,user,context);}
}
