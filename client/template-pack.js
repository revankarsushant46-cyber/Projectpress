/* Local template-source inspection and reversible merge blueprint construction. */
(function(root){
'use strict';
const normalize=s=>String(s||'').trim().replace(/\s+/g,' ');
const MAX_FILES=6,MAX_TEXT=11000;
function unique(list){const seen=new Set();return list.map(normalize).filter(s=>s&&s.length<=100&&!seen.has(s.toLowerCase())&&seen.add(s.toLowerCase()));}
function numberedSections(text){
 const lines=String(text).split(/\r?\n/).map(x=>x.trim());
 return unique(lines.map(x=>/^\d{1,2}\s*\.\s+([^:]{2,100})/.exec(x)?.[1]).filter(Boolean));
}
function pdfText(content){
 let text='',prevY=null;
 for(const item of content.items){if(typeof item.str!=='string')continue;const y=item.transform?.[5];if(prevY!==null&&Math.abs(y-prevY)>2&&!text.endsWith('\n'))text+='\n';text+=item.str+(item.hasEOL?'\n':' ');prevY=y;}
 return text.trim();
}
async function pdfInspect(file){
 const lib=await import('./vendor/pdfjs/pdf.min.mjs');
 lib.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdfjs/pdf.worker.min.mjs',document.baseURI).href;
 const doc=await lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,disableFontFace:true,useSystemFonts:false,stopAtErrors:true}).promise;
 try{
  const sizes=[],pages=[];
  for(let i=1;i<=Math.min(doc.numPages,12);i++){
   const page=await doc.getPage(i),v=page.getViewport({scale:1});sizes.push({widthMm:Math.round(v.width*25.4/72*10)/10,heightMm:Math.round(v.height*25.4/72*10)/10});
   const content=await page.getTextContent();pages.push(pdfText(content));
  }
  const text=pages.join('\n\n').slice(0,MAX_TEXT);
  return {status:'inspected',type:'pdf',sizes,pageCount:doc.numPages,text,headings:numberedSections(text),note:doc.numPages>12?'First 12 pages inspected; review the remaining pages manually.':!text.trim()?'Scanned or image-only PDF; enter the missing requirements manually.':'Text and page geometry extracted locally. Fonts and exact visual layout remain references.'};
 }finally{await doc.destroy();}
}
async function inspect(file){
 const ext=file.name.split('.').pop().toLowerCase();
 try{
  if(ext==='pdf')return await pdfInspect(file);
  if(ext==='docx'||ext==='pptx'){
    const audit=await root.TemplateAudit.inspect(new Uint8Array(await file.arrayBuffer()),file.name);
    return {...audit,text:(audit.headings||[]).join('\n').slice(0,MAX_TEXT),pageCount:audit.slideCount||null,note:'Extracted text and size cues; original Office layout remains untouched.'};
  }
  if(ext==='txt'||ext==='md'){const text=(await file.text()).slice(0,MAX_TEXT);return {status:'inspected',type:ext,text,headings:numberedSections(text),sizes:[],note:'Text guidelines; page dimensions must be chosen separately.'};}
  return {status:'manual_review',text:'',sizes:[],headings:[],note:'Preview unavailable for this format. Keep the original and enter applicable rules manually.'};
 }catch(e){return {status:'manual_review',text:'',sizes:[],headings:[],note:'Local inspection could not read this file. Keep it as a reference and enter applicable rules manually.'};}
}
function posterSections(headings){
 const order=[/^intro/i,/^problem/i,/^objective/i,/^method/i,/^tools?|^techniques/i,/^partial results/i,/^results?/i,/^conclu/i,/^outcome/i,/^references?/i];
 const filtered=unique(headings||[]).filter(x=>x.length<70&&order.some(re=>re.test(x)));
 return filtered.sort((a,b)=>order.findIndex(re=>re.test(a))-order.findIndex(re=>re.test(b)));
}
function assignRoles(items){
 // Prefer an actual editable Office layout over PDFs and supplemental guides.
 // Do not infer that a second editable document belongs in the same format.
 const first=items.find(x=>x.audit?.status==='inspected'&&['docx','pptx'].includes(x.audit?.type));
 for(const x of items){
  if(x===first)x.role='layout';
  else if(/cover/i.test(x.name))x.role='cover';
  else if(first&&['pptx','docx'].includes(x.audit?.type)&&x.audit.type!==first.audit.type)x.role='ignore';
  else x.role='guide';
 }
 return items;
}
function detectFormat(items){
 const active=items.filter(x=>x.role!=='ignore');
 if(!active.length)return null;
 const primary=active.find(x=>x.role==='layout')||active.find(x=>x.audit?.sizes?.length&&x.role!=='cover')||active.find(x=>x.audit?.sizes?.length)||active[0];
 const type=primary.audit?.type==='pptx'?'Poster':'Report';
 const size=primary.audit?.sizes?.[0];
 return {type,size:size&&Number.isFinite(size.widthMm)&&Number.isFinite(size.heightMm)&&size.widthMm>0&&size.heightMm>0?size:null,layoutName:primary.name};
}
function draft(items,kind){
 const include=items.filter(x=>x.role!=='ignore');
 const sections=unique(include.filter(x=>x.role!=='cover').flatMap(x=>x.audit?.editableFields?.length?x.audit.editableFields:x.audit?.type==='pptx'?posterSections(x.audit.headings):x.audit?.headings||[]));
 return {headings:sections.slice(0,24),overflow:sections.length>24,notes:include.map(x=>x.audit?.note).filter(Boolean)};
}
function conflictNotes(items){
 const all=items.filter(x=>x.role!=='ignore').flatMap(x=>(x.audit?.sizes||[]).map(s=>({name:x.name,...s})));
 const notes=[];
 if(all.length&&all.some(s=>Math.abs(s.widthMm-all[0].widthMm)>1.5||Math.abs(s.heightMm-all[0].heightMm)>1.5))notes.push('Source page sizes differ. Select the intended output dimensions; do not mix report and poster sizes blindly.');
 const years=new Set(items.filter(x=>x.role!=='ignore').flatMap(x=>String(x.audit?.text||'').match(/\b20\d{2}[-–]\d{2,4}\b/g)||[]));
 if(years.size>1)notes.push('Multiple academic year labels found: '+[...years].join(', ')+'. Confirm the correct year before export.');
 return notes;
}
function parseHeadings(text){
 const lines=String(text).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 if(lines.length<1||lines.length>24||lines.some(x=>x.length>80||/[<>\u0000-\u001f{}]/.test(x))||unique(lines).length!==lines.length)throw Error('Enter 1–24 unique section headings, one per line (up to 80 characters).');
 return lines;
}
function evidence(items){return items.filter(x=>x.role!=='ignore'&&x.audit?.text?.trim()).map((x,i)=>({id:'format-'+(i+1),text:('Role: '+x.role+'\nExtracted format text:\n'+x.audit.text).slice(0,12000)}));}
const api={inspect,draft,conflictNotes,parseHeadings,evidence,MAX_FILES,numberedSections,unique,pdfText,assignRoles,detectFormat};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ProjectPressPack=api;
})(globalThis);
