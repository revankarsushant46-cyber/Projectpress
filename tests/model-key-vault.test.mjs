import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handleModelKeyRequest, resolveModelConfig, consumeModelQuota, VAULT_MODEL_ALLOWLIST } from '../worker/model-key-vault.mjs';
const SITE='https://projectpress.example';
const OWNER_KEY='builtin-test-key_NOT_REAL';
const KEY_A='personal-test-key_NOT_REAL_alpha';
const KEY_B='personal-test-key_NOT_REAL_beta';
const SECRET='fictional-session-secret-NOT-REAL-1234567890';
const USER_A='alice',USER_B='bob';
const PROVIDER='gemini',MODEL='gemini-3.8-flash';
function environment(overrides={}) {
  const sqlite=new DatabaseSync(':memory:');
  for(const file of ['0001_model_personal_keys.sql','0002_model_daily_quota.sql'])sqlite.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
  const DB={
    prepare(sql){
      return {bind(...args){
        return {
          async first(){return sqlite.prepare(sql).get(...args)??null;},
          async run(){return sqlite.prepare(sql).run(...args);}
        };
      }};
    }
  };
  return {env:{DB,PROJECTPRESS_SESSION_SECRET:SECRET,GEMINI_API_KEY:OWNER_KEY,...overrides},sqlite};
}
function request(path='/api/model/key-status',{method='GET',user=USER_A,origin=SITE,host=SITE,body,headers={}}={}){
  return new Request(host+path,{method,headers:{...(user===null?{}:{'oai-authenticated-user-id':user}),...(origin===null?{}:{origin}),'content-type':'application/json',...headers},...(method==='GET'||method==='HEAD'?{}:{body:typeof body==='string'?body:JSON.stringify(body??{})})});
}
const setting=(key=KEY_A,provider=PROVIDER,model=MODEL)=>({mode:'byok',provider,model,key,consent:true});
function write(body,opts={}){
  return request('/api/model/key',{method:'POST',body,...opts});
}
function resolve(env,user=USER_A){return resolveModelConfig({request:request('/api/model/status',{user}),env,user});}
function debit(env,user=USER_A,mode='builtin'){return consumeModelQuota({request:request('/api/model/test',{user,method:'POST'}),env,user,config:{mode}});}
test('unknown route returns null',async()=>{const {env}=environment();assert.equal(await handleModelKeyRequest(request('/api/model/status'),env),null);});
test('auth, exact site host, exact same-origin POST, and method checks',async()=>{
  const {env}=environment();
  for(const [req,status] of [
    [request(undefined,{user:null}),401],
    [request(undefined,{host:'https://else.example'}),403],
    [request(undefined,{origin:'https://else.example'}),403],
    [request(undefined,{origin:null,headers:{'sec-fetch-site':'cross-site'}}),403],
    [write(setting(),{origin:null}),403],
    [write(setting(),{origin:'https://else.example'}),403],
    [write(setting(),{headers:{'sec-fetch-site':'cross-site'}}),403],
    [request('/api/model/key'),405],
    [request('/api/model/key-status',{method:'POST'}),405]
  ])assert.equal((await handleModelKeyRequest(req,env)).status,status);
});
test('status can be read on own-origin GET with no Origin header',async()=>{
  const {env}=environment();const res=await handleModelKeyRequest(request(undefined,{origin:null}),env);
  assert.equal(res.status,200);
  const text=await res.text(),status=JSON.parse(text);
  assert.equal(status.mode,'builtin');assert.equal(status.configured,true);assert.equal(status.model,'gemini-3.5-flash-lite');
  assert.deepEqual(status.providers,VAULT_MODEL_ALLOWLIST);assert.equal(status.canSavePersonal,true);assert.equal(status.quota.remaining,10);
  assert.ok(!text.includes(OWNER_KEY)&&!text.includes(SECRET));assert.match(res.headers.get('cache-control'),/no-store/);
  assert.equal(await resolve(env),null);
});
test('missing built-in key or storage secret does not pretend readiness',async()=>{
  const {env}=environment({GEMINI_API_KEY:undefined,PROJECTPRESS_SESSION_SECRET:undefined});
  const info=await (await handleModelKeyRequest(request(),env)).json();
  assert.equal(info.configured,false);assert.equal(info.canSavePersonal,false);
  const res=await handleModelKeyRequest(write(setting()),env);
  assert.equal(res.status,503);
  assert.equal(await resolve(env),null);
});
test('missing database fails closed, no silent built-in fallback',async()=>{
  const env={GEMINI_API_KEY:OWNER_KEY,PROJECTPRESS_SESSION_SECRET:SECRET};
  assert.equal((await handleModelKeyRequest(request(),env)).status,503);
  await assert.rejects(resolve(env),/storage is unavailable/);
  await assert.rejects(debit(env),/storage is unavailable/);
});
test('require explicit consent and JSON; refuse malformed, oversized, invalid fields and unknown providers/models',async()=>{
  const {env,sqlite}=environment();
  for(const [body,opts,status] of [
    [{...setting(),consent:false},{},400],
    [{...setting(),consent:'true'},{},400],
    [{...setting(),extra:'danger'},{},400],
    [setting(KEY_A,'unknown',MODEL),{},400],
    [setting(KEY_A,'__proto__',MODEL),{},400],
    [setting(KEY_A,'openai',MODEL),{},400],
    [setting(KEY_A,'gemini','../../evil'),{},400],
    [setting('short'),{},400],
    [setting('invalid test key with spaces'),{},400],
    [setting('x'.repeat(5000)),{},400],
    [setting(),{headers:{'content-type':'text/plain'}},415],
    ['{',{},400],
    ['x'.repeat(9000),{},413],
    [{mode:'shared',consent:true,key:KEY_A},{},400],
  ])assert.equal((await handleModelKeyRequest(write(body,opts),env)).status,status);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM model_personal_keys').get().n,0);
});
test('save, use encrypted key internally, user isolation, and no raw key or ciphertext in status',async()=>{
  const {env,sqlite}=environment();
  const response=await handleModelKeyRequest(write(setting()),env),text=await response.text();
  assert.equal(response.status,200);
  const v=JSON.parse(text);assert.equal(v.mode,'byok');assert.equal(v.provider,PROVIDER);assert.equal(v.model,MODEL);assert.equal(v.configured,true);assert.equal(v.quota.remaining,30);
  const row=sqlite.prepare('SELECT * FROM model_personal_keys WHERE user_id=?').get(USER_A);
  assert.match(row.ciphertext,/^v1\./);assert.ok(!JSON.stringify(row).includes(KEY_A));
  assert.ok(!text.includes(KEY_A)&&!text.includes(SECRET)&&!text.includes(row.ciphertext));
  assert.deepEqual(await resolve(env),{mode:'byok',provider:PROVIDER,model:MODEL,key:KEY_A});
  assert.equal(await resolve(env,USER_B),null);
  let other=await handleModelKeyRequest(request(undefined,{user:USER_B}),env);
  assert.equal((await other.json()).mode,'builtin');
  await assert.rejects(resolveModelConfig({request:request(undefined,{user:USER_A}),env,user:USER_B}),/Sign in/);
  assert.equal((await handleModelKeyRequest(write(setting(KEY_B,'openai','gpt-6.3-astra'),{user:USER_B}),env)).status,200);
  assert.equal((await resolve(env,USER_B)).key,KEY_B);
  assert.equal((await resolve(env,USER_A)).key,KEY_A);
});
test('same-provider model change can omit key; external provider change cannot',async()=>{
  const {env,sqlite}=environment();await handleModelKeyRequest(write(setting()),env);
  const original=sqlite.prepare('SELECT ciphertext FROM model_personal_keys WHERE user_id=?').get(USER_A).ciphertext;
  const newModel='gemini-helium';
  const res=await handleModelKeyRequest(write({mode:'byok',provider:PROVIDER,model:newModel,consent:true}),env);
  assert.equal(res.status,200);const ciphertext=sqlite.prepare('SELECT ciphertext FROM model_personal_keys WHERE user_id=?').get(USER_A).ciphertext;
  assert.notEqual(ciphertext,original);
  assert.deepEqual(await resolve(env),{mode:'byok',provider:PROVIDER,model:newModel,key:KEY_A});
  const bad=await handleModelKeyRequest(write({mode:'byok',provider:'openai',model:'gpt-6.3-astra',consent:true}),env);
  assert.equal(bad.status,400);assert.equal((await resolve(env)).model,newModel);
});
test('fresh random IV creates different ciphertext for same saved user/key/model',async()=>{
  const {env,sqlite}=environment();
  await handleModelKeyRequest(write(setting()),env);
  const original=sqlite.prepare('SELECT ciphertext FROM model_personal_keys WHERE user_id=?').get(USER_A).ciphertext;
  await handleModelKeyRequest(write(setting()),env);
  assert.notEqual(sqlite.prepare('SELECT ciphertext FROM model_personal_keys WHERE user_id=?').get(USER_A).ciphertext,original);
});
test('AAD prevents moving ciphertext to another user or model, no fallback on corruption',async()=>{
  const {env,sqlite}=environment();await handleModelKeyRequest(write(setting()),env);
  const row=sqlite.prepare('SELECT provider,model,ciphertext,updated_at FROM model_personal_keys WHERE user_id=?').get(USER_A);
  sqlite.prepare('INSERT INTO model_personal_keys(user_id,provider,model,ciphertext,updated_at) VALUES(?,?,?,?,?)').run(USER_B,row.provider,row.model,row.ciphertext,row.updated_at);
  await assert.rejects(resolve(env,USER_B),/personal key is unavailable/i);
  const status=await (await handleModelKeyRequest(request(undefined,{user:USER_B}),env)).json();
  assert.equal(status.mode,'byok');assert.equal(status.configured,false);assert.ok(status.warning);
  sqlite.prepare('UPDATE model_personal_keys SET model=? WHERE user_id=?').run('gemini-helium',USER_A);
  await assert.rejects(resolve(env),/personal key is unavailable/i);
});
test('secret rotation and tampering fail closed; explicitly replacing or deleting recovers',async()=>{
  const {env,sqlite}=environment();await handleModelKeyRequest(write(setting()),env);
  await assert.rejects(resolve({...env,PROJECTPRESS_SESSION_SECRET:SECRET+'rotated'}),/unavailable/);
  sqlite.prepare('UPDATE model_personal_keys SET ciphertext=? WHERE user_id=?').run('v1.invalid.invalid',USER_A);
  const res=await handleModelKeyRequest(request(),env);assert.equal((await res.json()).configured,false);
  assert.equal((await handleModelKeyRequest(write(setting(KEY_B)),env)).status,200);
  assert.equal((await resolve(env)).key,KEY_B);
});
test('return to built-in deletes the stored key only for current signed-in user',async()=>{
  const {env,sqlite}=environment();await handleModelKeyRequest(write(setting()),env);await handleModelKeyRequest(write(setting(KEY_B),{user:USER_B}),env);
  const res=await handleModelKeyRequest(write({mode:'shared',consent:true}),env);assert.equal((await res.json()).mode,'builtin');assert.equal(await resolve(env),null);
  assert.equal((await resolve(env,USER_B)).key,KEY_B);
  const res2=await handleModelKeyRequest(request('/api/model/key/remove',{method:'POST',user:USER_B,body:{consent:true}}),env);
  assert.equal((await res2.json()).mode,'builtin');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM model_personal_keys').get().n,0);
});
test('database errors never echo raw keys or storage exception detail',async()=>{
  const env={DB:{prepare(){throw new Error('private details '+KEY_A+' '+SECRET);}},PROJECTPRESS_SESSION_SECRET:SECRET,GEMINI_API_KEY:OWNER_KEY};
  const res=await handleModelKeyRequest(write(setting()),env),text=await res.text();
  assert.equal(res.status,503);assert.ok(!text.includes(KEY_A)&&!text.includes(SECRET)&&!text.includes('private details'));
});
test('built-in daily quota caps concurrent same-user attempts at 10, with no personal quota consumed',async()=>{
  const {env,sqlite}=environment();
  const result=await Promise.all(Array.from({length:20},()=>debit(env)));
  assert.equal(result.filter(r=>r.ok).length,10);assert.equal(result.filter(r=>!r.ok).length,10);
  const row=sqlite.prepare("SELECT used FROM model_daily_quota WHERE mode='builtin' AND user_id=?").get(USER_A);assert.equal(row.used,10);
  const status=await (await handleModelKeyRequest(request(),env)).json();assert.equal(status.quota.remaining,0);assert.equal(status.quota.limit,10);
  assert.equal((await debit(env,USER_A,'byok')).ok,true);
});
test('global shared daily cap is 100 even across different users (single sqlite statement)',async()=>{
  const {env,sqlite}=environment();
  const outcomes=await Promise.all(Array.from({length:140},(_,i)=>debit(env,'user-'+i,'builtin')));
  assert.equal(outcomes.filter(x=>x.ok).length,100);
  const rows=sqlite.prepare("SELECT SUM(used) AS total,count(*) AS n FROM model_daily_quota WHERE mode='builtin'").get();
  assert.equal(rows.total,100);assert.equal(rows.n,100);
  assert.equal((await debit(env,'fresh-user','builtin')).ok,false);
  assert.equal((await debit(env,'fresh-user','byok')).ok,true);
});
test('personal quota is independent and applies per signed-in user, up to 30',async()=>{
  const {env}=environment();const outcomes=await Promise.all(Array.from({length:37},()=>debit(env,USER_A,'byok')));
  assert.equal(outcomes.filter(x=>x.ok).length,30);
  assert.equal((await debit(env,USER_B,'byok')).ok,true);
  assert.equal((await debit(env,USER_A,'shared')).ok,true);
});
test('prior UTC day does not consume current allowance, reset is next UTC midnight',async()=>{
  const {env,sqlite}=environment();
  sqlite.prepare('INSERT INTO model_daily_quota VALUES(?,?,?,?)').run('2000-01-01','builtin',USER_A,10);
  const result=await debit(env);
  assert.equal(result.ok,true);assert.equal(result.remaining,9);assert.match(result.resetAt,/T00:00:00.000Z$/);assert.ok(Date.parse(result.resetAt)>Date.now());
});
test('unknown quota mode or resolver user mismatch fails closed',async()=>{
  const {env}=environment();
  await assert.rejects(debit(env,USER_A,'invalid'),/Select the built-in/);
  await assert.rejects(consumeModelQuota({request:request(undefined,{user:USER_A}),env,user:USER_B,config:{mode:'builtin'}}),/Sign in/);
});
test('configured developer gets 30 built-in requests, regular users remain at 10',async()=>{
 const {env}=environment({PROJECTPRESS_DEV_OWNER_EMAIL:'developer@example.test'});
 const req=(user,email)=>request('/api/model/test',{method:'POST',user,headers:email?{'oai-authenticated-user-email':email}:{}});
 const use=(user,email)=>consumeModelQuota({request:req(user,email),env,user,config:{mode:'builtin'}});
 for(let i=0;i<10;i++)assert.equal((await use(USER_A,'developer@example.test')).ok,true);
 const before=await (await handleModelKeyRequest(request(undefined,{user:USER_A,headers:{'oai-authenticated-user-email':'developer@example.test'}}),env)).json();
 assert.equal(before.quota.limit,30);assert.equal(before.quota.remaining,20);
 const results=await Promise.all(Array.from({length:25},()=>use(USER_A,'developer@example.test')));
 assert.equal(results.filter(x=>x.ok).length,20);
 assert.equal((await use(USER_A,'developer@example.test')).remaining,0);
 const ordinary=await Promise.all(Array.from({length:15},()=>use(USER_B,'other@example.test')));
 assert.equal(ordinary.filter(x=>x.ok).length,10);
 assert.equal((await use('a-third-user',null)).limit,10);
 assert.equal((await use('another-user','developer@example.test.evil')).limit,10);
 const total=await Promise.all(Array.from({length:100},(_,i)=>use('normal-'+i,'other@example.test')));
 assert.equal(total.filter(x=>x.ok).length,58,'100 global cap remains enforced including developer requests');
});
