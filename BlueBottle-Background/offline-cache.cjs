// BlueBottle 1.14 asset-store adapter. Runtime installation never uses the network.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync, backup } = require('node:sqlite');
const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'desktop/public');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const ticks = () => BigInt(Date.now()) * 10000n + 621355968000000000n;
async function fetchSources(patch) {
  if (!/^\d+\.\d+\.\d+$/.test(patch)) throw Error('Specify an exact DataDragon patch');
  const files=await Promise.all(['champion','item','summoner','runesReforged'].map(async name=>{
    const response=await fetch(`https://ddragon.leagueoflegends.com/cdn/${patch}/data/en_US/${name}.json`,{signal:AbortSignal.timeout(20000),redirect:'error'});
    if(!response.ok) throw Error(`${name}: HTTP ${response.status}`);
    const body=await response.json();if(name==='runesReforged'?!Array.isArray(body):body.version!==patch||!body.data)throw Error('Unexpected metadata: '+name);
    return [name,JSON.stringify(body)];
  }));
  const folder=path.join(__dirname,'offline-cache',patch.split('.').slice(0,2).join('.'),'sources');fs.mkdirSync(folder,{recursive:true});
  for(const [name,body]of files){const target=path.join(folder,name+'.json');fs.writeFileSync(target+'.tmp',body);fs.renameSync(target+'.tmp',target);}
  return {patch,sources:files.length};
}
function inside(root, relative) {
  const resolved = path.resolve(root, relative), rel = path.relative(root, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Error('Invalid cache path');
  return resolved;
}
function elf(name) {
  let hash = 0;
  for (const c of name.toLowerCase()) { hash = ((hash << 4) + c.charCodeAt(0)) >>> 0; const top = hash & 0xf0000000; if (top) hash ^= top >>> 24; hash &= ~top; }
  return hash >>> 0;
}
function build(patch = '16.22.1') {
  if (!/^\d+\.\d+\.\d+$/.test(patch)) throw Error('Invalid patch');
  const version = patch.split('.').slice(0, 2).join('.');
  const folder = path.join(__dirname, 'offline-cache', version);
  const catalog = json(path.join(PUBLIC, 'assets/catalog.json'));
  const abilities = json(path.join(PUBLIC, 'assets/abilities.json'));
  const variants = json(path.join(PUBLIC, 'assets/spell-variants.json'));
  const art = json(path.join(PUBLIC, 'assets/draft-art.json'));
  for (const data of [catalog, abilities, variants]) if (data.patch !== patch) throw Error('Asset patch mismatch');
  const source = name => json(path.join(folder, 'sources', name + '.json'));
  const championsSource = source('champion'), itemsSource = source('item'), summonersSource = source('summoner');
  for (const data of [championsSource, itemsSource, summonersSource]) if (data.version !== patch) throw Error('Metadata patch mismatch');
  const records = new Map(), refs = [], aliases = new Map(), index = { items: {}, spells: {}, runes: {}, abilities: {} };
  const identity = (group, hash, id) => { const old = index[group][hash]; index[group][hash] = old === undefined || old === id ? id : null; };
  function asset(url, type, logical, id, group) {
    if (!url?.startsWith('/assets/')) throw Error('Missing asset: ' + logical);
    const relative = url.slice(1), filename = inside(PUBLIC, relative), bytes = fs.readFileSync(filename);
    const ext = path.extname(filename).toLowerCase();
    if (!['.png', '.jpg', '.webp'].includes(ext) || bytes.length < 32) throw Error('Invalid image: ' + relative);
    const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
    const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
    const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!(png || jpg || webp)) throw Error('Not an image: ' + relative);
    const hash = sha(bytes), extension = png ? '.png' : jpg ? '.jpg' : '.webp';
    if (!records.has(hash)) records.set(hash, { hash, source: relative, extension, size: bytes.length, type, assetId: Number.isInteger(id) ? id : null });
    refs.push({ logical, hash, type });
    aliases.set(type + ':' + path.basename(filename), { name: path.basename(filename), type, hash });
    if (group) identity(group, hash, id);
    return { hash, url: 'cache/game/' + hash.slice(0, 2) + '/' + hash + extension };
  }
  const champions = Object.values(championsSource.data).map(c => {
    const local = catalog.champions[c.id];
    if (!local || String(local.key) !== String(c.key)) throw Error('Champion mismatch: ' + c.id);
    const base = 'champions/' + c.key;
    const square = asset(local.icon, 2, base + '/square', Number(c.key));
    const loading = asset(art.champions[c.id]?.loading, 2, base + '/loading', Number(c.key));
    const splash = asset(art.champions[c.id]?.splash, 2, base + '/splash', Number(c.key));
    const spells = new Map();
    // Variant @N entries are alternate icons for the same script; do not register duplicate native hashes.
    for (const [variant, a] of Object.entries(variants.champions[c.id] || {})) {
      if (variant.includes('@')) continue;
      const icon = asset(a.icon, 3, base + '/ability/' + variant, a.id, 'abilities');
      spells.set(a.id.toLowerCase(), { SpellName: a.id, IconAsset: icon.url, NativeBinHash: elf(a.id) });
    }
    for (const [slot, a] of Object.entries(abilities.champions[c.id] || {})) {
      if (!a.id || spells.has(a.id.toLowerCase())) continue;
      const icon = asset(a.icon, 3, base + '/ability/' + slot, a.id, 'abilities');
      spells.set(a.id.toLowerCase(), { SpellName: a.id, IconAsset: icon.url, NativeBinHash: elf(a.id) });
    }
    if (spells.size < 4) throw Error('Incomplete champion abilities: ' + c.id);
    if (c.id==='Rammus') {
      const name='DefensiveBallCurlCancel', img=asset(abilities.champions.Rammus.W.icon,3,base+'/ability/'+name,name,'abilities');
      spells.set(name.toLowerCase(),{SpellName:name,IconAsset:img.url,NativeBinHash:elf(name)});
    }
    return { Id: Number(c.key), Alias: c.id === 'Fiddlesticks' ? 'FiddleSticks' : c.id, Name: c.name, AttackSpeed: c.stats.attackspeed, AttackSpeedPerLevel: c.stats.attackspeedperlevel,
      SquareImg: square.url, TileImg: square.url, LoadingImg: loading.url, SplashImg: splash.url, SplashCenteredImg: '', Spells: [...spells.values()], Skins: {} };
  });
  const items = Object.entries(itemsSource.data).map(([id, item]) => {
    const image = asset(catalog.items[id]?.icon, 0, 'items/' + id, id, 'items');
    return { id: Number(id), name: item.name, from: (item.from || []).map(Number), price: item.gold.base, priceTotal: item.gold.total,
      specialRecipe: Number(item.specialRecipe || 0), iconPath: image.url, iconHash: image.hash, riotAssetHashes: [] };
  });
  const perks = [], styles = [], runeToStyle = {};
  for (const tree of source('runesReforged')) {
    const icon = asset(catalog.runes[tree.id]?.icon, 7, 'styles/' + tree.id, tree.id, 'runes');
    styles.push({ id: tree.id, name: tree.name, iconPath: icon.url, iconHash: icon.hash });
    for (const rune of tree.slots.flatMap(s => s.runes)) {
      const img = asset(catalog.runes[rune.id]?.icon, 6, 'perks/' + rune.id, rune.id, 'runes');
      perks.push({ id: rune.id, name: rune.name, iconPath: img.url, iconHash: img.hash });
      runeToStyle[rune.id] = tree.id;
    }
  }
  const summoners = Object.values(summonersSource.data).map(s => {
    const img = asset(catalog.spells[s.id]?.icon, 5, 'summoners/' + s.id, s.id, 'spells');
    return { Id:Number(s.key), Name: s.id, SpellIcon: s.image.full, IconLookupPath: s.image.full, LocalAsset: img.url };
  });
  // BlueBottle restores the name cache separately from the native spell-resource cache.
  const nonChampionSpells = summoners.map(s => ({ SpellName: s.Name, IconAsset: s.LocalAsset, NativeBinHash: elf(s.Name) }));
  const supplemental = json(path.join(PUBLIC, 'assets/summoner-variants.json'));
  for (const [name, spell] of Object.entries(supplemental.spells)) {
    const img = asset(spell.icon, 5, 'summoners/' + name, name, 'spells');
    nonChampionSpells.push({ SpellName: name, IconAsset: img.url, NativeBinHash: elf(name) });
  }
  for (const name of ['S12_SummonerTeleportUpgrade', 'SummonerTeleportUpgrade']) {
    // The upgrade uses its actual quest-reward icon from this patch's item catalog.
    const img = asset(catalog.items['1220'].icon, 5, 'summoners/' + name);
    nonChampionSpells.push({ SpellName: name, IconAsset: img.url, NativeBinHash: elf(name) });
  }
  const hexflash='SummonerFlashPerksHextechFlashtraptionV2';
  const hexflashIcon=asset(catalog.runes['8306'].icon,5,'summoners/'+hexflash,hexflash,'spells');
  nonChampionSpells.push({SpellName:hexflash,IconAsset:hexflashIcon.url,NativeBinHash:elf(hexflash)});
  const pack = { format: 'zhckt-bluebottle-offline@1', patch, version,
    commonDll: sha(fs.readFileSync(path.join(__dirname, 'current/BlueBottleClient.Common.dll'))),
    scope: 'HUD core assets; base champion art and known spell variants. Optional skin media and native item texture hash index are not supplied; items use their actual numeric IDs.',
    sources: ['Riot DataDragon ' + patch, 'Local catalog and CommunityDragon spell variants ' + patch, 'Local supplemental Smite icons: ' + supplemental.updatedAt],
    records: [...records.values()], refs, aliases: [...aliases.values()],
    metadata: { 0: items, 1: perks, 2: styles, 3: summoners, 4: champions, 5: runeToStyle, 9: nonChampionSpells }, index };
  fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify(pack));
  fs.writeFileSync(path.join(PUBLIC, 'assets/bluebottle-index.json'), JSON.stringify({ patch, ...index, icons: Object.fromEntries([...records.values()].map(a=>[a.hash,'/'+a.source])) }));
  return { patch, champions: champions.length, items: items.length, spells: champions.reduce((n,c) => n+c.Spells.length,0), files: records.size };
}
function verify(pack, root = PUBLIC, installed = false) {
  if (pack.format !== 'zhckt-bluebottle-offline@1' || !/^\d+\.\d+$/.test(pack.version) || pack.patch.split('.').slice(0,2).join('.') !== pack.version) throw Error('Invalid cache manifest');
  const hashes = new Set();
  for (const a of pack.records) {
    if (!/^[a-f0-9]{64}$/.test(a.hash) || !['.png','.jpg','.webp'].includes(a.extension)) throw Error('Invalid asset hash');
    const file = inside(root, installed ? a.hash.slice(0,2)+'/'+a.hash+a.extension : a.source);
    const bytes = fs.readFileSync(file);
    if (bytes.length !== a.size || sha(bytes) !== a.hash) throw Error('Corrupt offline asset: ' + a.source);
    hashes.add(a.hash);
  }
  if (hashes.size !== pack.records.length || pack.refs.some(r => !hashes.has(r.hash))) throw Error('Broken cache references');
  for (let i=0;i<=4;i++) if (!Array.isArray(pack.metadata[i]) || !pack.metadata[i].length) throw Error('Missing core metadata');
  const urls = JSON.stringify(pack.metadata).match(/cache\/game\/[a-f0-9]{2}\/([a-f0-9]{64})\.(?:png|jpg|webp)/g) || [];
  if (!urls.length || urls.some(url => !hashes.has(path.basename(url).split('.')[0]))) throw Error('Broken metadata assets');
  return true;
}
async function install(profile, version = '16.22', refresh = false) {
  if (!/^\d+\.\d+$/.test(version)) throw Error('Invalid version');
  const pack = json(path.join(__dirname, 'offline-cache', version, 'manifest.json'));
  if (pack.commonDll !== sha(fs.readFileSync(path.join(__dirname, 'current/BlueBottleClient.Common.dll')))) throw Error('BlueBottle cache format changed; rebuild offline pack');
  verify(pack);
  const data = path.join(profile, 'data'), hosted = path.join(profile, 'hosted/game');
  fs.mkdirSync(data, { recursive: true }); fs.mkdirSync(hosted, { recursive: true });
  const db = new DatabaseSync(path.join(data, 'assetstore.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=5000');
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name);
    if (!tables.length) db.exec(`
      CREATE TABLE AssetRecord(Id INTEGER PRIMARY KEY AUTOINCREMENT,Hash TEXT NOT NULL,FileName TEXT NOT NULL,Type INTEGER NOT NULL,LastModifiedTicks INTEGER NOT NULL,Size INTEGER NOT NULL,Extension TEXT NOT NULL,AssetId INTEGER,SubId INTEGER);
      CREATE TABLE FileNameAlias(Id INTEGER PRIMARY KEY AUTOINCREMENT,FileName TEXT NOT NULL,Type INTEGER NOT NULL,Hash TEXT NOT NULL);
      CREATE TABLE VersionAssetRef(Id INTEGER PRIMARY KEY AUTOINCREMENT,Version TEXT NOT NULL,LogicalPath TEXT NOT NULL,Hash TEXT NOT NULL,AssetType INTEGER NOT NULL);
      CREATE TABLE VersionMetadata(Id INTEGER PRIMARY KEY AUTOINCREMENT,Version TEXT NOT NULL,Type INTEGER NOT NULL,JsonContent TEXT NOT NULL,UpdatedAtTicks INTEGER NOT NULL);
      CREATE TABLE VersionUsage(Version TEXT PRIMARY KEY NOT NULL,LastUsedTicks INTEGER NOT NULL);
      CREATE INDEX IX_AssetRecord_Hash ON AssetRecord(Hash);
      CREATE INDEX IX_FileNameAlias_FileName ON FileNameAlias(FileName);
      CREATE INDEX IX_FileNameAlias_Hash ON FileNameAlias(Hash);
      CREATE INDEX IX_VersionAssetRef_LogicalPath ON VersionAssetRef(LogicalPath);
      CREATE INDEX IX_VersionAssetRef_Version ON VersionAssetRef(Version);
      CREATE INDEX IX_VersionMetadata_Type ON VersionMetadata(Type);
      CREATE INDEX IX_VersionMetadata_Version ON VersionMetadata(Version);`);
    tables.push(...db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name));
    if (!['AssetRecord','FileNameAlias','VersionAssetRef','VersionMetadata','VersionUsage'].every(t=>tables.includes(t))) throw Error('Start BlueBottle once to initialize its asset store');
    const receiptPath = path.join(data, 'zhckt-offline-cache.json'), manifestHash = sha(Buffer.from(JSON.stringify(pack)));
    let receipt; try { receipt=json(receiptPath); } catch {}
    if(receipt?.version===version && receipt.manifestHash!==manifestHash) refresh=true;
    const complete = db.prepare("SELECT 1 FROM VersionAssetRef WHERE Version=? AND LogicalPath='__complete__'").get(version);
    const metadata = db.prepare('SELECT Type FROM VersionMetadata WHERE Version=?').all(version);
    if (!refresh && complete && [0,1,2,3,4].every(type=>metadata.some(m=>m.Type===type))) {
      const refs = db.prepare("SELECT r.Hash,a.Extension FROM VersionAssetRef r LEFT JOIN AssetRecord a ON a.Hash=r.Hash WHERE r.Version=? AND r.LogicalPath!='__complete__'").all(version);
      if (refs.length && refs.every(r => /^[a-f0-9]{64}$/.test(r.Hash) && ['.png','.jpg','.webp','.jpeg'].includes(r.Extension) && (()=>{try{return sha(fs.readFileSync(inside(hosted,r.Hash.slice(0,2)+'/'+r.Hash+r.Extension)))===r.Hash;}catch{return false;}})())) {
        db.prepare('INSERT OR REPLACE INTO VersionUsage(Version,LastUsedTicks) VALUES(?,?)').run(version,ticks());
        return { version, status: 'verified-existing', files: refs.length };
      }
    }
    const backupDir = path.join(data, 'zhckt-cache-backups'); fs.mkdirSync(backupDir,{recursive:true});
    const backupFile = path.join(backupDir, 'assetstore-'+new Date().toISOString().replace(/[:.]/g,'-')+'.sqlite');
    await backup(db, backupFile);
    for (const a of pack.records) {
      const dest = inside(hosted, a.hash.slice(0,2)+'/'+a.hash+a.extension);
      if (fs.existsSync(dest) && sha(fs.readFileSync(dest))===a.hash) continue;
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      const temporary = dest + '.' + process.pid + '.tmp';
      try { fs.copyFileSync(inside(PUBLIC,a.source),temporary); fs.renameSync(temporary,dest); }
      finally { if(fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    }
    verify(pack, hosted, true);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM VersionAssetRef WHERE Version=?').run(version);
      db.prepare('DELETE FROM VersionMetadata WHERE Version=?').run(version);
      const assetInsert=db.prepare('INSERT INTO AssetRecord(Hash,FileName,Type,LastModifiedTicks,Size,Extension,AssetId,SubId) VALUES(?,?,?,?,?,?,?,NULL)');
      for(const a of pack.records) {
        if(!db.prepare('SELECT 1 FROM AssetRecord WHERE Hash=?').get(a.hash)) assetInsert.run(a.hash,path.basename(a.source),a.type,ticks(),a.size,a.extension,a.assetId);
        else db.prepare('UPDATE AssetRecord SET Size=?,Extension=? WHERE Hash=?').run(a.size,a.extension,a.hash);
      }
      for(const a of pack.aliases) if(!db.prepare('SELECT 1 FROM FileNameAlias WHERE FileName=? AND Type=? AND Hash=?').get(a.name,a.type,a.hash)) db.prepare('INSERT INTO FileNameAlias(FileName,Type,Hash) VALUES(?,?,?)').run(a.name,a.type,a.hash);
      const reference=db.prepare('INSERT INTO VersionAssetRef(Version,LogicalPath,Hash,AssetType) VALUES(?,?,?,?)');
      for(const r of pack.refs) reference.run(version,r.logical,r.hash,r.type);
      for(const [type,value] of Object.entries(pack.metadata)) db.prepare('INSERT INTO VersionMetadata(Version,Type,JsonContent,UpdatedAtTicks) VALUES(?,?,?,?)').run(version,Number(type),JSON.stringify(value),ticks());
      db.prepare('INSERT OR REPLACE INTO VersionUsage(Version,LastUsedTicks) VALUES(?,?)').run(version,ticks());
      // Completeness applies to the validated core HUD pack. Do not forge the optional schema-upgrade markers.
      reference.run(version,'__complete__','complete',10);
      db.exec('COMMIT');
    } catch(error) { db.exec('ROLLBACK'); throw error; }
    const receiptTmp=receiptPath+'.tmp';
    fs.writeFileSync(receiptTmp,JSON.stringify({version,patch:pack.patch,manifestHash,scope:pack.scope,installedAt:new Date().toISOString()}));fs.renameSync(receiptTmp,receiptPath);
    return { version, status:'installed', files:pack.records.length, backup:backupFile };
  } finally { db.close(); }
}
module.exports={build,verify,install,elf};
if(require.main===module) (async()=>{
  const command=process.argv[2];
  if(command==='fetch-sources') console.log(JSON.stringify(await fetchSources(process.argv[3])));
  else if(command==='build') console.log(JSON.stringify(build(process.argv[3])));
  else if(command==='verify') { const pack=json(path.join(__dirname,'offline-cache',process.argv[3]||'16.22','manifest.json')); verify(pack);console.log(JSON.stringify({status:'verified',files:pack.records.length})); }
  else if(command==='install') console.log(JSON.stringify(await install(process.argv[3]||path.join(process.env.APPDATA,'BlueBottle/LeagueBroadcast'),process.argv[4],process.argv.includes('--refresh'))));
  else throw Error('Usage: offline-cache.cjs build [patch] | verify [version] | install [profile] [version]');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
