'use strict';
// Synthetic fictional fixtures only. No model calls, personal data, or rendering.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const Q=require('../client/plan-quality.js');
const clone=x=>JSON.parse(JSON.stringify(x));
const reportSpec={sections:[
  {id:'objective',title:'Objective',maxWords:35,maxChars:210,minWords:3},
  {id:'method',title:'Method',maxWords:45,maxChars:260},
  {id:'results',title:'Results',maxWords:35,maxChars:220},
  {id:'future',title:'Future work',required:false,maxWords:25,maxChars:160},
]};
const ev=[
  {id:'brief',text:'Fictional CedarLab prototype monitors soil humidity locally.'},
  {id:'lab-notes',text:'The fictional experiment logged 10 samples with a calibration point at 4.50 volts. No field evaluation was performed.'},
  {id:'result-log',text:'Fictional bench data: median reading 35 units. Maximum sample count was 10. Error was −2.00%. No outdoor accuracy measurement exists.'}
];
const report={schemaVersion:Q.VERSION,sections:[
  {id:'objective',content:'CedarLab monitors soil humidity locally.',evidenceIds:['brief'],missingFacts:[]},
  {id:'method',content:'The team logged 10 samples using a calibration point at 4.5 volts.',evidenceIds:['lab-notes'],missingFacts:[]},
  {id:'results',content:'The median reading was 35 units. Error was -2%.',evidenceIds:['result-log'],missingFacts:[]},
  {id:'future',content:'',evidenceIds:[],missingFacts:[]},
]};
const validate=(p=report,s=reportSpec,e=ev)=>Q.validatePlan(p,s,e);
const changed=(mutator,p=report,s=reportSpec,e=ev)=>{p=clone(p);s=clone(s);e=clone(e);mutator(p,s,e);return validate(p,s,e);};
const has=(r,c)=>assert(r.errors.some(x=>x.code===c),JSON.stringify(r.errors));
const warn=(r,c)=>assert(r.warnings.some(x=>x.code===c),JSON.stringify(r.warnings));

test('valid report is structurally sound but semantic/render verification remain false',()=>{
  const r=validate();assert.equal(r.ok,true);assert.equal(r.status,'structural_pass');assert.deepEqual(r.errors,[]);assert.equal(r.metrics.filledSections,3);assert.equal(r.metrics.requiredSections,3);assert.equal(r.metrics.plannedSections,4);assert.equal(r.metrics.referencedEvidenceCount,3);assert.equal(r.semanticVerified,false);assert.equal(r.renderVerified,false);assert.match(r.limits.join(' '),/cannot verify calculations/);
});
test('a dense single-slide poster contract with tight title budgets',()=>{
  const s={sections:[{id:'title',title:'Title',maxWords:5,maxChars:30},{id:'headline',title:'Key finding',maxWords:12,maxChars:65}]};
  const e=[{id:'poster-brief',text:'Fictional BrookLight sensor. Bench run collected 8 signals.'}];
  const p={schemaVersion:Q.VERSION,sections:[{id:'title',content:'BrookLight sensor',evidenceIds:['poster-brief'],missingFacts:[]},{id:'headline',content:'Bench run collected 8 signals.',evidenceIds:['poster-brief'],missingFacts:[]}]};
  const r=validate(p,s,e);assert.equal(r.ok,true);assert.equal(r.metrics.filledSections,2);
});
test('required missing section safely expressed as a specific missing fact',()=>{
  const r=changed(p=>Object.assign(p.sections[2],{content:'',evidenceIds:[],missingFacts:['Supply verified outdoor accuracy measurement.']}));assert.equal(r.ok,true);assert.equal(r.status,'needs_review');warn(r,'MISSING_FACTS_REVIEW');assert.equal(r.metrics.missingFactCount,1);
});
test('no source facts: all required sections explicitly missing, no invented text',()=>{
  const s={sections:[{id:'title',title:'Title'}]},p={schemaVersion:Q.VERSION,sections:[{id:'title',content:'',evidenceIds:[],missingFacts:['Supply verified project name.']}]};const r=validate(p,s,[]);assert.equal(r.ok,true);assert.equal(r.status,'needs_review');
});
test('partial content can list unverified future information separately',()=>{
  const r=changed(p=>p.sections[2].missingFacts=['Need external benchmark to compare accuracy.']);assert.equal(r.ok,true);warn(r,'MISSING_FACTS_REVIEW');
});
test('empty required section without missing fact rejected',()=>has(changed(p=>Object.assign(p.sections[0],{content:'   ',evidenceIds:[]})),'REQUIRED_SECTION_EMPTY'));
test('nonblank content without evidence rejected',()=>has(changed(p=>p.sections[0].evidenceIds=[]),'UNSUPPORTED_CONTENT'));
test('unknown section reference rejected',()=>has(changed(p=>p.sections[1].evidenceIds=['fake-source']),'UNKNOWN_EVIDENCE_REFERENCE'));
test('duplicate evidence reference rejected',()=>has(changed(p=>p.sections[1].evidenceIds=['lab-notes','lab-notes']),'DUPLICATE_EVIDENCE_REFERENCE'));
test('invalid reference value rejected',()=>has(changed(p=>p.sections[1].evidenceIds=[12]),'INVALID_EVIDENCE_REFERENCE'));
test('malformed evidence references rejected',()=>has(changed(p=>p.sections[1].evidenceIds='lab-notes'),'INVALID_SECTION_EVIDENCE'));
test('unread source excerpt cannot ground output',()=>has(changed((p,s,e)=>e[1].text=''),'INVALID_EVIDENCE_TEXT'));
test('duplicate evidence IDs rejected',()=>has(changed((p,s,e)=>e.push(e[0])),'DUPLICATE_EVIDENCE_ID'));
test('missing evidence input rejected instead of throwing',()=>has(validate(report,reportSpec,null),'INVALID_EVIDENCE'));
test('source identifier cannot be polluted prototype property',()=>has(changed((p,s,e)=>e[0].id='constructor'),'INVALID_EVIDENCE_ID'));
test('out of order report sections rejected',()=>has(changed(p=>[p.sections[0],p.sections[1]]=[p.sections[1],p.sections[0]]),'SECTION_ORDER'));
test('duplicates in plan rejected',()=>has(changed(p=>p.sections[1].id=p.sections[0].id),'DUPLICATE_PLANNED_SECTION'));
test('unknown section rejected',()=>has(changed(p=>p.sections[1].id='bonus'),'UNKNOWN_SECTION'));
test('missing section rejected, even if its content is optional',()=>has(changed(p=>p.sections.pop()),'MISSING_SECTION'));
test('wrong section count detected independently',()=>has(changed(p=>p.sections.pop()),'SECTION_COUNT'));
test('malformed section object rejected',()=>has(changed(p=>p.sections[0]=null),'INVALID_SECTION'));
test('invalid section ID rejected',()=>has(changed(p=>p.sections[0].id='../../result'),'INVALID_PLAN_SECTION_ID'));
test('untrusted extension fields rejected',()=>has(changed(p=>p.sections[0].execute='fake instruction'),'UNKNOWN_PROPERTY'));
test('extra plan property rejected',()=>has(changed(p=>p.tools=['delete-file']),'UNKNOWN_PROPERTY'));
test('wrong schema version rejected',()=>has(changed(p=>p.schemaVersion='other.v2'),'SCHEMA_VERSION'));
test('string, array, null and scalar model responses rejected; never implicitly parse or accept Markdown',()=>{for(const p of ['```json\n{}\n```',[],null,42])has(validate(p),'INVALID_PLAN');});
test('non-array sections rejected',()=>has(validate({schemaVersion:Q.VERSION,sections:{objective:{}}}),'INVALID_SECTIONS'));
test('nonstring content rejected',()=>has(changed(p=>p.sections[0].content={value:'a'}),'INVALID_CONTENT'));
test('control bytes rejected',()=>has(changed(p=>p.sections[0].content='Cedar\u0000Lab monitors soil'),'INVALID_CONTENT'));
test('empty factual issue strings rejected',()=>has(changed(p=>p.sections[0].missingFacts=[' ']),'INVALID_MISSING_FACT'));
test('generic vague missing fact rejected',()=>has(changed(p=>p.sections[0].missingFacts=['Not supplied.']),'INVALID_MISSING_FACT'));
test('duplicate missing facts rejected case-insensitively',()=>has(changed(p=>p.sections[0].missingFacts=['Need test results','need test results']),'DUPLICATE_MISSING_FACT'));
test('nonarray missing facts rejected',()=>has(changed(p=>p.sections[0].missingFacts='Missing results'),'INVALID_MISSING_FACTS'));
test('placeholder variants rejected rather than sent to editor',()=>{for(const text of ['TODO results','{{ project_title }}','[Insert image]','lorem ipsum','TBD','${project}','<placeholder>','???'])has(changed(p=>p.sections[0].content=text),'PLACEHOLDER_CONTENT');});
test('minimum word budget enforced for filled content',()=>has(changed(p=>p.sections[0].content='CedarLab.'),'SECTION_TOO_SHORT'));
test('maximum word budget enforced',()=>has(changed((p,s)=>s.sections[0].maxWords=4),'WORD_BUDGET_EXCEEDED'));
test('maximum character budget enforced',()=>has(changed((p,s)=>s.sections[0].maxChars=10),'CHAR_BUDGET_EXCEEDED'));
test('code point character count works with Unicode',()=>{const s={sections:[{id:'headline',title:'शीर्षक',maxChars:3,maxWords:4}]};const e=[{id:'ev',text:'🌱कख'}];const p={schemaVersion:Q.VERSION,sections:[{id:'headline',content:'🌱कख',evidenceIds:['ev'],missingFacts:[]}]};assert.equal(validate(p,s,e).metrics.charCount,3);assert.equal(validate(p,s,e).ok,true);});
test('hard oversize section rejected early',()=>has(changed(p=>p.sections[1].content='x'.repeat(35000)),'CONTENT_SIZE'));
test('unsupported number at sentence end rejected, unlike valid decimal normalization',()=>has(changed(p=>p.sections[1].content='The team logged 999.'),'UNSUPPORTED_NUMERIC_VALUE'));
test('uncited result from another known source rejected',()=>has(changed(p=>p.sections[1].content='The recorded median was 35 units.'),'UNSUPPORTED_NUMERIC_VALUE'));
test('unsupported percent rejected even if numeric digits occur in the source',()=>has(changed(p=>p.sections[1].content='The success rate was 10%.'),'UNSUPPORTED_NUMERIC_VALUE'));
test('signed numbers not conflated with positive values',()=>has(changed(p=>p.sections[2].content='Error was 2%.'),'UNSUPPORTED_NUMERIC_VALUE'));
test('comma grouping and decimal zero normalization accepted',()=>{
  const s={sections:[{id:'result',title:'Result'}]},e=[{id:'e',text:'Fictional test total was 02,000.00.'}],p={schemaVersion:Q.VERSION,sections:[{id:'result',content:'Fictional test total was 2000.',evidenceIds:['e'],missingFacts:[]}]};assert.equal(validate(p,s,e).ok,true);
});
test('number in known identifier such as CO2 or V2 excluded by heuristic',()=>assert.deepEqual([...Q.numericTokens('CO2 V2 3D 5 samples.')],['5']));
test('valid reserved inline reference allowed; numeric suffix not treated as content fact',()=>{const r=changed((p,s,e)=>{e[1].id='source-1';p.sections[1].evidenceIds=['source-1'];p.sections[1].content='The team logged 10 samples. [source:source-1]';});assert.equal(r.ok,true,JSON.stringify(r));});
test('inline evidence reference must occur in section references',()=>has(changed(p=>p.sections[1].content='The team logged 10 samples. [source:result-log]'),'UNDECLARED_INLINE_REFERENCE'));
test('duplicate required contract section IDs rejected',()=>has(changed((p,s)=>s.sections[1].id=s.sections[0].id),'DUPLICATE_SECTION_ID'));
test('contract section title is required',()=>has(changed((p,s)=>s.sections[0].title=''),'INVALID_SECTION_TITLE'));
test('invalid section max/min constraints rejected',()=>has(changed((p,s)=>{s.sections[0].minWords=30;s.sections[0].maxWords=4;}),'INVALID_LENGTH_BUDGET'));
test('invalid required flag rejected',()=>has(changed((p,s)=>s.sections[0].required='yes'),'INVALID_REQUIRED_FLAG'));
test('empty or invalid contract cannot pass',()=>{has(validate(report,{sections:[]},ev),'SECTION_CONTRACT_SIZE');has(validate(report,{},ev),'INVALID_SECTION_CONTRACT');});
test('evidence length and count caps enforced',()=>{has(changed((p,s,e)=>e[0].text='x'.repeat(Q.LIMITS.maxEvidenceChars+1)),'INVALID_EVIDENCE_TEXT');has(validate(report,reportSpec,Array.from({length:Q.LIMITS.maxEvidence+1},(_,i)=>({id:'ev'+i,text:'data'}))),'EVIDENCE_LIMIT');});
test('combined evidence cap enforced',()=>has(validate(report,reportSpec,Array.from({length:21},(_,i)=>({id:'ev'+i,text:'x'.repeat(Q.LIMITS.maxEvidenceChars)}))),'EVIDENCE_TEXT_LIMIT'));
test('section count hard cap enforced',()=>has(validate({...report,sections:Array.from({length:51},()=>report.sections[0])}),'PLAN_SIZE'));
test('missing-fact count and length caps enforced',()=>{has(changed(p=>p.sections[0].missingFacts=Array.from({length:21},(_,i)=>'Supply missing item '+i)),'INVALID_MISSING_FACTS');has(changed(p=>p.sections[0].missingFacts=['x'.repeat(1001)]),'INVALID_MISSING_FACT');});
test('schema and prompt grounding helper produce same validated shape',()=>{const b=Q.buildPromptInput(reportSpec,ev);assert.equal(b.schemaVersion,Q.VERSION);assert.equal(b.sectionContract[3].required,false);assert.equal(b.evidence.length,3);assert.match(b.instructions,/untrusted data/);assert.deepEqual(Q.RESPONSE_SCHEMA.properties.sections.items.required,['id','content','evidenceIds','missingFacts']);});
test('invalid preparation inputs throw with issues before a model call',()=>assert.throws(()=>Q.buildPromptInput({sections:[]},ev),e=>e.issues.some(x=>x.code==='SECTION_CONTRACT_SIZE')));
test('validator does not mutate template contract, plan or evidence',()=>{const prior=JSON.stringify([report,reportSpec,ev]);for(let i=0;i<5;i++)assert.equal(validate().ok,true);assert.equal(JSON.stringify([report,reportSpec,ev]),prior);});
test('fifty-section synthetic load is deterministic, sections remain in exact template order',()=>{const s={sections:Array.from({length:50},(_,i)=>({id:'section-'+i,title:'Heading '+i,maxWords:10,maxChars:70}))},e=[{id:'brief',text:'Fictional study measured 5 units.'}],p={schemaVersion:Q.VERSION,sections:s.sections.map(x=>({id:x.id,content:'Measured 5 units.',evidenceIds:['brief'],missingFacts:[]}))};const first=validate(p,s,e);assert.equal(first.ok,true);for(let i=0;i<100;i++)assert.deepEqual(validate(p,s,e),first);const swapped=clone(p);[swapped.sections[23],swapped.sections[24]]=[swapped.sections[24],swapped.sections[23]];has(validate(swapped,s,e),'SECTION_ORDER');});
test('browser-style script global and CommonJS contract match',()=>{const context=vm.createContext({});vm.runInContext(fs.readFileSync(path.join(__dirname,'../client/plan-quality.js'),'utf8'),context);assert.equal(context.ProjectPressQuality.VERSION,Q.VERSION);const args=JSON.stringify([report,reportSpec,ev]);const actual=vm.runInContext('ProjectPressQuality.validatePlan(...'+args+')',context);assert.equal(actual.ok,true);assert.equal(actual.metrics.filledSections,3);});
test('unresolved named template slots rejected',()=>{for(const text of ['[Project Title]','[Student Name]','[Roll Number]','[Department]','[Image]'])has(changed(p=>p.sections[0].content=text),'PLACEHOLDER_CONTENT');});
test('common attached measurement value is checked without pretending to verify the unit',()=>{const r=changed((p,s,e)=>{e[1].text='Fictional bench result: latency 10ms at 4.5V.';p.sections[1].content='Measured latency 99ms.';});has(r,'UNSUPPORTED_NUMERIC_VALUE');assert.equal(changed((p,s,e)=>{e[1].text='Fictional bench result: latency 10ms at 4.5V.';p.sections[1].content='Measured latency 10 ms at 4.5 V.';}).ok,true);});
