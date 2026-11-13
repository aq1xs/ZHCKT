import { api } from './transport.js';
import { esc } from './shared.js';

export function accessUi({actor,dialog,modal,render,toast}) {
  let records=null,loading=false,error='';
  const date=value=>value?new Date(value).toLocaleString():'Без срока';
  async function refresh() {
    loading=true;error='';
    try {records=(await api('/api/access/keys')).keys;} catch(e) {error=e.message;records=[];}
    finally {loading=false;render();}
  }
  modal.addEventListener('close',()=>{if(modal.querySelector('[data-access-secret]'))modal.querySelector('#modal-content').replaceChildren();});
  return {
    reset(){records=null;error='';},
    page() {
      const user=actor(),a=user?.access;
      if(!a)return '<section class="panel"><h2>Облачный доступ не включён</h2></section>';
      const admin=user.cloudRole==='admin';
      if(admin && records===null && !loading)void refresh();
      return `<section class="panel"><div class="panel-head"><h2>Доступ к студии</h2></div><div class="panel-body"><p>${esc(user.username)} · ${admin?'Администратор':'Оператор'}</p><p id="access-state">${a.online?'Доступ подтверждён сервером':'Офлайн-доступ'} · до ${esc(date(a.expiresAt))}</p><p class="helper">После успешной проверки студия работает до 24 часов без интернета. BlueBottle, HUD и камеры работают локально и не отключаются при выходе. Управление ключами требует связи с сервером.</p></div></section>`+
        (admin?`<section class="panel"><div class="panel-head"><h2>Ключи доступа</h2><div class="row"><button data-command="keys-refresh">Обновить</button><button class="primary" data-command="keys-create">Создать ключ</button></div></div><div class="panel-body"><p role="alert">${esc(error)}</p>${loading?'<p>Загрузка…</p>':''}${(records??[]).map(k=>`<div class="access-key"><div class="kv"><b>${esc(k.label)}</b><span>${k.revokedAt?'Отозван':k.expiresAt&&Date.parse(k.expiresAt)<=Date.now()?'Истёк':'Активен'} · ${k.role==='admin'?'Администратор':'Оператор'}</span></div><p><code>${esc(k.prefix)}…</code> · до ${esc(date(k.expiresAt))} · устройств ${k.devices.length} / ${k.maxDevices}</p>${k.devices.map(d=>`<p class="helper">${esc(d.name)} · ${esc(d.id.slice(0,8))} · ${esc(date(d.lastSeen))}</p>`).join('')}${!k.revokedAt?`<div class="row"><button data-command="keys-reset:${esc(k.id)}">Сбросить устройства</button><button data-command="keys-revoke:${esc(k.id)}">Отозвать</button></div>`:''}</div>`).join('')}</div></section>`:'');
    },
    async command(cmd,id) {
      if(cmd==='keys-refresh')return refresh();
      if(cmd==='keys-create') {
        dialog('Новый ключ доступа','<label class="field">Получатель<input name="label" maxlength="80" required></label><label class="field">Права<select name="role"><option value="operator">Оператор · локальная студия</option><option value="admin">Администратор · управление ключами</option></select></label><label class="field">Количество устройств<input name="maxDevices" type="number" min="1" max="20" value="1" required></label><label class="field">Действует до<input name="expiresAt" type="datetime-local"></label><p class="helper">Пустой срок — бессрочный ключ. Полный ключ будет показан один раз.</p><p id="key-error" role="alert"></p>','Создать');
        modal.querySelector('form').onsubmit=async e=> {
          e.preventDefault();e.submitter.disabled=true;
          try {
            const v=Object.fromEntries(new FormData(e.target)),result=await api('/api/access/keys','POST',{
              label:v.label.trim(),role:v.role,maxDevices:Number(v.maxDevices),expiresAt:v.expiresAt?new Date(v.expiresAt).toISOString():null,
            });
            modal.querySelector('#modal-content').innerHTML=`<div data-access-secret><h2>Ключ создан</h2><p>Скопируйте ключ и передайте получателю лично. После закрытия полный ключ больше не показывается.</p><label class="field">Ключ доступа<input id="issued-access-key" readonly value="${esc(result.key)}" spellcheck="false"></label><div class="row"><button id="copy-access-key" class="primary">Скопировать</button><button data-command="close-modal">Готово</button></div><p id="copy-access-status" role="status"></p></div>`;
            modal.querySelector('#copy-access-key').onclick=async()=>{try{await navigator.clipboard.writeText(result.key);modal.querySelector('#copy-access-status').textContent='Скопировано';}catch{modal.querySelector('#issued-access-key').select();modal.querySelector('#copy-access-status').textContent='Нажмите Ctrl+C';}};
            await refresh();
          } catch(e2) {modal.querySelector('#key-error').textContent=e2.message;e.submitter.disabled=false;}
        };
      } else if(cmd==='keys-revoke' || cmd==='keys-reset') {
        const k=records?.find(k=>k.id===id);if(!k)return;
        const revoke=cmd==='keys-revoke';
        dialog(revoke?'Отозвать ключ?':'Сбросить устройства?',`<p>${esc(k.label)}</p><p>${revoke?'Повторный вход по этому ключу станет невозможен.':'Устройства потребуется активировать ключом заново.'} Подключённая студия узнает об изменении при следующей проверке, обычно в течение 5 минут. Без связи ранее подтверждённый доступ сохраняется до конца 24-часового срока.</p><p id="key-error" role="alert"></p>`,'Подтвердить');
        modal.querySelector('form').onsubmit=async e=>{e.preventDefault();e.submitter.disabled=true;try{await api('/api/access/keys/'+id+'/'+(revoke?'revoke':'reset-devices'),'POST',{});modal.close();toast('Доступ обновлён');await refresh();}catch(e2){modal.querySelector('#key-error').textContent=e2.message;e.submitter.disabled=false;}};
      }
    },
  };
}
