// Build exact script-name mappings from exported game data, without champion exceptions.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const ROOT = process.env.ASSET_OUTPUT || path.join(__dirname, '../../../desktop/public/assets');
async function main() {
  const catalog = JSON.parse(await fs.readFile(path.join(ROOT, 'catalog.json'), 'utf8'));
  const patch = catalog.patch.split('.').slice(0, 2).join('.');
  const source = `https://raw.communitydragon.org/${patch}/game/`;
  const prefix = process.env.ASSET_PREFIX || '/assets';
  const result = {format:2, patch: catalog.patch, source, champions: {}}, icons = new Map();
  const jobs = Object.keys(catalog.champions); let failed = 0;
  await fs.mkdir(path.join(ROOT, 'spell-variants'), {recursive:true});
  async function json(url) { const r = await fetch(url, {signal:AbortSignal.timeout(30000)}); if (!r.ok) throw Error(`HTTP ${r.status}`); return r.json(); }
  async function worker() {
    while (jobs.length) {
      const id = jobs.shift(), name = id.toLowerCase();
      try {
        let bin;
        try { bin=JSON.parse(await fs.readFile(path.join(__dirname,'..','.inspection',`spell-audit-${patch}`,id+'.json'),'utf8')); }
        catch { bin=await json(`${source}data/characters/${name}/${name}.bin.json`); }
        const spells = {}, ambiguous = new Set();
        for (const [key, value] of Object.entries(bin)) {
          if (value.__type !== 'SpellObject') continue;
          const mapped=(value.mSpell?.mImgIconName||[]).map(image=>{
            if(typeof image!=='string'||!/^assets\//i.test(image)||!/\.(dds|png)$/i.test(image)||image.includes('..'))return null;
            const asset=image.toLowerCase().replace(/\.dds$/,'.png');
            const file=crypto.createHash('sha256').update(asset).digest('hex').slice(0,24)+'.png';
            icons.set(asset,file);return `${prefix}/spell-variants/${file}`;
          });
          const icon=mapped.find(Boolean);if(!icon)continue;
          const add=(lookup,entry)=>{
            if(ambiguous.has(lookup))return;
            if(spells[lookup]&&spells[lookup].icon!==entry.icon){delete spells[lookup];ambiguous.add(lookup);}
            else spells[lookup]=entry;
          };
          for (const alias of [value.mScriptName, value.ObjectName, key.split('/').at(-1)]) {
            if (typeof alias !== 'string' || !alias || ambiguous.has(alias.toLowerCase())) continue;
            const lookup = alias.toLowerCase();
            add(lookup,{id:alias,icon,icons:mapped});
            mapped.forEach((image,index)=>{if(image&&image!==icon)add(`${lookup}@${index}`,{id:alias,icon:image,icons:mapped});});
          }
        }
        result.champions[id] = spells;
      } catch(e) { failed++; console.error(`${id}: ${e.message}`); }
    }
  }
  await Promise.all(Array.from({length:6},worker));
  if (failed) throw Error(`${failed} champion exports failed; previous variant catalog retained`);
  const images = [...icons], missing = new Set();
  async function imageWorker() {
    while (images.length) {
      const [asset,file] = images.shift(), target = path.join(ROOT,'spell-variants',file);
      try {
        try { if ((await fs.stat(target)).size > 8) continue; } catch {}
        const r = await fetch(source + asset, {signal:AbortSignal.timeout(30000)});
        if (!r.ok) throw Error(String(r.status));
        const bytes = Buffer.from(await r.arrayBuffer());
        if (!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) throw Error('Invalid PNG');
        await fs.writeFile(target+'.tmp',bytes); await fs.rename(target+'.tmp',target);
      } catch { missing.add(`${prefix}/spell-variants/${file}`); }
    }
  }
  await Promise.all(Array.from({length:10},imageWorker));
  for (const spells of Object.values(result.champions)) for (const [key,spell] of Object.entries(spells)) {
    if (missing.has(spell.icon)) delete spells[key];
    else spell.icons=spell.icons.map(icon=>missing.has(icon)?null:icon);
  }
  const file = path.join(ROOT,'spell-variants.json');
  await fs.writeFile(file+'.tmp',JSON.stringify(result)); await fs.rename(file+'.tmp',file);
  console.log(`Spell variants ${catalog.patch}: ${Object.keys(result.champions).length} champions, ${icons.size-missing.size} icons; ${missing.size} unavailable icons omitted.`);
}
if (require.main === module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
