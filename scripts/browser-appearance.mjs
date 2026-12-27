import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';

const port=4179, address='http://127.0.0.1:'+port, out='browser-artifacts';
const server=spawn(process.execPath,['scripts/preview.mjs'],{env:{...process.env,PORT:String(port)},stdio:['ignore','ignore','inherit']});
let browser;
async function waitServer(){for(let i=0;i<60;i++){try{if((await fetch(address)).ok)return;}catch{} await new Promise(r=>setTimeout(r,200));}throw Error('Preview did not start');}
async function check(page,theme){const x=await page.evaluate(()=>({theme:document.documentElement.dataset.theme,scroll:document.documentElement.scrollWidth,viewport:innerWidth,visibleSelects:[...document.querySelectorAll('select')].filter(e=>e.getClientRects().length).length}));assert.equal(x.theme,theme);assert.ok(x.scroll<=x.viewport+1,JSON.stringify(x));assert.equal(x.visibleSelects,0,'No visible browser-native select');}
async function choose(page,menu,value){await page.locator('#'+menu+' summary').click();const opt=page.locator('#'+menu+' .project-menu-options').getByRole('button',{name:value,exact:true});await opt.click();assert.equal(await page.locator('#'+menu).evaluate(x=>x.open),false);}
async function capture(page,name){await page.screenshot({path:out+'/'+name+'.png',animations:'disabled'});}
try{
 await mkdir(out,{recursive:true});await waitServer();browser=await chromium.launch({headless:true});
 for(const [name,viewport] of [['desktop',{width:1440,height:900}],['mobile',{width:390,height:844}]]){
  const context=await browser.newContext({viewport,reducedMotion:'reduce',acceptDownloads:true});
  const requested=[];await context.route('**/*',async route=>{const url=new URL(route.request().url());if(url.origin!==address){requested.push(url.origin);return route.abort();}return route.continue();});
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(address);await page.getByRole('heading',{name:'Project report',exact:true}).waitFor();
  await check(page,'dark');await capture(page,name+'-dark-presets');
  await page.locator('#themeToggle').click();await check(page,'light');await page.reload();await page.getByRole('heading',{name:'Project report',exact:true}).waitFor();await check(page,'light');await capture(page,name+'-light-presets');
  await page.locator('#newPreset').click();await page.locator('#presetAdvanced > summary').click();await page.locator('#presetTypeCustom summary').click();await check(page,'light');await capture(page,name+'-light-menu');
  await page.locator('#presetTypeOptions').getByRole('button',{name:'Poster',exact:true}).click();assert.equal(await page.locator('#presetType').inputValue(),'Poster');
  await choose(page,'presetEditorCustom','Microsoft Word');assert.equal(await page.locator('#presetEditor').inputValue(),'Microsoft Word');
  await choose(page,'presetUnitCustom','cm');assert.equal(await page.locator('#presetUnit').inputValue(),'cm');await page.locator('#cancelPreset').click();
  await page.locator('#themeToggle').click();await check(page,'dark');
  await page.locator('.preset-card').filter({has:page.getByRole('heading',{name:'Project report',exact:true})}).getByRole('button',{name:'Use preset',exact:true}).click();
  await page.locator('#samplePrompt').click();assert.match(await page.locator('#prompt').inputValue(),/Fictional/);await check(page,'dark');await capture(page,name+'-report');
  await page.locator('#quickGenerate').click();await page.locator('#projectCompletionNotice').waitFor({state:'visible'});assert.match(await page.locator('#projectCompletionNotice').innerText(),/draft is ready/);
  await choose(page,'savedSortMenu','Newest first');await check(page,'dark');
  await page.locator('.download-trigger').first().click();const popup=page.locator('.download-popover:popover-open');await popup.waitFor();const b=await popup.boundingBox();assert.ok(b&&b.x>=0&&b.y>=0&&b.x+b.width<=viewport.width+1&&b.y+b.height<=viewport.height+1,JSON.stringify(b));
  await capture(page,name+'-dark-download');const dl=page.waitForEvent('download');await popup.getByRole('button',{name:/Word/}).click();const file=await dl;assert.match(file.suggestedFilename(),/\.docx$/i);
  await page.locator('#navConnections').click();await page.locator('#modelConnection').waitFor();await check(page,'dark');await capture(page,name+'-connections');
  assert.deepEqual(errors,[]);assert.deepEqual(requested,[]);await context.close();
 }
 console.log('Desktop and mobile appearance, menus, synthetic generation, download and no egress passed.');
}finally{await browser?.close();server.kill();}
