/* Device-local appearance only. Never reads or stores workspace content. */
(()=>{'use strict';
const root=document.documentElement;
const key='projectpress.ui-theme.v1';
let current='dark';
try{const stored=localStorage.getItem(key);if(stored==='light'||stored==='dark')current=stored;}catch{}
function apply(theme,persist=false){
 current=theme;root.dataset.theme=theme;
 const toggle=document.getElementById('themeToggle');
 if(toggle){const light=theme==='light';toggle.setAttribute('aria-pressed',String(light));toggle.setAttribute('aria-label',light?'Switch to dark theme':'Switch to light theme');toggle.title=light?'Switch to dark theme':'Switch to light theme';}
 if(persist)try{localStorage.setItem(key,theme);}catch{}
}
apply(current);
document.addEventListener('DOMContentLoaded',()=>{
 const toggle=document.getElementById('themeToggle');
 if(!toggle)return;
 apply(current);
 toggle.addEventListener('click',()=>apply(current==='dark'?'light':'dark',true));
});
})();

