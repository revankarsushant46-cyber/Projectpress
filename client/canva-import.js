/* Account settings and document creation are separate. No upload without an explicit action. */
(()=>{'use strict';
const $=id=>document.getElementById(id),base='/api/canva-import';
const MAX=10*1024*1024,storageKey='projectpress.canvaImportPending.v2',resumeKey='projectpress.canvaOpenOutput.v1';
let state={},file=null,meta=null,busy=false,pending=null,presetId='';
try{const v=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(v?.receipt&&v?.meta)pending=v;}catch{}
function setPending(value){pending=value;try{if(value)sessionStorage.setItem(storageKey,JSON.stringify(value));else sessionStorage.removeItem(storageKey);}catch{};$('ciCheck').hidden=!pending;}
function show(message,error=false){const e=$('ciResult');e.hidden=false;e.textContent=message;e.classList.toggle('error',error);}
function buttons(){
 $('ciCreate').disabled=busy||!state.connected||!file||!!pending;$('ciCreate').hidden=!state.connected;
 $('ciConnectFromProject').hidden=state.connected||!state.configured;$('ciSetupLink').hidden=state.configured||state.connected;
 $('ciCheck').disabled=busy||!state.connected;$('ciCheck').hidden=!pending;
 $('ciDisconnect').disabled=busy;$('ciFile').disabled=busy||!!pending;$('ciTitle').disabled=busy||!!pending;
 $('openProjectImport').disabled=busy;
}
async function request(path,options={}){
 const response=await fetch(base+path,{credentials:'same-origin',cache:'no-store',...options});let body;try{body=await response.json();}catch{throw Error('ProjectPress did not return a valid import response.');}
 if(!response.ok||!body.ok){const err=Error(body.error||'Canva import request failed.');err.status=response.status;throw err;}return body;
}
async function reload(){
 try{state=await request('/status');$('ciStatus').textContent=state.fixture?'Preview fixture':state.connected?'Connected':state.configured?'Ready to connect':'Setup required';$('ciStatus').className='connection-badge '+(state.connected?'verified':'warning');$('ciDetail').textContent=state.fixture?'Fictional local preview; no live Canva requests.':state.connected?(state.persistent?'Open posters directly from Projects.':'Choose Keep connected once to retain permission.') : state.needsReconnect?'Authorization expired. Connect again.':'Connect once to open posters from Projects.';$('ciConnect').hidden=!state.configured||(state.connected&&(state.persistent||state.fixture));$('ciConnect').textContent=state.connected&&!state.persistent?'Keep connected':'Connect Canva';$('ciDisconnect').hidden=!state.connected;buttons();}
 catch(e){state={};$('ciStatus').textContent='Status unavailable';$('ciDetail').textContent=e.message;buttons();}
}
function openPanel(scroll=true){
 $('projectImportPanel').hidden=false;location.hash='projects';
 if(scroll)requestAnimationFrame(()=>$('projectImportPanel').scrollIntoView({behavior:'smooth',block:'nearest'}));
 buttons();
}
function titleFrom(name){return Array.from(name.replace(/\.pptx$/i,'').trim()).slice(0,50).join('')||'Untitled poster';}
function renderPresets(){
 const W=window.ProjectPressWorkspace;if(!W)return;const choices=[{value:'',label:'No preset'},...W.presets().filter(p=>p.type==='Poster').map(p=>({value:p.id,label:p.name}))];
 if(!choices.some(x=>x.value===presetId)&&!busy)presetId='';
 W.menuOptions('ciPresetMenu','ciPresetOptions','ciPresetValue',choices,presetId,v=>{if(!busy&&!pending){presetId=v;renderPresets();}});
}
function targetLabel(){
 const W=window.ProjectPressWorkspace,project=W?.activeProject();
 $('ciTarget').textContent=meta?.projectId&&meta.projectName?'Save to '+meta.projectName:project?'Save to '+project.name:'A new project folder will be created automatically.';
}
function choose(value,name){
 $('ciDesigns').replaceChildren();$('ciResult').hidden=true;file=value;meta=null;
 if(!value){$('ciFileInfo').textContent='Choose a PPTX up to 10 MB.';buttons();return;}
 if(value.size>MAX||!name.toLowerCase().endsWith('.pptx')){file=null;show('Select a .pptx file of 10 MB or smaller.',true);buttons();return;}
 $('ciTitle').value=titleFrom(name);$('ciFileInfo').textContent=name+' · '+Math.max(1,Math.round(value.size/1024))+' KB';targetLabel();buttons();
}
$('openProjectImport').onclick=async()=>{
 await window.ProjectPressWorkspace.ready;openPanel();renderPresets();targetLabel();
 // The native file chooser is the next task, not an extra wizard page.
 if(state.connected&&!pending&&!busy)$('ciFile').click();
 else if(!state.connected)show('Connect Canva once to enable imports.');
};
$('closeProjectImport').onclick=()=>{if(!busy)$('projectImportPanel').hidden=true;};
$('ciFile').onchange=()=>{const f=$('ciFile').files[0];choose(f||null,f?.name||'');};
function selectedMeta(){
 const W=window.ProjectPressWorkspace,p=W.activeProject(),preset=W.presets().find(x=>x.id===presetId);
 return {title:$('ciTitle').value.trim(),projectId:meta?.projectId||p?.id||null,projectName:meta?.projectName||p?.name||null,presetId:preset?.id||null,presetName:preset?.name||'No preset'};
}
async function handle(result,jobMeta){
 if(result.status==='in_progress'){setPending({receipt:result.receipt,meta:jobMeta});show('Canva is creating your editable poster…');return false;}
 if(result.status==='failed'){setPending(null);show('Canva could not import this file ('+result.reason+'). No editable result was confirmed.',true);return true;}
 // Keep confirmed links accessible if local storage fails; never re-upload automatically.
 try{
  await window.ProjectPressWorkspace.saveCanvaOutputs({...jobMeta,localFile:file},result.designs||[]);
  setPending(null);file=null;meta=null;$('ciFile').value='';$('projectImportPanel').hidden=true;
 }catch(e){
  setPending(null);$('ciDesigns').replaceChildren();
  for(const d of result.designs||[]){const href=ProjectPressLibrary.validEditLink(d.editUrl);if(!href)continue;const a=document.createElement('a');a.href=href;a.target='_blank';a.rel='noopener noreferrer';a.className='primary connection-link';a.textContent='Open '+(d.title||'design')+' in Canva';$('ciDesigns').append(a);}
  show('Canva created your editable design, but ProjectPress could not save it locally. Use the edit link below before leaving this page.',true);
 }
 return true;
}
async function poll(){
 for(let i=0;i<15&&pending;i++){await new Promise(r=>setTimeout(r,2000));const job=pending;if(await handle(await request('/progress',{method:'POST',headers:{'X-ProjectPress-Import-Receipt':job.receipt}}),job.meta))return;}
 if(pending)show('Canva is still processing. Use Check import status; do not import the same file again.');
}
async function submit(jobMeta){
 if(busy||pending||!file)return;
 if(!state.connected){openPanel();show('Connect Canva once first; then import your reviewed file.',false);return;}
 jobMeta.title=Array.from(String(jobMeta.title||'').trim()).slice(0,50).join('');
 if(!jobMeta.title){show('Give your design a title first.',true);return;}
 busy=true;buttons();$('ciDesigns').replaceChildren();openPanel();show('Sending your reviewed PPTX to Canva…');
 try{if(!await handle(await request('/create',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-ProjectPress-Import-Consent':'yes','X-ProjectPress-Import-Title':encodeURIComponent(jobMeta.title)},body:file}),jobMeta))await poll();}
 catch(e){show(e.message,true);}finally{busy=false;buttons();await reload();}
}
$('ciCreate').onclick=()=>submit(selectedMeta());
$('ciCheck').onclick=async()=>{if(!pending||busy)return;openPanel();busy=true;buttons();try{const job=pending;if(!await handle(await request('/progress',{method:'POST',headers:{'X-ProjectPress-Import-Receipt':job.receipt}}),job.meta))await poll();}catch(e){if(e.status===403){setPending(null);show(e.message+' Check your Canva designs before starting another import.',true);}else show(e.message,true);}finally{busy=false;buttons();}};
$('ciDisconnect').onclick=async()=>{if(busy)return;busy=true;buttons();try{await request('/disconnect',{method:'POST'});setPending(null);$('ciDesigns').replaceChildren();$('ciDetail').textContent='Disconnected. Remove the app in Canva settings to revoke consent there.';}catch(e){$('ciDetail').textContent=e.message;}finally{busy=false;await reload();}};
window.ProjectPressCanvaImport={
 async importGenerated(output){
  await window.ProjectPressWorkspace.ready;await reload();
  if(!state.connected||busy||pending||!output.blob||output.blob.size>MAX)return 'local';
  const jobMeta={title:Array.from(output.title).slice(0,50).join(''),projectId:output.projectId,projectName:output.projectName,presetId:output.presetId,presetName:output.presetName,outputId:output.id};
  busy=true;buttons();
  try{
   let result=await request('/create',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-ProjectPress-Import-Consent':'yes','X-ProjectPress-Import-Title':encodeURIComponent(jobMeta.title)},body:output.blob});
   for(let i=0;result.status==='in_progress'&&i<15;i++){setPending({receipt:result.receipt,meta:jobMeta});await new Promise(r=>setTimeout(r,1500));result=await request('/progress',{method:'POST',headers:{'X-ProjectPress-Import-Receipt':result.receipt}});}
   if(result.status==='in_progress'){setPending({receipt:result.receipt,meta:jobMeta});return 'pending';}
   if(result.status==='failed'){setPending(null);return 'local';}
   await window.ProjectPressWorkspace.saveCanvaOutputs(jobMeta,result.designs||[]);setPending(null);return 'done';
  }catch(e){return pending?'pending':'local';}finally{busy=false;buttons();await reload();}
 },
 async openOutput(output){
  await window.ProjectPressWorkspace.ready;await reload();
  const notice=$('projectCompletionNotice');const message=text=>{notice.hidden=false;notice.textContent=text;};
  if(busy||pending){openPanel();show('An earlier import is still running. Check its result first.');return;}
  if(!state.connected){
   if(state.configured){try{sessionStorage.setItem(resumeKey,output.id);}catch{}location.href=base+'/connect';return;}
   message('Canva needs to be set up in Connections. Your PowerPoint is ready to download.');return;
  }
  message('Creating your editable Canva design…');
  const outcome=await this.importGenerated(output);
  if(outcome==='done')message('Ready. Open in Canva from your project.');
  else if(outcome==='pending'){message('Canva is still processing your design. Check import status.');openPanel();}
  else message('Could not create the Canva design. Your original PowerPoint is saved. Try again or download it.');
 },
 async createFromReviewed(blob,jobMeta){
  await window.ProjectPressWorkspace.ready;await reload();
  if(busy||pending){openPanel();show('An earlier import is still running. Check its result first.');return;}
  choose(blob,jobMeta.filename);if(!file){openPanel();return;}
  meta={...jobMeta};presetId=jobMeta.presetId||'';$('ciTitle').value=titleFrom(jobMeta.title||jobMeta.filename);renderPresets();targetLabel();
  // The action label and inline disclosure explicitly authorize this exact reviewed PPTX.
  if(state.connected)await submit({...jobMeta,title:$('ciTitle').value});
  else{openPanel();show('Connect Canva first. Download your reviewed PPTX before authorizing so you can select it again.');}
 }
};
const params=new URLSearchParams(location.search),oauth=params.get('canvaImport');
if(oauth){const u=new URL(location.href);u.searchParams.delete('canvaImport');history.replaceState(null,'',u.pathname+u.search+'#projects');}
document.addEventListener('projectpress:navigate',e=>{if(e.detail==='projects'){renderPresets();targetLabel();if(pending){$('projectImportPanel').hidden=false;show('A previous import is pending. Check its status.');}}if(e.detail==='connections'||e.detail==='projects')reload();});
(async()=>{await window.ProjectPressWorkspace.ready;await reload();renderPresets();targetLabel();if(oauth){let key;try{key=sessionStorage.getItem(resumeKey);sessionStorage.removeItem(resumeKey);}catch{}const output=key&&window.ProjectPressWorkspace.output(key);if(oauth==='authorized'&&output&&state.connected){await window.ProjectPressCanvaImport.openOutput(output);}else{const notice=$('projectCompletionNotice');notice.hidden=false;notice.textContent=oauth==='authorized'?'Canva connected. Open a project to create your editable design.':'Canva authorization failed or was canceled. Your files remain saved.';}}else if(pending&&location.hash==='#projects'){openPanel();show('A previous import is pending. Check its status.');}})();
})();
