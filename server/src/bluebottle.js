// BlueBottle 1.14 ingame-state-update adapter. Missing fields remain unknown.
// Field names follow the installed client's ChampionTabs/PlayerScoreboard/SpawnTimer views.
const num = value => Number.isFinite(value) && value >= 0 ? value : null;
const finite = value => Number.isFinite(value) ? value : null;
const bool = value => typeof value === 'boolean' ? value : null;
const str = value => typeof value === 'string' ? value : '';
const list = value => Array.isArray(value) ? value : [];
const key = value => str(value).normalize('NFKC').trim().toLowerCase();
const resourceTypes = { 0: 'mana', 1: 'energy', 2: 'none', 3: 'shield', 4: 'battlefury', 5: 'dragonfury', 6: 'rage', 7: 'heat', 8: 'gnarfury', 9: 'ferocity', 10: 'bloodwell', 11: 'wind', 12: 'ammo', 13: 'moonlight', 14: 'other', 255: 'unknown' };
const resources = { mana:'mana',energy:'energy',none:'none',shield:'shield',battlefury:'fury',dragonfury:'fury',rage:'rage',heat:'heat',gnarfury:'rage',ferocity:'ferocity',bloodwell:'bloodwell',wind:'flow',ammo:'ammo',moonlight:'moonlight',other:'other' };
const elements = { DRAGON_WATER:'Ocean',DRAGON_AIR:'Cloud',DRAGON_EARTH:'Mountain',DRAGON_FIRE:'Infernal',DRAGON_HEXTECH:'Hextech',DRAGON_CHEMTECH:'Chemtech',DRAGON_ELDER:'Elder',WATER:'Ocean',AIR:'Cloud',EARTH:'Mountain',FIRE:'Infernal',OCEAN:'Ocean',CLOUD:'Cloud',MOUNTAIN:'Mountain',INFERNAL:'Infernal',HEXTECH:'Hextech',CHEMTECH:'Chemtech',ELDER:'Elder' };
const objectiveTypes = { 0:'GRUB',1:'HERALD',4:'BARON',5:'DRAGON_WATER',6:'DRAGON_AIR',7:'DRAGON_EARTH',8:'DRAGON_FIRE',9:'DRAGON_HEXTECH',10:'DRAGON_CHEMTECH',11:'DRAGON_ELDER',12:'INHIBITOR_L0',13:'INHIBITOR_L1',14:'INHIBITOR_L2',15:'DRAGON_CLASSIC' };
const questRoles = {1200:'top',1201:'mid',1202:'bot',1203:'support',1204:'jungle',1205:'jungle',1206:'mid',1207:'bot',1208:'support',1209:'jungle',1210:'jungle',1211:'jungle',1220:'top',1221:'top',1222:'top'};
const powerPlay = value => value && typeof value === 'object' ? { gold:finite(value.gold), kills:num(value.kills), deaths:num(value.deaths), startTime:num(value.timeStart), endTime:num(value.timeEnd) } : null;
const leaf = url => str(url).split(/[/?#]/).filter(Boolean).at(-1)?.replace(/\.(png|webp|jpg)$/i, '').toLowerCase();
export function riotId(player) {
  const name = str(player?.playerName);
  return name.includes('#') ? name : name && player?.playerHashtag ? name + '#' + str(player.playerHashtag).replace(/^#/, '') : '';
}

// Broadcast labels are independent of tournament binding and live identity.
// Only a unique full Riot ID can supply a saved nickname; never copy private profile fields.
export function bluebottleNames(snapshot, profiles = []) {
  if (snapshot?.source !== 'bluebottle') return snapshot;
  return { ...snapshot, teams: Object.fromEntries(Object.entries(snapshot.teams).map(([side, team]) => [side, {
    ...team, players: team.players.map(player => {
      const identity = key(player.summoner);
      const matches = identity.includes('#') ? profiles.filter(p => key(p.riotId) === identity) : [];
      const nickname = matches.length === 1 ? str(matches[0].name).trim() : '';
      return { ...player, displayName: nickname || str(player.name || player.summoner).split('#')[0].trim() };
    }),
  }])) };
}
export function bluebottleSnapshot(raw, assets = {}) {
  const state = raw?.snapshot?.state;
  if (!raw?.connected || raw.stale || raw.snapshot?.schema !== 'rift-bluebottle-relay@1' || state?.isTestingEnvironment !== false || num(state.gameTime) === null) return null;
  if (state.gameStatus!=null && ![2,3].includes(state.gameStatus)) return null;
  const spellAssets = Object.entries(assets.spells || {}).map(([id, value]) => ({ ...value, id }));
  const runeAssets = Object.entries(assets.runes || {}).map(([id, value]) => ({ ...value, id: Number(id) }));
  const cache = assets.bluebottle && assets.bluebottle.patch === assets.patch ? assets.bluebottle : {};
  const championAlias = value => Object.keys(assets.champions || {}).find(id => key(id) === key(value)) || str(value);
  const time = state.gameTime;
  const taken = {};
  const teams = Object.fromEntries(['Order', 'Chaos'].map((side, sideIndex) => {
    const top = state.scoreboard?.teams?.[sideIndex] || {};
    const bottoms = list(state.scoreboardBottom?.teams);
    const bottomTeam = bottoms.some(t => t?.id != null) ? bottoms.find(t => String(t?.id) === String(state.tabs?.[side]?.id ?? sideIndex + 1)) : bottoms[sideIndex];
    const bottomPlayers = list(bottomTeam?.players);
    const players = list(state.tabs?.[side]?.players).map((p, i) => {
      if (!p || !p.playerName) return null;
      // The scoreboard can reorder independently. Named rows must match the full Riot ID.
      const named = bottomPlayers.some(row => str(row?.name));
      const matches = bottomPlayers.filter(row => key(row?.name) === key(riotId(p)));
      // BlueBottle can anonymize a player to their champion name. Match that display row
      // only if both its name and champion are unique; it is never a tournament identity.
      const anonymous = !riotId(p) && p.championAssets?.alias ? bottomPlayers.filter(row=>key(row?.name)===key(p.playerName)&&key(row.champion?.alias)===key(p.championAssets.alias)) : [];
      const bottom = (anonymous.length===1 ? anonymous[0] : named ? matches.length === 1 ? matches[0] : null : bottomPlayers[i]) || {};
      const respawnAt = num(p.respawnAt ?? bottom.respawnAt), hp = num(p.health?.current);
      const spells = list(p.abilities).slice(0, 6).map((ability, i) => {
        if (!ability) return null;
        const icon = leaf(ability.assets?.iconAsset), asset = icon ? spellAssets.find(a => a.id === cache.spells?.[icon] || key(a.id) === icon || leaf(a.icon) === icon) : null;
        const script = str(ability.identifier || ability.scriptName || ability.assets?.spellName) || str(cache.abilities?.[icon]);
        const iconPath = cache.icons?.[icon];
        return { source:'bluebottle', icon:typeof iconPath==='string'&&iconPath.startsWith('/assets/')&&!iconPath.includes('..')?iconPath:null, slot: ['Q', 'W', 'E', 'R', 'D', 'F'].includes(ability.slot) ? ability.slot : ['Q', 'W', 'E', 'R', 'D', 'F'][i], name: asset?.id || script || str(ability.assets?.name),
          scriptName: script, displayName: str(ability.displayName), level: num(ability.level), charges: num(ability.charges), isToggled: bool(ability.isToggled), readyAt: finite(ability.readyAt), maxCooldown: num(ability.totalCooldown) };
      }).filter(Boolean);
      const items = list(bottom.items).slice(0, 16).map(item => {
        if (!item || !Number.isInteger(item.slot) || item.slot < 0 || item.slot > 8) return null;
        const candidate = item.id ?? cache.items?.[leaf(item.assetUrl)] ?? (/\bitems?\b/i.test(str(item.assetUrl)) ? leaf(item.assetUrl) : undefined);
        const id = candidate != null && Number.isSafeInteger(Number(candidate)) && Number(candidate) > 0 ? Number(candidate) : null;
        return { source:'bluebottle', id, slot: item.slot, displayName: str(item.displayName), count: num(item.count), charges: num(item.charges), stacks: num(item.stacks),
          readyAt: finite(item.readyAt), maxCooldown: num(item.maxCooldown), cost: num(item.cost), combineCost: num(item.combineCost), stats: list(item.stats).map(finite) };
      }).filter(Boolean);
      const runes = list(p.perks).slice(0, 16).map(perk => {
        const asset = runeAssets.find(a => a.id === perk?.id || a.id === cache.runes?.[leaf(perk?.iconPath)] || leaf(a.icon) && leaf(a.icon) === leaf(perk?.iconPath));
        return Number.isSafeInteger(perk?.id) && perk.id > 0 ? perk.id : asset?.id;
      }).filter(Number.isInteger);
      const resource = typeof p.resource?.type === 'string' ? key(p.resource.type) : resourceTypes[p.resource?.type];
      const slot = items.find(item=>item.slot===8), role = questRoles[slot?.id] || null;
      const pending = slot && [1200,1201,1202,1203,1204,1222].includes(slot.id);
      const quest = slot ? { source:'bluebottle', role, complete: role ? !pending : null,
        progress: pending && slot.stats[1] > 0 && Number.isFinite(slot.stats[0]) ? Math.min(1,Math.max(0,slot.stats[0]/slot.stats[1])) : role && !pending ? 1 : null,
        rewardSlot: { ...slot, itemId:slot.id, itemName:slot.displayName }, reward:slot.displayName } : null;
      return { source:'bluebottle', summoner: riotId(p), name:str(p.playerName), champion: championAlias(p.championAssets?.alias || bottom.champion?.alias || p.championAssets?.name), level: num(p.level ?? bottom.level), stacksData:num(p.stacksData), respawnAt,
        alive: respawnAt === null && hp === null ? null : !(respawnAt > time || hp === 0), respawnIn: respawnAt === null ? null : Math.max(0, Math.ceil(respawnAt - time)),
        vitals: { hp, maxHp: num(p.health?.max), shield:num(p.health?.shield), physicalShield:num(p.health?.physicalShield), magicalShield:num(p.health?.magicalShield),
          resource: { type: resources[resource] || 'unknown', nativeType:resource || null, current: num(p.resource?.current), max: num(p.resource?.max) } },
        experience: { current:num(p.experience?.current), previousLevel:num(p.experience?.previousLevel), nextLevel:num(p.experience?.nextLevel) },
        objectiveBuffs:{baron:bool(p.hasBaron),elder:bool(p.hasElder)}, quest,
        scoreline: { kills: num(p.kills ?? bottom.kills), deaths: num(p.deaths ?? bottom.deaths), assists: num(p.assists ?? bottom.assists),
          cs: num(p.creepScore ?? bottom.creepScore), totalGold: num(bottom.totalGold), currentGold: num(bottom.currentGold ?? bottom.gold), visionScore: num(bottom.visionScore), shutdown: num(p.shutdownGold ?? bottom.shutdown) },
        spells, items, runes };
    }).filter(Boolean);
    const sideName = sideIndex ? 'red' : 'blue';
    const dragonTypes = list(top.dragons).map(type=>elements[str(type).toUpperCase()]).filter(Boolean);
    // BlueBottle's dragon list records observed events; a mid-game connection cannot prove a complete history.
    taken[sideName] = { types:dragonTypes, count:null, observedCount:Array.isArray(top.dragons)?top.dragons.length:null, reported:Array.isArray(top.dragons), nativeTypes:list(top.dragons).map(str), complete:false };
    return [sideName, { teamId: sideIndex ? 200 : 100, kills: num(top.kills), gold: num(top.gold), turretsDestroyed: num(top.towers), towerPlates:num(top.towerPlates), voidgrubs: num(top.grubs), barons:null,
      powerPlays:{baron:powerPlay(top.baronPowerPlay),dragon:powerPlay(top.dragonPowerPlay)}, players }];
  }));
  if (Object.values(teams).some(t => t.players.length < 1 || t.players.length > 5)) return null;
  const objective = data => {
    const nativeType = typeof data?.type === 'string' ? data.type : objectiveTypes[data?.type];
    const known = Boolean(elements[nativeType] || ['BARON','HERALD','GRUB','DRAGON_CLASSIC','INHIBITOR_L0','INHIBITOR_L1','INHIBITOR_L2'].includes(nativeType));
    const nextSpawnAt = known ? num(data?.timeAlive) : null;
    return { reported:Boolean(data && typeof data==='object' && !Array.isArray(data)), nextSpawnAt, lastKillAt:num(data?.timeDestroy) > 0 ? data.timeDestroy : null, type:elements[nativeType] || null,
      occupant:({BARON:'baron',HERALD:'herald',GRUB:'grubs'})[nativeType] || (nativeType?.startsWith('DRAGON_') ? 'dragon' : null),
      nativeType:nativeType || null, mapSide:str(data?.mapSide) || null, timerState:nextSpawnAt===null?'unknown':nextSpawnAt-time>.5?'countdown':'elapsed', available:null, alive:null };
  };
  const inhibitors=list(state.inhibitors).filter(team=>team&&typeof team==='object').map(team=>({teamId:team.teamid,side:team.side,inhibitors:Object.fromEntries(Object.entries(team.inhibitors || {}).map(([lane,data])=>[lane,objective(data)]))}));
  return { schema: 'riftbroadcast/snapshot@1', source: 'bluebottle', game: { time, utcTime:num(state.utcTime), state: raw.paused || state.gameStatus===3 ? 'paused' : 'running', patch: str(state.patch || state.gameVersion), mode: str(state.gameMode), playbackSpeed:num(state.playbackSpeed) }, teams,
    objectives: { dragon: { ...objective(state.dragonPitTimer), taken }, baron: objective(state.baronPitTimer), inhibitors },
    capabilities:{generalBuffs:false,runeShards:false,dragonHistoryComplete:false,baronKillCount:false,mapMode:Boolean(state.gameMode)} };
}

export function matchBluebottle(snapshot, state, tournament, match) {
  const fail = reason => ({ ready: false, reason });
  if (!snapshot) return fail('Waiting for fresh spectator data');
  if (!match?.teamIds.every(Boolean)) return fail('Select a match with both participants');
  const teamIds = [], seen = new Set();
  for (const side of ['blue', 'red']) {
    const players = snapshot.teams[side].players;
    if (tournament.mode === '1v1' && players.length !== 1) return fail('A 1v1 match requires one player on each side');
    const ids = new Set();
    for (const player of players) {
      if (!player.summoner.includes('#') || seen.has(key(player.summoner))) return fail('Missing or duplicate full Riot ID');
      seen.add(key(player.summoner));
      const registered = state.players.filter(p => key(p.riotId) === key(player.summoner));
      if (registered.length > 1) return fail('Duplicate registered Riot ID');
      if (!registered.length && tournament.mode !== '1v1') continue;
      if (!registered.length) return fail('Register the spectator players with their full Riot IDs');
      const p = registered[0], id = tournament.mode === '1v1' && match.teamIds.includes(p.id) ? p.id : p.teamId;
      if (!match.teamIds.includes(id)) return fail('Spectator game belongs to another match');
      ids.add(id);
    }
    if (!ids.size) return fail('Register at least one player with a full Riot ID on each side');
    if (ids.size !== 1) return fail('Roster contains players from different participants');
    teamIds.push([...ids][0]);
  }
  if (teamIds[0] === teamIds[1]) return fail('Both sides map to the same participant');
  return { ready: true, reason: 'Both sides matched by full Riot ID', teamIds };
}

export function createBluebottleClient(base = 'http://127.0.0.1:58871') {
  const url = new URL(base);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('BlueBottle must use a fixed loopback HTTP address.');
  return async function read(path, signal) {
    const response = await fetch(new URL(path, url), { redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(1800)]) : AbortSignal.timeout(1800) });
    if (![200, 503].includes(response.status)) throw new Error('BlueBottle relay unavailable');
    const chunks = []; let size = 0;
    for await (const chunk of response.body) { size += chunk.length; if (size > 2 * 1024 * 1024) throw new Error('BlueBottle packet too large'); chunks.push(chunk); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
}
