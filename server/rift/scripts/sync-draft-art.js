// Official Data Dragon base-skin artwork; OBS reads only the local cache.
const fs = require('node:fs/promises');
const path = require('node:path');
const ROOT = process.env.ASSET_OUTPUT || path.join(__dirname, '../../../desktop/public', 'assets');
async function main() {
  const catalog = JSON.parse(await fs.readFile(path.join(ROOT, 'catalog.json'), 'utf8'));
  const dest = path.join(ROOT, 'draft'); await fs.mkdir(dest, { recursive: true });
  const manifest = { source: 'https://developer.riotgames.com/docs/lol#data-dragon', updatedAt: new Date().toISOString(), champions: {} };
  const jobs = []; let done = 0, failed = 0;
  for (const id of Object.keys(catalog.champions)) {
    if (!/^[A-Za-z0-9]+$/.test(id)) throw new Error('Invalid champion ID');
    manifest.champions[id] = {};
    for (const kind of ['loading', 'splash']) {
      const file = `${id}-${kind}.jpg`;
      manifest.champions[id][kind] = `${process.env.ASSET_PREFIX || '/assets'}/draft/${file}`;
      jobs.push({ file, url: `https://ddragon.leagueoflegends.com/cdn/img/champion/${kind}/${id}_0.jpg` });
    }
  }
  const jpeg = b => b.length > 1000 && b[0] === 255 && b[1] === 216 && b[b.length - 2] === 255 && b[b.length - 1] === 217;
  async function worker() {
    while (jobs.length) {
      const { file, url } = jobs.shift(), target = path.join(dest, file);
      try {
        if (!process.argv.includes('--force')) { try { if (jpeg(await fs.readFile(target))) { done++; continue; } } catch {} }
        const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const b = Buffer.from(await r.arrayBuffer()); if (!jpeg(b)) throw new Error('Invalid JPEG');
        await fs.writeFile(target + '.tmp', b); await fs.rename(target + '.tmp', target); done++;
      } catch (err) { failed++; console.error(`${file}: ${err.message}`); }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  if (failed) throw new Error(`${failed} artwork downloads failed; previous manifest preserved`);
  const file = path.join(ROOT, 'draft-art.json');
  await fs.writeFile(file + '.tmp', JSON.stringify(manifest)); await fs.rename(file + '.tmp', file);
  console.log(`Draft artwork: ${Object.keys(manifest.champions).length} champions, ${done} local images.`);
}
main().catch(err => { console.error(err.message); process.exitCode = 1; });
