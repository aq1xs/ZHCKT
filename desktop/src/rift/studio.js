import { api, session, setToken, serverOrigin, openOverlay } from './transport.js';
import { esc, active, team, score, locks, champion, crest, connect, catalog, portrait, clock, participantIds } from './shared.js';
import { setupCompetition, competitionBracket, statisticsPage, matchDialog, roundFields, roundPayload, updateRoundFields } from './competition.js';
import './competition.css';
import { livePlayerKey, duelPlayer } from './live-presentation.js';
import { accessUi } from './access.js';
import { predictionNames, predictionsCsv } from './prediction-export.js';
const data = await catalog();
let state, revision = 0, snapshot, status = {}, draftFeed = {}, page = location.hash.slice(1) || 'studio', connected = false;
const main = document.querySelector('#main'), modal = document.querySelector('#modal');
let stopConnection, dirty = false, draftRevision, modalRevision, reloadEditor, actor, renderHeld = false;
let cloudStatus, cloudLoading = false, predictionExport;
let authMethod={method:'key'},authPoll,cloudPoll;
const access=accessUi({actor:()=>actor,dialog,modal,render:()=>{if(page==='access')render();},toast});
function cloudPanel() {
  if (!cloudStatus && !cloudLoading) {
    cloudLoading = true;
    api('/api/cloud/status').then(value => { cloudStatus=value; if(['connection','tournaments'].includes(page)) render(); })
      .catch(error => { cloudStatus={error:error.message}; if(['connection','tournaments'].includes(page)) render(); }).finally(()=>{cloudLoading=false;});
  }
  const c=cloudStatus;
  return panel('Cloud publication', !c ? '<p>Checking cloud connection…</p>' :
    `<div class="kv"><span>Public API</span><code>${esc(c.origin || 'Not configured')}</code></div><p>${esc(c.error || (c.enabled ? c.pending ? 'Ожидает отправки в облако' : 'Опубликовано · версия ' + c.version : 'Отключено'))}</p><p class="helper">Последняя публикация: ${esc(c.lastSuccess ? new Date(c.lastSuccess).toLocaleString() : '—')}. Турнир для главной выбирается кнопкой в разделе Tournaments. Предыдущие публикации сохраняются в архиве.</p><div class="row wrap">${button('Обновить статус','cloud-status')}${actor?.role==='owner'&&c.enabled ? button('Отправить изменения','cloud-sync')+button('Посмотреть пикемы','cloud-predictions') : ''}</div>`);
}
function downloadJson(value,name) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
async function showPredictions(id) {
  const t=state.tournaments.find(t=>t.id===(id||state.tournamentId));
  if(!t||t.origin!=='zhckt')throw new Error('Выберите опубликованный турнир ЖЦКТ.');
  predictionExport=await api('/api/cloud/tournaments/'+t.id+'/predictions/export');
  const data=predictionExport;
  dialog('Пикемы · '+esc(t.name),`<p>Прогнозов: <b>${data.predictions.length}</b>. В каждой строке — ник зрителя и его расстановка.</p><div class="row wrap">${button('Скачать CSV (Excel)','prediction-csv','','type="button"')}${button('Скачать JSON','prediction-json','','type="button"')}</div>${data.predictions.length?`<div class="table-scroll"><table><thead><tr><th>Зритель</th>${(data.format==='single'?['1','2','3–4','3–4','5–8','5–8','5–8','5–8']:['1','2','3','4','5–6','5–6','7–8','7–8']).map(p=>'<th>'+p+'</th>').join('')}<th>Очки</th></tr></thead><tbody>${data.predictions.map(p=>'<tr><td>'+esc(p.nickname)+'</td>'+predictionNames(p,data.participants).map(name=>'<td>'+esc(name)+'</td>').join('')+'<td>'+esc(p.points??'—')+'</td></tr>').join('')}</tbody></table></div>`:'<p class="helper">Зрители ещё не оставили прогнозов.</p>'}`,'Закрыть');
  $('#modal-form').onsubmit=e=>{e.preventDefault();modal.close();};
}
async function login() {
  stopConnection?.(); clearInterval(authPoll);clearInterval(cloudPoll); connected = false; state = null; actor=null;dirty=false;modal.close();access.reset();cloudStatus=null;
  $('#nav').innerHTML = '';predictionExport=null;
  const key=authMethod.method==='key';
  main.innerHTML = '<section class="panel login-panel"><div class="eyebrow">ZHCKT BROADCAST STUDIO</div><h1>'+(key?'Вход по ключу':'Organizer sign in')+'</h1><p>'+(key?'Введите ключ, полученный от администратора. Для первого входа нужен интернет.':'Use your existing ZHCKT server account.')+'</p><form id="login-form">'+(key?'<label class="field">Ключ доступа<input type="password" name="key" autocomplete="off" spellcheck="false" required autofocus placeholder="zhckt_…"></label><p class="helper">Подтверждённый вход сохраняется до 24 часов офлайн.</p>':'<label class="field">Username<input name="username" autocomplete="username" required autofocus></label><label class="field">Password<input type="password" name="password" autocomplete="current-password" required></label>')+'<p id="login-error" role="alert"></p><button class="primary full">'+(key?'Войти':'Sign in')+'</button></form></section>';
  $('#login-form').onsubmit = async e => {
    e.preventDefault(); e.submitter.disabled = true;
    try { const values=Object.fromEntries(new FormData(e.target));if(key)values.key=values.key.trim();const result = await api(key?'/api/auth/key':'/api/auth/login', 'POST', values); e.target.reset();setToken(result.token); await boot(); }
    catch (error) { $('#login-error').textContent = error.message; }
    finally { e.submitter.disabled = false; }
  };
}
async function boot() {
  try {
    actor = await api('/api/auth/me'); receive(await api('/api/studio/state'));
    clearInterval(authPoll);
    clearInterval(cloudPoll);
    cloudPoll=setInterval(async()=>{if(!cloudStatus?.pending||cloudLoading)return;cloudLoading=true;try{cloudStatus=await api('/api/cloud/status');if(['connection','tournaments'].includes(page))render();}catch{}finally{cloudLoading=false;}},10_000);
    if(actor.access) authPoll=setInterval(async()=>{try{actor=await api('/api/auth/me');const el=$('#access-state');if(el)el.textContent=(actor.access.online?'Доступ подтверждён сервером':'Офлайн-доступ')+' · до '+new Date(actor.access.expiresAt).toLocaleString();}catch(error){if(error.status===401 || error.status===403){setToken(null);await login();$('#login-error').textContent=error.message;}}},60_000);
    stopConnection?.();
    stopConnection = connect(async msg => {
      try { receive(msg.state ? await api('/api/studio/state') : msg); }
      catch (error) { if (error.status === 401) { setToken(null); await login(); } else toast(error.message, true); }
    }, value => { connected = value; updateStatus(); });
  } catch (error) { if (error.status === 401) setToken(null); await login(); $('#login-error').textContent = error.message; }
}
const pages = { statistics: ['Statistics', 'M4 20V10 M10 20V4 M16 20v-8 M22 20H2'], studio: ['Studio', 'M3 4h18v13H3z M8 21h8 M12 17v4'], tournaments: ['Tournaments', 'M8 3h8v7a4 4 0 0 1-8 0z M8 5H4v3a4 4 0 0 0 4 4 M16 5h4v3a4 4 0 0 1-4 4 M12 14v6 M7 21h10'], teams: ['Teams & players', 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 4a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-4-4'], bracket: ['Bracket', 'M3 3h5v5H3z M3 16h5v5H3z M16 9h5v6h-5z M8 5h4v7h4 M8 18h4v-6'], draft: ['Picks & bans', 'M5 3l14 18 M19 3L5 21 M3 5l4-2 M17 3l4 2 M3 19l4 2 M17 21l4-2'], settings: ['HUD appearance', 'M3 4h18v14H3z M7 21h10 M12 18v3 M7 8h4v6H7z M14 8h3 M14 12h3'], connection: ['Connection', 'M9 3v5 M15 3v5 M6 8h12v4a6 6 0 0 1-12 0z M12 18v4'] };
const $ = s => document.querySelector(s);
function toast(message, error = false) { const el = $('#toast'); el.textContent = message; el.className = `show ${error ? 'error' : ''}`; clearTimeout(toast.timer); toast.timer = setTimeout(() => el.className = '', 4500); }
async function action(action, payload = {}, commitsForm = false) {
  if (!connected) throw new Error('Studio connection lost.');
  const expected = modal.open ? modalRevision : dirty ? draftRevision : revision;
  try {
    const result = await api('/api/studio/action', 'POST', { action, payload, revision: expected });
    if (commitsForm) dirty = false;
    else if (dirty) draftRevision = result.revision;
    receive(result); return result;
  } catch (error) {
    if (error.status === 409) {
      const fresh = await api('/api/studio/state'); receive(fresh);
      if (modal.open && !$('#editor-conflict')) $('#modal-form').insertAdjacentHTML('beforeend', '<div id="editor-conflict" class="notice" role="alert">Data changed. Your input is preserved. <button type="button" data-command="reload-editor">Load latest data</button></div>');
    }
    throw error;
  }
}
function receive(msg) {
  snapshot = msg.snapshot; status = msg.status; draftFeed = msg.draftFeed || {};
  if (msg.state) { state = msg.state; revision = msg.revision; if (!dirty) render(); }
  updateStatus(); updateDraftFeed();
}

function updateStatus() {
  const el = $('#connection'), bb = status.bluebottle;
  el.className = `connection ${connected ? status.source === 'demo' ? 'demo' : status.connected ? 'live' : '' : ''}`;
  el.textContent = !connected ? 'Server unavailable · reconnecting' : status.source === 'demo' ? 'DEMO · synthetic data' : status.driver === 'bluebottle' ? status.connected ? bb.paused ? 'BlueBottle · paused' : 'BlueBottle · live' : !bb.relay ? 'BlueBottle · not running' : bb.connected ? 'BlueBottle · waiting for match' : 'BlueBottle · client disconnected' : status.connected ? 'Gamesense connected' : 'Waiting for Gamesense';
  const stats = $('#packet-count'); if (stats) stats.textContent = status.packets || 0;
  const feed = $('#feed-detail'); if (feed) feed.textContent = status.driver === 'bluebottle' ? `${bb.reason}. ${bb.unbound ? 'HUD shows the current game without a series binding. Result capture requires both participants.' : bb.connected && !bb.stale ? bb.mapping || '' : ''}${status.connected ? ' · ' + clock(snapshot?.game?.time) : ''}` : status.connected ? `Last snapshot: ${clock(snapshot?.game?.time)} · ${status.schema}` : 'Waiting for Companion data';
  const bbStatus = $('#bluebottle-status'); if (bbStatus) bbStatus.textContent = bb?.relay ? bb.connected ? 'Relay and client connected' : 'Relay running · client disconnected' : 'Relay not running';
  updateDuelFocus();
}
function updateDuelFocus() {
  const host = $('#duel-focus'); if (!host) return;
  const enabled = active(state).tournament?.mode === '1v1' && status.source === 'live' && status.bluebottle?.unbound;
  const multi = ['blue','red'].some(side=>(snapshot?.teams?.[side]?.players?.length || 0)>1);
  const html = enabled && multi ? `<div class="divider"></div><h3>1v1 preview players</h3><p class="helper">The current game has multiple players per side. Choose who appears in the duel HUD. Tournament participants and results stay unchanged.</p><div class="form-grid">${['blue','red'].map(side=>{
    const players=snapshot?.teams?.[side]?.players || [], chosen=duelPlayer(snapshot,side,state.settings);
    const saved=state.settings[side==='blue'?'duelBlue':'duelRed'];
    return `<label class="field">${side==='blue'?'Blue':'Red'} side<select data-duel-focus="${side}" aria-label="${side} duel player" ${players.length===1?'disabled':''}><option value="">${saved&&!chosen?'Previous player unavailable — select again':'Select a player'}</option>${players.map(p=>`<option value="${esc(livePlayerKey(p))}" ${p===chosen?'selected':''}>${esc(p.summoner||p.name)} · ${esc(p.champion)}</option>`).join('')}</select></label>`;
  }).join('')}</div>` : '';
  if (host.dataset.content !== html && !host.contains(document.activeElement)) { host.innerHTML=html; host.dataset.content=html; }
}
const heading = (eyebrow, title, sub, buttons = '') => `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><div class="subtitle muted">${sub}</div></div><div class="header-buttons">${buttons}</div></div>`;
const button = (text, command, cls = '', attrs = '') => `<button class="${cls}" data-command="${command}" ${attrs}>${text}</button>`;
const panel = (title, body, extra = '') => `<section class="panel"><div class="panel-head"><h2>${title}</h2>${extra}</div><div class="panel-body">${body}</div></section>`;
function tournamentSelect() { return `<select aria-label="Active tournament" id="tournament-select" class="tournament-picker">${state.tournaments.map(t => `<option value="${t.id}" ${t.id === state.tournamentId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`; }
const format = t => `${t.origin === 'zhckt' ? 'ZHCKT · ' : 'FLEXIBLE · '}${t.mode} · ${t.fearless ? 'FEARLESS ' : ''}BO${t.bestOf}`;
const overlayUrl = scene => `${serverOrigin}/overlay${scene ? '?scene=' + scene : ''}`;
function sourceButtons() { return `<div class="segmented">${['live', 'demo'].map(s => button(s === 'live' ? 'LIVE' : 'DEMO', `source:${s}`, state.settings.source === s ? 'selected' : '')).join('')}</div>`; }
function sceneButtons() { return `<div class="segmented">${[['ingame', 'In game'], ['draft', 'Draft'], ['hidden', 'Hide']].map(([s, n]) => button(n, `scene:${s}`, state.settings.scene === s ? 'selected' : '')).join('')}</div>`; }
function matchCard() {
  const { tournament: t, match: m } = active(state); if (!m) return '<p>Create a series or bracket to select participants.</p>' + button('+ Create series', 'new-series', 'full');
  return `<div class="row spread"><span class="match-header">${m.bracket ? `ROUND ${m.round + 1}` : 'ACTIVE SERIES'}</span><span class="badge ${m.resolved ? 'green' : ''}">${m.resolved ? 'FINISHED' : 'BO' + m.bestOf}</span></div><div class="match-vs">${[0, 1].map((i) => `${i ? `<div class="match-score">${score(m, m.teamIds[0])}<span class="muted">:</span>${score(m, m.teamIds[1])}<small>${m.resolved ? 'FINAL' : 'GAME ' + (m.games.length + 1)}</small></div>` : ''}<div class="team-block">${t.mode === '1v1' ? '' : crest(team(state, m.teamIds[i]), i ? 'yellow' : '')}<strong>${esc(team(state, m.teamIds[i]).tag || 'TBD')}</strong></div>`).join('')}</div><div class="kv"><span>Mode</span><span>${t.mode === '1v1' ? 'ARAM · 1v1' : 'Summoner’s Rift · 5v5'}</span></div><div class="kv"><span>Fearless</span><span>${m.fearless ? t.mode === '1v1' ? [3, 5].includes(m.bestOf) ? 'Winner lock · BO' + m.bestOf : 'Off for this series length' : 'Team lock' : 'Off'}</span></div><div class="divider"></div><div class="stack">${button('Draft control →', 'page:draft', 'full')}${t.origin === 'zhckt' && t.status === 'ready' ? button('Start tournament', 'start', 'primary full') : ''}${button('Record result', 'result', 'primary full', m.resolved || !m.teamIds.every(Boolean) ? 'disabled' : '')}</div>`;
}
function cameraPanel(){
  const sources=['blue','red'].map((side,i)=>{
    const links=['camera','nickname'].map(kind=>'<div class="obs-link"><code>'+esc(serverOrigin+'/'+kind+'/'+(i+1))+'</code>'+button('Copy','copy-'+kind+':'+(i+1),'small','aria-label="Copy '+kind+' '+(i+1)+' URL"')+'</div>').join('');
    return links+'<label class="field">Camera / Nickname '+(i+1)+' · '+side+' side<select data-camera-side="'+side+'"><option value="">Automatic · sole player on this side</option>'+state.players.map(p=>'<option value="'+p.id+'" '+(state.settings[side==='blue'?'cameraBlue':'cameraRed']===p.id?'selected':'')+'>'+esc(p.name)+'</option>').join('')+'</select></label>';
  }).join('');
  return panel('OBS cameras & nicknames','<p class="helper">Source 1 follows blue side; source 2 follows red side. Nicknames use the player’s Broadcast name, even without a camera.</p>'+sources+'<p class="helper">Nickname sources: 600 × 100, transparent background. For 5v5 select a player belonging to that side. Streamkit avatars: 560 × 620; keep Discord running.</p>');
}
function studio() {
  const { tournament: t, match: m } = active(state);
  return heading('BROADCAST CONTROL', 'Ready to broadcast.', 'One workspace. Your broadcast under control.', `${tournamentSelect()}${button('↗ Open OBS overlay', 'open-overlay')}`) +
  `<div class="stat-row"><div class="stat"><div class="stat-label">TOURNAMENT</div><strong>${esc(t?.name || 'Not selected')}</strong><small>${t ? format(t) : 'Create a tournament'}</small></div><div class="stat"><div class="stat-label">CURRENT SERIES</div><strong>${m ? `${esc(team(state, m.teamIds[0]).tag)} <span class="muted">vs</span> ${esc(team(state, m.teamIds[1]).tag)}` : 'No series'}</strong><small>${m ? `${m.games.length} games recorded · BO${m.bestOf}` : 'Select participants'}</small></div><div class="stat"><div class="stat-label">BROADCAST SOURCE</div><strong>${state.settings.source === 'demo' ? '<span style="color:#f5c542">Demo mode</span>' : 'Live telemetry'}</strong><small>${state.settings.source === 'demo' ? 'Synthetic data · DEMO label on HUD' : 'BlueBottle → ZHCKT → OBS'}</small></div></div>` +
  `<div class="studio-grid"><div><section class="panel"><div class="panel-head"><div class="row"><h2>Broadcast preview</h2><span class="badge">${state.settings.source === 'demo' ? 'DEMO' : 'PROGRAM'}</span></div>${sceneButtons()}</div><div class="preview-wrap"><iframe title="HUD preview" src="${serverOrigin}/overlay.html?preview=1"></iframe></div><div class="preview-toolbar"><span>↳ OBS output follows this preview</span><span>16:9 / 1080P</span></div></section><div class="grid two" style="margin-top:18px">${panel('Data source', `<div class="row spread"><span class="helper">Broadcast mode</span>${sourceButtons()}</div><div class="source-card ${status.connected ? 'connected' : ''}"><div class="row"><span class="dot"></span>BlueBottle spectator</div><p id="feed-detail"></p></div><div id="duel-focus"></div>`, '<span class="mini-label">INPUT 01</span>')}${panel('OBS browser source', `<div class="helper">Add a Browser source at 1920 × 1080.</div><div class="obs-link"><code>${overlayUrl()}</code>${button('Copy', 'copy-overlay', 'small')}</div>`, '<span class="mini-label">OUTPUT 01</span>')}</div></div><div class="studio-aside">${cameraPanel()}${panel('On-air match', matchCard(), '<span class="status-dot" style="background:var(--accent)"></span>')}${panel('Quick actions', `<div class="stack">${button('＋ New series', 'new-series', 'ghost full')}${button('⇄ Swap sides', 'swap', 'ghost full', !m || m.resolved ? 'disabled' : '')}${button('Customize overlay →', 'page:settings', 'ghost full')}</div><div class="divider"></div><div class="helper">Picks, Fearless history and series scores are saved automatically.</div>`)}</div></div>`;
}
function tournaments() {
  if(!cloudStatus&&!cloudLoading)cloudPanel();
  const c=cloudStatus,published=new Set(c?.tournamentIds??[]);
  return heading('COMPETITION', 'Tournaments', 'Турнир для эфира и главный турнир сайта выбираются отдельно.', button('+ Create tournament', 'new-tournament', 'primary'))+
    (c?.error?`<p class="notice" role="status">${esc(c.error)} ${button('Обновить статус','cloud-status','small')}</p>`:'')+
    `<div class="cards">${state.tournaments.map(t=>{
      const queued=c?.pending&&c.requestedFeaturedTournamentId===t.id,featured=c?.featuredTournamentId===t.id;
      return `<article class="entity-card">${crest({name:t.name,tag:t.mode,logo:t.logo})}<h2>${esc(t.name)}</h2><p>${format(t)}</p><div class="kv"><span>Series</span><span>${t.matches.length}</span></div>${queued?'<p class="badge gold">Ожидает публикации на главной</p>':featured?'<p class="badge green">Главный турнир сайта</p>':published.has(t.id)?'<p class="badge">В архиве сайта</p>':''}<div class="actions">${button(t.id===state.tournamentId?'✓ Для эфира':'Выбрать для эфира','select-tournament:'+t.id,t.id===state.tournamentId?'primary small':'small')}${button('Edit','edit-tournament:'+t.id,'small ghost')}${actor?.role==='owner'&&t.origin==='zhckt'?button('Опубликовать и сделать главным на сайте','cloud-publish:'+t.id,'small full',!c?.enabled?'disabled':'')+(published.has(t.id)?button('Посмотреть / выгрузить пикемы','cloud-predictions:'+t.id,'small full'):''):''}</div></article>`;
    }).join('')}</div>`;
}
function teamsPage() { return heading('ROSTER MANAGEMENT', 'Teams & players', 'Shared player and team library. Register participants in the tournament panel above.', button('+ Player', 'new-player') + button('+ Team', 'new-team', 'primary')) + `<div class="cards">${state.teams.map(t => `<article class="entity-card"><div class="row spread">${crest(t)}<span class="badge">${state.players.filter(p => p.teamId === t.id).length} PLAYERS</span></div><h2>${esc(t.name)}</h2><p>${esc(t.tag)}</p>${button('Edit', 'edit-team:' + t.id, 'small ghost')}</article>`).join('')}</div><section class="panel" style="margin-top:24px"><div class="panel-head"><h2>Player library</h2><span class="badge">${state.players.length} PLAYERS</span></div>${state.players.length ? `<div class="table-scroll"><table><thead><tr><th>PLAYER</th><th>TEAM</th><th>ROLE</th><th>RIOT ID</th><th>REGION</th><th></th></tr></thead><tbody>${state.players.map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${esc(state.teams.find(t => t.id === p.teamId)?.name || 'No team')}</td><td>${esc(p.role || '—')}</td><td>${esc(p.riotId || '—')}</td><td>${esc(p.region)}</td><td>${button('Edit', 'edit-player:' + p.id, 'small')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Add players to show their broadcast names in the HUD.</div>'}</section>`; }
function participantsPanel() {
  if (!active(state).tournament) return '';
  const { tournament: t } = active(state), ids = participantIds(t), solo = t.mode === '1v1';
  return panel(`${esc(t.name)} · ${solo ? 'Players' : 'Teams'}`, `<p class="helper">${solo ? 'Register individual players for this ARAM tournament. A team is optional.' : 'Register teams for this tournament. Other teams remain available in the shared library.'} Series and brackets use only this list.</p><div class="row wrap">${ids.map(id => `<span class="badge">${esc(team(state, id).name)}</span>`).join('') || '<span class="muted">No participants registered</span>'}</div><div class="actions">${button('Manage participants', 'participants', 'primary')}${button(solo ? '+ Add player' : '+ Add team', solo ? 'new-player' : 'new-team')}</div>`, tournamentSelect());
}
function participantsModal() {
  const { tournament: t } = active(state), ids = participantIds(t), used = new Set(t.matches.flatMap(m => m.teamIds).filter(Boolean));
  const candidates = t.mode === '1v1' ? state.players.filter(p => !ids.includes(p.teamId)).map(p => ({ id: p.id, name: p.name })) : state.teams;
  const entries = [...ids.map(id => team(state, id)), ...candidates.filter(p => !ids.includes(p.id))];
  dialog('Tournament participants', `<p class="helper">${t.mode === '1v1' ? 'Select players' : 'Select teams'} for ${esc(t.name)}. Entries already used in a series stay registered.</p>${entries.map(p => `<label class="check"><input name="participant" type="checkbox" value="${p.id}" ${ids.includes(p.id) ? 'checked' : ''} ${used.has(p.id) ? 'disabled' : ''}>${esc(p.name)}${used.has(p.id) ? ' · in a series' : ''}</label>`).join('') || '<p>Create players or teams first.</p>'}`);
  bindModal(f => action('participants', { participantIds: [...used, ...new FormData(f).getAll('participant')] }));
}
function bracketPage() {
  const { tournament: t } = active(state);
  if (!t) return heading('BRACKET', 'Create a tournament first', '', button('Create tournament', 'new-tournament', 'primary'));

  if (t.origin === 'zhckt') return competitionBracket(t.competition);
  return heading('TOURNAMENT BRACKET', 'Road to the final', t.origin === 'zhckt' ? `${t.format === 'double' ? 'Double' : 'Single'} elimination · ZHCKT server` : 'Single elimination · winners advance to the next round.', tournamentSelect() + button('+ Create bracket', 'new-bracket', 'primary', t.rounds.length ? 'disabled' : '')) + (t.rounds.length ? `<section class="panel"><div class="bracket">${t.rounds.map((round, i) => `<div class="bracket-round"><h3>${t.origin === 'zhckt' ? esc(t.roundLabels[i]) : i === t.rounds.length - 1 ? 'FINAL' : `ROUND ${i + 1}`}</h3><div class="round-matches">${round.map(id => { const m = t.matches.find(x => x.id === id); return `<div class="bracket-match ${state.matchId === id ? 'active' : ''}"><div class="round-name">BO${m.bestOf} ${m.bye ? '· BYE' : m.resolved ? '· FINAL' : ''}</div>${m.teamIds.map(tid => `<div class="bracket-side ${tid && m.winner === tid ? 'winner' : ''}"><span>${esc(tid ? team(state, tid).name : 'Waiting / BYE')}</span><b>${score(m, tid)}</b></div>`).join('')}${button(state.matchId === id ? 'On air' : 'Select series', 'select-match:' + id, 'small full', !m.teamIds.every(Boolean) ? 'disabled' : '')}</div>`; }).join('')}</div></div>`).join('')}</div></section>` : '<div class="empty panel">Select participants, to create a bracket.<p>List order determines seeding. Incomplete brackets receive byes.</p></div>') + `<section class="panel" style="margin-top:22px"><div class="panel-head"><h2>Tournament series</h2>${button('+ Standalone series', 'new-series', 'small')}</div><div class="table-scroll"><table><thead><tr><th>SERIES</th><th>SCORE</th><th>STATUS</th><th></th></tr></thead><tbody>${t.matches.filter(m => m.teamIds.some(Boolean)).map(m => `<tr><td>${esc(team(state, m.teamIds[0]).name)} / ${esc(team(state, m.teamIds[1]).name)}</td><td>${score(m, m.teamIds[0])} : ${score(m, m.teamIds[1])}</td><td>${m.resolved ? 'Finished' : 'Waiting / on air'}</td><td>${button('Select', 'select-match:' + m.id, 'small')}</td></tr>`).join('')}</tbody></table></div></section>`;
}
function draftConnectionPanel(m) {
  const bb=draftFeed.source==='bluebottle',label=bb?'BlueBottle':'Companion';
  return panel(label+' draft', `<p class="helper">${bb?'Picks, bans, blue/red sides and phase timer come directly from BlueBottle. Saving picks into a series requires both participants to match their full Riot IDs.':status.ingestEnabled?'Companion draft receiver is enabled.':'Companion is disabled; manual draft is available.'}</p><div class="row wrap">${button('Auto · '+label,'draft-source:auto',draftFeed.auto?'primary':'',state.settings.source!=='live'?'disabled':'')}${button('Manual mode','draft-source:manual',!draftFeed.enabled?'selected':'')}${bb?'':['blue','red'].map(side=>button('Client team → '+side,'draft-source:'+side)).join('')}</div><p id="draft-feed-status" class="helper"></p><div id="draft-feed-preview" class="draft-feed-preview"></div><div class="row wrap">${button('Save locked picks','draft-capture','',!draftFeed.enabled||!draftFeed.mapping?.ready||draftFeed.stale?'disabled':'')}${button('Reset incoming draft','draft-source:reset','ghost')}${button('Inspect client data','inspect-draft','small')}</div><p class="helper">Choose Draft to show this source on air. Empty sides remain empty; no result is saved automatically.</p>`);
}
function updateDraftFeed() {
  const el = $('#draft-feed-status'), preview = $('#draft-feed-preview');
  if (!el || !preview) return;
  const f = draftFeed, packet = f.latest, bb=f.source==='bluebottle', driver=bb?'BlueBottle':'LCU Server';
  const capture=$('[data-command="draft-capture"]'),size=active(state).tournament?.mode==='1v1'?1:5;
  if(capture)capture.disabled=!f.enabled||f.stale||f.auto&&!f.mapping?.ready||!['blue','red'].every(side=>f.draft?.[side]?.players?.length===size&&f.draft[side].players.every(p=>p.locked&&p.pick&&!p.pick.startsWith('#')));
  el.textContent = `${driver} ${f.connected?'connected':'disconnected'} · ${f.packets || 0} events${packet ? ' · ' + packet.phase : ' · waiting for champion select'}${f.enabled ? f.stale ? ' · no fresh updates' : ' · '+driver+' on air' : ' · manual draft on air'}${f.auto ? ' · AUTO: ' + (f.mapping?.reason || 'waiting') : ''}${f.error ? ' · ' + f.error : ''}`;
  preview.innerHTML = packet ? (bb?['blue','red']:['myTeam','theirTeam']).map((side, i) => `<div><b>${bb?(i?'Red side':'Blue side'):(i?'Opponent':'Client team')}</b><div class="draft-feed-players">${packet[side].players.map(p => `<span>${portrait(data, p.pick)}<small>${esc(p.displayName || p.name || p.riotId || 'Slot ' + (p.cellId + 1))}<br>${esc(p.pick || '—')} ${p.pick ? p.locked ? '✓' : '(hovering)' : ''}</small></span>`).join('') || '<small>Roster unavailable</small>'}</div></div>`).join('') : '<p class="helper">Picks and bans appear after entering champion select.</p>';
}
function draftPage() {
  const { tournament: t, match: m } = active(state);
  if (!m) return heading('DRAFT CONTROL', 'Picks & bans', 'Select a series in the bracket.', button('New series', 'new-series', 'primary'));
  const n = t.mode === '1v1' ? 1 : 5;
  return heading('DRAFT CONTROL', 'Every pick matters.', `Game ${m.games.length + 1} · ${format({ ...t, bestOf: m.bestOf, fearless: m.fearless })} · ${draftFeed.enabled ? draftFeed.source==='bluebottle'?'BlueBottle':'Companion' : 'manual control'}`, button('Show draft on air', 'scene:draft') + button('Game result', 'result', 'primary', m.resolved ? 'disabled' : '')) + draftConnectionPanel(m) + `<form id="draft-form"><fieldset ${draftFeed.enabled ? 'disabled' : ''} class="draft-fields"><div class="grid two">${['blue', 'red'].map((side, i) => panel(`<span style="color:var(--${side})">${i ? 'YELLOW' : 'BLUE'} SIDE</span> · ${esc(team(state, m.teamIds[i]).name)}`, `<h3>Picks</h3>${Array.from({ length: n }, (_, j) => `<div class="pick-fields">${portrait(data, m.draft[side].picks[j])}<input aria-label="${side} pick ${j + 1}" name="${side}-pick-${j}" list="champions-${side}" value="${esc(m.draft[side].picks[j] || '')}" placeholder="Select a champion" ${m.resolved ? 'disabled' : ''}></div>`).join('')}<div class="divider"></div><label class="field">Bans, separated by commas<input name="${side}-bans" value="${esc(m.draft[side].bans.join(', '))}" placeholder="Ahri, Akali, Jax" ${m.resolved ? 'disabled' : ''}></label><h3>Fearless · series history</h3>${locks(t, m, m.teamIds[i]).map(g => `<div class="fearless-row">GAME ${g.game} ${g.champions.map(c => portrait(data, c)).join('')}</div>`).join('') || '<p class="helper">No champions locked yet.</p>'}`)).join('')}</div>${['blue', 'red'].map((side, i) => { const blocked = new Set(t.mode === '1v1' ? locks(t, m, m.teamIds[i]).flatMap(g => g.champions.map(c => champion(data, c)?.id)) : []); return `<datalist id="champions-${side}">${Object.values(data.champions).filter(c => !blocked.has(c.id)).map(c => `<option value="${esc(c.id)}">${esc(c.name)}${c.nameRu ? ' / ' + esc(c.nameRu) : ''}</option>`).join('')}</datalist>`; }).join('')}<div class="row spread" style="margin-top:18px"><label class="field" style="max-width:180px">Phase timer, seconds<input type="number" name="seconds" min="0" max="180" value="${m.draft.seconds}"></label><div class="row">${button(m.draft.endsAt ? 'Pause timer' : 'Start timer', m.draft.endsAt ? 'timer:pause' : 'timer:start', '', 'type="button"' + (m.resolved ? ' disabled' : ''))}<button class="primary" ${m.resolved ? 'disabled' : ''}>Save draft</button></div></div></fieldset></form><div class="notice">In manual mode the operator sets picks and the timer. Automatic mode receives picks, bans and phase from the connected client. ${t.mode === '1v1' ? 'Fearless BO3 / BO5 locks only the winner’s champion. A new series resets history.' : 'Fearless locks previous picks separately for each team.'}</div><section class="panel" style="margin-top:20px"><div class="panel-head"><h2>Series results</h2>${button(t.origin === 'zhckt' ? 'History & corrections' : 'Undo last result', 'undo', 'small', !m.games.length ? 'disabled' : '')}</div><div class="panel-body">${m.games.map(g => `<div class="result-log">GAME ${g.number} · Winner: <b>${esc(team(state, g.winner).name)}</b></div>`).join('') || '<p>No results yet.</p>'}</div></section>`;
}
function settingsPage() { const s = state.settings; return heading('OVERLAY DESIGN', 'Your broadcast. Your style.', 'Changes apply to the preview and all OBS sources.', button('Open overlay ↗', 'open-overlay')) + `<div class="grid two"><form id="settings-form">${panel('Layout', ['topbar', 'scoreboard', 'objectives', 'runes'].map((k, i) => `<div class="setting-row"><div><b>${['Top bar', 'Scoreboard', 'Objective timers', 'Selected runes in 1v1'][i]}</b><p>${['Score, participants and game stats', 'Bottom center', 'Screen corners · 5v5', 'All selected runes received from Gamesense'][i]}</p></div><input aria-label="${k}" name="${k}" type="checkbox" ${s[k] ? 'checked' : ''}></div>`).join('') + `<div class="divider"></div><div class="form-grid"><label class="field">5v5 scoreboard width, px<input type="number" name="scoreboardWidth" min="800" max="1450" value="${s.scoreboardWidth}"></label><label class="field">Scoreboard bottom offset, px<input type="number" name="scoreboardBottom" min="0" max="300" value="${s.scoreboardBottom}"></label></div><label class="field">HUD scale (0.7–1.2)<input type="number" step="0.05" min="0.7" max="1.2" name="scale" value="${s.scale}"></label>`)}${panel('Sponsor · bottom left', `<label class="check"><input name="sponsor" type="checkbox" ${s.sponsor !== false ? 'checked' : ''}>Show opaque sponsor block</label><p class="helper">Covers the in-game camera area. PNG / JPEG / WebP up to 500 KB, or an image URL. Dimensions use the 1920 × 1080 canvas.</p>${logoFields(s.sponsorLogo || '')}<label class="check"><input name="clearSponsor" type="checkbox">Remove sponsor image</label><div class="form-grid"><label class="field">Block width, px<input type="number" name="sponsorWidth" min="160" max="480" value="${s.sponsorWidth || 360}"></label><label class="field">Block height, px<input type="number" name="sponsorHeight" min="90" max="400" value="${s.sponsorHeight || 240}"></label></div>`)}${panel('Side colors', `<div class="form-grid"><label class="field">Blue side<input type="color" name="blue" value="${s.blue}"></label><label class="field">Red side → Yellow<input type="color" name="red" value="${s.red}"></label></div><button class="primary full">Save appearance</button>`)}</form><div>${panel('OBS sources', `<p class="helper">The main source follows the selected scene. Use fixed URLs for separate scenes.</p>${[['', 'Automatic'], ['ingame', 'In game'], ['draft', 'Picks & bans']].map(([scene, label]) => `<div class="divider"></div><h3>${label}</h3><div class="obs-link"><code>${esc(overlayUrl(scene))}</code>${button('↗', 'open-scene:' + scene, 'small')}</div>`).join('')}<div class="notice" style="margin-top:20px">Browser source: 1920 × 1080. Transparent background. Scale the whole source in OBS.</div>`)}${panel('Storage', '<p>Profiles, tournaments and studio settings are stored by the ZHCKT server in SQLite. This JSON export is for inspection; use the server backup command for a complete restorable backup.</p><button data-command="export">Export studio JSON</button>')}</div></div>`; }
function connectionPage() {
  return heading('DATA PIPELINE', 'Connection', 'ZHCKT server → desktop studio → OBS', sourceButtons()) +
    cloudPanel() +
    panel('Local services', '<div class="kv"><span>ZHCKT API / OBS</span><code>' + esc(serverOrigin) + '</code></div><div class="kv"><span>BlueBottle</span><b id="bluebottle-status"></b></div><p class="helper">The desktop app launches BlueBottle and its local relay automatically. Closing the app stops the processes it started. An existing BlueBottle instance stays open. A browser-only session does not launch BlueBottle.</p><p class="helper">If the client cannot connect, sign in through the normal BlueBottle interface, close that interface and restart this app. Set both players’ full Riot IDs in Teams & players and select the match. LIVE uses real spectator data; DEMO is always labelled.</p><div class="kv"><span>Optional Companion draft receiver</span><b>' + (status.ingestEnabled ? 'Enabled · authenticated' : 'Disabled · manual draft available') + '</b></div>') +
    panel('Feed status', '<p id="feed-detail"></p><div class="kv"><span>Packets</span><b id="packet-count">' + (status.packets || 0) + '</b></div><p>Assets: ' + esc(data.patch) + '</p><p class="helper">HUD snapshot is adapted by ZHCKT. BlueBottle JSON shows the original relay packet. powerPlays.dragon is the buff-period summary; the dragon spawn timer is objectives.dragon. null means that value was not reported, not zero.</p><div class="row wrap">' + button('Inspect HUD snapshot', 'inspect') + button('Inspect BlueBottle JSON', 'inspect-bluebottle') + '</div><pre id="raw-json" class="json-view"></pre>');
}

function render() {
  if (!state || dirty || renderHeld) return; if (!pages[page]) page = 'studio';
  document.documentElement.style.setProperty('--blue', state.settings.blue); document.documentElement.style.setProperty('--red', state.settings.red);
  $('#nav').innerHTML = Object.entries(pages).filter(([key])=>key!=='access'||actor?.access).map(([key, [name, path]], i) => `<button data-command="page:${key}" class="${key === page ? 'active' : ''}"><svg viewBox="0 0 24 24"><path d="${path}"/></svg>${name}${key === page ? `<span class="nav-number">0${i + 1}</span>` : ''}</button>`).join('');
  $('#nav').insertAdjacentHTML('beforeend', '<button data-command="logout">Sign out · ' + esc(actor?.username || '') + '</button>');
  $('#breadcrumb').textContent = pages[page][0];
  main.innerHTML = (page === 'teams' ? participantsPanel() : '') + ({ statistics: statisticsPage, studio, tournaments, teams: teamsPage, bracket: bracketPage, draft: draftPage, settings: settingsPage, connection: connectionPage,access:()=>access.page() })[page](); updateDraftFeed();
  updateStatus();
}
const field = (name, title, value = '', attrs = '') => `<label class="field">${title}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const select = (name, title, values, selected = '') => `<label class="field">${title}<select name="${name}">${values.map(([v, l]) => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
const teamOptions = () => state.teams.map(t => [t.id, t.name]);
const entrantOptions = () => participantIds(active(state).tournament).map(id => [id, team(state, id).name]);
function dialog(title, body, submit = 'Save') { modalRevision = revision; reloadEditor = () => { modal.close(); dirty = false; render(); };  $('#modal-content').innerHTML = `<h2>${title}</h2><form id="modal-form">${body}<div class="modal-actions"><button type="button" data-command="close-modal">Cancel</button><button class="primary">${submit}</button></div></form>`; modal.showModal(); }
function logoFields(v = '') { return field('logo', 'Logo · image URL', v.startsWith('data:') ? '' : v, 'type="url" placeholder="https://…"') + '<label class="field">Or upload PNG / JPEG / WebP<input type="file" name="logoFile" accept="image/png,image/jpeg,image/webp"></label>'; }
async function readLogo(form, original = '') { const file = form.elements.logoFile?.files[0]; if (file) { if (file.size > 500000) throw new Error('Logo must be smaller than 500 KB.'); return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); }); } return form.elements.logo?.value || original; }
function editorError(error) {
  toast(error.message, true);
  const errorBox = $('#modal-form .form-error'); if (errorBox) errorBox.textContent = error.message;
  if (error.status === 409 && /changed|refresh|revision|измен[её]н/i.test(error.message) && modal.open && !$('#editor-conflict')) $('#modal-form').insertAdjacentHTML('beforeend', '<div id="editor-conflict" class="notice" role="alert">Data changed. Your input is preserved. <button type="button" data-command="reload-editor">Load latest data</button></div>');
}
function bindModal(fn) { $('#modal-form').onsubmit = async e => { e.preventDefault(); const b = e.submitter; b.disabled = true; try { await fn(e.target, Object.fromEntries(new FormData(e.target))); modal.close(); toast('Saved'); } catch (err) { editorError(err); } finally { b.disabled = false; } }; }
async function entityModal(kind, id) {
  const old = { ...((kind === 'tournament' ? state.tournaments : kind === 'team' ? state.teams : state.players).find(x => x.id === id) || {}) };
  if (kind === 'player' && id) {
    const fresh = await api('/api/players/' + id);
    Object.assign(old, { fullName: fresh.name, name: fresh.nickname, riotId: fresh.riotId, revision: fresh.revision, cameraUrl: fresh.cameraUrl, streamkitUrl: fresh.streamkitUrl, streamkitCss: fresh.streamkitCss });
  }
  if (kind === 'tournament') dialog(old.id ? 'Tournament settings' : 'New tournament',
    field('name', 'Name', old.name, 'required maxlength="120"') + '<div class="form-grid">' +
    select('mode', 'Competition', [['zhckt', 'ZHCKT · 1v1 · 8 players'], ['1v1', 'Flexible · 1v1 ARAM'], ['5v5', 'Flexible · 5v5']], old.origin === 'zhckt' ? 'zhckt' : old.mode || 'zhckt') +
    select('bestOf', 'Series length', [['1', 'BO1'], ['3', 'BO3'], ['5', 'BO5']], String(old.bestOf || 3)) + '</div>' +
    '<div id="zhckt-fields">' + select('format', 'ZHCKT bracket', [['double', 'Double elimination'], ['single', 'Single elimination']], old.format || 'double') +
    roundFields(old) + '<p>Participants: <b id="entrant-count">0 / 8</b></p><div class="entrant-list">' + state.players.map(p => '<label class="check"><input type="checkbox" name="playerId" value="' + p.id + '" ' + (old.participantIds?.includes(p.id) ? 'checked' : '') + '>' + esc(p.name) + '</label>').join('') + '</div></div>' +
    '<label class="check"><input name="fearless" type="checkbox" ' + ((old.fearless ?? true) ? 'checked' : '') + '>Fearless (always enabled in ZHCKT)</label>' + logoFields(old.logo || ''));
  if (kind === 'team') dialog(old.id ? 'Edit team' : 'New team', field('name', 'Team name', old.name, 'required') + field('tag', 'Short name', old.tag, 'maxlength="5" required') + logoFields(old.logo || ''));
  if (kind === 'player') dialog(old.id ? 'Edit player' : 'New player', field('name', 'Broadcast name', old.name, 'required maxlength="80"') + field('fullName', 'Full name', old.fullName || old.name, 'required maxlength="120"') +
    select('teamId', 'Team (optional)', [['', 'No team · solo'], ...teamOptions()], old.teamId || '') +
    '<div class="form-grid">' + select('role', 'Position', ['', 'TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT'].map(x => [x, x || 'Not set']), old.role) +
    select('region', 'Region', ['EUW', 'EUNE', 'KR', 'NA', 'RU', 'TR', 'BR', 'LAN', 'LAS', 'OCE', 'JP', 'SEA'].map(x => [x, x]), old.region || 'EUW') + '</div>' +
    field('riotId', 'Riot ID', old.riotId, 'placeholder="Faker#KR1"' + (!old.id ? ' required' : '')) +
    field('cameraUrl', 'Camera URL', old.cameraUrl || '', 'type="url"') + field('streamkitUrl', 'Discord Streamkit URL', old.streamkitUrl || '', 'type="url"') +
    '<label class="field">Load Streamkit CSS file<input type="file" name="streamkitCssFile" accept=".css,text/css"></label><p class="helper">Paste CSS or load a complete .css file, up to 2 MB. Embedded avatar images are supported.</p><label class="field">Streamkit CSS<textarea name="streamkitCss">' + esc(old.streamkitCss || '') + '</textarea></label><p class="helper" id="css-file-status" role="status"></p>' +
    (old.id ? button('Delete player', 'delete-player:' + old.id, 'small ghost', 'type="button"') : ''));
  if (kind === 'player') {
    const form=$('#modal-form');
    form.elements.streamkitCssFile.onchange=async()=>{
      const file=form.elements.streamkitCssFile.files[0];if(!file)return;
      const save=form.querySelector('button.primary');save.disabled=true;
      try{
        if(file.size>2*1024*1024)throw new Error('CSS file must be 2 MB or smaller.');
        const css=await file.text();if(!form.isConnected)return;form.elements.streamkitCss.value=css;
        $('#css-file-status').textContent=file.name+' · '+css.length.toLocaleString()+' characters loaded. Save to apply.';
        form.elements.streamkitCss.dispatchEvent(new Event('input',{bubbles:true}));
      }catch(error){editorError(error);}finally{form.elements.streamkitCssFile.value='';save.disabled=false;}
    };
  }
  if (kind === 'tournament') {
    const mode = $('#modal-form').elements.mode;
    if (old.id) mode.disabled = true;
    const update = () => { $('#zhckt-fields').hidden = mode.value !== 'zhckt'; updateRoundFields($('#modal-form'), old.origin === 'zhckt' && old.status !== 'awaiting_draw'); };
    $('#modal-form').addEventListener('change', update);
    mode.onchange = update; update();
    if (old.origin === 'zhckt') $('#modal-form').elements.fearless.disabled = true;
  }
  reloadEditor = () => { modal.close(); entityModal(kind, id).catch(error => toast(error.message, true)); };
  bindModal(async (form, fields) => {
    const payload = { ...fields, id: old.id, profileRevision: old.revision };
    if(kind==='player'){
      delete payload.streamkitCssFile;
      if(new Blob([payload.streamkitCss||'']).size>2*1024*1024)throw new Error('Streamkit CSS must be 2 MB or smaller.');
    }
    if (kind !== 'player') payload.logo = await readLogo(form, old.logo);
    if (kind === 'tournament') { payload.mode = form.elements.mode.value; payload.bestOf = form.elements.bestOf.value; payload.fearless = !!form.elements.fearless.checked; payload.playerIds = old.origin === 'zhckt' && old.status !== 'awaiting_draw' ? old.participantIds : new FormData(form).getAll('playerId'); if (payload.mode === 'zhckt') Object.assign(payload, roundPayload(form)); }
    await action(kind, payload);
  });
}

function seriesModal() { if (active(state).tournament?.origin === 'zhckt') { page = 'bracket'; location.hash = page; render(); return; } const options = entrantOptions(); if (options.length < 2) { page = 'teams'; location.hash = page; render(); toast('Register at least two tournament participants first.', true); return; } dialog('New series', `<p class="helper">A new series starts with a fresh score and Fearless history. Only registered tournament participants are listed.</p>${select('blue', 'Blue side', options)}${select('red', 'Yellow side', options, options[1]?.[0])}${select('bestOf', 'Series length', [['1', 'BO1'], ['3', 'BO3'], ['5', 'BO5']], String(active(state).tournament.bestOf))}<p class="helper">In 1v1, Fearless winner locks apply to BO3 and BO5.</p>`, 'Create series'); bindModal((f, v) => action('series', v)); }
async function resultModal() {
  const { tournament: t, match: m } = active(state); if (t?.origin === 'zhckt' && m) return matchDialog(m.id); if (!m || m.resolved) return;
  if (t.origin === 'zhckt' && t.status !== 'in_progress') { toast('Start the ZHCKT tournament before recording results.', true); return; }
  dialog('Result · game ' + (m.games.length + 1), select('winner', 'Winner', m.teamIds.map(id => [id, team(state, id).name])) +
    select('picksSource', 'Picks source', [['draft', draftFeed.enabled ? 'Locked Companion picks' : 'Saved draft'], ...(status.connected && state.settings.source === 'live' && (status.driver !== 'bluebottle' || status.bluebottle?.matched) ? [['live', 'Fresh live snapshot']] : [])]) +
    (t.mode === '1v1' ? select('reason', 'Win condition', [['first_blood', 'First blood'], ['100_cs', '100 CS'], ['first_tower', 'First tower']]) : '') +
    field('durationSeconds', 'Duration, seconds (optional)', '', 'type="number" min="0" step="1"') + '<p class="helper">Confirm the participants, champion picks and winner before recording.</p>', 'Record result');
  const expectedGame = m.games.length + 1, requestId = crypto.randomUUID();
  bindModal((f, v) => action('result', { winner: v.winner, matchId: m.id, expectedGame, requestId, reason: v.reason, durationSeconds: v.durationSeconds === '' ? null : Number(v.durationSeconds), useLive: v.picksSource === 'live' }));
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-command]'); if (!b || b.disabled) return; const [cmd, arg] = b.dataset.command.split(':');
  try {
    if (cmd === 'page') { dirty = false; page = arg; location.hash = arg; render(); }
    else if(cmd.startsWith('keys-')) await access.command(cmd,arg);
    else if (cmd === 'close-modal') modal.close();
    else if (cmd === 'reload-editor') reloadEditor?.();
    else if (cmd === 'reload-form') { dirty = false; render(); }
    else if (cmd === 'start') await action('start');
    else if (cmd === 'logout') { await api('/api/auth/logout', 'POST'); setToken(null); await login(); }
    else if (cmd === 'cloud-status' || cmd === 'cloud-sync') { cloudStatus=await api(cmd==='cloud-sync'?'/api/cloud/sync':'/api/cloud/status',cmd==='cloud-sync'?'POST':'GET'); if(['connection','tournaments'].includes(page)) render(); }
    else if (cmd === 'cloud-publish') { b.disabled=true;try{cloudStatus=await api('/api/cloud/tournaments/'+arg+'/publish','POST');render();toast(cloudStatus.pending?'Публикация сохранена в очереди. '+(cloudStatus.error||'Ждём соединения с облаком.'):'Турнир опубликован и назначен главным на сайте.',Boolean(cloudStatus.error));}finally{b.disabled=false;} }
    else if (cmd === 'cloud-predictions') await showPredictions(arg);
    else if (cmd === 'prediction-json' && predictionExport) downloadJson(predictionExport,'zhckt-pickems-'+predictionExport.tournamentId+'.json');
    else if (cmd === 'prediction-csv' && predictionExport) { const url=URL.createObjectURL(new Blob([predictionsCsv(predictionExport)],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='zhckt-pickems-'+predictionExport.tournamentId+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000); }
    else if (cmd === 'export') { const state = await api('/api/studio/export'); const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = 'zhckt-studio.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 30000); }
    else if (cmd === 'inspect-draft') { const result = await api('/api/studio/draft'); dialog(draftFeed.source==='bluebottle'?'BlueBottle draft':'Companion draft', '<pre class="json-view">' + esc(JSON.stringify(result, null, 2)) + '</pre>', 'Close'); bindModal(async () => {}); }
    else if (cmd === 'new-tournament' || cmd === 'edit-tournament') await entityModal('tournament', arg);
    else if (cmd === 'new-team' || cmd === 'edit-team') await entityModal('team', arg);
    else if (cmd === 'new-player' || cmd === 'edit-player') await entityModal('player', arg);
    else if (cmd === 'participants') participantsModal();
    else if (cmd === 'delete-player') { const player = state.players.find(p => p.id === arg); dialog('Delete player?', '<p>' + esc(player.name) + '</p><p>A player with recorded history cannot be deleted.</p>', 'Confirm deletion'); bindModal(() => action('deletePlayer', { id: arg })); }
    else if (cmd === 'new-series') seriesModal();
    else if (cmd === 'result') await resultModal();
    else if (cmd === 'new-bracket') { dialog('Create bracket', '<p class="helper">Registered participants. ZHCKT tournaments use the server draw; flexible brackets use list order.</p>' + entrantOptions().map(([id, name]) => `<label class="check"><input type="checkbox" name="entrant" value="${id}" checked>${esc(name)}</label>`).join(''), 'Create bracket'); bindModal(f => action('bracket', { teamIds: new FormData(f).getAll('entrant') })); }
    else if (cmd === 'select-tournament') await action('selectTournament', { id: arg });
    else if (cmd === 'select-match') { await action('selectMatch', { id: arg }); toast('Series selected'); }
    else if (cmd === 'source' || cmd === 'scene') await action('settings', { [cmd]: arg });
    else if (cmd === 'draft-source') await action('draftSource', { mode: ['manual', 'reset', 'auto'].includes(arg) ? arg : 'companion', myTeamSide: arg });
    else if (cmd === 'draft-capture') { await action('draftCapture'); toast('Locked picks saved'); }
    else if (cmd === 'timer') await action('draftTimer', { running: arg === 'start' });
    else if (cmd === 'swap') await action('swap');
    else if (cmd === 'undo') { const { tournament: t, match: m } = active(state); if (t.origin === 'zhckt') await matchDialog(m.id); else { await action('undoResult'); toast('Last result undone'); } }
    else if (cmd === 'open-overlay' || cmd === 'open-scene') await openOverlay(overlayUrl(arg));
    else if (cmd === 'copy-camera' || cmd === 'copy-nickname') { await navigator.clipboard.writeText(serverOrigin+'/'+(cmd==='copy-camera'?'camera':'nickname')+'/'+arg); toast('Link copied'); }
    else if (cmd === 'copy-overlay') { await navigator.clipboard.writeText(overlayUrl()); toast('Link copied'); }
    else if (cmd === 'inspect') { $('#raw-json').textContent = JSON.stringify(await api('/api/studio/snapshot'), null, 2); }
    else if (cmd === 'inspect-bluebottle') { $('#raw-json').textContent = JSON.stringify(await api('/api/studio/bluebottle/raw'), null, 2); }
  } catch (err) { toast(err.message, true); }
});
document.addEventListener('change', async e => { if (e.target.id === 'tournament-select') try { await action('selectTournament', { id: e.target.value }); } catch (err) { toast(err.message, true); } });
document.addEventListener('change', async e => {
  const cameraSide=e.target.dataset.cameraSide;if(['blue','red'].includes(cameraSide)){try{await action('settings',{[cameraSide==='blue'?'cameraBlue':'cameraRed']:e.target.value});}catch(err){toast(err.message,true);}return;}
  const side=e.target.dataset.duelFocus; if (!['blue','red'].includes(side)) return;
  e.target.disabled=true;
  try { await action('settings',{[side==='blue'?'duelBlue':'duelRed']:e.target.value}); }
  catch (err) { toast(err.message,true); }
  finally { e.target.disabled=false; }
});
document.addEventListener('submit', async e => {
  if (!['draft-form', 'settings-form'].includes(e.target.id)) return; e.preventDefault(); const f = e.target, values = Object.fromEntries(new FormData(f)), submit = e.submitter; submit.disabled = true;
  try {
    if (f.id === 'settings-form') { for (const k of ['topbar', 'scoreboard', 'objectives', 'runes', 'sponsor']) values[k] = f.elements[k].checked; values.sponsorLogo = f.elements.clearSponsor.checked ? '' : await readLogo(f, state.settings.sponsorLogo || ''); delete values.logoFile; delete values.logo; delete values.clearSponsor; await action('settings', values, true); }
    else {
      const n = active(state).tournament.mode === '1v1' ? 1 : 5, payload = { seconds: values.seconds };
      for (const side of ['blue', 'red']) { payload[side] = { picks: Array.from({ length: n }, (_, i) => values[`${side}-pick-${i}`]).filter(Boolean), bans: values[`${side}-bans`].split(',').map(x => x.trim()).filter(Boolean) }; for (const c of [...payload[side].picks, ...payload[side].bans]) if (Object.keys(data.champions).length && !champion(data, c)) throw new Error(`Unknown champion: ${c}. Select a name from the list.`); }
      await action('draft', payload, true);
    }
    toast('Settings saved');
  } catch (err) { toast(err.message, true); } finally { submit.disabled = false; }
});
window.addEventListener('hashchange', () => { dirty = false; page = location.hash.slice(1) || 'studio'; render(); });

document.addEventListener('input', e => {
  if (e.target.closest('#draft-form, #settings-form') && !dirty) {
    dirty = true; draftRevision = revision;
    e.target.closest('form').insertAdjacentHTML('afterbegin', '<div class="notice unsaved">Unsaved changes · live updates will preserve your input. <button type="button" data-command="reload-form">Discard & reload</button></div>');
  }
});
setupCompetition({ state: () => state, actor: () => actor, data, modal, dialog, bindModal, toast, action, render, error: editorError,
  reloadEditor: fn => { reloadEditor = () => fn().catch(editorError); },
  refresh: async () => receive(await api('/api/studio/state')),
  hold: value => { renderHeld = value; if (!value) render(); },
  page: value => { dirty = false; page = value; location.hash = value; render(); },
  editTournament: id => entityModal('tournament', id),
});
pages.access=['Доступ','M7 11V7a5 5 0 0 1 10 0v4 M5 11h14v10H5z'];
authMethod=await api('/api/auth/method').catch(()=>({method:'key'}));
if(authMethod.method==='key')try{setToken((await api('/api/auth/resume','POST',{})).token);}catch{setToken(null);}
await (session.token ? boot() : login());
