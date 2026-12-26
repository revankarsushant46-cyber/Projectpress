// Local-only preview. Fake user and ephemeral database; no live provider calls.
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import worker from '../dist/server/index.js';
const port=Number(process.env.PORT||3000);
const origin=process.env.PROJECTPRESS_ORIGIN||'https://projectpress.example';
const local=new DatabaseSync(':memory:');
for(const file of fs.readdirSync(new URL('../drizzle/',import.meta.url)).sort())local.exec(fs.readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
const DB={prepare(sql){return {bind(...params){return {async first(){return local.prepare(sql).get(...params)||null},async run(){const z=local.prepare(sql).run(...params);return {success:true,meta:{changes:Number(z.changes)}}},async all(){return {results:local.prepare(sql).all(...params)}}}}}}};
const env=Object.freeze({DB,PROJECTPRESS_SESSION_SECRET:randomBytes(48).toString('hex')});
http.createServer(async (req,res)=>{
 try{
  const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>1000000){res.writeHead(413).end();return}chunks.push(chunk)}
  const headers=new Headers();for(const [k,v] of Object.entries(req.headers)){if(v!==undefined)headers.set(k,Array.isArray(v)?v.join(', '):String(v))}
  headers.set('oai-authenticated-user-id','local-fictional-preview');
  if(headers.has('origin'))headers.set('origin',origin);
  const url=new URL(req.url||'/',origin);
  // Local-only, synthetic import flow for UI regression testing. No external call or real link.
  // This script is never bundled into the production Worker.
  if(url.pathname==='/api/canva-import/status'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({ok:true,configured:true,connected:true,fixture:true}));return;}
  if(url.pathname==='/api/canva-import/create'&&req.method==='POST'){
    const made=req.headers['x-projectpress-import-consent']==='yes'&&size>0;
    const title=decodeURIComponent(req.headers['x-projectpress-import-title']||'Fixture poster');
    res.writeHead(made?200:400,{'Content-Type':'application/json'}).end(JSON.stringify(made?{ok:true,status:'success',designs:[{designId:'local-fixture-'+randomBytes(6).toString('hex'),title:'FIXTURE · '+title,editUrl:'https://www.canva.com/',pageCount:1}],reviewRequired:true}:{ok:false,error:'Fixture requires an explicit upload.'}));return;
  }
  if(url.pathname==='/api/model/status'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({ok:true,configured:true,verified:true,model:'local-fictional-fixture',mode:'shared',provider:'gemini'}));return;}
  if(url.pathname==='/api/plan'&&req.method==='POST'){
    const input=JSON.parse(Buffer.concat(chunks).toString()),text=input.evidence?.[0]?.text||'';
    if(input.consent!==true||!text.includes('Fictional')){res.writeHead(400,{'Content-Type':'application/json'}).end(JSON.stringify({ok:false,error:'Preview only accepts fictional examples.'}));return;}
    const title='Fictional Sensor',sections=input.spec.sections.map((x,i)=>({id:x.id,content:i===0?title:'The fictional sensor was assembled and tested.',evidenceIds:['project-brief'],missingFacts:[]}));
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({ok:true,plan:{schemaVersion:'projectpress.plan.v1',sections},model:'local-fictional-fixture',latencyMs:1}));return;
  }
  // Prevent any auth or actual generation from a fixture preview, even if someone enters a real key.
  if(url.pathname.startsWith('/api/canva-import/')&&url.pathname!=='/api/canva-import/status'||['/api/model/test','/api/plan','/api/template/merge','/api/google/connect','/api/google/test','/api/canva/connect','/api/canva/test'].includes(url.pathname)){res.writeHead(503,{'Content-Type':'application/json'}).end(JSON.stringify({ok:false,error:'Local preview never calls external providers.'}));return;}
  const init={method:req.method,headers};if(req.method!=='GET'&&req.method!=='HEAD')init.body=Buffer.concat(chunks);
  const response=await worker.fetch(new Request(url,init),env);
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch{res.writeHead(500).end('Preview error')}
}) .listen(port,'127.0.0.1',()=>console.log('ProjectPress local-only preview listening',port));
