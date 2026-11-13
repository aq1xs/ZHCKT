import { bracketView } from '../bracket-view.js';
import { readGame, observe } from '../bluebottle.js';
import { api } from './transport.js';
import { esc, active, champion } from './shared.js';

const reasons = { first_blood: 'First blood', '100_cs': '100 CS', first_tower: 'First tower' };
const labels = { w1: 'Upper · quarterfinals', w2: 'Upper · semifinals', w3: 'Upper · final', l1: 'Lower · round 1', l2: 'Lower · round 2', l3: 'Lower · round 3', l4: 'Lower · final' };
const colors = ['#235365', '#73662d', '#335e50', '#634872', '#374c73', '#795143', '#3c6a69', '#6b4e60'];
const btn = (label, action, extra = '') => `<button type="button" data-competition="${action}" ${extra}>${label}</button>`;
const path = id => '/api/tournaments/' + id;
let ui, tracking, lastSuggestedGame, pending, busy = false, statsRows, statsScope = '', statsLoading;
export function setupCompetition(context) { ui = context; ui.modal.addEventListener('close', stopTracking); }
const current = () => active(ui.state()).tournament?.competition;
const name = (t, id) => esc(t.participants.find(p => p.id === id)?.nickname || 'TBD');
const boSelect = (key, title, value, inherited = true) => `<label class="field">${title}<select name="${key}">${inherited ? '<option value="">Inherit BO</option>' : ''}${[1, 3, 5].map(n => `<option value="${n}" ${n === value ? 'selected' : ''}>BO${n}</option>`).join('')}</select></label>`;

export function roundFields(t = {}) {
  return `<details class="round-settings"><summary>Round formats & grand final</summary><div class="form-grid">${Object.entries(labels).map(([key, label]) => `<div ${key.startsWith('l') ? 'data-double' : ''}>${boSelect(key, label, t.roundFormats?.[key])}</div>`).join('')}${boSelect('finalBestOf', 'Final', t.finalBestOf)}<div data-reset>${boSelect('resetFinalBestOf', 'Reset final · inherits first final', t.resetFinalBestOf)}</div></div><label class="check" data-double><input type="checkbox" name="grandFinalReset" ${(t.grandFinalReset ?? true) ? 'checked' : ''}>Grand final reset</label></details>`;
}
export function roundPayload(form) {
  const double = form.elements.format.value === 'double', reset = double && form.elements.grandFinalReset.checked;
  return { format: form.elements.format.value, grandFinalReset: reset,
    roundFormats: Object.fromEntries(Object.keys(labels).filter(k => (double || k.startsWith('w')) && form.elements[k].value).map(k => [k, Number(form.elements[k].value)])),
    finalBestOf: Number(form.elements.finalBestOf.value) || null,
    resetFinalBestOf: reset ? Number(form.elements.resetFinalBestOf.value) || null : null };
}
export function updateRoundFields(form, locked = false) {
  const double = form.elements.format.value === 'double';
  form.querySelectorAll('[data-double]').forEach(el => el.hidden = !double);
  form.querySelector('[data-reset]').hidden = !double || !form.elements.grandFinalReset.checked;
  const count = [...form.querySelectorAll('[name="playerId"]:checked')].length;
  form.querySelectorAll('[name="playerId"]').forEach(el => el.disabled = locked || !el.checked && count >= 8);
  const counter = form.querySelector('#entrant-count'); if (counter) counter.textContent = count + ' / 8';
  form.querySelector('.modal-actions .primary').disabled = form.elements.mode.value === 'zhckt' && count !== 8;
  if (locked) for (const key of ['format', 'bestOf', 'grandFinalReset', 'finalBestOf', 'resetFinalBestOf', ...Object.keys(labels)]) form.elements[key].disabled = true;
}
export function competitionBracket(t) {
  const remaining = t.participants.filter(p => p.slot === null), assigned = t.participants.filter(p => p.slot !== null).sort((a, b) => a.slot - b.slot);
  const draw = ['awaiting_draw', 'drawing'].includes(t.status);
  return `<div class="page-heading"><div><div class="eyebrow">ZHCKT COMPETITION</div><h1>${esc(t.name)}</h1><p class="muted">${t.format === 'double' ? 'Double' : 'Single'} elimination · ${esc(t.status)} · ${esc(t.eventDate || '')}</p></div><div class="header-buttons">${btn('Tournament statistics', 'stats:' + t.id)}${btn('Edit tournament', 'edit:' + t.id)}${ui.actor()?.role === 'owner' ? btn('Delete tournament', 'delete:' + t.id, 'class="danger"') : ''}</div></div>` +
    (draw ? `<section class="panel competition-draw"><div class="wheel-frame"><div id="wheel" class="wheel" role="img" aria-label="Draw wheel" style="background:${remaining.length <= 1 ? colors[0] : 'conic-gradient(' + remaining.map((_, i) => `${colors[i]} ${i * 100 / remaining.length}% ${(i + 1) * 100 / remaining.length}%`).join(',') + ')'}">${remaining.map((p, i) => { const angle = (i + .5) * 360 / remaining.length; return `<span class="wheel-name" style="--angle:${angle}deg;--label-turn:${angle > 180 ? 90 : -90}deg"><span>${esc(p.nickname)}</span></span>`; }).join('')}</div></div><div class="draw-controls"><h2>Draw · ${assigned.length} / 8</h2><p class="helper">The server assigns each player once. The wheel shows the confirmed draw.</p><ol>${assigned.map(p => `<li>${esc(p.nickname)}</li>`).join('')}</ol><div class="row">${btn('Spin wheel', 'draw:wheel', 'class="primary"')}${!t.drawMode ? btn('Quick draw', 'draw:quick') : ''}</div></div></section>` : '') +
    (t.status === 'ready' ? `<div class="notice row spread">Draw complete. Start the tournament to record games.${btn('Start tournament', 'start', 'class="primary"')}</div>` : '') +
    (t.standings.length ? `<section class="panel panel-body"><h2>Standings</h2><ol>${t.standings.map(p => `<li>${p.place} · ${name(t, p.playerId)}</li>`).join('')}</ol></section>` : '') +
    '<section class="competition-bracket">' + bracketView(t, id => name(t, id)).replaceAll('data-action="match"', 'data-competition="match"') + '</section>';
}

function statsTable(rows) {
  const sorted = [...rows].sort((a, b) => b.wins - a.wins || a.nickname.localeCompare(b.nickname));
  const percentage = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });
  return `<div class="table-scroll"><table><thead><tr><th>Player</th><th>Games</th><th>Wins</th><th>Losses</th><th>Win rate</th><th>Champions</th></tr></thead><tbody>${sorted.map(p => `<tr><td>${esc(p.nickname)}</td><td>${p.games}</td><td>${p.wins}</td><td>${p.losses}</td><td>${p.winRate === null ? '—' : percentage.format(p.winRate)}</td><td>${p.champions.map(c => `${esc(champion(ui.data, c.champion)?.name || c.champion)} (${c.wins}/${c.games})`).join(', ') || '—'}</td></tr>`).join('')}</tbody></table></div>`;
}
export function statisticsPage() {
  if (!statsRows && !statsLoading) {
    const requestedScope = statsScope;
    statsLoading = api(requestedScope ? path(requestedScope) + '/stats' : '/api/stats/players')
      .then(rows => { if (statsScope === requestedScope) { statsRows = rows; ui.render(); } })
      .catch(error => ui.toast(error.message, true)).finally(() => { statsLoading = null; if (statsScope !== requestedScope) ui.render(); });
  }
  return `<div class="page-heading"><div><div class="eyebrow">RESULTS</div><h1>Statistics</h1></div><div class="row"><select id="statistics-scope" aria-label="Statistics scope"><option value="">All ZHCKT tournaments</option>${ui.state().tournaments.filter(t => t.origin === 'zhckt').map(t => `<option value="${t.id}" ${statsScope === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>${btn('Refresh', 'refresh-stats')}</div></div><section class="panel">${statsRows ? statsTable(statsRows) : '<p class="panel-body">Loading statistics…</p>'}</section>`;
}
async function changed() { statsRows = null; await ui.refresh(); }
function stopTracking() { tracking?.abort(); tracking = null; pending = null; }
function showPending(proposal, t) {
  pending = proposal;
  document.querySelector('#bluebottle-result-status').textContent = `BlueBottle proposes: ${t.participants.find(p => p.id === proposal.winnerId)?.nickname} · ${reasons[proposal.reason]} · ${proposal.championA} / ${proposal.championB}. Confirm after checking the game.`;
  document.querySelector('[data-competition="confirm"]').hidden = false;
}
export async function matchDialog(id, gameNumber) {
  stopTracking();
  const selected = current(); if (!selected) return;
  const t = await api(path(selected.id)), m = t.matches.find(m => m.id === id);
  if (!m?.playerA || !m.playerB) throw new Error('Both participants must be known.');
  const games = t.games.filter(g => g.match_id === id), previous = games.find(g => g.number === Number(gameNumber));
  const canRecord = t.status === 'in_progress' && ['ready', 'in_progress'].includes(m.status), canEdit = previous || canRecord;
  const draft = active(ui.state()).tournament.matches.find(row => row.id === id);
  const pick = playerId => draft?.draft?.[draft.teamIds[0] === playerId ? 'blue' : 'red']?.picks?.[0] || '';
  const championName = id => champion(ui.data, id)?.nameRu || champion(ui.data, id)?.name || id || '';
  ui.dialog(`${name(t, m.playerA)} — ${name(t, m.playerB)}`, `<p class="match-summary">${id} · BO${m.bestOf} · <b>${m.scoreA} : ${m.scoreB}</b></p><div class="row">${btn('Put this match on air', 'onair:' + id)}${btn('Correction audit', 'audit:' + t.id)}</div>` +
    (canRecord && !previous ? `<section class="live-result"><div class="row">${btn('Track BlueBottle', 'track')}${btn('Confirm proposal', 'confirm', 'class="primary" hidden')}</div><p id="bluebottle-result-status" role="status">Open the game in spectator mode. Results always need operator confirmation.</p></section>` : '') +
    (games.length ? `<div class="game-history">${games.map(g => `<div class="result-log row spread"><span>Game ${g.number} · <b>${name(t, g.winner_id)}</b><small>${esc(championName(g.champion_a))} / ${esc(championName(g.champion_b))} · ${reasons[g.reason]}${g.duration_seconds !== null ? ' · ' + g.duration_seconds + ' s' : ''}</small></span>${btn('Correct', 'correct:' + id + ':' + g.number)}</div>`).join('')}</div>` : '') +
    (canEdit ? `<h3>${previous ? 'Correct game ' + previous.number : 'Record game ' + (games.length + 1)}</h3><label class="field">Winner<select name="winnerId" required><option value="">Select a player</option>${[m.playerA, m.playerB].map(pid => `<option value="${pid}" ${previous?.winner_id === pid ? 'selected' : ''}>${name(t, pid)}</option>`).join('')}</select></label><div class="form-grid">${[[m.playerA, 'championA', 'champion_a'], [m.playerB, 'championB', 'champion_b']].map(([pid, key, dbKey]) => `<label class="field">Champion · ${name(t, pid)}<input name="${key}" list="result-champions" maxlength="80" required value="${esc(championName(previous ? previous[dbKey] : pick(pid)))}"><small>Fearless: ${(m.lockedChampions[pid] || []).map(id => esc(championName(id))).join(', ') || '—'}</small></label>`).join('')}</div><datalist id="result-champions">${Object.values(ui.data.champions).map(c => `<option value="${esc(c.name)}">${esc(c.nameRu || '')}</option>${c.nameRu ? `<option value="${esc(c.nameRu)}">${esc(c.name)}</option>` : ''}`).join('')}</datalist><div class="form-grid"><label class="field">Win condition<select name="reason">${Object.entries(reasons).map(([k, v]) => `<option value="${k}" ${previous?.reason === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label><label class="field">Duration, seconds<input type="number" min="0" step="1" name="durationSeconds" value="${previous?.duration_seconds ?? ''}"></label></div>${previous ? '<label class="field">Reason for correction<input name="explanation" required maxlength="1000"></label>' : ''}` : '<p>Only the recorded history is available for this match.</p>') + '<p class="form-error" role="alert"></p>', canEdit ? previous ? 'Save correction' : 'Confirm result' : 'Close');
  const form = document.querySelector('#modal-form');
  form.dataset.tournament = t.id; form.dataset.match = id;
  const requestId = crypto.randomUUID();
  ui.bindModal(async (_, values) => {
    if (!canEdit) return;
    stopTracking();
    await api(path(t.id) + '/matches/' + id + '/games' + (previous ? '/' + previous.number : ''), previous ? 'PATCH' : 'POST', {
      revision: t.revision, ...(previous ? { explanation: values.explanation } : { requestId }),
      winnerId: values.winnerId, championA: values.championA, championB: values.championB,
      reason: values.reason, durationSeconds: values.durationSeconds === '' ? null : Number(values.durationSeconds),
    });
    await changed();
  });
  ui.reloadEditor(() => matchDialog(id, gameNumber));
  if (canRecord && !previous) {
    const stored = await api(path(t.id) + '/matches/' + id + '/proposal').catch(error => { if (error.status !== 404) throw error; return null; });
    if (stored && form.isConnected && ui.modal.open) showPending(stored, t);
  }
}

async function track(button) {
  if (tracking) { stopTracking(); button.textContent = 'Track BlueBottle'; return; }
  const form = document.querySelector('#modal-form'), controller = new AbortController(); tracking = controller;
  const t = await api(path(form.dataset.tournament)), m = t.matches.find(m => m.id === form.dataset.match);
  const report = value => { if (!controller.signal.aborted) document.querySelector('#bluebottle-result-status').textContent = value; };
  button.textContent = 'Stop tracking';
  let after = null, previous, gameKey;
  try {
    const players = await api('/api/players'), riotIds = [m.playerA, m.playerB].map(id => players.find(p => p.id === id)?.riotId);
    if (!riotIds.every(Boolean)) { report('Enter both full Riot IDs in player profiles, or record the result manually.'); return; }
    while (!controller.signal.aborted) {
      let feed;
      try { feed = await api('/api/studio/bluebottle/frames' + (after === null ? '' : '?after=' + after)); }
      catch { after = null; previous = null; report('BlueBottle is unavailable. Check Connection and BlueBottle sign-in.'); }
      if (controller.signal.aborted) return;
      if (feed) {
        const key = feed.streamId + ':' + feed.game;
        if (key !== gameKey) { previous = null; if (gameKey) after = null; gameKey = key; }
        if (!feed.connected || feed.stale) { previous = null; report('Waiting for fresh spectator data.'); }
        else if (key === lastSuggestedGame) { after = feed.frames.at(-1)?.seq ?? after; report('This game was already processed. Waiting for the next game.'); }
        else for (const frame of feed.frames) {
          if (frame.game !== feed.game) continue;
          if (after !== null && frame.seq !== after + 1) previous = null;
          after = frame.seq;
          const game = readGame(frame.state, riotIds);
          if (!game) { previous = null; report('Waiting for both registered Riot IDs in a 1v1 spectator game.'); continue; }
          const result = observe(previous, game); previous = result.status === 'tracking' ? result : null;
          if (result.status === 'winner') {
            const latest = await api(path(t.id)), match = latest.matches.find(row => row.id === m.id);
            if (controller.signal.aborted) return;
            if (!match || match.playerA !== m.playerA || match.playerB !== m.playerB || match.scoreA !== m.scoreA || match.scoreB !== m.scoreB) { report('Score or participants changed. Reopen this match before continuing.'); return; }
            const proposal = { revision: latest.revision, winnerId: [m.playerA, m.playerB][result.index], reason: result.reason,
              championA: game.players[0].champion, championB: game.players[1].champion, durationSeconds: Math.floor(game.time) };
            if (!proposal.championA || !proposal.championB) { report('A win condition was detected, but champion data is incomplete. Record the result manually.'); return; }
            const saved = await api(path(t.id) + '/matches/' + m.id + '/proposal', 'PUT', proposal);
            if (controller.signal.aborted) return;
            lastSuggestedGame = key; showPending(saved, latest); return;
          }
          report(result.status === 'tracking' ? game.players.map(p => `${p.riotId} · ${p.cs} CS`).join(' / ') : result.status === 'missing' ? 'Waiting for game counters.' : 'Event order is ambiguous. Verify and record the result manually.');
        }
        if (!feed.frames.length && after !== null && !previous) after = null;
      }
      await new Promise(resolve => { const timeout = setTimeout(done, 600); function done() { clearTimeout(timeout); controller.signal.removeEventListener('abort', done); resolve(); } controller.signal.addEventListener('abort', done, { once: true }); });
    }
  } finally { if (tracking === controller) { tracking = null; if (button.isConnected) button.textContent = 'Track BlueBottle'; } }
}

document.addEventListener('change', event => {
  if (event.target.id === 'statistics-scope') { statsScope = event.target.value; statsRows = null; ui.render(); }
});
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-competition]'); if (!button || button.disabled || busy) return;
  const [command, arg, number] = button.dataset.competition.split(':');
  try {
    if (command === 'track') { await track(button); return; }
    if (command === 'edit') { await ui.editTournament(arg); return; }
    if (command === 'match' || command === 'correct') { await matchDialog(arg || button.dataset.id, number); return; }
    if (command === 'stats' || command === 'refresh-stats') { statsScope = arg || ''; statsRows = null; ui.page('statistics'); return; }
    if (command === 'onair') { await ui.action('selectMatch', { id: arg }); ui.toast('Match selected for broadcast'); return; }
    if (command === 'audit') {
      const rows = await api(path(arg) + '/corrections'); stopTracking();
      ui.dialog('Correction audit', '<pre class="json-view">' + esc(JSON.stringify(rows, null, 2)) + '</pre>', 'Close'); ui.bindModal(async () => {}); return;
    }
    if (command === 'delete') {
      const t = ui.state().tournaments.find(t => t.id === arg);
      ui.dialog('Delete tournament?', `<p><b>${esc(t.name)}</b></p><p>The bracket, games, predictions and tournament statistics will be deleted.</p>`, 'Confirm deletion');
      ui.bindModal(async () => { await api(path(arg), 'DELETE'); await changed(); }); return;
    }
    if (command === 'confirm') {
      if (!pending) return;
      busy = true; button.disabled = true;
      const form = document.querySelector('#modal-form'), t = await api(path(form.dataset.tournament));
      await api(path(t.id) + '/matches/' + form.dataset.match + '/proposal/confirm', 'POST', { proposalId: pending.id, revision: t.revision });
      ui.modal.close(); await changed(); ui.toast('BlueBottle result confirmed'); return;
    }
    if (command === 'start' || command === 'draw') {
      busy = true; ui.hold(true); button.disabled = true;
      const t = current();
      const result = await api(path(t.id) + (command === 'start' ? '/start' : '/draw'), 'POST', command === 'start' ? undefined : { mode: arg, revision: t.revision });
      if (arg === 'wheel') {
        const remaining = t.participants.filter(p => p.slot === null), selected = result.participants.find(p => p.slot === 9 - remaining.length), index = remaining.findIndex(p => p.id === selected.id), wheel = document.querySelector('#wheel');
        if (wheel && index >= 0) {
          wheel.closest('.competition-draw').querySelectorAll('button').forEach(b => b.disabled = true);
          const stop = `rotate(${1080 - (index + .5) * 360 / remaining.length}deg)`;
          if (!matchMedia('(prefers-reduced-motion: reduce)').matches && remaining.length > 1) await wheel.animate([{ transform: 'rotate(0deg)' }, { transform: stop }], { duration: 2400, easing: 'cubic-bezier(.12,.65,.18,1)', fill: 'forwards' }).finished;
          else wheel.style.transform = stop;
          wheel.querySelectorAll('.wheel-name')[index].classList.add('wheel-selected');
          ui.toast(`${selected.nickname} · seed ${selected.slot}`);
          await new Promise(resolve => setTimeout(resolve, 800));
        }
      }
      await changed();
    }
  } catch (error) { ui.error(error); }
  finally { busy = false; ui?.hold(false); if (button.isConnected) button.disabled = false; }
});
