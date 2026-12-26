// ProjectPress user-scoped API key vault. Raw keys only inhabit server request
// memory; AES-GCM ciphertext is stored in D1. No external provider calls here.
const VAULT_ORIGIN = 'https://projectpress.example';
const BUILTIN_MODEL = 'gemini-3.5-flash-lite';
export const VAULT_MODEL_ALLOWLIST = Object.freeze({
  gemini: Object.freeze(['gemini-3.5-flash-lite','gemini-3.8-flash','gemini-helium','gemini-4-neon','gemini-4-carbon']),
  openai: Object.freeze(['gpt-6-luna','gpt-6.1-terra','gpt-6.2-sol','gpt-6.3-astra']),
  anthropic: Object.freeze(['claude-haiku-5-5','claude-sonnet-5-6','claude-opus-5-6'])
});
const VK_CAPS = Object.freeze({builtin:10,byok:30,global:100,development:30});
// Only the platform-authenticated, server-configured developer gets the higher
// shared allowance. Account identity remains the quota key; never trust JSON,
// a query parameter or unauthenticated browser-supplied identity fields.
function vkLimit(request,env,mode){
  const owner=env?.PROJECTPRESS_DEV_OWNER_EMAIL;
  const email=request?.headers.get('oai-authenticated-user-email');
  return mode==='builtin'&&typeof owner==='string'&&owner.trim()&&typeof email==='string'&&email.trim().toLowerCase()===owner.trim().toLowerCase()?VK_CAPS.development:VK_CAPS[mode];
}
const VK_ENCODER = new TextEncoder();
const VK_HEADERS = {
  'content-type':'application/json; charset=utf-8',
  'cache-control':'private, no-store',
  'x-content-type-options':'nosniff',
  'referrer-policy':'no-referrer'
};
class VaultError extends Error {
  constructor(status,code,message) { super(message); this.status=status; this.code=code; }
}
const vkFail = (status,code,message)=>{throw new VaultError(status,code,message)};
const vkJson = (body,status=200)=>new Response(JSON.stringify(body),{status,headers:VK_HEADERS});
const vkValidUser = value=>typeof value==='string'&&value.length>0&&value.length<=512&&!/[\x00-\x1f\x7f]/.test(value);
const vkValidModel = (provider,model)=>typeof provider==='string'&&Object.hasOwn(VAULT_MODEL_ALLOWLIST,provider)&&VAULT_MODEL_ALLOWLIST[provider].includes(model);
const vkValidKey = key=>typeof key==='string'&&key.length>=16&&key.length<=4096&&!/[\s\x00-\x1f\x7f]/.test(key);
const vkBuiltinKeyReady = env=>typeof env?.GEMINI_API_KEY==='string'&&env.GEMINI_API_KEY.length>0&&env.GEMINI_API_KEY.length<=4096&&!/[\s\x00-\x1f\x7f]/.test(env.GEMINI_API_KEY);
const vkSecretReady = env=>typeof env?.PROJECTPRESS_SESSION_SECRET==='string'&&env.PROJECTPRESS_SESSION_SECRET.length>=32&&env.PROJECTPRESS_SESSION_SECRET.length<=4096;
const vkObj = value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
const vkOnly = (body,keys)=>vkObj(body)&&Object.keys(body).every(key=>keys.includes(key));
function vkIdentity(request,user) {
  const id = request?.headers?.get('oai-authenticated-user-id');
  if(!vkValidUser(id)||(user!==undefined&&id!==user))vkFail(401,'not_authenticated','Sign in before configuring a model.');
  if(new URL(request.url).origin!==VAULT_ORIGIN)vkFail(403,'wrong_host','Use the official ProjectPress workspace.');
  return id;
}
function vkSameOrigin(request,write) {
  const source=request.headers.get('origin');
  const site=request.headers.get('sec-fetch-site');
  if((write&&source!==VAULT_ORIGIN)||(!write&&source!==null&&source!==VAULT_ORIGIN)||(site!==null&&site!=='same-origin'&&site!=='none'))
    vkFail(403,'csrf','Use ProjectPress to manage your model connection.');
}
function vkDb(env) {
  const db=env?.DB;
  if(!db||typeof db.prepare!=='function')vkFail(503,'storage_unavailable','Secure model storage is unavailable. Try again after setup.');
  return db;
}
async function vkReadJson(request) {
  if((request.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='application/json')vkFail(415,'invalid_content_type','Use JSON to submit model settings.');
  const max=8192,length=request.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>max))vkFail(413,'request_too_large','Model settings are too large.');
  if(!request.body)vkFail(400,'invalid_json','Send valid model settings.');
  const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let total=0,raw='';
  try {
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>max){await reader.cancel().catch(()=>{});vkFail(413,'request_too_large','Model settings are too large.');}
      raw+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(raw+decoder.decode());
  } catch(error) {
    if(error instanceof VaultError)throw error;
    vkFail(400,'invalid_json','Send valid model settings.');
  } finally {reader.releaseLock();}
}
function vkB64(bytes) {
  // Values are bounded to <8KB.
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function vkUnb64(value) {
  if(typeof value!=='string'||value.length>6000||!/^[A-Za-z0-9_-]+$/.test(value))throw Error('bad ciphertext');
  return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-value.length%4)%4)),ch=>ch.charCodeAt(0));
}
async function vkEncryptionKey(env) {
  if(!vkSecretReady(env))vkFail(503,'key_vault_unavailable','Secure personal-key storage is not enabled yet.');
  const input=await crypto.subtle.importKey('raw',VK_ENCODER.encode(env.PROJECTPRESS_SESSION_SECRET),'HKDF',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:VK_ENCODER.encode('ProjectPress:model-vault:v1'),info:VK_ENCODER.encode(VAULT_ORIGIN)},input,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
function vkAad(user,provider,model) {
  return VK_ENCODER.encode(JSON.stringify(['projectpress.model-key.v1',VAULT_ORIGIN,user,provider,model]));
}
async function vkSeal(env,user,provider,model,key) {
  const cryptokey=await vkEncryptionKey(env);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:vkAad(user,provider,model),tagLength:128},cryptokey,VK_ENCODER.encode(key));
  return 'v1.'+vkB64(iv)+'.'+vkB64(encrypted);
}
async function vkOpen(env,user,row) {
  try {
    if(!row||!vkValidModel(row.provider,row.model)||typeof row.ciphertext!=='string')throw Error('invalid stored setting');
    const [version,iv64,body64,extra]=row.ciphertext.split('.');
    if(version!=='v1'||extra!==undefined)throw Error('invalid version');
    const iv=vkUnb64(iv64),ciphertext=vkUnb64(body64);
    if(iv.byteLength!==12||ciphertext.byteLength<16)throw Error('invalid payload');
    const cryptokey=await vkEncryptionKey(env);
    const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:vkAad(user,row.provider,row.model),tagLength:128},cryptokey,ciphertext);
    const key=new TextDecoder('utf-8',{fatal:true}).decode(raw);
    if(!vkValidKey(key))throw Error('invalid key');
    return key;
  } catch {
    // Never fall back to the owner's key if a saved personal key is unreadable.
    vkFail(503,'personal_key_unavailable','Your saved personal key is unavailable. Replace or remove it before using the model.');
  }
}
async function vkRow(db,user) {return db.prepare('SELECT provider,model,ciphertext FROM model_personal_keys WHERE user_id = ?1').bind(user).first();}
function vkPeriod(now=new Date()) {
  const day=now.toISOString().slice(0,10);
  return {day,resetAt:new Date(Date.parse(day+'T00:00:00.000Z')+86400000).toISOString()};
}
function vkMode(mode) {
  if(mode==='builtin'||mode==='shared')return 'builtin';
  if(mode==='byok')return 'byok';
  vkFail(400,'invalid_mode','Select the built-in model or your personal key.');
}
async function vkQuotaStatus(db,user,mode,limit,period=vkPeriod()) {
  const value=await db.prepare('SELECT COALESCE(SUM(CASE WHEN user_id = ?1 THEN used ELSE 0 END),0) AS user_used, COALESCE(SUM(used),0) AS total_used FROM model_daily_quota WHERE day = ?2 AND mode = ?3').bind(user,period.day,mode).first();
  if(!value||!Number.isSafeInteger(Number(value.user_used))||!Number.isSafeInteger(Number(value.total_used)))vkFail(503,'quota_unavailable','Model usage limits are unavailable. Please try again.');
  const userRemaining=Math.max(0,limit-Number(value.user_used));
  const remaining=mode==='builtin'?Math.min(userRemaining,Math.max(0,VK_CAPS.global-Number(value.total_used))):userRemaining;
  return {limit,remaining,resetAt:period.resetAt};
}
/**
 * Server-only gateway hook. Null means there is no saved personal setting.
 * Throws on read/decryption errors; caller must not substitute the built-in key.
 */
export async function resolveModelConfig({request,env,user}) {
  const id=vkIdentity(request,user),db=vkDb(env);
  const row=await vkRow(db,id);
  if(!row)return null;
  return {mode:'byok',provider:row.provider,model:row.model,key:await vkOpen(env,id,row)};
}
/**
 * Debit one attempted outgoing request atomically. A single SQLite write statement
 * gates against user and global totals (including expired attempts) before upserting.
 * The shared sum is checked inside the write, not in a separate susceptible SELECT.
 * No refunded attempts: errors still incur provider work/cost in some cases.
 */
export async function consumeModelQuota({request,env,user,config}) {
  const id=vkIdentity(request,user),db=vkDb(env);
  const mode=vkMode(config?.mode);
  const period=vkPeriod(),limit=vkLimit(request,env,mode);
  const row=await db.prepare(`INSERT INTO model_daily_quota(day,mode,user_id,used)
    SELECT ?1,?2,?3,1
    WHERE COALESCE((SELECT used FROM model_daily_quota WHERE day=?1 AND mode=?2 AND user_id=?3),0) < ?4
      AND (?2='byok' OR COALESCE((SELECT SUM(used) FROM model_daily_quota WHERE day=?1 AND mode=?2),0) < ?5)
    ON CONFLICT(day,mode,user_id) DO UPDATE SET used=used+1 WHERE used < ?4
    RETURNING used`).bind(period.day,mode,id,limit,VK_CAPS.global).first();
  const quota=await vkQuotaStatus(db,id,mode,limit,period);
  return {ok:row!==null&&typeof row==='object'&&Number.isSafeInteger(Number(row.used))&&Number(row.used)>=1,...quota};
}
async function vkStatus(request,env,user,db) {
  const row=await vkRow(db,user),mode=row?'byok':'builtin';
  let configured=false,provider='gemini',model=BUILTIN_MODEL,warning=null;
  if(row){
    provider=typeof row.provider==='string'&&Object.hasOwn(VAULT_MODEL_ALLOWLIST,row.provider)?row.provider:null;
    model=provider&&vkValidModel(provider,row.model)?row.model:null;
    try{await vkOpen(env,user,row);configured=true;}catch{warning='Your saved personal key is unavailable. Replace or remove it.';}
  }else configured=vkBuiltinKeyReady(env);
  return {
    ok:true,mode,provider,model,configured,canSavePersonal:vkSecretReady(env),
    quota:await vkQuotaStatus(db,user,mode,vkLimit(request,env,mode)),
    providers:VAULT_MODEL_ALLOWLIST,
    ...(warning?{warning}:{})
  };
}
export async function handleModelKeyRequest(request,env) {
  const path=new URL(request.url).pathname;
  if(!['/api/model/key-status','/api/model/key','/api/model/key/remove'].includes(path))return null;
  try{
    const user=vkIdentity(request),db=vkDb(env);
    if(path==='/api/model/key-status'){
      if(request.method!=='GET')vkFail(405,'method_not_allowed','Use GET to view model settings.');
      vkSameOrigin(request,false);
      return vkJson(await vkStatus(request,env,user,db));
    }
    if(request.method!=='POST')vkFail(405,'method_not_allowed','Use POST to change model settings.');
    vkSameOrigin(request,true);
    const body=await vkReadJson(request);
    if(!vkObj(body)||body.consent!==true)vkFail(400,'consent_required','Confirm the model setting change.');
    if(path==='/api/model/key/remove'){
      if(!vkOnly(body,['consent']))vkFail(400,'invalid_settings','Unexpected settings.');
      await db.prepare('DELETE FROM model_personal_keys WHERE user_id=?1').bind(user).run();
    }else{
      const mode=vkMode(body.mode);
      if(mode==='builtin'){
        if(!vkOnly(body,['mode','consent']))vkFail(400,'invalid_settings','Do not submit a key for the built-in model.');
        await db.prepare('DELETE FROM model_personal_keys WHERE user_id=?1').bind(user).run();
      }else{
        if(!vkOnly(body,['mode','provider','model','key','consent'])||!vkValidModel(body.provider,body.model))vkFail(400,'invalid_model','Choose an available provider and model.');
        let key=body.key;
        if(!Object.hasOwn(body,'key')){
          const existing=await vkRow(db,user);
          if(!existing||existing.provider!==body.provider)vkFail(400,'key_required','Enter a key for the selected provider.');
          key=await vkOpen(env,user,existing);
        }
        if(!vkValidKey(key))vkFail(400,'invalid_key','Enter a valid provider API key without spaces.');
        const ciphertext=await vkSeal(env,user,body.provider,body.model,key);
        await db.prepare(`INSERT INTO model_personal_keys(user_id,provider,model,ciphertext,updated_at)
          VALUES(?1,?2,?3,?4,?5)
          ON CONFLICT(user_id) DO UPDATE SET provider=excluded.provider,model=excluded.model,ciphertext=excluded.ciphertext,updated_at=excluded.updated_at`)
          .bind(user,body.provider,body.model,ciphertext,new Date().toISOString()).run();
      }
    }
    return vkJson(await vkStatus(request,env,user,db));
  }catch(error){
    // No raw exception details or submitted values go to the client or logs.
    if(error instanceof VaultError)return vkJson({ok:false,error:error.code,message:error.message},error.status);
    return vkJson({ok:false,error:'storage_unavailable',message:'Secure model settings are unavailable. Please try again.'},503);
  }
}
