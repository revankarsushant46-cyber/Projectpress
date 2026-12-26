const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path');
const office=require('../client/office-fill.js');
const fixtures=path.join(__dirname,'../client/templates');
const source=f=>fs.readFileSync(path.join(fixtures,f));
for(const [filename,demo,slots] of [['demo-report.docx','report-demo',8],['demo-poster.pptx','poster-demo',6]]){
 test(filename+' identifies exact known placeholders',async()=>{const info=await office.inspect(source(filename),filename,demo);assert.equal(info.slots.length,slots);assert.equal(info.ambiguous.length,0);});
 test(filename+' copies all non-text package entries without recompression',async()=>{const raw=source(filename),info=await office.inspect(raw,filename,demo),result=office.fill(info,office.sample);const copied=await office.inspect(new Uint8Array(await result.blob.arrayBuffer()),filename,demo);assert.equal(copied.entries.size,info.entries.size);for(const [name,entry] of info.entries){if(result.modifiedParts.includes(name))continue;assert.deepEqual(Buffer.from(copied.entries.get(name).compressed),Buffer.from(entry.compressed),name);}assert.deepEqual(new Set(copied.slots.map(s=>s.field)),new Set(result.unfilled));assert.deepEqual(source(filename),raw);});
 test(filename+' encodes text safely without altering unrelated XML',async()=>{const info=await office.inspect(source(filename),filename,demo),result=office.fill(info,{'Project title':'A & B <C> "test"'});const after=await office.inspect(new Uint8Array(await result.blob.arrayBuffer()),filename,demo);assert.equal(result.filled.length,1);const [part]=result.modifiedParts;const original=info.parts.get(part);assert.equal(after.parts.get(part),original.replace('[Project title]','A &amp; B &lt;C&gt; &quot;test&quot;'));});
 test(filename+' refuses blank and oversized field',async()=>{const info=await office.inspect(source(filename),filename,demo);assert.throws(()=>office.fill(info,{}),/at least one/);assert.throws(()=>office.fill(info,{'Project title':'x'.repeat(101)}),/too long/);});
 test(filename+' does not auto-treat an uploaded non-demo as a demo',async()=>{const info=await office.inspect(source(filename),filename,null);assert.equal(info.slots.length,0);});
}
test('truncated, mislabeled and unsupported packages fail closed',async()=>{await assert.rejects(office.inspect(source('demo-report.docx').subarray(0,100),'broken.docx','report-demo'));await assert.rejects(office.inspect(source('demo-report.docx'),'broken.pptx','poster-demo'));await assert.rejects(office.inspect(source('demo-report.docx'),'template.pdf',null));});
test('custom explicit whole-run marker is discovered and filled',async()=>{const src=await office.inspect(source('demo-report.docx'),'demo-report.docx','report-demo');const v=office.fill(src,{'Project title':'{{Project name}}'});const custom=await office.inspect(new Uint8Array(await v.blob.arrayBuffer()),'custom.docx',null);assert.deepEqual(custom.slots.map(s=>s.field),['Project name']);const result=office.fill(custom,{'Project name':'Test Project'});assert.equal(result.filled[0],'Project name');});
test('duplicates and partial markers are not silently overwritten',async()=>{const src=await office.inspect(source('demo-report.docx'),'demo-report.docx','report-demo');const v=office.fill(src,{'Project title':'{{Project name}}','Abstract':'{{Project name}}','Objectives':'prefix {{Other}}'});const custom=await office.inspect(new Uint8Array(await v.blob.arrayBuffer()),'custom.docx',null);assert.equal(custom.slots.length,0);assert.equal(custom.ambiguous.length,2);});
test('reviewed poster mapping is unavailable for unrelated layouts',async()=>{
 const src=await office.inspect(source('demo-poster.pptx'),'unrelated.pptx',null,['Tools used','Results and Discussions','Conclusions','References']);
 assert.equal(src.profile,null);assert(!src.slots.some(s=>s.newBox));
});
test('Reviewed original poster stays A2 and fills all thirteen fields', {skip:!process.env.PROJECTPRESS_REVIEWED_POSTER||!process.env.PROJECTPRESS_REVIEWED_SLIDE_DIGEST}, async()=>{
 const raw=fs.readFileSync(process.env.PROJECTPRESS_REVIEWED_POSTER);
 const info=await office.inspect(raw,'college.pptx',null);
 assert.equal(info.profile,'reviewed-a2-profile-v1');assert.equal(info.slots.length,13);
 assert.deepEqual(info.slots.filter(s=>s.newBox).map(s=>s.field),['Tools used','Results and Discussions','Conclusions','References']);
 assert.deepEqual(info.slots.filter(s=>s.manual).map(s=>s.field),['Student names','Student identifiers']);
 assert.throws(()=>office.fill(info,{'Theme':'x'.repeat(57)}),/too long/);
 const partial=office.fill(info,{'Tools used':'A & B < C'});
 assert.deepEqual(partial.filled,['Tools used']);assert.equal(partial.unfilled.length,12);
 const result=office.fill(info,office.reviewedA2Sample);
 assert.equal(result.filled.length,13);assert.deepEqual(result.modifiedParts,['ppt/slides/slide1.xml']);
 const copy=await office.inspect(new Uint8Array(await result.blob.arrayBuffer()),'college-copy.pptx',null);
 assert.equal(copy.profile,null,'changed slide must not reuse the exact original layout mapping');
 assert.equal(copy.entries.size,info.entries.size);
 for(const [name,e] of info.entries){if(name!==result.modifiedParts[0])assert.deepEqual(Buffer.from(copy.entries.get(name).compressed),Buffer.from(e.compressed),name);}
 const slide=copy.parts.get('ppt/slides/slide1.xml');
 for(const s of info.slots.filter(x=>x.newBox))assert(slide.includes('name="ProjectPress '+s.field+'"'));
 assert(slide.includes('Fictional prototype demonstration'));
 assert.deepEqual(fs.readFileSync(process.env.PROJECTPRESS_REVIEWED_POSTER),raw);
});
test('demo image fills only its visual rectangle, preserves the rest of the slide',async()=>{
 const info=await office.inspect(source('demo-poster.pptx'),'demo-poster.pptx','poster-demo');
 const draft=office.fill(info,office.sample);
 const image=Uint8Array.from([255,216,255,217]); // marker-only binary fixture; validates package wiring, not image decoding
 const result=await office.addDemoPosterImage(draft.blob,image,400,250);
 const out=await office.inspect(new Uint8Array(await result.arrayBuffer()),'demo-poster.pptx',null);
 const xml=out.parts.get('ppt/slides/slide1.xml');
 assert(xml.includes('rIdProjectPressVisual'));assert(!xml.includes('[Replace this area with a labeled figure'));
 assert.deepEqual([...out.entries.get('ppt/media/projectpress-visual.jpg').compressed],[...image]);
 assert.equal(out.entries.size,info.entries.size+1);
 for(const [name,e] of info.entries)if(!['[Content_Types].xml','ppt/slides/slide1.xml','ppt/slides/_rels/slide1.xml.rels'].includes(name))assert.deepEqual([...out.entries.get(name).compressed],[...e.compressed],name);
});
test('reviewed A2 layout sizes text and embeds all three matched images without cropping', {skip:!process.env.PROJECTPRESS_REVIEWED_POSTER||!process.env.PROJECTPRESS_REVIEWED_SLIDE_DIGEST},async()=>{
 const info=await office.inspect(fs.readFileSync(process.env.PROJECTPRESS_REVIEWED_POSTER),'college.pptx');
 const jpeg=Uint8Array.from([255,216,255,217]);
 const images=['01_Irrigation_Flowchart.png','02_Prototype_Architecture.png','03_Simulated_Results.png'].map(name=>({name,jpeg,width:1400,height:1000}));
 const result=office.fill(info,office.reviewedA2Sample,{images});
 assert.deepEqual(new Set(result.imagePlan.map(p=>p.field)),new Set(['Methodology','Tools used','Results and Discussions']));
 const blob=await office.addReviewedPosterImages(result),out=await office.inspect(new Uint8Array(await blob.arrayBuffer()),'out.pptx'),xml=out.parts.get('ppt/slides/slide1.xml');
 assert.equal(out.entries.size,info.entries.size+3);
 assert.equal((xml.match(/r:embed="rIdProjectPress22\d\d"/g)||[]).length,3);
 for(const plan of result.imagePlan){assert(plan.x>=0&&plan.y>0&&plan.x+plan.w<15119350&&plan.y+plan.h<21383625);assert(out.entries.has('ppt/media/projectpress-'+plan.id+'.jpg'));}
 for(const field of ['Introduction','Methodology','Tools used','Results and Discussions']){const match=xml.match(new RegExp('name="ProjectPress '+field+'"[\\s\\S]*?<\\/p:sp>'));assert(match);assert(Number(match[0].match(/sz="(\d+)"/)[1])>=2200);}
 assert(!/<a:t>\[Flowchart to elaborate/.test(xml));
});
