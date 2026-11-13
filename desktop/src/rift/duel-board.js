import { esc, value } from './shared.js';

const shardNames = { 5001: '+HP', 5002: 'ARM', 5003: 'MR', 5005: 'AS', 5007: 'AH', 5008: 'AD/AP', 5010: 'MS', 5011: '+HP', 5013: 'TEN' };
export function compactRunes(data, player) {
  const ids = (player?.runes || []).map(r => typeof r === 'number' ? r : r.id).filter(Boolean);
  if (!ids.length) return '<div class="duel-runes empty-runes">RUNES<br>UNAVAILABLE</div>';
  const trees = data.trees || [], primary = trees.find(t => t.slots[0].runes.some(r => ids.includes(r.id)));
  const secondary = trees.find(t => t !== primary && t.slots.some(s => s.runes.some(r => ids.includes(r.id))));
  const inTree = t => t ? t.slots.flatMap(s => s.runes).filter(r => ids.includes(r.id)) : [];
  const picked = [...inTree(primary), ...inTree(secondary)];
  const others = ids.filter(id => !picked.some(r => r.id === id));
  const icon = r => `<span class="duel-rune" title="${esc(r.name)}">${data.runes[r.id]?.icon ? `<img src="${esc(data.runes[r.id].icon)}" alt="${esc(r.name)}">` : `<small>${r.id}</small>`}</span>`;
  const primaryRunes = inTree(primary), secondaryRunes = inTree(secondary);
  return `<div class="duel-runes" aria-label="Selected runes"><div class="duel-primary"><div class="duel-keystone">${primaryRunes[0] ? icon(primaryRunes[0]) : '?'}</div><div class="duel-primary-minors">${primaryRunes.slice(1).map(icon).join('')}</div></div><div class="duel-secondary"><div class="duel-secondary-path">${secondary ? icon(secondary) : '?'}</div><div class="duel-secondary-minors">${secondaryRunes.map(icon).join('')}</div></div><div class="duel-shards">${others.map(id => `<span title="${esc(shardNames[id] || `Unknown rune ${id}`)}">${shardNames[id] ? `<img src="/assets/shards/${id}.png" alt="${esc(shardNames[id])}">` : '?'}</span>`).join('')}</div></div>`;
}

export function duelBoard({ players, data, items, portrait, abilities, runes }) {
  return `<section class="compact-duel-board" aria-label="Duel scoreboard">${players.map((p, i) => `<div class="duel-half ${i ? 'red' : 'blue'} ${p?.alive === false ? 'dead' : ''}"><div class="duel-loadout">${items(p, false)}<div class="duel-cs"><b>${value(p?.scoreline?.cs)}</b><small>CS</small></div>${portrait(p, i ? 'red' : 'blue')}</div><div class="duel-build ${runes ? '' : 'without-runes'}">${runes ? compactRunes(data, p) : ''}<div class="duel-skills">${abilities(p, i ? 'red' : 'blue')}<div class="duel-kda"><span>K / D / A</span><b>${value(p?.scoreline?.kills)} / ${value(p?.scoreline?.deaths)} / ${value(p?.scoreline?.assists)}</b></div></div></div></div>`).join('')}</section>`;
}
