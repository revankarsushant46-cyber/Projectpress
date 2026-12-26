/* Pure document-list logic, shared with tests. */
((root,factory)=>{const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ProjectPressLibrary=api;})(typeof globalThis!=='undefined'?globalThis:this,()=>{
 const dateValue=v=>Number.isFinite(Date.parse(v))?Date.parse(v):0;
 function validEditLink(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&['www.canva.com','canva.com'].includes(u.hostname)?u.href:null;}catch{return null;}}
 function filterDocuments(items,{query='',preset='',sort='newest'}={}){
  const q=String(query).trim().toLocaleLowerCase();
  const rows=items.filter(x=>(!preset||(x.presetId||'__none')===preset)&&(!q||[x.title,x.projectName,x.presetName,x.editor].some(v=>String(v||'').toLocaleLowerCase().includes(q))));
  return rows.sort((a,b)=>sort==='name'?String(a.title).localeCompare(String(b.title),undefined,{sensitivity:'base'})||dateValue(b.createdAt)-dateValue(a.createdAt):sort==='oldest'?dateValue(a.createdAt)-dateValue(b.createdAt):dateValue(b.createdAt)-dateValue(a.createdAt));
 }
 function presetOptions(presets,items){
  const values=new Map(presets.map(p=>[p.id,p.name]));for(const row of items){const id=row.presetId||'__none';if(!values.has(id))values.set(id,row.presetName||'No preset');}return [...values].map(([value,label])=>({value,label})).sort((a,b)=>a.label.localeCompare(b.label));
 }
 function mergeOutputs(existing,created){
  const by=new Map(existing.map(x=>[x.designId||x.editUrl||x.id,x]));for(const x of created)by.set(x.designId||x.editUrl||x.id,x);return [...by.values()];
 }
 return {filterDocuments,presetOptions,validEditLink,mergeOutputs};
});
