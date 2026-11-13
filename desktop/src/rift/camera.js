import './camera.css';
const slot=location.pathname.match(/^\/camera\/([12])$/)?.[1]||new URLSearchParams(location.search).get('slot');
const preview=new URLSearchParams(location.search).has('preview'),root=document.querySelector('#camera'),label=document.querySelector('#status');
if(preview)document.documentElement.classList.add('preview');
let current='',stopped=false,timer,frameTimer,frameController,objectUrl;
function clearSource(){
  clearTimeout(frameTimer);frameController?.abort();root.replaceChildren();
  if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=null;current='';
}
async function updateFrame(key,img){
  if(stopped||current!==key)return;
  frameController=new AbortController();
  try{
    const response=await fetch('/api/studio/camera/'+slot+'/frame?key='+encodeURIComponent(key),{cache:'no-store',signal:AbortSignal.any([frameController.signal,AbortSignal.timeout(4000)])});
    if(stopped||current!==key)return;
    if(response.status===409){clearSource();return;}
    if(response.status!==200){img.removeAttribute('src');return;}
    const next=URL.createObjectURL(await response.blob());
    if(stopped||current!==key){URL.revokeObjectURL(next);return;}
    const old=objectUrl;objectUrl=next;img.src=next;
    if(old)URL.revokeObjectURL(old);
  }catch{if(current===key)img.removeAttribute('src');}
  finally{if(!stopped&&current===key)frameTimer=setTimeout(()=>updateFrame(key,img),125);}
}
const renderMessages={starting:'Starting avatar', 'connecting-discord':'Connecting to Discord', 'discord-disconnected':'Discord disconnected', 'discord-authorization-required':'Authorize Streamkit in Discord', 'streamkit-unavailable':'Streamkit unavailable', 'browser-unavailable':'Microsoft Edge unavailable', 'render-unavailable':'Avatar renderer unavailable'};
async function update(){
  try{
    if(!['1','2'].includes(slot))throw Error('Choose Camera 1 or Camera 2.');
    const response=await fetch('/api/studio/camera/'+slot,{cache:'no-store',signal:AbortSignal.timeout(3000)});
    if(!response.ok)throw Error('Camera source unavailable');
    const camera=await response.json(),url=camera.url||'';
    const key=url?camera.key:'';
    if(key!==current){clearSource();current=key;if(url){
      if(camera.kind==='streamkit'){
        const img=document.createElement('img');img.alt='';img.setAttribute('aria-label',camera.nickname||'Discord avatar');root.append(img);void updateFrame(key,img);
      }else{
        const frame=document.createElement('iframe');frame.src=url;frame.title=camera.nickname||'Camera';frame.allow='autoplay; fullscreen';frame.referrerPolicy='no-referrer';frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');root.append(frame);
      }
    }}
    const status=renderMessages[camera.renderStatus];
    label.textContent=`Camera ${slot} · ${camera.side.toUpperCase()} · ${camera.nickname||'No player selected'}${url?status?' · '+status:'':' · '+(camera.reason||'Camera URL missing')}`;
  }catch(error){clearSource();label.textContent=error.message;}
  finally{if(!stopped)timer=setTimeout(update,1000);}
}
addEventListener('pagehide',()=>{stopped=true;clearTimeout(timer);clearSource();});update();
