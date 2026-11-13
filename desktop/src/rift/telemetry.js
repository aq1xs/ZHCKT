// Pure display adapters: keep raw Companion snapshots unchanged for diagnostics.
const variantIndexes = new WeakMap();
function globalSpell(variants, script) {
  if (!variants || typeof variants !== 'object') return null;
  let index=variantIndexes.get(variants);
  if (!index) {
    index=new Map(); const ambiguous=new Set();
    for (const spells of Object.values(variants.champions || {})) for (const [id,spell] of Object.entries(spells)) {
      if (ambiguous.has(id)) continue;
      if (index.has(id) && (index.get(id).icon!==spell.icon || JSON.stringify(index.get(id).icons)!==JSON.stringify(spell.icons))) {index.delete(id);ambiguous.add(id);}
      else index.set(id,spell);
    }
    variantIndexes.set(variants,index);
  }
  return index.get(script);
}
const jayceHammer = { Q: 'JayceToTheSkies', W: 'JayceStaticField', E: 'JayceThunderingBlow', R: 'JayceStanceHtG' };
const jayceCannon = { Q: 'JayceShockBlast', W: 'JayceHyperCharge', E: 'JayceAccelerationGate', R: 'JayceStanceGtH' };
// Spell selectors from the game exports. A marker must be active on the player.
const formSpells = {
  Elise: { buffelisespiderform: { Q: 'EliseSpiderQ', W: 'EliseSpiderW', E: 'EliseSpiderEInitial', R: 'EliseRSpider' } },
  Nidalee: { takedown: { Q: 'Takedown', W: 'Pounce', E: 'Swipe', R: 'AspectOfTheCougar' } },
  Gnar: { gnartransform: { Q: 'GnarBigQ', W: 'GnarBigW', E: 'GnarBigE', R: 'GnarR' } },
  RekSai: { reksaiw: { Q: 'RekSaiQBurrowed', W: 'RekSaiWBurrowed', E: 'RekSaiEBurrowed' } },
  Shyvana: { shyvanartransform: { E: 'ShyvanaEDragon' } },
  Kayn: { kaynpassiveass: { W: 'KaynAssW' }, kaynpassiveassmarker: { W: 'KaynAssW' } },
  Yunara: { yunarar: { Q: 'YunaraQ@1', W: 'YunaraW2', E: 'YunaraE2' } },
  Quinn: { quinnr: { R: 'QuinnRFinale' } },
  Rell: { rellw_mountedbuff: { W: 'RellW_Dismount' }, rellw_dismountedbuff: { W: 'RellW_MountUp' } },
  Swain: { swainr: { R: 'SwainRSoulFlare' } },
  Viego: { viegopassivetransform: { Q: '?', W: '?', E: '?' } },
};

function formSpell(champion, slot, buffs, time) {
  if (!Number.isFinite(time)) return null;
  const active = (buffs || []).filter(buff => buff.stacks > 0 && Number.isFinite(buff.startTime) &&
    buff.startTime <= time && (buff.endTime === -1 || (Number.isFinite(buff.endTime) && buff.endTime > time)));
  const name = buff => String(buff.name || '').toLowerCase();
  if (champion === 'Jayce' && active.some(buff => name(buff) === 'jayceismelee')) return jayceHammer[slot];
  const rules = champion === 'Jayce' ? {
    jaycepassivemeleeattack: jayceHammer, jaycepassiverangedattack: jayceCannon,
  } : formSpells[champion];
  const candidates = active.map(buff => ({ spell: rules?.[name(buff)]?.[slot], start: buff.startTime }))
    .filter(candidate => candidate.spell);
  const newest = Math.max(-Infinity, ...candidates.map(candidate => candidate.start));
  const spells = new Set(candidates.filter(candidate => candidate.start === newest).map(candidate => candidate.spell));
  return spells.size === 1 ? spells.values().next().value : null;
}

export function abilityIcon(abilities, variants, championId, slot, spell, buffs, time) {
  const base = abilities?.champions?.[championId]?.[slot];
  const script = String(spell?.scriptName || '').trim().toLowerCase();
  const direct=variants?.champions?.[championId]?.[script] || (script ? globalSpell(variants,script) : null);
  const explicitIcon=Number.isInteger(spell?.iconIndex)&&spell.iconIndex>=0 ? direct?.icons?.[spell.iconIndex] : null;
  const fallback = !direct ? formSpell(championId, slot, buffs, time) : null;
  if (fallback === '?') return undefined;
  const variant = explicitIcon ? { ...direct, icon: explicitIcon } : direct || variants?.champions?.[championId]?.[fallback?.toLowerCase()];
  if (!variant) return base;
  return { ...base, ...variant, baseId:base?.id, name: variant.id, maxCharges: base?.id?.toLowerCase() === script ? base.maxCharges : null };
}
export function resourceKind(resource, champion) {
  const known = new Set(['mana','energy','fury','rage','heat','grit','flow','shield','ferocity','courage','bloodwell','crimsonrush','none','ammo','moonlight','other']);
  const clean = s => String(s || '').toLowerCase().replace(/[\s_-]/g, '');
  const current = clean(resource?.type);
  if (known.has(current)) return { type:current, source:'telemetry' };
  const baseline = clean(champion?.resource);
  return known.has(baseline) ? { type:baseline, source:'catalog' } : { type:'unknown', source:'unknown' };
}
const elements = { earth: 'Mountain', mountain: 'Mountain', fire: 'Infernal', infernal: 'Infernal', water: 'Ocean', ocean: 'Ocean', air: 'Cloud', cloud: 'Cloud', hextech: 'Hextech', chemtech: 'Chemtech', elder: 'Elder' };
export const dragonElement = value => elements[String(value || '').toLowerCase()] || null;
export function visionScore(player) {
  const score = player?.scoreline?.visionScore;
  // Spectator's scoreboard rounds to the nearest integer (verified on 16.20).
  // Companion already limits the source to one decimal; do not count wards.
  return Number.isFinite(score) && score >= 0 ? Math.round(score) : null;
}
export function objectiveTimer(snapshot, kind) {
  const obj = snapshot?.objectives?.[kind], gameTime = snapshot?.game?.time;
  const element = kind === 'dragon' ? dragonElement(obj?.type) : null;
  const icon = kind === 'dragon' ? element || 'dragon' : /herald/i.test(obj?.occupant) ? 'herald' : /grub/i.test(obj?.occupant) ? 'grubs' : 'baron';
  const label = kind === 'dragon' ? element ? `${element} dragon` : 'DRAGON · ?' : String(obj?.occupant || 'BARON').toUpperCase();
  const remaining = Number.isFinite(obj?.nextSpawnAt) && Number.isFinite(gameTime)
    ? Math.max(0, obj.nextSpawnAt - gameTime)
    : Number.isFinite(obj?.inSeconds) && obj.inSeconds >= 0 ? obj.inSeconds : null;
  return { icon, label, remaining, alive: obj?.alive === true, ...(snapshot?.source === 'bluebottle' ? {available:obj?.available === true,visible:Boolean(obj) && obj.reported!==false} : {}) };
}
export function dragonHistory(snapshot, side, source = 'live') {
  const time = snapshot?.game?.time;
  if (!Number.isFinite(time)) return { types: [], confirmed: false, reason: 'Game time unavailable' };
  // Modern Summoner's Rift first dragon spawn, also used by Companion.
  // No positive count or cached buff can represent a kill before this point.
  if (snapshot?.game?.mode === 'CLASSIC' && time < 300) return { types: [], confirmed: true, reason: 'Before the first dragon spawn' };
  const taken = snapshot?.objectives?.dragon?.taken?.[side];
  if (snapshot?.source === 'bluebottle') return {
    types:(taken?.types || []).map(dragonElement).filter(Boolean).slice(0,12),
    confirmed:taken?.complete===true,
    reason:'BlueBottle observed dragon kills; history before connection may be unavailable',
  };
  if (source === 'demo') return { types: (taken?.types || []).slice(0, taken?.count || 0).map(dragonElement), confirmed: true, reason: 'DEMO' };
  const evidence = new Map(), fallbackEvidence = new Map(), events = new Map();
  for (const p of snapshot?.teams?.[side]?.players || []) {
    for (const b of p.buffs || []) {
      // Preload/preview/soul buffs are NOT individual dragon takedowns.
      const match = /^(?:dragonbuff|SRX_DragonBuff)(earth|fire|water|air|mountain|infernal|ocean|cloud|hextech|chemtech)$/i.exec(b.name || '');
      if (!match || !Number.isFinite(b.startTime) || b.startTime < 300 || b.startTime > time || !Number.isFinite(b.endTime) || (b.endTime !== -1 && b.endTime <= time) || !Number.isFinite(b.stacks) || b.stacks < 1) continue;
      const type = dragonElement(match[1]);
      // The lower-case gameplay buff carries the takedown stack count.
      // SRX may remain at one even after two Hextech kills; it is a fallback,
      // not another sample of the same counter (nor an additional kill).
      const target = /^dragonbuff/i.test(b.name) ? evidence : fallbackEvidence;
      const entries = target.get(type) || []; entries.push(Math.floor(b.stacks)); target.set(type, entries);
    }
  }
  for (const e of snapshot?.timeline || []) {
    if (e.type !== 'DragonKill' || e.team !== side || !Number.isFinite(e.t) || e.t < 300 || e.t > time) continue;
    const type = dragonElement(e.detail?.dragon);
    if (!type) continue;
    // Duplicate timeline records must not grant extra dragons.
    events.set(`${e.t}:${type}`, type);
  }
  const counts = new Map();
  for (const [type, stacks] of fallbackEvidence) counts.set(type, Math.min(...stacks));
  for (const [type, stacks] of evidence) counts.set(type, Math.min(...stacks));
  const eventCounts = new Map(); for (const type of events.values()) eventCounts.set(type, (eventCounts.get(type) || 0) + 1);
  for (const [type, n] of eventCounts) counts.set(type, Math.max(counts.get(type) || 0, n));
  const rawCount = Number.isInteger(taken?.count) && taken.count >= 0 ? taken.count : null;
  // Raw `types` may be padded by Companion with the CURRENT pit element.
  // Accept an elemental icon only when current buffs or events corroborate it.
  const remaining = new Map(counts), types = [];
  for (const raw of taken?.types || []) {
    const type = dragonElement(raw); if ((remaining.get(type) || 0) > 0) { types.push(type); remaining.set(type, remaining.get(type) - 1); }
  }
  for (const [type, n] of remaining) for (let i = 0; i < n && types.length < 12; i++) types.push(type);
  // Companion's aggregate counter can undercount and truncate its own types.
  // It must never discard stronger, time-validated buff/event evidence.
  const result = types.slice(0, 12);
  return { types: result, confirmed: rawCount !== null && result.length >= rawCount, reason: result.length ? rawCount !== null && result.length > rawCount ? 'Confirmed by buffs / events; Companion count is lower' : 'Confirmed by buffs / events at the current game time' : rawCount === 0 ? 'Dragon count is zero' : rawCount ? 'Unconfirmed count: dragon types hidden' : 'Dragon data unavailable' };
}
export function spellState(spell, time) {
  if (spell?.level === 0) return { state: 'unlearned', remaining: null, progress: 0 };
  if (!spell || !Number.isFinite(time) || !Number.isFinite(spell.readyAt)) return { state: 'unknown', remaining: null, progress: 0 };
  const remaining = Math.max(0, Math.ceil(spell.readyAt - time));
  return { state: remaining ? 'cooldown' : 'ready', remaining, progress: remaining && spell.maxCooldown > 0 ? Math.min(1, remaining / spell.maxCooldown) : 0 };
}
export function abilityUses(spell, asset) {
  if (!spell || spell.level === 0) return { charges: null, capacity: null, stage: null };
  const capacity = Number.isInteger(asset?.maxCharges) && asset.maxCharges > 0 ? asset.maxCharges : null;
  // CSpell.charges also acts as an ordinal on recasts; only interpret it as
  // ammunition when Riot's ability data declares an ammunition capacity.
  const script = String(spell.scriptName || ''), base = String(asset?.id || '');
  // Some reader/patch combinations provide zero for every slot while spell
  // identity is unresolved. Do not turn those placeholders into an ammo count.
  const identified = !!base && script.toLowerCase() === base.toLowerCase();
  const charges = capacity !== null && identified && Number.isInteger(spell.charges) && spell.charges >= 0 && spell.charges <= capacity ? spell.charges : null;
  const recastBase = String(asset?.baseId || base);
  const suffix = recastBase && script.startsWith(recastBase) ? script.slice(recastBase.length) : '';
  const stage = Number.isInteger(spell.recastStage) && spell.recastStage > 1 ? spell.recastStage : /^[2-9]$/.test(suffix) ? Number(suffix) : null;
  return { charges, capacity, stage };
}
export function summonerAsset(catalog, spell) {
  if (!spell) return null;
  const script = String(spell.scriptName || '');
  if (catalog.spells[script]) return catalog.spells[script];
  if (['S12_SummonerTeleportUpgrade', 'SummonerTeleportUpgrade'].includes(script) || (!script && spell.name === 'Unleashed Teleport')) {
    const icon = catalog.items?.[1220]?.icon || catalog.spells.SummonerTeleport?.icon;
    return icon ? { name: 'Unleashed Teleport', icon } : null;
  }
  // Never disguise an unknown Smite upgrade as the base spell.
  if (script) return null;
  return Object.values(catalog.spells).find(x => x.name.toLowerCase() === String(spell.name || '').toLowerCase()) || null;
}

export function grubCount(snapshot, side) {
  const team = snapshot?.teams?.[side], raw = team?.voidgrubs, time = snapshot?.game?.time;
  const count = Number.isInteger(raw) && raw >= 0 ? raw : null;
  const [major, minor] = String(snapshot?.game?.patch || '').split('.').map(Number);
  // 25.09 (internal 15.9): one camp, three grubs; Hunger is granted at all three.
  const singleCamp = snapshot?.game?.mode === 'CLASSIC' && (major >= 16 || major === 15 && minor >= 9);
  if (!singleCamp || !Number.isFinite(time)) return count;
  if (time < 480) return 0;
  const buffs = (team?.players || []).flatMap(p => p.buffs || []).filter(b => Number.isFinite(b.startTime) && b.startTime >= 480 && b.startTime <= time && Number.isFinite(b.endTime) && (b.endTime === -1 || b.endTime > time) && b.stacks >= 1);
  if (buffs.some(b => /^SRT_2024_Horde_Summoner$/i.test(b.name))) return Math.max(count || 0, 3);
  // DoT marker stacks do not reliably encode kills. A known buff with a zero
  // counter means missing count data, not a confirmed zero or invented one.
  if (count === 0 && buffs.some(b => /^SRT_2024_Horde_DoT$/i.test(b.name))) return null;
  return count;
}

// Keep the six regular slots stable, even if a source puts a trinket in one.
const trinketIds = new Set([3340, 3363, 3364]);
export function inventorySlots(items = []) {
  items = Array.isArray(items) ? items : [];
  const trinket = items.find(i => i.slot === 6) || items.find(i => trinketIds.has(i.id)) || null;
  return { regular: Array.from({ length: 6 }, (_, slot) => items.find(i => i.slot === slot && i !== trinket && !trinketIds.has(i.id)) || null), trinket };
}
export function keystoneRune(catalog, runes = []) {
  runes = Array.isArray(runes) ? runes : [];
  const ids = new Set(runes.map(r => typeof r === 'number' ? r : r?.id));
  const rune = (catalog.trees || []).flatMap(t => t.slots?.[0]?.runes || []).find(r => ids.has(r.id));
  return rune ? { id: rune.id, ...catalog.runes[rune.id] } : null;
}
export function roleQuest(quest) {
  const role = ({ top: 'TOP', jungle: 'JGL', mid: 'MID', bot: 'BOT', support: 'SUP' })[String(quest?.role || '').toLowerCase()];
  if (!role) return { role: null, state: 'unknown', label: '—', progress: null };
  const progress = Number.isFinite(quest.progress) && quest.progress >= 0 && quest.progress <= 1 ? quest.progress : null;
  return { role, state: quest.complete === true ? 'complete' : quest.complete === false ? 'pending' : 'unknown', label: quest.complete === true ? '✓' : progress !== null ? `${Math.floor(progress * 100)}%` : quest.complete === false ? '…' : '?', progress };
}

export function goldAdvantage(blue, red) {
  const b = blue?.scoreline?.totalGold, r = red?.scoreline?.totalGold;
  if (!Number.isFinite(b) || !Number.isFinite(r)) return { amount: null, side: null };
  return { amount: Math.abs(b - r), side: b > r ? 'blue' : r > b ? 'red' : null };
}

export function questAsset(catalog, quest, spells = []) {
  if (quest?.source === 'bluebottle') return catalog.items[quest.rewardSlot?.itemId] || null;
  const info = roleQuest(quest), reward = quest?.complete === true ? quest.rewardSlot : null;
  if (reward?.itemId) return catalog.items[reward.itemId] || null;
  if (reward?.content === 'Unleashed Teleport') return catalog.items[1220] || catalog.spells.SummonerTeleport || null;
  const pending = { TOP: 1200, MID: 1201, BOT: 1202, SUP: 1203, JGL: 1204 };
  const completed = { TOP: 1221, MID: 1206, BOT: 1207, SUP: 1208, JGL: 1205 };
  let id = (info.state === 'complete' ? completed : pending)[info.role];
  if (info.role === 'JGL' && info.state === 'complete') {
    const smite = (Array.isArray(spells) ? spells : []).find(s => /^SummonerSmiteAvatar(Defensive|Utility|Offensive)$/.test(s.scriptName || ''));
    id = ({ SummonerSmiteAvatarDefensive: 1209, SummonerSmiteAvatarUtility: 1210, SummonerSmiteAvatarOffensive: 1211 })[smite?.scriptName] || id;
  }
  return catalog.items[id] || null;
}
