const { test } = require('node:test');
const assert = require('node:assert/strict');
const snapshot = require('./fixtures/anonymized/baseline.json');
const helpers = import('../../../desktop/src/rift/telemetry.js');

test('same-ID alternate icons follow explicit icon index, never charge count', async () => {
  const {abilityIcon}=await helpers;
  const abilities={champions:{Karma:{Q:{id:'KarmaQ',icon:'base.png'}}}};
  const variants={champions:{Karma:{karmaq:{id:'KarmaQ',icon:'base.png',icons:['base.png','empowered.png']},'karmaq@1':{id:'KarmaQ',icon:'empowered.png',icons:['base.png','empowered.png']}}}};
  assert.equal(abilityIcon(abilities,variants,'Karma','Q',{scriptName:'KarmaQ',iconIndex:1}).icon,'empowered.png');
  assert.equal(abilityIcon(abilities,variants,'Karma','Q',{scriptName:'KarmaQ',charges:1}).icon,'base.png');
});

test('captured Jayce forms select the kit without overwriting live spell identity', async () => {
  const { abilityIcon } = await helpers;
  const { samples } = require('./fixtures/jayce/form-switch.json');
  const variants = require('../../../desktop/public/assets/spell-variants.json');
  const abilities = require('../../../desktop/public/assets/abilities.json');
  const [hammer, cannon] = samples;
  const art = (sample, spell = {}, buffs = sample.player.buffs) =>
    abilityIcon(abilities, variants, 'Jayce', 'Q', spell, buffs, sample.time);
  assert.equal(art(hammer).id, 'JayceToTheSkies');
  assert.equal(art(cannon).id, 'JayceShockBlast');
  assert.equal(art(hammer, {scriptName: 'JayceShockBlast'}).id, 'JayceShockBlast');
  const stale = {name: 'JayceIsMelee', stacks: 1, startTime: cannon.time - 2, endTime: cannon.time};
  assert.equal(art(cannon, {}, [...cannon.player.buffs, stale]).id, 'JayceShockBlast');
  assert.equal(art(cannon, {}, [...cannon.player.buffs, {...stale, endTime: -1}]).id, 'JayceToTheSkies');
  assert.equal(art(cannon, {}, []).icon, abilities.champions.Jayce.Q.icon);
});

test('ability icons follow exact live spell identity across forms and recasts', async () => {
  const { abilityIcon } = await helpers;
  const abilities = {champions:{Elise:{Q:{id:'EliseHumanQ',name:'Human Q',icon:'human.png',maxCharges:null}}}};
  const variants = {champions:{Elise:{elisespiderq:{id:'EliseSpiderQ',icon:'spider.png'}}}};
  assert.equal(abilityIcon(abilities,variants,'Elise','Q',{scriptName:'EliseSpiderQ'}).icon,'spider.png');
  assert.equal(abilityIcon(abilities,variants,'Elise','Q',{scriptName:'ELISESPIDERQ'}).icon,'spider.png');
  assert.equal(abilityIcon(abilities,variants,'Elise','Q',{scriptName:''}).icon,'human.png');
  assert.equal(abilityIcon(abilities,variants,'Elise','Q',{scriptName:'Unresolved'}).icon,'human.png');
  const actual = require('../../../desktop/public/assets/spell-variants.json');
  assert.ok(actual.champions.Shyvana.shyvanaq2?.icon);
  assert.ok(actual.champions.Elise.elisespiderq?.icon);
  assert.ok(actual.champions.Nidalee.takedown?.icon);
  assert.ok(actual.champions.Aatrox.aatroxq2?.icon);
});

test('resource type uses live data before catalog and unknown never means mana', async () => {
  const { resourceKind } = await helpers;
  assert.deepEqual(resourceKind({type:'Energy'},{resource:'Mana'}),{type:'energy',source:'telemetry'});
  assert.deepEqual(resourceKind({type:'Fury'},{resource:'Mana'}),{type:'fury',source:'telemetry'});
  assert.deepEqual(resourceKind({type:'unknown'},{resource:'Energy'}),{type:'energy',source:'catalog'});
  assert.deepEqual(resourceKind({type:'unknown'},{resource:'Blood Well'}),{type:'bloodwell',source:'catalog'});
  assert.deepEqual(resourceKind({type:'none'},{resource:'Mana'}),{type:'none',source:'telemetry'});
  assert.deepEqual(resourceKind({type:'unknown'},{}),{type:'unknown',source:'unknown'});
});

test('ability ammunition is distinct from recast ordinals and missing telemetry', async () => {
  const { abilityUses } = await helpers;
  const ammo = {id:'VelkozW',maxCharges:2};
  assert.deepEqual(abilityUses({level:3,charges:1,scriptName:'VelkozW'},ammo),{charges:1,capacity:2,stage:null});
  assert.equal(abilityUses({level:3,charges:0,scriptName:'VelkozW'},ammo).charges,0);
  assert.equal(abilityUses({level:5,charges:0,scriptName:'',readyAt:1433.96},ammo).charges,null);
  assert.equal(abilityUses({level:3},ammo).charges,null);
  assert.equal(abilityUses({level:3,charges:99},ammo).charges,null);
  assert.deepEqual(abilityUses({level:3,charges:1,scriptName:'AatroxQ2'},{id:'AatroxQ',maxCharges:null}),{charges:null,capacity:null,stage:2});
  assert.equal(abilityUses({level:3,scriptName:'DifferentSpell2'},{id:'AatroxQ'}).stage,null);
  assert.equal(abilityUses({level:0,charges:2},ammo).charges,null);
});

test('vision score rounds like the spectator scoreboard and preserves missing data', async () => {
  const { visionScore } = await helpers;
  const s = require('./fixtures/anonymized/vision.json');
  assert.deepEqual(s.teams.blue.players.map(visionScore), [19, 18, 13, 18, 30]);
  assert.deepEqual(s.teams.red.players.map(visionScore), [23, 32, 10, 14, 42]);
  for (const v of [null, undefined, -1, NaN, Infinity, '12']) assert.equal(visionScore({scoreline: {visionScore: v}}), null);
  assert.equal(visionScore({scoreline: {visionScore: 0}}), 0);
  assert.equal(visionScore({scoreline: {visionScore: 12.49}}), 12);
  assert.equal(visionScore({scoreline: {visionScore: 12.5}}), 13);
  assert.equal(visionScore(), null);
});

test('left pit keeps Herald countdown after grubs, then follows Herald and Baron telemetry', async () => {
  const { objectiveTimer } = await helpers;
  const s = structuredClone(require('./fixtures/anonymized/herald.json'));
  assert.deepEqual(objectiveTimer(s, 'baron'), {icon: 'herald', label: 'HERALD', remaining: null, alive: true});
  s.game.time = 600;
  s.objectives.baron = {occupant: 'herald', alive: false, nextSpawnAt: 900, inSeconds: 299};
  assert.deepEqual(objectiveTimer(s, 'baron'), {icon: 'herald', label: 'HERALD', remaining: 300, alive: false});
  s.game.time = 899;
  assert.equal(objectiveTimer(s, 'baron').remaining, 1);
  s.game.time = 600; // A backwards seek recalculates without retaining previous state.
  assert.equal(objectiveTimer(s, 'baron').remaining, 300);
  s.objectives.baron = {occupant: 'baron', alive: false, nextSpawnAt: 1200};
  assert.equal(objectiveTimer(s, 'baron').icon, 'baron');
  assert.equal(objectiveTimer(s, 'baron').remaining, 600);
  s.objectives.dragon = {type: 'Hextech', alive: false, inSeconds: 80};
  assert.equal(objectiveTimer(s, 'dragon').icon, 'Hextech');
  assert.equal(objectiveTimer(s, 'dragon').remaining, 80);
  assert.equal(objectiveTimer({}, 'baron').remaining, null);
});

test('gold lead belongs to the player with more total gold, including side swaps', async () => {
  const { goldAdvantage } = await helpers;
  const camille = { scoreline: { totalGold: 10500, currentGold: 100 } }, ornn = { scoreline: { totalGold: 9000, currentGold: 2000 } };
  assert.deepEqual(goldAdvantage(camille, ornn), { amount: 1500, side: 'blue' });
  assert.deepEqual(goldAdvantage(ornn, camille), { amount: 1500, side: 'red' });
  assert.deepEqual(goldAdvantage(camille, camille), { amount: 0, side: null });
  assert.deepEqual(goldAdvantage(camille, {}), { amount: null, side: null });
});

test('quest slot uses one real reward or quest icon, including jungle pet variants', async () => {
  const { questAsset } = await helpers;
  const catalog = require('../../../desktop/public/assets/catalog.json');
  assert.equal(questAsset(catalog, {role:'Mid',complete:false}), catalog.items[1201]);
  assert.equal(questAsset(catalog, {role:'Mid',complete:true}), catalog.items[1206]);
  for (const [variant, id] of [['Defensive',1209],['Utility',1210],['Offensive',1211]]) {
    assert.equal(questAsset(catalog, {role:'Jungle',complete:true}, [{scriptName:`SummonerSmiteAvatar${variant}`}]), catalog.items[id]);
  }
  assert.equal(questAsset(catalog, {role:'Bot',complete:true,rewardSlot:{itemId:3006}}), catalog.items[3006]);
  assert.equal(questAsset(catalog, {role:'Top',complete:true,rewardSlot:{content:'Unleashed Teleport'}}), catalog.items[1220]);
  assert.equal(questAsset(catalog, {role:'Bot',complete:false,rewardSlot:{itemId:3006}}), catalog.items[1202]);
  assert.equal(questAsset(catalog, null), null);
});

test('trinket stays separate without shifting empty item slots or mutating input', async () => {
  const { inventorySlots } = await helpers;
  const items = [{ id: 1054, slot: 0 }, { id: 3340, slot: 4 }, { id: 2003, slot: 5 }];
  const original = structuredClone(items), slots = inventorySlots(items);
  assert.equal(slots.trinket.id, 3340);
  assert.deepEqual(slots.regular.map(i => i?.id ?? null), [1054, null, null, null, null, 2003]);
  assert.deepEqual(items, original);
  for (const side of ['blue', 'red']) for (const p of snapshot.teams[side].players) {
    const out = inventorySlots(p.items);
    assert.equal(out.trinket.slot, 6);
    assert.equal(out.regular.filter(Boolean).length + 1, p.items.length);
  }
  assert.equal(inventorySlots().trinket, null);
  assert.equal(inventorySlots(null).trinket, null);
});
test('keystones are identified by tree tier; quest progress and missing data stay distinct', async () => {
  const { keystoneRune, roleQuest } = await helpers;
  const catalog = require('../../../desktop/public/assets/catalog.json');
  assert.equal(keystoneRune(catalog, [9111, { id: 8010 }, 5005]).id, 8010);
  assert.equal(keystoneRune(catalog, [9111, 5005]), null);
  assert.equal(keystoneRune(catalog, null), null);
  assert.equal(keystoneRune(catalog, [8112]).name, 'Electrocute');
  assert.equal(roleQuest(null).state, 'unknown');
  assert.equal(roleQuest({role: 'Jungle', complete: false, progress: 0}).label, '0%');
  assert.equal(roleQuest({role: 'Jungle', complete: false}).label, '…');
  assert.equal(roleQuest({role: 'Bot', complete: true, progress: .9}).label, '✓');
  assert.equal(roleQuest({role: 'Support', complete: false, progress: 72}).progress, null);
});
test('real captured dragons are corroborated, but the same data cannot grant a dragon at game start', async () => {
  const { dragonHistory } = await helpers;
  assert.deepEqual(dragonHistory(snapshot, 'blue').types, ['Chemtech']);
  assert.deepEqual(dragonHistory(snapshot, 'red').types, ['Mountain', 'Ocean']);
  const early = structuredClone(snapshot); early.game.time = 60;
  assert.deepEqual(dragonHistory(early, 'blue').types, []);
  assert.deepEqual(dragonHistory(early, 'red').types, []);
  early.game.time = 350; // Spawned, but captured buff starts at 390.8: not earned yet.
  assert.deepEqual(dragonHistory(early, 'blue').types, []);
  assert.equal(dragonHistory(early, 'blue').confirmed, false);
  // No retained state after a backwards seek.
  assert.deepEqual(dragonHistory(snapshot, 'blue').types, ['Chemtech']);
  assert.deepEqual(dragonHistory(early, 'blue').types, []);
});
test('dragon icons reject preload, preview, expired buffs and pit padding', async () => {
  const { dragonHistory } = await helpers;
  const s = structuredClone(snapshot); s.teams.blue.players.forEach(p => p.buffs = [
    { name: 'SRX_DragonSoulBuffOcean_Preview', stacks: 4, startTime: 500, endTime: 25000 },
    { name: 'LevelScriptDragonPreloadBuff', stacks: 4, startTime: 5, endTime: 25000 },
    { name: 'SRX_DragonBuffChemtech', stacks: 1, startTime: 390, endTime: 500 }
  ]);
  assert.deepEqual(dragonHistory(s, 'blue').types, []);
  const raw = structuredClone(snapshot); raw.objectives.dragon.taken.blue.types.push('Ocean'); raw.objectives.dragon.taken.blue.count = 2;
  assert.deepEqual(dragonHistory(raw, 'blue').types, ['Chemtech']);
  raw.objectives.dragon.taken.blue.count = 0;
  assert.deepEqual(dragonHistory(raw, 'blue').types, ['Chemtech']);
});

test('35:21 capture restores three dragons despite aggregate one and SRX Hextech one', async () => {
  const { dragonHistory } = await helpers;
  const s = structuredClone(require('./fixtures/anonymized/dragons.json'));
  assert.equal(s.objectives.dragon.taken.blue.count, 1);
  assert.deepEqual(dragonHistory(s, 'blue').types, ['Infernal', 'Hextech', 'Hextech']);
  assert.equal(dragonHistory(s, 'blue').confirmed, true);
  assert.deepEqual(dragonHistory(s, 'red').types, ['Chemtech']);
  s.objectives.dragon.taken.blue.count = 0;
  assert.deepEqual(dragonHistory(s, 'blue').types, ['Infernal', 'Hextech', 'Hextech']);
  // SRX is only a fallback for an element whose gameplay buff is absent.
  s.teams.blue.players.forEach(p => p.buffs = p.buffs.filter(b => !/^dragonbuffhextech$/i.test(b.name)));
  assert.deepEqual(dragonHistory(s, 'blue').types, ['Infernal', 'Hextech']);
  s.game.time = 1000;
  assert.deepEqual(dragonHistory(s, 'blue').types, ['Infernal']);
  s.game.time = 60;
  assert.deepEqual(dragonHistory(s, 'blue').types, []);
});
test('timeline dragon evidence is bounded by current time and deduplicated', async () => {
  const { dragonHistory } = await helpers;
  const s = structuredClone(snapshot); s.teams.blue.players.forEach(p => p.buffs = []);
  s.timeline = [{ type: 'DragonKill', team: 'blue', t: 400, detail: { dragon: 'Chemtech' } }, { type: 'DragonKill', team: 'blue', t: 400, detail: { dragon: 'Chemtech' } }, { type: 'DragonKill', team: 'blue', t: 2000, detail: { dragon: 'Ocean' } }];
  assert.deepEqual(dragonHistory(s, 'blue').types, ['Chemtech']);
});
test('ability state distinguishes cooldown, learned ready, unlearned and unknown', async () => {
  const { spellState, summonerAsset } = await helpers;
  assert.equal(spellState({ level: 0, readyAt: 0 }, 60).state, 'unlearned');
  assert.equal(spellState(null, 60).state, 'unknown');
  assert.equal(spellState({ level: 1, readyAt: 55 }, 60).state, 'ready');
  assert.deepEqual(spellState({ level: 1, readyAt: 70.2, maxCooldown: 20 }, 60), { state: 'cooldown', remaining: 11, progress: .55 });
  const spell = { icon: 'smite.png', name: 'Smite' };
  assert.equal(summonerAsset({ spells: { SummonerSmite: spell } }, { scriptName: 'S5_SummonerSmitePlayerGanker', name: '' }), null);
});

test('13:32 capture restores three grubs from earned Hunger without interpreting marker stacks as kills', async () => {
  const { grubCount } = await helpers;
  const s = structuredClone(require('./fixtures/anonymized/grubs.json'));
  assert.equal(s.teams.red.voidgrubs, 0);
  assert.equal(grubCount(s, 'red'), 3); assert.equal(grubCount(s, 'blue'), 0);
  s.game.time = 600; // DoT is earned, but the three-grub reward starts at 609.
  assert.equal(grubCount(s, 'red'), null);
  s.game.time = 480; assert.equal(grubCount(s, 'red'), 0);
  s.game.time = 60; assert.equal(grubCount(s, 'red'), 0);
  s.game.time = 812.4;
  s.teams.red.players.forEach(p => p.buffs.forEach(b => { if (/Horde_Summoner/.test(b.name)) b.endTime = 700; }));
  assert.equal(grubCount(s, 'red'), null);
  s.game.patch = '14.24'; assert.equal(grubCount(s, 'red'), 0);
  s.game.patch = '16.19'; s.game.mode = 'ARAM'; assert.equal(grubCount(s, 'red'), 0);
  assert.equal(grubCount({game:{},teams:{red:{}}}, 'red'), null);
});

test('upgraded TP and all Smite stages use distinct existing artwork', async () => {
  const { summonerAsset } = await helpers;
  const catalog = structuredClone(require('../../../desktop/public/assets/catalog.json'));
  Object.assign(catalog.spells, require('../../../desktop/public/assets/summoner-variants.json').spells);
  const snap = require('./fixtures/anonymized/grubs.json');
  const syndra = snap.teams.blue.players.find(p => p.champion === 'Syndra');
  assert.equal(summonerAsset(catalog, syndra.spells.find(s => s.slot === 'D')).icon, catalog.items[1220].icon);
  const scripts = ['SummonerSmite', 'S5_SummonerSmitePlayerGanker', 'SummonerSmiteAvatarOffensive', 'SummonerSmiteAvatarUtility', 'SummonerSmiteAvatarDefensive'];
  const icons = scripts.map(scriptName => summonerAsset(catalog, {scriptName}).icon);
  assert.equal(new Set(icons).size, 5);
  for (const icon of icons) assert.ok(require('fs').existsSync(require('path').join(__dirname,'../../../desktop/public',icon)));
  assert.equal(summonerAsset(catalog, {scriptName:'UnknownSmite',name:'Smite'}), null);
});
