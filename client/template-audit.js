/* Read-only OOXML inspection. Never executes or modifies template content. */
(function(root){
"use strict";
const MAX_XML=4*1024*1024,decoder=new TextDecoder();
const safeText=s=>s.replace(/<[^>]*>/g,"").replace(/&(?:amp|lt|gt|quot|apos);/g,x=>({"&amp;":"&","&lt;":"<","&gt;":">","&quot;":'"',"&apos;":"'"}[x])).trim().slice(0,180);
function attr(tag,key){const m=new RegExp('(?:^|\\s)'+key+'=["\']([^"\']*)["\']').exec(tag);return m?m[1]:null}
function tags(xml,tag){return Array.from(xml.matchAll(new RegExp('<'+tag+'(?=\\s|/?>)[^>]*>','g')),m=>m[0]);}
function number(tag,key){const v=Number(attr(tag,key));return Number.isFinite(v)&&v>0?v:null}
function pageSize(tag,x,y,scale){const w=number(tag,x),h=number(tag,y);return w&&h?{widthMm:Math.round(w*scale*10)/10,heightMm:Math.round(h*scale*10)/10}:null}
function entries(buf){
 const v=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
 let end=-1;for(let i=buf.length-22;i>=Math.max(0,buf.length-65557);i--)if(v.getUint32(i,true)===0x06054b50){end=i;break}if(end<0)throw Error("Not a readable Office package.");
 const n=v.getUint16(end+10,true),size=v.getUint32(end+12,true),offset=v.getUint32(end+16,true);if(n>10000||offset+size>end)throw Error("Unsupported Office archive.");
 let p=offset;const map=new Map();
 for(let i=0;i<n;i++){if(p+46>buf.length||v.getUint32(p,true)!==0x02014b50)throw Error("Invalid template archive directory.");
  const method=v.getUint16(p+10,true),flags=v.getUint16(p+8,true),packed=v.getUint32(p+20,true),original=v.getUint32(p+24,true),len=v.getUint16(p+28,true),extra=v.getUint16(p+30,true),comment=v.getUint16(p+32,true),local=v.getUint32(p+42,true);if(p+46+len+extra+comment>buf.length)throw Error("Truncated archive directory.");
  const name=decoder.decode(buf.subarray(p+46,p+46+len));map.set(name,{method,flags,packed,original,local});p+=46+len+extra+comment;
 }
 return {map,v,buf};
}
async function readXml(archive,name){
 const {map,v,buf}=archive,e=map.get(name);if(!e)return "";
 if(e.flags&1||e.original>MAX_XML||e.local+30>buf.length||v.getUint32(e.local,true)!==0x04034b50)throw Error("Template XML is encrypted, too large, or invalid.");
 const offset=e.local+30+v.getUint16(e.local+26,true)+v.getUint16(e.local+28,true);
 if(offset+e.packed>buf.length)throw Error("Truncated template entry.");
 const data=buf.subarray(offset,offset+e.packed);if(e.method===0)return decoder.decode(data);
 if(e.method!==8||typeof DecompressionStream==="undefined")throw Error("This browser cannot inspect the compressed Office file.");
 const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();const chunks=[];let total=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>MAX_XML||total>e.original)throw Error("Template XML exceeds safe inspection limits.");chunks.push(value)}}finally{await reader.cancel().catch(()=>{})}
 if(total!==e.original)throw Error("Template entry size mismatch.");
 return decoder.decode(await new Blob(chunks).arrayBuffer());
}
function textRuns(xml,tag){return Array.from(xml.matchAll(new RegExp('<'+tag+'(?:\\s[^>]*)?>([\\s\\S]*?)</'+tag+'>','g')),m=>safeText(m[1])).filter(Boolean).join(" ").slice(0,180)}
async function inspect(bytes,filename){
 const type=String(filename||"").split(".").at(-1).toLowerCase();
 if(!["docx","pptx"].includes(type))return {status:"manual_review",type:type||"linked template",sizes:[],headings:[],notes:["Detailed structural inspection currently supports editable DOCX and PPTX. Review the original template in the target editor."]};
 try{
  const a=entries(bytes),result={status:"inspected",type,sizes:[],headings:[],notes:[]};
  if(type==="docx"){
   const xml=await readXml(a,"word/document.xml");if(!xml)throw Error("Word document structure not found.");
   result.sizes=tags(xml,"w:pgSz").map(x=>pageSize(x,"w:w","w:h",25.4/1440)).filter(Boolean);
   for(const m of xml.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)){const p=m[0];const style=tags(p,"w:pStyle")[0];if(style&&/^(?:Heading|Title|Subtitle)/i.test(attr(style,"w:val")||"")){const t=textRuns(p,"w:t");if(t)result.headings.push(t)}}
   const margin=tags(xml,"w:pgMar")[0];if(margin){result.marginsMm={};for(const dir of ["top","bottom","left","right"]){const x=Number(attr(margin,"w:"+dir));if(Number.isFinite(x))result.marginsMm[dir]=Math.round(x*25.4/1440*10)/10;}}
   result.notes.push("Page breaks and margins must still be checked in the finished editor output.");
  }else{
   const xml=await readXml(a,"ppt/presentation.xml");if(!xml)throw Error("PowerPoint presentation structure not found.");
   result.sizes=tags(xml,"p:sldSz").map(x=>pageSize(x,"cx","cy",1/36000)).filter(Boolean);
   const slides=Array.from(a.map.keys()).filter(x=>/^ppt\/slides\/slide\d+\.xml$/.test(x)).sort((a,b)=>Number(a.match(/\d+/)[0])-Number(b.match(/\d+/)[0]));result.slideCount=slides.length;
   for(const file of slides.slice(0,12)){const content=await readXml(a,file);for(const shape of content.matchAll(/<p:sp(?:\s[^>]*)?>[\s\S]*?<\/p:sp>/g)){const t=textRuns(shape[0],"a:t");if(t)result.headings.push(t)}}
   result.notes.push("Text-bearing shapes are listed as placement cues, not verified semantic sections.");
  }
  result.headings=[...new Set(result.headings)].slice(0,24);if(!result.sizes.length)result.notes.push("No explicit page dimensions found; confirm in the editor.");if(!result.headings.length)result.notes.push("No recognizable heading styles or text shapes found; inspect manually.");
  return result;
 }catch(e){return {status:"manual_review",type,sizes:[],headings:[],notes:[String(e.message||e)]}}
}
function evaluate(a,p,sourceCount,linkCount){
 const checks=[],units={mm:1,cm:10,in:25.4,px:25.4/96},scale=units[p.unit]||1,expected={widthMm:p.width*scale,heightMm:p.height*scale};
 const match=a.sizes.length&&a.sizes.every(s=>Math.abs(s.widthMm-expected.widthMm)<1.5&&Math.abs(s.heightMm-expected.heightMm)<1.5);
 checks.push({status:a.sizes.length?(match?"confirmed":"review"):"review",title:"Page dimensions",detail:a.sizes.length?a.sizes.map(x=>x.widthMm+" × "+x.heightMm+" mm").join("; ")+(match?" matches preset.":" differs from preset; do not resize blindly."):"Confirm dimensions in the editor."});
 checks.push({status:a.headings.length?"confirmed":"review",title:"Template structure",detail:a.headings.length?a.headings.length+" heading or text-shape cues detected.":"Confirm the required sections manually."});
 if(p.type==="Poster"&&a.slideCount!==undefined)checks.push({status:a.slideCount===1?"confirmed":"review",title:"Poster page count",detail:a.slideCount+" slide(s) in the template."});
 checks.push({status:sourceCount?"confirmed":"review",title:"Source files",detail:sourceCount+" local file(s) attached"+(linkCount?"; "+linkCount+" cloud reference(s) not opened.":".")+(sourceCount?"":" Supply evidence or mark missing claims for review.")});
 checks.push({status:"review",title:"Final evidence and layout",detail:"Agent and human still need to verify claims, citations, images, formatting and editor output."});
 return {schema:"projectpress.preflight.v1",expected,audit:a,checks};
}
root.TemplateAudit={inspect,evaluate};
})(globalThis);
