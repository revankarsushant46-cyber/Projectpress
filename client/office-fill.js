/* Fill explicit text slots in an editable OOXML copy. No networking or editing an original. */
(function(root){
'use strict';
const MAX_ARCHIVE=20*1024*1024, MAX_UNPACKED=80*1024*1024, MAX_XML=4*1024*1024;
const decoder=new TextDecoder('utf-8',{fatal:true}), encoder=new TextEncoder();
const REPORT={
 'Project title':'[Project title]',
 'Abstract':'[Summarize the problem, approach, principal result and conclusion.]',
 'Problem statement':'[Define the problem, context and scope.]',
 'Objectives':'[List measurable objectives and success criteria.]',
 'Methodology':'[Describe the design, materials, procedure and validation approach.]',
 'Results and discussion':'[Insert measured results, labeled figures and interpretation.]',
 'Conclusion':'[Summarize outcomes, limitations and proposed next steps.]',
 'References':'[Add verified references in your required citation style.]'
};
const POSTER={
 'Project title':'[Project title]',
 'Problem':'[Define the challenge and why it matters.]',
 'Method':'[Summarize your approach and evaluation.]',
 'Results':'[Report key measurements and comparisons.]',
 'Conclusion':'[State outcomes and next steps.]',
 'Visual caption':'[Add a concise caption.]'
};
const sample={
 'Project title':'Solar Garden Sensor',
 'Abstract':'This fictional project explores a solar-powered soil moisture sensor. The prototype distinguishes dry and moist samples; long-term performance remains unmeasured.',
 'Problem statement':'Gardeners need a simple indication of dry soil without constant manual checks.',
 'Problem':'Gardeners need a simple indication of dry soil without constant manual checks.',
 'Objectives':'Detect dry soil and display a notification using a low-cost prototype.',
 'Methodology':'A microcontroller, soil moisture sensor and small solar panel were assembled. Dry and moist soil samples were tested, readings logged, and results displayed.',
 'Method':'Assemble a microcontroller, soil moisture sensor and solar panel. Test dry and moist soil, log readings, and display the result.',
 'Results and discussion':'The prototype responded differently to dry and moist samples. Long-term accuracy has not yet been measured.',
 'Results':'The prototype responded differently to dry and moist samples. Long-term accuracy remains unmeasured.',
 'Conclusion':'The prototype demonstrates basic moisture detection. Longer testing is needed to assess accuracy.',
};
const norm=s=>s.trim().toLowerCase().replace(/\s+/g,' ');
const xmlEscape=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const xmlDecode=s=>s.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi,x=>{
 const names={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"};
 return names[x]??String.fromCodePoint(x.startsWith('&#x')?parseInt(x.slice(3,-1),16):Number(x.slice(2,-1)));
});
const table=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0});
function crc32(data){let c=0xffffffff;for(const b of data)c=table[(c^b)&255]^(c>>>8);return(c^0xffffffff)>>>0}
function archive(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length>MAX_ARCHIVE||bytes.length<22)throw Error('Use an Office template under 20 MB.');
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let end=-1;
 for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===bytes.length){end=i;break}
 if(end<0||v.getUint16(end+4,true)||v.getUint16(end+6,true))throw Error('Invalid or split Office ZIP.');
 const count=v.getUint16(end+10,true),off=v.getUint32(end+16,true),len=v.getUint32(end+12,true);
 if(!count||count>3000||count!==v.getUint16(end+8,true)||off+len!==end)throw Error('Unsupported Office ZIP directory.');
 let p=off,total=0;const entries=new Map();
 for(let n=0;n<count;n++){
  if(p+46>end||v.getUint32(p,true)!==0x02014b50)throw Error('Invalid Office ZIP entry.');
  const flags=v.getUint16(p+8,true),method=v.getUint16(p+10,true),crc=v.getUint32(p+16,true),size=v.getUint32(p+20,true),raw=v.getUint32(p+24,true),nl=v.getUint16(p+28,true),extra=v.getUint16(p+30,true),comment=v.getUint16(p+32,true),local=v.getUint32(p+42,true);
  if(p+46+nl+extra+comment>end||local+30>off||v.getUint32(local,true)!==0x04034b50||v.getUint16(p+34,true)||flags&0x2041||![0,8].includes(method))throw Error('Encrypted or unsupported Office ZIP entry.');
  const name=decoder.decode(bytes.subarray(p+46,p+46+nl)),localName=v.getUint16(local+26,true),localExtra=v.getUint16(local+28,true),start=local+30+localName+localExtra;
  if(!name||name.startsWith('/')||name.includes('\\')||name.split('/').includes('..')||entries.has(name)||start+size>off||decoder.decode(bytes.subarray(local+30,local+30+localName))!==name||v.getUint16(local+8,true)!==method||flags!==v.getUint16(local+6,true))throw Error('Unsafe or inconsistent Office ZIP path.');
  if(/(?:^|\/)(?:_xmlsignatures|vbaProject\.bin)(?:\/|$)/i.test(name))throw Error('Signed or macro-enabled templates require manual editing.');
  total+=raw;if(total>MAX_UNPACKED)throw Error('Expanded Office package is too large.');
  entries.set(name,{name,crc,method,raw,compressed:bytes.subarray(start,start+size)});
  p+=46+nl+extra+comment;
 }
 if(p!==end||!entries.has('[Content_Types].xml'))throw Error('Office package directory is incomplete.');
 return entries;
}
async function readXml(entry){
 if(!entry||entry.raw>MAX_XML)throw Error('Missing or oversized Office XML.');
 let bytes=entry.compressed;
 if(entry.method===8){
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(),parts=[];let total=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>entry.raw||total>MAX_XML)throw Error('Expanded XML exceeds safe limits.');parts.push(value)}}finally{await reader.cancel().catch(()=>{})}
  bytes=new Uint8Array(await new Blob(parts).arrayBuffer());
 }
 if(bytes.length!==entry.raw||crc32(bytes)!==entry.crc)throw Error('Office XML integrity check failed.');
 const xml=decoder.decode(bytes);if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('Unsupported Office XML declarations.');return xml;
}
function paths(entries,type){return type==='docx'?['word/document.xml']:[...entries.keys()].filter(x=>/^ppt\/slides\/slide\d+\.xml$/.test(x)).sort((a,b)=>Number(a.match(/\d+/)[0])-Number(b.match(/\d+/)[0]));}
function analyze(xml,tag,demoMap){
 const found=[];const rx=new RegExp('<'+tag+'(?:\\s[^>]*)?>([^<]*)<\\/'+tag+'>','g');
 for(const m of xml.matchAll(rx)){
  const value=xmlDecode(m[1]);let field=Object.keys(demoMap||{}).find(k=>demoMap[k]===value);
  if(!field){const match=/^\{\{([\p{L}\p{N}][\p{L}\p{N} _./&(),:;'’–-]{0,79})\}\}$/u.exec(value);if(match)field=match[1].trim()}
  if(field)found.push({field,original:m[1],index:m.index+m[0].indexOf('>')+1,length:m[1].length});
 }
 return found;
}
function guidedPromptSlots(xml,fields,existing){
 if(!Array.isArray(fields)||!fields.length)return [];
 const synonyms=[
 [/\b(?:introduc|context)\w*/i,/^intro/i],
 [/\bproblem\b|\bchallenge\b/i,/problem/i],
 [/\bobjective\w*|\bgoal\w*/i,/objective|goal/i],
 [/\bflowchart\b|\bmethod\w*|\bapproach\b/i,/method|approach/i],
 [/\boutcome\w*|\bpatenting\b/i,/outcome/i],
 [/\bresults?\b|\bmeasurements?\b/i,/result/i],
 [/\bconclu\w*/i,/conclu/i],
 [/\btools?\b|\btechniques?\b/i,/tool|technique/i],
 [/\breferences?\b|\bcitations?\b/i,/reference/i]
 ];
 const extra=[];
 for(const p of xml.matchAll(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g)){
  const ranges=[...p[0].matchAll(/<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/g)].map(m=>({original:m[1],index:p.index+m.index+m[0].indexOf('>')+1,length:m[1].length}));
  if(!ranges.length||ranges.some(r=>existing.some(x=>x.index===r.index)))continue;
  const full=ranges.map(r=>xmlDecode(r.original)).join('').trim();
  let field=null,prefix='';
  // Only whole bracketed prompts or exact empty title/theme labels may be filled.
  if(/^\[[^\[\]]{3,500}\]$/.test(full)){
   for(const [pattern,head] of synonyms)if(pattern.test(full)){const matches=fields.filter(x=>head.test(x));if(matches.length===1){field=matches[0];break;}}
  }else if(/^Title:\s*$/i.test(full)&&ranges.length===1){field='Project title';prefix='Title: ';}
  else if(/^Theme:\s*$/i.test(full)&&ranges.length===1){field='Theme';prefix='Theme: ';}
  if(field)extra.push({field,index:ranges[0].index,length:ranges[0].length,original:ranges[0].original,ranges,prefix,suggested:true});
 }
 return extra;
}
// Exact template-specific mapping: only use these blank regions for the original,
 // byte-identical slide and paper size reviewed against the supplied college template.
 // No original college file or student data is embedded in the application.
const REVIEWED_A2_SLIDE_DIGEST=typeof process!=='undefined'&&process.env?.PROJECTPRESS_REVIEWED_SLIDE_DIGEST||'__PROJECTPRESS_REVIEWED_SLIDE_DIGEST__';
const REVIEWED_A2_HEADINGS=['Introduction','Problem Definition','Objectives','Methodology','Tools used','Results and Discussions','Conclusions','Outcome of the work','References'];
const REVIEWED_A2_BOXES=[
 {field:'Tools used',id:2001,x:7912137,y:2616364,w:6840000,h:3260000,maxChars:280},
 {field:'Results and Discussions',id:2002,x:7912137,y:7220000,w:6840000,h:2760000,maxChars:280},
 {field:'Conclusions',id:2003,x:7912137,y:12240000,w:6840000,h:2440000,maxChars:280},
 {field:'References',id:2004,x:7912137,y:18800000,w:6840000,h:2070000,maxChars:280}
];
async function identifyReviewedPoster(xml,entries){
 try{
  const hash=Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',encoder.encode(xml))),x=>x.toString(16).padStart(2,'0')).join('');
  if(hash!==REVIEWED_A2_SLIDE_DIGEST)return false;
  const presentation=await readXml(entries.get('ppt/presentation.xml'));
  const size=presentation.match(/<p:sldSz\b[^>]*>/)?.[0]||'';
  return /\bcx="15119350"/.test(size)&&/\bcy="21383625"/.test(size);
 }catch{return false;}
}
function reviewedPosterSlots(xml){
 const slots=guidedPromptSlots(xml,REVIEWED_A2_HEADINGS,[]);
 const metadata=[['Student names','Student Name 1 | Student Name 2 | Student Name 3 | Student Name 4 | Student Name 5',110],['Student identifiers','USN 1 | USN 2 | USN 3 | USN 4 | USN 5',100]];
 for(const [field,placeholder,maxChars] of metadata){
  const hits=[...xml.matchAll(/<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/g)].filter(m=>xmlDecode(m[1]).trim()===placeholder);
  if(hits.length===1){const m=hits[0];slots.push({field,index:m.index+m[0].indexOf('>')+1,length:m[1].length,original:m[1],maxChars,manual:true});}
 }
 for(const slot of slots){slot.maxChars??=slot.field==='Project title'?96:slot.field==='Theme'?56:280;}
 for(const box of REVIEWED_A2_BOXES)slots.push({field:box.field,newBox:box,maxChars:box.maxChars,index:-1});
 const order=['Project title','Theme','Student names','Student identifiers',...REVIEWED_A2_HEADINGS];return slots.sort((a,b)=>order.indexOf(a.field)-order.indexOf(b.field));
}
// Known college body regions in slide coordinates; do not guess on unfamiliar templates.
const REVIEWED_A2_REGIONS={
 'Introduction':{x:390000,y:2630000,w:6800000,h:2500000},
 'Problem Definition':{x:390000,y:5770000,w:6800000,h:2460000},
 'Objectives':{x:390000,y:8860000,w:6800000,h:1890000},
 'Methodology':{x:390000,y:11400000,w:6800000,h:9600000},
 'Tools used':{x:8000000,y:2620000,w:6700000,h:3900000},
 'Results and Discussions':{x:8000000,y:7170000,w:6700000,h:4390000},
 'Conclusions':{x:8000000,y:12200000,w:6700000,h:3040000},
 'Outcome of the work':{x:8000000,y:16020000,w:6700000,h:2240000},
 'References':{x:8000000,y:18850000,w:6700000,h:2130000}
};
function estimatedLines(text,w,pt){
 const limit=(w-100000)/(12700*pt);let lines=1,used=0;
 for(const word of text.split(/\s+/)){const len=[...word].reduce((n,c)=>n+(/[ilI1.,:;'|!]/.test(c)?.33:/[MW@%]/.test(c)?.95:.60),0);
  if(used&&used+.32+len>limit){lines++;used=0;}
  if(len>limit){lines+=Math.ceil(len/limit)-1;used=len%limit||limit;}
  else used+=len+(used?.32:0);
 }
 return lines;
}
function fitPosterFont(text,w,h,max=32,min=22){
 for(let pt=max;pt>=min;pt--)if(estimatedLines(text,w,pt)*pt*12700*1.35+100000<=h)return pt;
 return min;
}
function posterTextBox(box,text,pt=32){
 const {id,x,y,w,h}=box;
 return '<p:sp><p:nvSpPr><p:cNvPr id="'+id+'" name="ProjectPress '+xmlEscape(box.field)+'"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="'+x+'" y="'+y+'"/><a:ext cx="'+w+'" cy="'+h+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="38271" rIns="38271" tIns="19130" bIns="19130" anchor="t"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="'+(box.center?'ctr':'l')+'"><a:buNone/></a:pPr><a:r><a:rPr lang="en-US" sz="'+pt*100+'"><a:solidFill><a:schemeClr val="dk1"/></a:solidFill><a:latin typeface="Bookman Old Style"/></a:rPr><a:t>'+xmlEscape(text)+'</a:t></a:r><a:endParaRPr lang="en-US" sz="'+pt*100+'"/></a:p></p:txBody></p:sp>';
}
function reviewedImagePlan(images){
 const fields=['Methodology','Tools used','Results and Discussions'],assigned=new Map(),remaining=[];
 for(const image of images){const name=image.name||'';const field=/result|chart|graph|plot|reading|measurement/i.test(name)&&!/flowchart|flow.chart/i.test(name)?fields[2]:/architecture|prototype|hardware|component|circuit|setup|equipment/i.test(name)?fields[1]:/flow|method|process|workflow|diagram/i.test(name)?fields[0]:null;
  if(field&&!assigned.has(field))assigned.set(field,image);else remaining.push(image);
 }
 for(const field of fields)if(!assigned.has(field)&&remaining.length)assigned.set(field,remaining.shift());
 return assigned;
}
function fitReviewedHeader(xml,id,text,w,h){
 if(!text)return xml;
 const pt=fitPosterFont(text,w,h,24,14);
 return xml.replace(/<p:sp>(?:(?!<\/p:sp>)[\s\S])*?<\/p:sp>/g,shape=>{
  if(!new RegExp('<p:cNvPr\\b[^>]*id="'+id+'"').test(shape))return shape;
  return shape.replace(/<a:spAutoFit\/>/g,'<a:normAutofit/>').replace(/(<a:(?:rPr|endParaRPr)\b)([^>]*)(>)/g,(_,a,b,c)=>a+b.replace(/\s+sz="[^"]*"/g,'').replace(/\/$/,'')+' sz="'+pt*100+'"'+(b.endsWith('/')?'/':'')+c);
 });
}
async function inspect(bytes,filename,demoType,guidedFields){
 const type=String(filename).split('.').pop().toLowerCase();
 if(!['docx','pptx'].includes(type))throw Error('Editable output currently supports DOCX reports and PPTX posters.');
 const entries=archive(bytes),files=paths(entries,type);if(!files.length)throw Error('No supported Office text parts.');
 if(type==='pptx'&&files.length!==1)throw Error('Poster output requires a one-slide PPTX.');
 const demoMap=demoType==='report-demo'&&type==='docx'?REPORT:demoType==='poster-demo'&&type==='pptx'?POSTER:null;
 let profile=null;const slots=[],parts=new Map(),tag=type==='docx'?'w:t':'a:t';
 for(const name of files){const xml=await readXml(entries.get(name));parts.set(name,xml);const matches=analyze(xml,tag,demoMap);if(type==='pptx'&&!demoMap){
   if(await identifyReviewedPoster(xml,entries)){profile='reviewed-a2-profile-v1';matches.push(...reviewedPosterSlots(xml));}
   else matches.push(...guidedPromptSlots(xml,guidedFields,matches));
  }for(const hit of matches)slots.push({...hit,name});}
 const counts=new Map();for(const s of slots)counts.set(norm(s.field),(counts.get(norm(s.field))||0)+1);
 // Duplicates are not silently replaced, even if the labels look alike.
 const unique=slots.filter(s=>counts.get(norm(s.field))===1);
 return {type,entries,parts,slots:unique,ambiguous:slots.filter(s=>counts.get(norm(s.field))>1).map(s=>s.field),demo:!!demoMap,profile};
}
function packageCopy(entries,replacements){
 const out=[],central=[];let offset=0,size=0;
 for(const e of entries.values()){
  const name=encoder.encode(e.name),modified=replacements.get(e.name),data=modified===undefined?e.compressed:modified instanceof Uint8Array?modified:encoder.encode(modified),method=modified===undefined?e.method:0,raw=modified===undefined?e.raw:data.length,crc=modified===undefined?e.crc:crc32(data);
  const h=new Uint8Array(30+name.length),v=new DataView(h.buffer),c=new Uint8Array(46+name.length),w=new DataView(c.buffer);
  v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(8,method,true);v.setUint32(14,crc,true);v.setUint32(18,data.length,true);v.setUint32(22,raw,true);v.setUint16(26,name.length,true);h.set(name,30);
  w.setUint32(0,0x02014b50,true);w.setUint16(4,20,true);w.setUint16(6,20,true);w.setUint16(8,0x800,true);w.setUint16(10,method,true);w.setUint32(16,crc,true);w.setUint32(20,data.length,true);w.setUint32(24,raw,true);w.setUint16(28,name.length,true);w.setUint32(42,offset,true);c.set(name,46);
  out.push(h,data);central.push(c);offset+=h.length+data.length;size+=c.length;
 }
 const end=new Uint8Array(22),v=new DataView(end.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,entries.size,true);v.setUint16(10,entries.size,true);v.setUint32(12,size,true);v.setUint32(16,offset,true);
 return new Blob([...out,...central,end],{type:'application/zip'});
}
function fill(info,values,{images=[]}={}){
 const mapped=new Map(Object.entries(values).map(([k,v])=>[norm(k),v])),replacements=new Map(),filled=[],unfilled=[],imagePlan=[],assigned=info.profile?reviewedImagePlan(images):new Map();
 for(const [name,original] of info.parts){
  let xml=original,boxes=[];
  for(const s of info.slots.filter(s=>s.name===name).sort((a,b)=>b.index-a.index)){
   const value=mapped.get(norm(s.field));
   if(typeof value!=='string'||!value.trim()){unfilled.push(s.field);continue}
   const text=value.trim().replace(/\s+/g,' ');
   if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(text)||text.length>(s.maxChars??(norm(s.field)==='project title'?100:info.type==='pptx'?450:1300)))throw Error('Text is too long or invalid for '+s.field+'.');
   if(info.profile&&REVIEWED_A2_REGIONS[s.field]){
    const region=REVIEWED_A2_REGIONS[s.field],id=s.newBox?.id??2100+REVIEWED_A2_HEADINGS.indexOf(s.field),image=assigned.get(s.field);
    if(new RegExp('<p:cNvPr\\b[^>]*id="'+id+'"').test(original))throw Error('Poster layout changed unexpectedly.');
    const height=image?Math.min(region.h*.42,Math.max(780000,estimatedLines(text,region.w,30)*30*12700*1.35+140000)):region.h;
    const pt=fitPosterFont(text,region.w,height);
    boxes.push(posterTextBox({...region,id,field:s.field,h:Math.round(height)},text,pt));
    if(image){const y=region.y+Math.round(height)+100000,h=region.y+region.h-y-290000;
     if(h>500000)imagePlan.push({image,field:s.field,x:region.x,y,w:region.w,h,captionY:y+h+50000,id:2200+REVIEWED_A2_HEADINGS.indexOf(s.field)});
    }
    if(s.newBox){filled.push(s.field);continue;}
    // Empty the original instructional text; keep its shape and styling untouched.
    for(const r of [...(s.ranges||[s])].reverse()){if(xml.slice(r.index,r.index+r.length)!==r.original)throw Error('Template text changed unexpectedly.');xml=xml.slice(0,r.index)+xml.slice(r.index+r.length);}
    filled.push(s.field);continue;
   }
   const ranges=s.ranges||[s];for(const [i,r] of [...ranges].reverse().entries()){if(xml.slice(r.index,r.index+r.length)!==r.original)throw Error('Template text changed unexpectedly.');const value=i===ranges.length-1?xmlEscape((s.prefix||'')+text):'';xml=xml.slice(0,r.index)+value+xml.slice(r.index+r.length);}filled.push(s.field);
  }
  if(info.profile){xml=fitReviewedHeader(xml,8,"Theme: "+(mapped.get("theme")||""),5143500,407966);}
  if(boxes.length){if((xml.match(/<\/p:spTree>/g)||[]).length!==1)throw Error('Poster text regions could not be inserted safely.');xml=xml.replace('</p:spTree>',boxes.join('')+'</p:spTree>');}
  if(xml!==original)replacements.set(name,xml);
 }
 if(!filled.length)throw Error('Fill at least one identified text slot before exporting.');
 const blob=packageCopy(info.entries,replacements);
 return {blob:new Blob([blob],{type:info.type==='docx'?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/vnd.openxmlformats-officedocument.presentationml.presentation'}),filled,unfilled,ambiguous:info.ambiguous,modifiedParts:[...replacements.keys()],imagePlan};
}
// Only the verified demo's designated visual panel can be filled automatically.
async function addDemoPosterImage(blob,jpeg,width,height){
 if(!(jpeg instanceof Uint8Array)||jpeg.length<4||jpeg.length>4*1024*1024||jpeg[0]!==255||jpeg[1]!==216||!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)throw Error('Use a valid image.');
 const entries=archive(new Uint8Array(await blob.arrayBuffer())),slide='ppt/slides/slide1.xml',rel='ppt/slides/_rels/slide1.xml.rels',media='ppt/media/projectpress-visual.jpg',rid='rIdProjectPressVisual';
 let xml=await readXml(entries.get(slide)),rels=await readXml(entries.get(rel)),types=await readXml(entries.get('[Content_Types].xml'));
 const shape=/<p:sp>(?:(?!<\/p:sp>)[\s\S])*?<a:t>\[Replace this area with a labeled figure, diagram or chart\.\]<\/a:t>(?:(?!<\/p:sp>)[\s\S])*?<\/p:sp>/g;
 const hits=[...xml.matchAll(shape)];if(hits.length!==1||!hits[0][0].includes('id="20"')||!hits[0][0].includes('x="5616000" y="4356000"')||!hits[0][0].includes('cx="3888000" cy="3240000"')||entries.has(media)||rels.includes(rid))throw Error('The demo visual region is not available.');
 const scale=Math.min(3888000/width,3240000/height),w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale)),x=Math.round(5616000+(3888000-w)/2),y=Math.round(4356000+(3240000-h)/2);
 const picture='<p:pic><p:nvPicPr><p:cNvPr id="20" name="Project visual"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="'+rid+'"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="'+x+'" y="'+y+'"/><a:ext cx="'+w+'" cy="'+h+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';
 xml=xml.replace(shape,picture).replace('[Add a concise caption.]','Supplied project image');
 rels=rels.replace('</Relationships>','<Relationship Id="'+rid+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/projectpress-visual.jpg"/></Relationships>');
 if(!/Extension="jpg"/i.test(types))types=types.replace('</Types>','<Default Extension="jpg" ContentType="image/jpeg"/></Types>');
 entries.set(media,{name:media,method:0,raw:jpeg.length,crc:crc32(jpeg),compressed:jpeg});
 return new Blob([packageCopy(entries,new Map([[slide,xml],[rel,rels],['[Content_Types].xml',types]]))],{type:blob.type});
}
// Every picture is embedded locally, with its own relationship and aspect-fit bounds.
async function addReviewedPosterImages(result){
 if(!result.imagePlan?.length)return result.blob;
 const entries=archive(new Uint8Array(await result.blob.arrayBuffer())),slide='ppt/slides/slide1.xml',rel='ppt/slides/_rels/slide1.xml.rels';
 let xml=await readXml(entries.get(slide)),rels=await readXml(entries.get(rel)),types=await readXml(entries.get('[Content_Types].xml'));
 if(!/ProjectPress Methodology|ProjectPress Tools used|ProjectPress Results and Discussions/.test(xml))throw Error('Reviewed poster regions not found.');
 let pictures='';
 for(const plan of result.imagePlan){
  const {jpeg,width,height,name}=plan.image,id=plan.id,rid='rIdProjectPress'+id,media='ppt/media/projectpress-'+id+'.jpg';
  if(!(jpeg instanceof Uint8Array)||jpeg.length<4||jpeg.length>4*1024*1024||jpeg[0]!==255||jpeg[1]!==216||!(width>0&&height>0&&Number.isFinite(width)&&Number.isFinite(height))||entries.has(media)||rels.includes(rid))throw Error('Invalid poster image.');
  const scale=Math.min(plan.w/width,plan.h/height),w=Math.round(width*scale),h=Math.round(height*scale),x=Math.round(plan.x+(plan.w-w)/2),y=Math.round(plan.y+(plan.h-h)/2);
  pictures+='<p:pic><p:nvPicPr><p:cNvPr id="'+id+'" name="'+xmlEscape(String(name).slice(0,100))+'"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="'+rid+'"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="'+x+'" y="'+y+'"/><a:ext cx="'+w+'" cy="'+h+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';
  const caption=String(name).replace(/\.[^.]+$/,'').replace(/^[0-9]+[_ -]+/,'').replace(/[_-]+/g,' ').slice(0,85);
  pictures+=posterTextBox({id:id+100,field:'Figure caption',x:plan.x,y:y+h+50000,w:plan.w,h:240000,center:true},caption,14);
  rels=rels.replace('</Relationships>','<Relationship Id="'+rid+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/projectpress-'+id+'.jpg"/></Relationships>');
  entries.set(media,{name:media,method:0,raw:jpeg.length,crc:crc32(jpeg),compressed:jpeg});
 }
 xml=xml.replace('</p:spTree>',pictures+'</p:spTree>');
 if(!/Extension="jpg"/i.test(types))types=types.replace('</Types>','<Default Extension="jpg" ContentType="image/jpeg"/></Types>');
 return new Blob([packageCopy(entries,new Map([[slide,xml],[rel,rels],['[Content_Types].xml',types]]))],{type:result.blob.type});
}
async function buildReportBlueprint(baseBytes,sections,widthMm,heightMm,cover){
 const info=await inspect(baseBytes,'blueprint.docx',null);
 if(!Array.isArray(sections)||!sections.length||sections.length>24||sections.some(x=>typeof x!=='string'||x.length>80||!x.trim()||/[{}<>]/.test(x)))throw Error('Review the section names before constructing a template.');
 if(!Number.isFinite(widthMm)||!Number.isFinite(heightMm)||widthMm<50||heightMm<50||widthMm>600||heightMm>600)throw Error('Choose a report size between 50 and 600 mm.');
 const xml=info.parts.get('word/document.xml'),sect=xml.match(/<w:sectPr(?:\s[^>]*)?>[\s\S]*?<\/w:sectPr>/)?.[0];if(!sect)throw Error('Starter document has no page settings.');
 const page=sect.replace(/<w:pgSz\b[^>]*\/>/,'<w:pgSz w:w="'+Math.round(widthMm*1440/25.4)+'" w:h="'+Math.round(heightMm*1440/25.4)+'"/>');
 const para=(text,style)=>'<w:p>'+(style?'<w:pPr><w:pStyle w:val="'+style+'"/></w:pPr>':'')+'<w:r><w:t>'+xmlEscape(text)+'</w:t></w:r></w:p>';
 let body=cover?para('{{Project title}}','Title')+para('{{Theme}}','Subtitle')+para('{{Student names}}')+para('{{Student identifiers}}')+para('{{Programme}}')+para('{{Project evaluators}}')+para('{{Faculty mentor}}')+para('{{Chief faculty mentor}}')+para('{{Academic year}}')+'<w:p><w:r><w:br w:type="page"/></w:r></w:p>':para('{{Project title}}','Title');
 const used=new Set(cover?['project title','theme','student names','student identifiers','programme','project evaluators','faculty mentor','chief faculty mentor','academic year']:['project title']);
 for(const x of sections){const title=x.trim();if(used.has(norm(title)))continue;used.add(norm(title));body+=para(title,'Heading1')+para('{{'+title+'}}');}
 const updated=xml.replace(/<w:body>[\s\S]*?<\/w:body>/,()=>'<w:body>'+body+page+'</w:body>');
 if(updated===xml)throw Error('Could not construct the report template.');
 return new Blob([packageCopy(info.entries,new Map([['word/document.xml',updated]]))],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
}
const reviewedA2Sample={
 'Project title':'Solar Garden Sensor (fictional example)','Theme':'Sustainable technology',
 'Student names':'Sample Student A | Sample Student B','Student identifiers':'DEMO-A | DEMO-B',
 'Introduction':sample.Abstract,'Problem Definition':sample.Problem,'Objectives':sample.Objectives,
 'Methodology':sample.Method,'Tools used':'Microcontroller, soil moisture sensor, solar panel and a basic display.',
 'Results and Discussions':sample.Results,'Conclusions':sample.Conclusion,
 'Outcome of the work':'Fictional prototype demonstration; no publication, patent or deployment is claimed.',
 'References':'No verified external references supplied. Replace this with actual sources before submission.'
};
const api={inspect,fill,sample,reviewedA2Sample,REPORT,POSTER,norm,buildReportBlueprint,addDemoPosterImage,addReviewedPosterImages};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ProjectPressOffice=api;
})(globalThis);
