import { esc, champion, portrait, crest, score } from './shared.js';

const roles = ['TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT'];
// Small original vectors for fixed draft slots; these are not inferred player roles.
const rolePaths = [
  '<path d="M4 4h20v5H9v15H4zM13 13h11v11H13z"/>',
  '<path d="m5 3 7 9 1 13-7-8zm22 0-7 9-1 13 7-8zM16 1l3 10-3 18-3-18z"/>',
  '<path d="M4 4h11v4H8v7H4zm13 20h7v-7h4v11H17zM6 22 22 6l4 4-16 16z"/>',
  '<path d="M28 28H8v-5h15V8h5zM8 8h11v11H8z"/>',
  '<path d="m16 5 5 7-5 15-5-15zM2 7l9 4 1 7-7-4zm28 0-9 4-1 7 7-4z"/>'
];
function roleIcon(index) { return `<svg viewBox="0 0 32 32" aria-hidden="true">${rolePaths[index]}</svg>`; }
export function draftPick({ data, art, name, player, index, duel, live, locked, active }) {
  const c = champion(data, name), image = art.champions?.[c?.id]?.[duel ? 'splash' : 'loading'];
  return `<article class="pick splash-pick ${name ? 'has-pick' : 'empty-pick'} ${live && name && !locked ? 'hover-pick' : ''} ${active ? 'active-pick' : ''}" aria-label="${esc(`${duel ? '1v1' : roles[index]} · ${player} · ${name || 'Waiting for pick'}`)}">
    <div class="pick-art">${image ? `<img class="draft-art" src="${esc(image)}" alt="${esc(c.name)} — splash art">` : `<div class="pick-placeholder">${duel ? '<span>?</span>' : roleIcon(index)}<small>${name ? 'ART UNAVAILABLE' : 'WAITING FOR PICK'}</small></div>`}</div>
    <div class="pick-shade"></div>
    <strong class="pick-champion">${esc(c?.name || name || 'PICKING')}</strong>
    ${live && name ? `<span class="pick-state ${locked ? 'locked' : ''}" title="${locked ? 'Pick locked' : 'Hovered pick'}">${locked ? '✓' : 'HOVER'}</span>` : ''}
    <div class="pick-player" title="${esc(player)}">${esc(player)}</div>
    ${duel ? '' : `<div class="pick-role" title="Slot ${index + 1}: ${roles[index]}">${roleIcon(index)}<span>${roles[index]}</span></div>`}
  </article>`;
}
export function draftBans(data, d, duel, live = false, fearless = []) {
  const bans = [...d.bans], pending = d.banning ? Number.isInteger(d.pendingBanIndex)&&d.pendingBanIndex>=0?d.pendingBanIndex:bans.findIndex(x => !x) : -1;
  let pendingIndex = -1;
  if (d.banning) { pendingIndex = pending >= 0 ? pending : bans.length; bans[pendingIndex] = d.pendingBan; }
  const unknown = live && d.bansKnown !== true;
  const showCurrentBans = !fearless.length || unknown || d.banning || bans.some(Boolean);
  const count = duel ? (showCurrentBans ? Math.max(1, Math.min(5, bans.length)) : 0) : 5;
  const locks = fearless.map(c => `<span class="draft-ban fearless-ban" title="Fearless ban: ${esc(c)}" aria-label="Fearless ban: ${esc(c)}">${portrait(data, c)}</span>`).join('');
  return `<div class="draft-bans" aria-label="Draft bans">${locks}${Array.from({ length: count }, (_, j) => `<span class="draft-ban ${j === pendingIndex ? 'pending-ban' : ''}" title="${esc(bans[j] ? `${j === pendingIndex ? 'Hovering ban' : 'Ban'}: ${bans[j]}` : unknown ? 'Ban data unavailable' : 'Ban not selected')}">${bans[j] ? portrait(data, bans[j]) : `<span class="ban-empty">${unknown ? '?' : '—'}</span>`}</span>`).join('')}</div>`;
}
export function draftCenter({ teams, tournament, match, seconds, phase, unknown }) {
  const labels = { BEGIN:'PREPARATION',BAN1:'BANS · PHASE 1',BAN2:'BANS · PHASE 2',PICK1:'PICKS · PHASE 1',PICK2:'PICKS · PHASE 2',END:'PREPARATION',WAIT:'WAITING', BAN_PICK: 'PICKS & BANS', FINALIZATION: 'PREPARATION', GAME_STARTING: 'GAME STARTING', PLANNING: 'PREPARATION', MANUAL: 'MANUAL DRAFT', UNKNOWN: 'WAITING' };
  return `<div class="draft-center"><div class="draft-game">${match?.telemetryOnly?'LIVE DRAFT':`GAME ${(match?.games.length || 0) + 1} <span>BO${match?.bestOf || tournament.bestOf}</span>`}</div>
    <div class="draft-matchup">${teams.map((tm, i) => `<div class="draft-participant ${i ? 'red' : 'blue'}">${tournament.mode === '1v1' ? '' : crest(tm)}<strong>${esc(tournament.mode === '1v1' ? tm.name : tm.tag || tm.name)}</strong></div>`).join('<span class="draft-versus">VS</span>')}</div>
    <div class="draft-clock">${Number.isFinite(seconds) ? Math.ceil(seconds) : '—'}</div><div class="draft-phase">${esc(labels[phase] || phase)}</div>
    ${match?.telemetryOnly?'':`<div class="draft-series-score"><span>${unknown ? '—' : score(match, teams[0].id)}</span><i>:</i><span>${unknown ? '—' : score(match, teams[1].id)}</span></div>`}
    <div class="draft-event">${esc(tournament.name)}</div></div>`;
}
