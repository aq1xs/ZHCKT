const fs = require('node:fs/promises');
const path = require('node:path');
const OUT = process.env.ASSET_OUTPUT || path.join(__dirname, '../../../desktop/public', 'assets');
async function get(url, json = true) { const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${r.status}: ${url}`); return json ? r.json() : r.text(); }
const plain = s => s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').trim();
async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const versions = await get('https://ddragon.leagueoflegends.com/api/versions.json');
  const patch = process.env.ASSET_PATCH || versions[0], cdn = `https://ddragon.leagueoflegends.com/cdn/${patch}`;
  const [champions, items, spells, trees] = await Promise.all(['champion.json', 'item.json', 'summoner.json', 'runesReforged.json'].map(x => get(`${cdn}/data/en_US/${x}`)));
  const tasks = [], runes = {};
  const queue = (file, url) => { tasks.push({ file, url }); return `${process.env.ASSET_PREFIX || '/assets'}/${file}`; };
  const catalog = { patch, updatedAt: new Date().toISOString(), champions: {}, items: {}, spells: {}, runes, trees };
  for (const c of Object.values(champions.data)) catalog.champions[c.id] = { id: c.id, name: c.name, key: c.key, resource: c.partype, icon: queue(`champions/${c.id}.png`, `${cdn}/img/champion/${c.image.full}`) };
  for (const [id, it] of Object.entries(items.data)) catalog.items[id] = { name: it.name, icon: queue(`items/${id}.png`, `${cdn}/img/item/${it.image.full}`) };
  for (const s of Object.values(spells.data)) catalog.spells[s.id] = { name: s.name, icon: queue(`spells/${s.id}.png`, `${cdn}/img/spell/${s.image.full}`) };
  for (const t of trees) for (const rune of [t, ...t.slots.flatMap(s => s.runes)]) runes[rune.id] = { name: rune.name, tree: t.name, icon: queue(`runes/${rune.id}.png`, `https://ddragon.leagueoflegends.com/cdn/img/${rune.icon}`) };
  let done = 0, failed = 0;
  async function worker() { while (tasks.length) { const { file, url } = tasks.shift(); try { const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(String(r.status)); const dest = path.join(OUT, file); await fs.mkdir(path.dirname(dest), { recursive: true }); await fs.writeFile(dest, Buffer.from(await r.arrayBuffer())); done++; } catch (err) { failed++; console.error(file, err.message); } } }
  await Promise.all(Array.from({ length: 10 }, worker));
  if (failed) throw Error(`${failed} downloads failed; catalog not published.`);
  await fs.writeFile(path.join(OUT, 'catalog.json'), JSON.stringify(catalog));
  try {
    const html = await get('https://www.aramnerfs.com/', false), champs = {};
    for (const match of html.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/g)) {
      const block = match[0], name = plain(block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1] || '');
      const dealt = plain(block.match(/Dmg Dealt<\/span>\s*<span[^>]*>([\s\S]*?)<\/span>/)?.[1] || '');
      const taken = plain(block.match(/Dmg Taken<\/span>\s*<span[^>]*>([\s\S]*?)<\/span>/)?.[1] || '');
      const notes = [...block.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map(x => plain(x[1]));
      if (name && dealt && taken) champs[name] = { dealt, taken, notes };
    }
    if (Object.keys(champs).length < 100) throw new Error('ARAM page structure changed; existing cache preserved.');
    await fs.writeFile(path.join(OUT, 'aram.json'), JSON.stringify({ source: 'https://www.aramnerfs.com/', patch: html.match(/Patch ([\d.]+)/)?.[1] || 'unknown', updatedAt: new Date().toISOString(), champions: champs }));
    console.log(`ARAM: ${Object.keys(champs).length} champions`);
  } catch (err) { console.error(`ARAM: ${err.message}`); }
  console.log(`Data Dragon ${patch}: ${done} assets saved, ${failed} failed.`);
  if (failed) process.exitCode = 1;
}
main().catch(err => { console.error(err); process.exitCode = 1; });
