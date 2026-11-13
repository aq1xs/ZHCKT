import { esc, value, gold, clock, active, score, team, crest, locks, connect, catalog, champion, portrait, participantRoster } from './shared.js';
import { duelBoard } from './duel-board.js';
import { dragonHistory, spellState, abilityUses, abilityIcon, resourceKind, summonerAsset, inventorySlots, keystoneRune, roleQuest, questAsset, goldAdvantage, grubCount, visionScore, objectiveTimer, hudSnapshot, cooldown, respawnSeconds, experienceProgress, itemCounter, powerPlays, inhibitorTimers } from './bluebottle-hud.js';
import { objectiveIcon } from './objective-icons.js';
import { draftPick, draftBans, draftCenter } from './draft-design.js';
import { registeredPlayer, orderPlayers } from './player-order.js';
import { livePresentation, duelPlayer, hudPlayerName } from './live-presentation.js';
const data = await catalog();
let draftArt = { champions: {} }; try { draftArt = await (await fetch('/assets/draft-art.json')).json(); } catch {}
try { const variants = await (await fetch('/assets/summoner-variants.json')).json(); Object.assign(data.spells, variants.spells); } catch {}
let abilities = { champions: {} }; try { abilities = await (await fetch('/assets/abilities.json')).json(); } catch {}
let spellVariants = { champions: {} }; try { spellVariants = await (await fetch('/assets/spell-variants.json')).json(); } catch {}
let aram = { champions: {} }; try { aram = await (await fetch('/assets/aram.json')).json(); } catch {}
let state, configuredState, snapshot, receivedSnapshot, status = {}, draftFeed = {}, online = false;
const canvas = document.querySelector('#canvas'), output = document.querySelector('#output'), feedState = document.querySelector('#feed-state');
const params = new URLSearchParams(location.search), previousLevels = new Map(), milestones = new Map();
if (params.has('preview')) document.documentElement.classList.add('preview');
let previousTime = null;
function fit() { const scale = Math.min(innerWidth / 1920, innerHeight / 1080); canvas.style.transform = `scale(${scale})`; canvas.style.left = `${Math.max(0, (innerWidth - 1920 * scale) / 2)}px`; canvas.style.top = `${Math.max(0, (innerHeight - 1080 * scale) / 2)}px`; }
addEventListener('resize', fit); fit();
function cd(obj) { return cooldown(obj,snapshot?.game?.time); }
function bar(current, max, cls = '') { const pct = Number.isFinite(current) && Number.isFinite(max) && max > 0 ? Math.max(0, Math.min(100, current / max * 100)) : 0; return `<div class="bar ${cls}" title="${value(current)} / ${value(max)}"><i style="--fill:${pct}%"></i></div>`; }
function vitals(p) {
  const v=p?.vitals,resource=v?.resource,kind=resourceKind(resource),xp=experienceProgress(p);
  const shield=['shield','physicalShield','magicalShield'].filter(k=>Number.isFinite(v?.[k])&&v[k]>0).map(k=>k+': '+Math.round(v[k])).join(' · ');
  return '<div class="vitals">'+(xp!==null?'<div class="bar experience" title="Experience '+Math.round(xp*100)+'%"><i style="--fill:'+xp*100+'%"></i></div>':'')+bar(p?.alive===false?0:v?.hp,v?.maxHp)+(kind.type==='none'?'':bar(resource?.current,resource?.max,'resource resource-'+kind.type))+(shield?'<span class="shield-info" title="'+esc(shield)+'">SHIELD</span>':'')+'</div>';
}
function playerName(p, tid) { return hudPlayerName(p, registeredPlayer(state.players, p, tid)?.name); }
function playerPortrait(p, side, showUltimate = false) { const key = `${side}:${p?.summoner}:${p?.champion}`, milestone = milestones.get(key); return `<div class="champ-wrap ${p?.objectiveBuffs?.baron ? 'has-baron' : ''} ${p?.objectiveBuffs?.elder ? 'has-elder' : ''}" title="${esc([p?.objectiveBuffs?.baron ? 'Baron buff' : '',p?.objectiveBuffs?.elder ? 'Elder buff' : ''].filter(Boolean).join(' · '))}">${portrait(data, p?.champion)}${Number.isFinite(p?.stacksData)?`<span class="champion-stacks" title="Champion stacks">${value(p.stacksData)}</span>`:''}<span class="level">${value(p?.level)}</span>${p?.alive === false ? `<span class="death-timer">${value(respawnSeconds(p,snapshot?.game?.time))}</span>` : ''}${showUltimate ? ult(p) : ''}${milestone?.until > Date.now() ? `<span class="milestone">↑ ${milestone.level}</span>` : ''}</div>`; }
function spellIcon(s) { return summonerAsset(data, s)?.icon || ''; }
function spells(p) { return `<div class="spells">${['D', 'F'].map(slot => { const s = p?.spells?.find(x => x.slot === slot), cooldown = cd(s), icon = spellIcon(s); return `<span class="spell ${s?.isToggled?'toggled':''}" title="${esc(s?.displayName || s?.name || slot)}">${icon ? `<img src="${icon}" alt="${esc(s.name)}">` : slot}${cooldown ? `<span class="cooldown">${cooldown}</span>` : cooldown === null ? '<span class="cooldown">?</span>' : ''}</span>`; }).join('')}</div>`; }
function itemSlot(it, trinket = false) {
  const asset = data.items[it?.id], cooldown = cd(it), counter=itemCounter(it);
  return `<span class="item ${trinket ? 'trinket-slot' : ''}" title="${esc(it?.displayName || asset?.name || (it ? `Item ${it.id}` : trinket ? 'Trinket' : 'Empty slot'))}">${asset ? `<img src="${asset.icon}" alt="${esc(asset.name)}">` : it ? `<span>${esc(it.id)}</span>` : ''}${cooldown ? `<span class="cooldown">${cooldown}</span>` : ''}${counter ? `<span class="count" title="${counter.kind}">${counter.value}</span>` : ''}</span>`;
}
function questBadge(p) {
  const quest = p?.quest; if(!quest) return ''; const info = roleQuest(quest), reward = quest?.source === 'bluebottle' || quest?.complete === true ? quest.rewardSlot : null;
  const asset = questAsset(data, quest, p?.spells);
  const cooldown = cd(reward), title = `Role quest · ${quest?.role || 'unavailable'} · ${info.label}${quest?.reward ? ' · ' + quest.reward : ''}`;
  return `<span class="quest-reward ${info.state}" title="${esc(title)}" aria-label="${esc(title)}" style="--quest-progress:${(info.progress || 0)*360}deg">${asset ? `<img src="${asset.icon}" alt="${esc(reward?.itemName || asset.name)}">` : '<span>?</span>'}${reward ? cooldown ? `<span class="cooldown">${cooldown}</span>` : cooldown === null && reward.maxCooldown !== 0 ? '<span class="cooldown">?</span>' : '' : ''}${reward?.content === 'Control Ward' && Number.isFinite(reward.charges) ? `<small>${reward.charges}</small>` : ''}</span>`;
}
function runeQuest(p) {
  const rune = keystoneRune(data, p?.runes);
  return `<div class="rune-quest"><span class="keystone" title="${esc(rune?.name || 'Keystone unavailable')}">${rune?.icon ? `<img src="${rune.icon}" alt="${esc(rune.name)}">` : '?'}</span>${questBadge(p)}</div>`;
}
function items(p, showVision) {
  const slots = inventorySlots(p?.items), vision = p?.scoreline?.visionScore;
  return `<div class="inventory">${showVision ? `<div class="inventory-details"><span class="vision-score" title="Vision score${Number.isFinite(vision) ? ': ' + vision : ': unavailable'}">${value(visionScore(p))}</span></div>` : ''}<div class="items"><div class="regular-items">${slots.regular.map(it => itemSlot(it)).join('')}</div>${itemSlot(slots.trinket, true)}</div></div>`;
}
function abilityAsset(p, slot) {
  const id = champion(data, p?.champion)?.id;
  return abilityIcon(abilities,spellVariants,id,slot,p?.spells?.find(s=>s.slot===slot));
}
function ult(p) {
  const spell = p?.spells?.find(x => x.slot === 'R'), st = spellState(spell, snapshot?.game?.time), asset = abilityAsset(p, 'R');
  return `<span class="ultimate ${st.state} ${st.active?'toggled':''}" style="--cooldown-angle:${st.progress * 360}deg" title="${esc(asset?.name || 'Ultimate')} · ${st.state === 'ready' ? 'ready' : st.state === 'unlearned' ? 'unlearned' : st.remaining ?? 'unavailable'}">${asset ? `<img src="${asset.icon}" alt="R">` : '<b>R</b>'}${st.state !== 'ready' ? `<span>${st.state === 'unlearned' ? '−' : st.remaining ?? '?'}</span>` : ''}</span>`;
}
function playerCell(p, side, tid, reference = false) {
  const sc = p?.scoreline;
  const stats = `<div class="player-stats"><span>${value(sc?.kills)}/${value(sc?.deaths)}/${value(sc?.assists)}</span><span class="cs">${value(sc?.cs)} <small>CS</small></span></div>`;
  const bounty = Number.isFinite(sc?.shutdown) ? sc.shutdown > 0 ? `+${Math.round(sc.shutdown)} G` : '' : '—';
  return `<div class="player-cell ${side} ${p?.alive === false ? 'dead' : ''}">${playerPortrait(p, side)}<div class="player-info"><div class="player-bounty" title="Bounty / shutdown">${bounty}</div><div class="player-name-line"><div class="player-name" title="${esc(playerName(p, tid))}">${esc(playerName(p, tid))}</div>${reference ? ult(p) : ''}</div>${reference ? vitals(p) : stats}</div>${reference ? stats + runeQuest(p) + spells(p) : ''}${items(p, reference)}</div>`;
}
function sponsorBlock() {
  const s = state.settings;
  return s.sponsor === false ? '' : `<aside class="sponsor-block" style="width:${s.sponsorWidth || 360}px;height:${s.sponsorHeight || 240}px" aria-label="Sponsor">${s.sponsorLogo ? `<img src="${esc(s.sponsorLogo)}" alt="Sponsor">` : '<span>BROADCAST PARTNER</span><strong>SPONSOR</strong>'}</aside>`;
}
function seriesCenter(t, m, unknown = false) { if(m?.telemetryOnly) return '<div class="series-label">LIVE GAME</div>'; return `<div class="series-score"><span style="color:var(--blue)">${unknown ? '—' : score(m, m?.teamIds[0])}</span><span class="dash"> : </span><span style="color:var(--red)">${unknown ? '—' : score(m, m?.teamIds[1])}</span></div><div class="series-label">${m?.fearless ? 'FEARLESS · ' : ''}BO${m?.bestOf || t.bestOf}</div>`; }
function teamObjectives(side) {
  const t = snapshot?.teams?.[side], history = dragonHistory(snapshot, side, status.source);
  const stats = [['tower', 'Towers', t?.turretsDestroyed], ['grubs', 'Void Grubs', grubCount(snapshot, side)], ['plates', 'Tower plates', t?.towerPlates]];
  return `<div class="team-objectives">${stats.filter(([, ,count])=>Number.isFinite(count)).map(([icon, label, count]) => `<span class="objective-stat" title="${label}">${objectiveIcon(icon, label)}<b>${value(count)}</b></span>`).join('')}<span class="dragons" title="${esc(history.reason)}">${history.types.map(type => objectiveIcon(type, `${type} dragon taken`)).join('')}${!history.confirmed ? '<span class="objective-unknown" aria-label="Dragon history unconfirmed">?</span>' : ''}</span></div>`;
}
function fiveTop(t, m) { return `<div class="topbar">${['blue', 'red'].map((side, i) => { const tm = team(state, m?.teamIds[i]), s = snapshot?.teams?.[side], other = snapshot?.teams?.[i ? 'blue' : 'red'], lead = Number.isFinite(s?.gold) && Number.isFinite(other?.gold) ? s.gold - other.gold : null; return `${i ? `<div class="top-center">${seriesCenter(t, m)}<div class="clock">${clock(snapshot?.game?.time)}</div></div>` : ''}<div class="top-side ${side}">${crest(tm)}<div class="team-title"><strong>${esc(tm.name)}</strong><small>${esc(tm.tag)}</small></div><div class="team-economy"><strong>${gold(s?.gold)}</strong><small>${lead > 0 ? '+' + gold(lead) : ''}</small></div><div class="top-kills">${value(s?.kills)}</div>${teamObjectives(side)}</div>`; }).join('')}</div>`; }
function historyInline(t, m, tid) { return locks(t, m, tid).flatMap(x => x.champions).map(c => portrait(data, c)).join(''); }
function duelTop(t, m) { return `<div class="topbar duel-bar">${['blue', 'red'].map((side, i) => { const p = orderedPlayers(side, m?.teamIds[i])[0]; return `${i ? `<div class="top-center">${seriesCenter(t, m)}<div class="clock">${clock(snapshot?.game?.time)}</div></div>` : ''}<div class="top-side ${side}">${playerPortrait(p, side)}<div class="duel-player"><div class="name">${esc(playerName(p, m?.teamIds[i]))}</div>${vitals(p)}<div class="hp-text">${value(p?.alive === false ? 0 : p?.vitals?.hp)} / ${value(p?.vitals?.maxHp)} HP</div></div>${spells(p)}${m?.fearless ? `<div class="locks-inline">FEARLESS ${historyInline(t, m, m.teamIds[i]) || '—'}</div>` : ''}</div>`; }).join('')}</div>`; }
function objectives() {
  const pits=['dragon','baron'].map(kind=>{
    const timer=objectiveTimer(snapshot,kind); if(!timer.visible)return '';
    return '<div class="pit '+kind+' '+timer.state+'" data-objective="'+kind+'"><span class="pit-icon">'+objectiveIcon(timer.icon,timer.label)+'</span><div><span class="pit-label">'+esc(timer.label)+'</span>'+(timer.state==='countdown'?'<span class="pit-time">'+clock(timer.remaining)+'</span>':'')+'</div></div>';
  }).join('');
  const plays='<div class="power-plays">'+['blue','red'].map(side=>'<div class="power-play-side '+side+'">'+powerPlays(snapshot,side).map(p=>'<div class="power-play" style="--remaining:'+p.progress*100+'%"><span>'+objectiveIcon(p.kind==='dragon'?'Elder':'baron',p.label)+esc(p.label)+'</span><b>'+clock(p.remaining)+'</b><strong>'+ (Number.isFinite(p.gold)?(p.gold>0?'+':'')+gold(p.gold):'—')+' G</strong><small>'+value(p.kills)+' K / '+value(p.deaths)+' D</small></div>').join('')+'</div>').join('')+'</div>';
  const inhibs=inhibitorTimers(snapshot).map(i=>'<span class="inhibitor-timer '+i.side+'">'+esc(i.side.toUpperCase()+' · '+i.lane)+' INHIB '+clock(i.remaining)+'</span>').join('');
  return pits+plays+(inhibs?'<div class="inhibitor-timers">'+inhibs+'</div>':'');
}
function abilityRow(p, side) {
  return `<div class="ability-row ${side}"><span class="ability-label">ABILITIES</span><div class="ability-slots">${['Q', 'W', 'E', 'R'].map(slot => {
    const spell = p?.spells?.find(s => s.slot === slot), st = spellState(spell, snapshot?.game?.time), asset = abilityAsset(p, slot), uses = abilityUses(spell, asset);
    const available = uses.charges > 0, empty = uses.charges === 0, title = `${asset?.name || spell?.name || slot}${uses.charges !== null ? ` · Charges ${uses.charges}/${uses.capacity}` : ''}${uses.stage ? ` · Cast ${uses.stage}` : ''}${spell?.scriptName ? ` · ${spell.scriptName}` : ''}`;
    return `<div class="ability-wrap"><span class="ability ${st.active?'toggled':''} ${available ? 'ready' : empty && st.state === 'ready' ? 'unknown' : st.state}" title="${esc(title)}">${asset ? `<img src="${asset.icon}" alt="${esc(asset.name)}">` : ''}<b class="ability-key">${slot}</b>${uses.charges !== null ? `<b class="ability-charges">${uses.charges}/${uses.capacity}</b>` : uses.stage ? `<b class="ability-recast">↻${uses.stage}</b>` : ''}${st.state !== 'ready' || empty ? `<span class="cooldown ${available ? 'charge-refill' : ''}">${empty && st.state === 'ready' ? '?' : st.state === 'unlearned' ? '−' : st.remaining ?? '?'}</span>` : ''}</span><span class="ability-rank">${Number.isFinite(spell?.level) ? 'LV ' + spell.level : '—'}</span></div>`;
  }).join('')}</div></div>`;
}
function orderedPlayers(side, tid) {
  const { tournament, match } = active(state);
  if (tournament?.mode === '1v1' && match?.telemetryOnly) return [duelPlayer(snapshot,side,state.settings)].filter(Boolean);
  const list = snapshot?.teams?.[side]?.players || [];
  return orderPlayers(list, state.players, tid);
}
function scoreboard(t, m) {
  const n = t.mode === '1v1' ? 1 : 5, ps = side => orderedPlayers(side, m?.teamIds[side === 'blue' ? 0 : 1]);
  if (n === 1) return duelBoard({ players: [ps('blue')[0], ps('red')[0]], data, items, portrait: playerPortrait, abilities: abilityRow, runes: state.settings.runes });
  return `<div class="scoreboard ${n === 1 ? 'duel-board' : 'reference-board'}"><div class="scoreboard-header"><span>${esc(team(state, m?.teamIds[0]).name)}</span><span class="middle">GOLD Δ</span><span>${esc(team(state, m?.teamIds[1]).name)}</span></div>${Array.from({ length: n }, (_, i) => { const b = ps('blue')[i], r = ps('red')[i], lead = goldAdvantage(b, r), leader = lead.side === 'blue' ? b : lead.side === 'red' ? r : null; return `<div class="score-row">${playerCell(b, 'blue', m?.teamIds[0], n === 5)}<div class="gold-diff ${lead.side || ''}" style="color:var(--side,#a4adb8)" title="${esc(leader ? playerName(leader, m?.teamIds[lead.side === 'blue' ? 0 : 1]) + ' +' + lead.amount + ' gold' : lead.amount === null ? 'Gold unavailable' : 'Equal gold')}">${lead.amount === null ? '—' : lead.amount === 0 ? 'EVEN' : (lead.side === 'blue' ? '‹ ' : '') + gold(lead.amount) + (lead.side === 'red' ? ' ›' : '')}<small>${n === 1 ? 'DUEL' : 'P' + (i + 1)}</small></div>${playerCell(r, 'red', m?.teamIds[1], n === 5)}</div>`; }).join('')}</div>`;
}
function aramInfo(name) { const champ = champion(data, name), stats = aram.champions[champ?.name || name]; return stats ? `<div class="aram" title="ARAM data patch ${esc(aram.patch)}">Damage dealt <b>${esc(stats.dealt)}</b> · Damage taken <b>${esc(stats.taken)}</b>${stats.notes.length ? `<div class="aram-notes">${stats.notes.map(esc).join(' · ')}</div>` : ''}</div>` : '<div class="aram">ARAM modifiers unavailable.</div>'; }
function draft(t, m) {
  const duel = t.mode === '1v1', n = duel ? 1 : 5;
  const live = draftFeed.enabled, incoming = live ? draftFeed.draft : null;
  const seconds = live ? incoming?.seconds : m?.draft?.endsAt ? Math.max(0, Math.ceil((m.draft.endsAt - Date.now()) / 1000)) : m?.draft?.seconds;
  const phase = live ? incoming?.phase || 'WAITING FOR CLIENT' : 'MANUAL';
  const teamDraft=side=>{
    const d=(live?incoming?.[side]:m?.draft?.[side])||{picks:[],bans:[]};
    if(duel&&live&&d.players?.length>1){const selected=state.settings[side==='blue'?'duelBlue':'duelRed'],players=d.players.filter(p=>p.riotId===selected);return {...d,players:players.length===1?players:[],picks:players.length===1?[players[0].pick]:[]};}
    return d;
  };
  const teams = ['blue', 'red'].map((side, i) => {
    const tid = draftFeed.auto&&!m?.telemetryOnly ? draftFeed.mapping?.teamIds?.[i] : m?.teamIds[i];
    return draftFeed.auto && !tid ? { name: 'Participant unresolved', tag: '?', id: null } : team(state, tid);
  });
  const playerLabel = (d, tm, j) => {
    const p = d.players?.[j], roster = participantRoster(state, tm.id);
    return (live ? p && hudPlayerName({...p,name:p.name||p.riotId},registeredPlayer(state.players,p,tm.id)?.name) : roster[j]?.name) || (duel ? 'PLAYER TBD' : 'PLAYER ' + (j + 1));
  };
  const participants = teams.map((tm, i) => ({ ...tm, name: duel ? playerLabel(teamDraft(i?'red':'blue'), tm, 0) : tm.name }));
  const center = draftCenter({ teams: participants, tournament: t, match: m, seconds, phase, unknown: draftFeed.auto && !draftFeed.mapping?.ready });
  const sides = ['blue', 'red'].map((side, i) => {
    const tm = teams[i], tid = tm.id, d = teamDraft(side);
    // Draft roles label fixed slots in source order. Ingame ordering remains telemetry-driven.
    const cards = Array.from({ length: n }, (_, j) => {
      const p = d.players?.[j], c = d.picks[j];
      const name = playerLabel(d, tm, j);
      return draftPick({ data, art: draftArt, name: c, player: name, index: j, duel, live, locked: p?.locked, active: p?.active });
    }).join('');
    const fearless = duel && tid ? locks(t, m, tid).flatMap(game => game.champions) : [];
    return '<section class="draft-side ' + side + '"><div class="draft-team"><strong>' + esc(participants[i].name) + '</strong>' + draftBans(data, d, duel, live, fearless) + '</div><div class="picks">' + cards + '</div>' + (duel ? '<div class="duel-aram">' + (d.picks[0] ? aramInfo(d.picks[0]) : '<div class="aram">ARAM · Select a champion to see modifiers.</div>') + '</div>' : '') + '</section>';
  });
  return '<div class="draft splash-draft ' + (duel ? 'duel-draft' : 'five-draft') + '">' + sides[0] + center + sides[1] + '</div>';
}
// Update existing nodes so incoming snapshots do not restart entry animations or health transitions.
function morph(old, next) {
  if (old.nodeType !== next.nodeType || old.nodeName !== next.nodeName) { old.replaceWith(next.cloneNode(true)); return; }
  if (old.nodeType === Node.TEXT_NODE) { if (old.nodeValue !== next.nodeValue) old.nodeValue = next.nodeValue; return; }
  if (old.nodeType !== Node.ELEMENT_NODE) return;
  for (const attr of [...old.attributes]) if (!next.hasAttribute(attr.name)) old.removeAttribute(attr.name);
  for (const attr of [...next.attributes]) if (old.getAttribute(attr.name) !== attr.value) { old.setAttribute(attr.name, attr.value); if (old.tagName === 'IMG' && attr.name === 'src') old.animate([{ opacity: .25 }, { opacity: 1 }], { duration: 350 }); }
  for (let i = 0; i < next.childNodes.length; i++) old.childNodes[i] ? morph(old.childNodes[i], next.childNodes[i]) : old.append(next.childNodes[i].cloneNode(true));
  while (old.childNodes.length > next.childNodes.length) old.lastChild.remove();
}
let lastScene = '';
function render() {
  if (!configuredState) return;
  const s = configuredState.settings;
  snapshot = hudSnapshot(receivedSnapshot,online && status.connected);
  const scene = ['ingame', 'draft'].includes(params.get('scene')) ? params.get('scene') : ['/draft', '/ingame'].includes(location.pathname) ? location.pathname.slice(1) : s.scene;
  state = livePresentation(configuredState,snapshot,status,scene,draftFeed);
  const { tournament: t, match: m } = active(state);
  document.documentElement.style.setProperty('--blue', s.blue); document.documentElement.style.setProperty('--red', s.red); canvas.style.setProperty('--scale', s.scale); canvas.style.setProperty('--width', `${s.scoreboardWidth}px`); canvas.style.setProperty('--bottom', `${s.scoreboardBottom}px`);
  let html = '';
  if (scene !== 'hidden' && t) {
    if (scene === 'draft') html = draft(t, m);
    else if (!snapshot) html = '<div class="waiting">ZHCKT HUD · WAITING FOR BLUEBOTTLE</div>';
    else html = (s.topbar ? t.mode === '1v1' ? duelTop(t, m) : fiveTop(t, m) : '') + (s.objectives && t.mode === '5v5' ? objectives() : '') + (s.scoreboard ? scoreboard(t, m) : '') + sponsorBlock();
  }
  const next = document.createElement('div'); next.id = 'output'; next.innerHTML = html;
  const key = `${scene}:${t?.mode}:${state.matchId}`;
  if (lastScene !== key) { output.innerHTML = html; output.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 350 }); lastScene = key; } else morph(output, next);
  feedState.textContent = scene === 'hidden' ? '' : !online ? 'STUDIO DISCONNECTED' : status.source === 'fixture' ? 'REVIEW · FROZEN SNAPSHOT' : s.source === 'demo' ? 'DEMO · SYNTHETIC DATA' : scene === 'draft' ? draftFeed.auto && !draftFeed.mapping?.ready ? 'DRAFT · ' + (draftFeed.mapping?.reason || 'WAITING FOR CLIENT') : draftFeed.enabled && draftFeed.stale ? 'DRAFT · CLIENT DATA STALE' : '' : status.driver === 'bluebottle' && !status.connected ? 'BLUEBOTTLE · ' + (status.bluebottle?.stale ? status.bluebottle.reason : status.bluebottle?.mapping || 'WAITING FOR DATA').toUpperCase() : snapshot && !status.connected ? 'DATA STALE · FEED PAUSED' : '';
  if (online && status.source !== 'fixture' && status.connected && snapshot?.source === 'bluebottle' && snapshot.game.state === 'paused' && !['draft','hidden'].includes(scene)) feedState.textContent = 'BLUEBOTTLE · PAUSED';
  if (online && status.source === 'live' && m?.telemetryOnly && scene === 'ingame') feedState.textContent = 'BLUEBOTTLE · ' + (snapshot.game.state === 'paused' ? 'PAUSED · ' : '') + 'NO SERIES BINDING';
  if (online && m?.telemetryOnly && t?.mode === '1v1' && scene === 'ingame' && ['blue','red'].some(side=>!duelPlayer(snapshot,side,s))) feedState.textContent += ' · 1V1: SELECT PLAYERS IN STUDIO';
}
connect(msg => {
  if (msg.state) { if (configuredState?.matchId !== msg.state.matchId || configuredState?.settings.source !== msg.state.settings.source) { previousLevels.clear(); milestones.clear(); } configuredState = msg.state; }
  receivedSnapshot = msg.snapshot; snapshot = receivedSnapshot; status = msg.status; draftFeed = msg.draftFeed || {};
  if (snapshot?.game?.time < previousTime) { previousLevels.clear(); milestones.clear(); }
  previousTime = snapshot?.game?.time;
  for (const side of ['blue', 'red']) for (const p of snapshot?.teams?.[side]?.players || []) {
    const key = `${side}:${p.summoner}:${p.champion}`, prev = previousLevels.get(key);
    if (prev != null && p.level > prev && [6, 12, 18].includes(p.level)) milestones.set(key, { level: p.level, until: Date.now() + 4500 });
    previousLevels.set(key, p.level);
  }
  render();
}, value => { online = value; render(); });

// Interpolate only the source game clock; pause/stale/disconnect immediately stop it.
setInterval(()=>{if(online && status.connected && receivedSnapshot?.game?.state==='running')render();},250);
