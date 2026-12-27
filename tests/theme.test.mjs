import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const code=fs.readFileSync(new URL('../client/theme.js',import.meta.url),'utf8');
function harness(stored,fail=false){
 const root={dataset:{}},attrs={},writes=[]; let loaded,clicked;
 const toggle={setAttribute:(key,val)=>attrs[key]=val,addEventListener:(name,fn)=>{assert.equal(name,'click');clicked=fn}};
 const document={documentElement:root,getElementById:id=>{assert.equal(id,'themeToggle');return toggle},addEventListener:(name,fn)=>{assert.equal(name,'DOMContentLoaded');loaded=fn}};
 const localStorage={getItem:key=>{assert.equal(key,'projectpress.ui-theme.v1');if(fail)throw Error('denied');return stored},setItem:(key,value)=>{if(fail)throw Error('denied');writes.push([key,value])}};
 vm.runInNewContext(code,{document,localStorage});const before=root.dataset.theme;loaded();return{root,attrs,writes,before,click:()=>clicked()};
}
test('defaults to dark and updates the switch before interaction',()=>{
 const x=harness(null);assert.equal(x.before,'dark');assert.equal(x.attrs['aria-pressed'],'false');assert.equal(x.attrs['aria-label'],'Switch to light theme');
 x.click();assert.equal(x.root.dataset.theme,'light');assert.equal(x.attrs['aria-pressed'],'true');assert.equal(x.attrs['aria-label'],'Switch to dark theme');
 assert.deepEqual(x.writes,[['projectpress.ui-theme.v1','light']]);x.click();assert.equal(x.root.dataset.theme,'dark');
});
test('restores a valid saved appearance, rejects arbitrary storage strings and works with storage denied',()=>{
 assert.equal(harness('light').before,'light');assert.equal(harness('dark').before,'dark');assert.equal(harness('<script>').before,'dark');
 const blocked=harness(null,true);blocked.click();assert.equal(blocked.root.dataset.theme,'light');assert.deepEqual(blocked.writes,[]);
});

