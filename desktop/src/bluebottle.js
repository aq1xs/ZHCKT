import { isTauri } from '@tauri-apps/api/core';
import { fetch as nativeFetch } from '@tauri-apps/plugin-http';

export async function readFrames(after, signal) {
  const native = isTauri();
  const url = (native ? 'http://127.0.0.1:58871/frames' : '/bluebottle/frames') +
    (after === null ? '' : '?after=' + after);
  const response = await (native ? nativeFetch : fetch)(url, { signal });
  if (!response.ok) throw new Error('Нет связи с BlueBottle');
  return response.json();
}

const riotKey = value => value?.trim().normalize('NFC').toLowerCase();
const validCount = value => Number.isSafeInteger(value) && value >= 0;

export function readGame(state, riotIds) {
  if (!Number.isFinite(state?.gameTime) || state.gameTime < 0) return null;
  const players = ['Order', 'Chaos'].map((side, index) => {
    const roster = state.tabs?.[side]?.players?.filter(player => player?.playerName) ?? [];
    if (roster.length !== 1) return null;
    const player = roster[0];
    const riotId = player.playerName.includes('#') ? player.playerName :
      player.playerHashtag ? player.playerName + '#' + player.playerHashtag.replace(/^#/, '') : null;
    const bottomPlayers = state.scoreboardBottom?.teams?.[index]?.players?.filter(Boolean) ?? [];
    const bottom = bottomPlayers.length === 1 && (!bottomPlayers[0].name || riotKey(bottomPlayers[0].name)===riotKey(riotId)) ? bottomPlayers[0] : null;
    const team = state.scoreboard?.teams?.[index];
    return {
      riotId, champion: player.champion ?? player.championAssets?.alias ?? bottom?.champion, kills: player.kills ?? bottom?.kills ?? team?.kills,
      cs: player.creepScore ?? bottom?.creepScore, towers: team?.towers,
    };
  });
  if (players.some(player => !player?.riotId) || riotIds.some(riotId => !riotId)) return null;
  const ordered = riotIds.map(riotId => players.find(player => riotKey(player.riotId) === riotKey(riotId)));
  if (!ordered[0] || !ordered[1] || ordered[0] === ordered[1]) return null;
  return { time: state.gameTime, players: ordered };
}

export function observe(previous, game) {
  const counters = game.players.flatMap(player => [player.kills, player.cs, player.towers]);
  if (!counters.every(validCount)) {
    return { status: 'missing' };
  }
  if (previous && (game.time < previous.time || counters.some((value, index) => value < previous.counters[index]))) {
    return { status: 'ambiguous' };
  }
  const candidates = game.players.flatMap((player, index) => [
    ...(player.kills >= 1 ? [{ index, reason: 'first_blood' }] : []),
    ...(player.cs >= 100 ? [{ index, reason: '100_cs' }] : []),
    ...(player.towers >= 1 ? [{ index, reason: 'first_tower' }] : []),
  ]);
  if (candidates.length === 0) return { status: 'tracking', time: game.time, counters };
  // A scoreboard frame cannot order multiple conditions that appeared between frames.
  if (!previous || candidates.length !== 1) return { status: 'ambiguous' };
  return { status: 'winner', ...candidates[0] };
}
