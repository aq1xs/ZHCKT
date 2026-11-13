import './nickname.css';

const params=new URLSearchParams(location.search);
const slot=location.pathname.match(/^\/nickname\/([12])$/)?.[1]||params.get('slot');
const root=document.querySelector('#nickname'),name=document.querySelector('#name'),status=document.querySelector('#status');
if(params.has('preview'))document.documentElement.classList.add('preview');
let stopped=false,timer,controller;
function fit(){
  name.style.setProperty('--fit','1');
  if(!name.textContent)return;
  const box=name.getBoundingClientRect();
  const scale=Math.min(1,Math.max(0,root.clientWidth-16)/box.width,Math.max(0,root.clientHeight-8)/box.height);
  name.style.setProperty('--fit',String(scale));
}
function show(value){if(name.textContent!==value){name.textContent=value;fit();}}
async function update(){
  if(stopped)return;
  controller=new AbortController();
  try{
    if(!['1','2'].includes(slot))throw new Error('Choose Nickname 1 or Nickname 2.');
    const response=await fetch('/api/studio/nickname/'+slot,{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(3000)])});
    if(!response.ok)throw new Error('Nickname source unavailable');
    const data=await response.json();if(stopped)return;
    show(data.nickname||'');
    status.textContent=`Nickname ${slot} · ${data.side.toUpperCase()}${data.nickname?'':' · No player selected'}`;
  }catch(error){show('');status.textContent=error.message;}
  finally{if(!stopped)timer=setTimeout(update,1000);}
}
new ResizeObserver(fit).observe(root);
document.fonts.ready.then(fit);
addEventListener('pagehide',()=>{stopped=true;controller?.abort();clearTimeout(timer);});
addEventListener('pageshow',event=>{if(event.persisted){stopped=false;void update();}});
void update();
