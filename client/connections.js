/* Connection status is supplied by the same-origin authenticated backend. No secrets in client code. */
(()=>{'use strict';
const $=id=>document.getElementById(id);
let modelProof=null,modelState={},googleState={},canvaState={},keyState={},checking=false,personalProvider='gemini',personalModel='',personalEditing=false;
const providerNames={gemini:'Gemini',openai:'OpenAI',anthropic:'Anthropic'};
const providerModels={
gemini:[['gemini-3.5-flash-lite','Flash-Lite'],['gemini-3.8-flash','3.8 Flash'],['gemini-helium','Helium'],['gemini-4-neon','Neon'],['gemini-4-carbon','Carbon']],
openai:[['gpt-6-luna','Luna'],['gpt-6.1-terra','Terra'],['gpt-6.2-sol','Sol'],['gpt-6.3-astra','Astra']],
anthropic:[['claude-haiku-5-5','Haiku 5.5'],['claude-sonnet-5-6','Sonnet 5.6'],['claude-opus-5-6','Opus 5.6']]
};
const safeNotice=(text)=>{const el=$('connectionNotice');el.textContent=text;el.hidden=!text};
function badge(id,text,kind='neutral'){const el=$(id);el.textContent=text;el.className='connection-badge '+kind}
async function request(path,data,extra={}){
 const opts={credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...extra}};
 if(data!==undefined){opts.method='POST';opts.headers['Content-Type']='application/json';opts.body=JSON.stringify(data)}
 const res=await fetch(path,opts);let value;try{value=await res.json()}catch{throw Error('The connection service did not return status.')}
 if(!res.ok||value?.ok===false){const e=Error(typeof value?.message==='string'?value.message:typeof value?.error==='string'?value.error:'Connection request failed ('+res.status+').');e.code=value?.code||'request_failed';throw e;}
 return value;
}
const modelHeaders=()=>modelProof?{'X-ProjectPress-Verification':modelProof}:{};
function renderModel(v){
 modelState=v;
 const own=v.mode==='byok',provider=providerNames[v.provider]||'Gemini';
 $('modelSubline').textContent=(own?'Personal '+provider:'Built-in AI')+' · '+(v.model||'structured section plans');
 badge('modelStatus',v.verified?'Connected':v.configured?'Ready':'Setup required',v.verified?'verified':v.configured?'warning':'neutral');
 $('modelDetail').textContent=v.verified?'Ready to generate reports and posters.':v.configured?'Ready to generate; connection is checked automatically.':own?'Your personal connection needs a valid key. Use Model access below.':'The built-in model is not configured yet. The owner can activate it, or you can add a personal key.';
 $('testModel').disabled=!v.configured;

}
function renderEditor(provider,v){
 const prefix=provider==='google'?'google':'canva',name=provider==='google'?'Google':'Canva',cap=name;
 if(provider==='google')googleState=v;else canvaState=v;
 const description=v.verified?'Authorized; direct editing is not implemented yet.':v.connected?'Account authorized; direct editing is not implemented yet.':v.configured?'Connect your account.':'Configure this integration in Advanced setup.';
 badge(prefix+'Status',v.verified?'Authorized':v.connected?'Authorized':v.configured?'Not connected':'Setup required',v.verified?'verified':v.connected||v.configured?'warning':'neutral');
 $(prefix+'Detail').textContent=description;
 $('connect'+cap).hidden=!v.configured||v.connected;
 $('test'+cap).hidden=!v.connected;$('disconnect'+cap).hidden=!v.connected;
}
function fail(provider,error){
 if(provider==='model'){badge('modelStatus','Status unavailable','warning');$('modelDetail').textContent=error.message;$('testModel').disabled=true}
 else if(provider==='keys'){badge('keyVaultStatus','Unavailable','warning');$('modelAccessDetail').textContent=error.message;$('openPersonalKey').disabled=$('choosePersonal').disabled=true;}
 else {const cap=provider==='google'?'Google':'Canva';badge(provider+'Status','Status unavailable','warning');$(provider+'Detail').textContent=error.message;$('connect'+cap).hidden=$('test'+cap).hidden=$('disconnect'+cap).hidden=true}
}
async function reload(){
 if(checking)return;checking=true;$('refreshConnections').disabled=true;
 const tasks=[['model',()=>request('/api/model/status',undefined,modelHeaders()),renderModel],['google',()=>request('/api/google/status'),v=>renderEditor('google',v)],['canva',()=>request('/api/canva/status'),v=>renderEditor('canva',v)],['keys',()=>request('/api/model/key-status'),renderKeySettings]];
 await Promise.all(tasks.map(async([k,fn,draw])=>{try{draw(await fn())}catch(e){fail(k,e)}}));
 const count=[googleState.verified,canvaState.verified].filter(Boolean).length;$('railConnectionStatus').textContent=(modelState.verified?'Model verified':modelState.configured?'Model ready to test':'Model not configured')+' · '+count+' editor'+(count===1?'':'s')+' verified';checking=false;$('refreshConnections').disabled=false;
}
$('refreshConnections').onclick=()=>reload();
$('testModel').onclick=async()=>{
 const el=$('modelTestResult'),button=$('testModel');button.disabled=true;el.hidden=false;el.classList.remove('error');el.textContent='Sending a fictional project to '+(providerNames[modelState.provider]||'the model')+'…';
 try{
  const v=await request('/api/model/test',{consent:true});
  modelProof=v.verificationToken||null;
  const check=v.validation||v.quality||v.checks||{};
  const lines=['Live synthetic response received.', 'Model: '+(v.model||modelState.model||'Gemini')];
  if(Number.isFinite(v.latencyMs))lines.push('API response: '+v.latencyMs+' ms');
  if(v.plan?.sections)lines.push(v.plan.sections.length+' sections returned in the structured plan.');
  if(check.errors&&Array.isArray(check.errors))lines.push(check.errors.length+' validation issues.');
  lines.push('No actual college files were sent. Human review and format rendering still remain.');el.textContent=lines.join('\n');await reload();
 }catch(e){el.classList.add('error');el.textContent=e.message;await reload()}finally{button.disabled=!modelState.configured}
};
function drawPersonalModels(){
 const list=$('personalModels');list.replaceChildren();const options=providerModels[personalProvider];if(!options.some(x=>x[0]===personalModel))personalModel=options[0][0];
 for(const [id,name] of options){const label=document.createElement('label'),input=document.createElement('input'),span=document.createElement('span');input.type='radio';input.name='personalModel';input.value=id;input.checked=id===personalModel;span.textContent=name;input.addEventListener('change',()=>{personalModel=id});label.append(input,span);list.append(label)}
 document.querySelectorAll('[data-provider]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.provider===personalProvider)));
}
function setAccessMode(mode){$('useBuiltIn').setAttribute('aria-pressed',String(mode!=='byok'));$('choosePersonal').setAttribute('aria-pressed',String(mode==='byok'));}
function renderKeySettings(v){
 keyState=v;
 const own=v.mode==='byok';
 if(!personalEditing){setAccessMode(v.mode);personalProvider=own&&providerModels[v.provider]?v.provider:'gemini';personalModel=own?v.model:providerModels[personalProvider][0][0];drawPersonalModels()}
 badge('keyVaultStatus',own?'Personal key saved':'Built-in mode','neutral');
 $('openPersonalKey').disabled=$('choosePersonal').disabled=!v.canSavePersonal;
 $('openPersonalKey').textContent=own?'Manage personal key':'Use my own API key';
 $('modelAccessDetail').textContent=own?'Your key is encrypted for your signed-in account. Choose Built-in AI to remove it and return to the shared model.':v.canSavePersonal?'No personal key required with built-in AI. Your own key is optional.':'Personal key storage is unavailable until the secure server storage is configured.';
 const q=v.quota;
 $('modelQuota').textContent=q&&Number.isFinite(q.remaining)?q.remaining+' of '+q.limit+' requests remaining today'+(Number.isFinite(q.siteRemaining)?' · '+q.siteRemaining+' shared site requests remaining':''):'Usage limit status unavailable.';
}
function openPersonal(){if(!keyState.canSavePersonal)return;$('modelAccess').hidden=false;personalEditing=true;setAccessMode('byok');$('personalKeyForm').hidden=false;$('personalKeyConsent').checked=false;$('personalKeyInput').value='';$('personalKeyStatus').textContent='';personalProvider=keyState.mode==='byok'&&providerModels[keyState.provider]?keyState.provider:'gemini';personalModel=keyState.mode==='byok'?keyState.model:providerModels[personalProvider][0][0];drawPersonalModels();$('personalKeyForm').scrollIntoView({behavior:'smooth',block:'nearest'});}
$('choosePersonal').onclick=$('openPersonalKey').onclick=openPersonal;
$('cancelPersonalKey').onclick=()=>{personalEditing=false;$('personalKeyForm').hidden=true;$('personalKeyInput').value='';$('personalKeyConsent').checked=false;setAccessMode(keyState.mode)};
document.querySelectorAll('[data-provider]').forEach(b=>b.onclick=()=>{personalProvider=b.dataset.provider;personalModel=providerModels[personalProvider][0][0];$('personalKeyInput').value='';drawPersonalModels()});
$('useBuiltIn').onclick=async()=>{
 if(keyState.mode!=='byok'){ $('cancelPersonalKey').click();return; }
 if(!confirm('Return to the built-in model and remove your saved personal API key from ProjectPress?'))return;
 const button=$('useBuiltIn');button.disabled=true;try{await request('/api/model/key',{mode:'shared',consent:true});modelProof=null;$('cancelPersonalKey').click();await reload();}catch(e){$('modelAccessDetail').textContent=e.message}finally{button.disabled=false}
};
$('personalKeyForm').onsubmit=async e=>{
 e.preventDefault();const button=$('savePersonalKey'),status=$('personalKeyStatus'),input=$('personalKeyInput');
 const key=input.value.trim();
 if(!$('personalKeyConsent').checked){status.textContent='Approve secure storage and use first.';return;}
 if(!key&&!(keyState.mode==='byok'&&keyState.provider===personalProvider)){status.textContent='Enter a personal API key for this provider.';return;}
 button.disabled=true;input.value='';$('personalKeyConsent').checked=false;status.textContent='Saving your encrypted connection…';
 try{const payload={mode:'byok',provider:personalProvider,model:personalModel,consent:true};if(key)payload.key=key;await request('/api/model/key',payload);modelProof=null;personalEditing=false;$('personalKeyForm').hidden=true;$('modelTestResult').hidden=true;await reload();$('modelAccessDetail').textContent='Personal model saved securely. Run a fictional test or generate a section plan.'}
 catch(err){status.textContent=err.message+' Re-enter the key if necessary.'}finally{button.disabled=false}
};
async function ensureVerified(){
 const state=await request('/api/model/status',undefined,modelHeaders());renderModel(state);
 if(!state.configured)throw Error('No model key configured. Choose built-in or personal access in Connections.');
 if(state.verified)return;
 const v=await request('/api/model/test',{consent:true});modelProof=v.verificationToken||null; await reload();
 if(!v.verified)throw Error('Fictional connection test did not verify the model.');
}
for(const provider of ['google','canva']){
 const cap=provider==='google'?'Google':'Canva',test=$('test'+cap),disconnect=$('disconnect'+cap);
 test.onclick=async()=>{
  const result=$(provider+'VerifyResult');
  const show=(message,error=false)=>{result.hidden=false;result.classList.toggle('error',error);result.textContent=message;safeNotice(message)};
  test.disabled=true;test.textContent='Verifying…';show('Checking '+cap+' MCP tools…');
  try{const v=await request('/api/'+provider+'/test',{consent:true});show(v.verified?cap+' MCP tool discovery verified'+(Number.isInteger(v.toolCount)?' ('+v.toolCount+' tools)':'')+'. No documents were edited.':cap+' MCP discovery did not verify all required services.',!v.verified);await reload()}
  catch(e){show(e.message,true);await reload()}finally{test.disabled=false;test.textContent='Verify MCP'}
 };
 disconnect.onclick=async()=>{disconnect.disabled=true;try{await request('/api/'+provider+'/disconnect',{consent:true});safeNotice(cap+' connection removed from this browser.');await reload()}catch(e){safeNotice(e.message)}finally{disconnect.disabled=false}};
}
const params=new URLSearchParams(location.search);
for(const provider of ['google','canva']) if(params.has(provider)){
 const state=params.get(provider),name=provider==='google'?'Google':'Canva';
 const notices={connected:name+' authorization complete. Verify the MCP tools next.',authorized:name+' authorization complete. Verify MCP next.','authorization-failed':name+' authorization failed or was canceled.','token-failed':name+' token exchange failed. Check the developer app settings.',denied:name+' authorization canceled.',invalid_state:'Authorization session expired. Start the connection again.',exchange_failed:'OAuth token exchange failed. Verify your client settings.',missing_scope:'Required consent was not granted. Connect again and review the permissions.',not_configured:'Server OAuth configuration is incomplete.'};
 safeNotice(notices[state]||name+' authorization returned. Check status below.');
 const u=new URL(location.href);u.searchParams.delete(provider);history.replaceState(null,'',u.pathname+u.search+u.hash);
}
document.addEventListener('projectpress:navigate',e=>{if(e.detail==='connections')reload()});
reload();
window.ProjectPressConnections={getModelState:()=>({...modelState}),getModelProof:()=>modelProof,ensureVerified,request,refresh:reload};
})();
