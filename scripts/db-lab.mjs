/**
 * ProjectPress database learning lab.
 * Uses real schema + authorization handlers, exclusively against in-memory
 * SQLite. No credential loading, network calls, files or production access.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { handleModelKeyRequest, consumeModelQuota } from '../worker/model-key-vault.mjs';
const path = new URL('../drizzle/',import.meta.url);
const sqlite = new DatabaseSync(':memory:');
try {
  for(const migration of readdirSync(path).filter(x=>x.endsWith('.sql')).sort()) sqlite.exec(readFileSync(new URL(migration,path),'utf8'));
  const DB={ prepare(sql){return {bind(...values){return {async first(){return sqlite.prepare(sql).get(...values)??null},async run(){return sqlite.prepare(sql).run(...values)}}}}}};
  // Fake credentials generated in RAM; we never call any model provider.
  const env=Object.freeze({DB,PROJECTPRESS_SESSION_SECRET:randomBytes(48).toString('hex')});
  const buildRequest=(path,user,body)=>new Request('https://projectpress.example'+path,{method:body?'POST':'GET',headers:{...(user?{'oai-authenticated-user-id':user}:{}),origin:'https://projectpress.example','content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const status=async user=>(await handleModelKeyRequest(buildRequest('/api/model/key-status',user),env)).json();
  console.log('\nPROJECTPRESS DATABASE LAB — LOCAL / FICTIONAL / RESET ON EXIT\n');
  console.log('1. Read the actual schema (two tables).');
  console.table(sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all());
  console.log('2. Alice saves a fictional personal model connection through the real server handler.');
  const result=await handleModelKeyRequest(buildRequest('/api/model/key','lab-alice',{mode:'byok',provider:'gemini',model:'gemini-3.5-flash-lite',key:'fictional-lab-key-not-real',consent:true}),env);
  assert.equal(result.status,200);
  // Deliberately never print the ciphertext or secret.
  console.table(sqlite.prepare('SELECT user_id,provider,model,updated_at FROM model_personal_keys').all());
  console.log('3. Bob signs in separately. He cannot read Alice\'s saved model key.');
  const a=await status('lab-alice'),b=await status('lab-bob');
  console.table([{account:'lab-alice',mode:a.mode,configured:a.configured},{account:'lab-bob',mode:b.mode,configured:b.configured}]);
  assert.equal(a.mode,'byok');assert.equal(b.mode,'builtin');
  const forged=await handleModelKeyRequest(buildRequest('/api/model/key','lab-bob',{mode:'builtin',consent:true,user_id:'lab-alice'}),env);
  assert.equal(forged.status,400);assert.equal((await status('lab-alice')).mode,'byok');
  console.log('Trying to supply another user_id in the request: rejected (HTTP '+forged.status+').');
  const noUser=await handleModelKeyRequest(buildRequest('/api/model/key-status',null),env);
  assert.equal(noUser.status,401);console.log('Anonymous request: rejected (HTTP '+noUser.status+').');
  console.log('4. A simulated AI request updates one user-specific daily quota row.');
  for(let i=0;i<3;i++)assert.equal((await consumeModelQuota({request:buildRequest('/api/model/key-status','lab-alice'),env,user:'lab-alice',config:{mode:'byok'}})).ok,true);
  console.table(sqlite.prepare('SELECT day,mode,user_id,used FROM model_daily_quota').all());
  console.log('5. SQL constraints reject impossible usage and duplicate primary keys.');
  const day=new Date().toISOString().slice(0,10);
  assert.throws(()=>sqlite.prepare('INSERT INTO model_daily_quota VALUES(?,?,?,?)').run(day,'byok','lab-bob',0),/CHECK constraint/);
  assert.throws(()=>sqlite.prepare('INSERT INTO model_daily_quota VALUES(?,?,?,?)').run(day,'byok','lab-alice',1),/UNIQUE constraint/);
  console.log('Both writes rejected.');
  console.log('6. The developer can query all lab rows. In production only authorized backend operations can access the server database.');
  console.log('Lab passed; no real personal data, database files, or provider requests were created.\n');
} finally { sqlite.close(); }
