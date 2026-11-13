// Explicit synthetic fixture for the HUD; never a fallback for live BlueBottle input.
function demoSnapshot(mode = '5v5', elapsed = 0) {
  const time = 924 + elapsed, teams = {};
  const champs = [['Camille', 'Zac', 'Yasuo', 'Zeri', 'Braum'], ['Ornn', 'Vi', 'Yone', 'Vayne', 'Leona']];
  const names = [['Nox', 'River', 'Kaze', 'Lumi', 'Atlas'], ['Potent', 'Echo', 'Sol', 'Nova', 'Aegis']];
  for (const [s, side] of ['blue', 'red'].entries()) {
    const players = champs[s].slice(0, mode === '1v1' ? 1 : 5).map((champion, i) => ({
      summoner: names[s][i], champion, level: 9 + (i % 4), alive: !(s === 1 && i === 2 && elapsed % 45 < 17), respawnIn: s === 1 && i === 2 ? Math.max(0, Math.ceil(17 - elapsed % 45)) : 0,
      vitals: { hp: Math.round((1200 + i * 170) * (.65 + .13 * Math.sin(elapsed / 8 + i))), maxHp: 1500 + i * 170, resource: { type: 'mana', current: 310 + i * 50, max: 650 } },
      scoreline: { kills: (s ? [1, 2, 1, 3, 1] : [2, 1, 3, 4, 0])[i], deaths: (s ? [2, 2, 3, 1, 2] : [1, 2, 2, 1, 2])[i], assists: 3 + i, cs: [124, 87, 139, 142, 21][i], totalGold: (s ? [6400, 5100, 6800, 7300, 3150] : [6200, 5500, 7100, 7400, 4000])[i], visionScore: [12.4, 26.8, 18.2, 15.9, 47.1][i], shutdown: i === 3 ? 350 : 0 },
      quest: mode === '1v1' ? null : { role: ['top', 'jungle', 'mid', 'bot', 'support'][i], complete: i !== 1, progress: i === 1 ? .72 : 1, reward: ['Unleashed Teleport', 'Primal Smite', 'Tier 3 Boots', 'Boots slot + gold', 'Control Ward slot'][i], rewardSlot: i === 0 ? { content: 'Unleashed Teleport', readyAt: time + Math.max(0, 40 - elapsed % 90) } : i === 3 ? { content: 'Boots', itemId: 3006, itemName: "Berserker's Greaves", readyAt: 0 } : i === 4 ? { content: 'Control Ward', itemId: 2055, itemName: 'Control Ward', readyAt: 0, charges: 2 } : null },
      spells: [{ slot: 'Q', name: 'Q', level: 5, readyAt: time + Math.max(0, 5 - elapsed % 10), maxCooldown: 5 }, { slot: 'W', name: 'W', level: 2, readyAt: 0, maxCooldown: 12 }, { slot: 'E', name: 'E', level: 2, readyAt: time + Math.max(0, 9 - elapsed % 20), maxCooldown: 9 }, { slot: 'D', name: 'SummonerFlash', scriptName: 'SummonerFlash', level: 1, readyAt: time + Math.max(0, 48 - elapsed % 65) }, { slot: 'F', name: i === 1 ? 'SummonerSmite' : 'SummonerDot', scriptName: i === 1 ? 'SummonerSmite' : 'SummonerDot', level: 1, readyAt: 0 }, { slot: 'R', name: 'Ultimate', level: 2, readyAt: i % 2 ? 924 + Math.floor(elapsed / 80) * 80 + 23 : 0, maxCooldown: 80 }],
      items: [1055, 3006, 3078, 3153, 2003, null, 3340].flatMap((id, slot) => id ? [{ id, slot, count: 1, displayName: '', readyAt: slot === 3 ? 924 + Math.floor(elapsed / 90) * 90 + 28 : 0 }] : []),
      runes: [[8010, 8005, 8112, 8008, 8439][i], 9111, 9104, 8014, 8444, 8451, 5005, 5008, 5002]
    }));
    teams[side] = { teamId: s ? 200 : 100, kills: players.reduce((sum, p) => sum + p.scoreline.kills, 0), gold: players.reduce((sum, p) => sum + p.scoreline.totalGold, 0), turretsDestroyed: s ? 2 : 3, voidgrubs: s ? 0 : 3, heralds: s ? 0 : 1, barons: 0, players };
  }
  return { schema: 'riftbroadcast/snapshot@1', source:'demo', capturedAt: Date.now(), game: { time, state: 'InProgress', patch: 'DEMO', mode: mode === '1v1' ? 'ARAM' : 'CLASSIC' }, teams,
    objectives: { dragon: { reported:true, occupant:'dragon', type: 'Ocean', alive: elapsed % 300 >= 84, inSeconds: Math.max(0, 84 - elapsed % 300), nextSpawnAt: 1008 + Math.floor(elapsed / 300) * 300, taken: { blue: { count: 1, types: ['Infernal'] }, red: { count: 1, types: ['Ocean'] } } }, baron: { reported:true, occupant:'baron', alive: time >= 1200, inSeconds: Math.max(0, 1200 - time), nextSpawnAt: 1200 } } };
}
module.exports = { demoSnapshot };
