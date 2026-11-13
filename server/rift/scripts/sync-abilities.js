const fs = require('node:fs/promises');
const path = require('node:path');
async function syncAbilities() {
  const root = process.env.ASSET_OUTPUT || path.join(__dirname, '../../../desktop/public', 'assets');
  const catalog = JSON.parse(await fs.readFile(path.join(root, 'catalog.json'), 'utf8'));
  const pending = Object.values(catalog.champions), result = { patch: catalog.patch, champions: {} };
  await fs.mkdir(path.join(root, 'abilities'), { recursive: true });
  let failed = 0;
  async function worker() {
    while (pending.length) {
      const c = pending.shift();
      try {
        const response = await fetch(`https://ddragon.leagueoflegends.com/cdn/${catalog.patch}/data/en_US/champion/${c.id}.json`, { signal: AbortSignal.timeout(20000) });
        if (!response.ok) throw Error(String(response.status));
        const info = (await response.json()).data[c.id], spells = {};
        for (let i = 0; i < info.spells.length; i++) {
          const s = info.spells[i], slot = 'QWER'[i], file = `${c.id}_${slot}.png`;
          const image = await fetch(`https://ddragon.leagueoflegends.com/cdn/${catalog.patch}/img/spell/${s.image.full}`, { signal: AbortSignal.timeout(20000) });
          if (!image.ok) throw Error(`${file}: ${image.status}`);
          await fs.writeFile(path.join(root, 'abilities', file), Buffer.from(await image.arrayBuffer()));
          spells[slot] = { id: s.id, name: s.name, maxCharges: Number(s.maxammo) > 0 ? Number(s.maxammo) : null, icon: `${process.env.ASSET_PREFIX || '/assets'}/abilities/${file}` };
        }
        result.champions[c.id] = spells;
      } catch (err) { failed++; console.error(c.id, err.message); }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  if (failed) throw Error(`${failed} champion downloads failed; abilities catalog not replaced.`);
  await fs.writeFile(path.join(root, 'abilities.json'), JSON.stringify(result));
  console.log(`Ability icons: ${Object.keys(result.champions).length} champions, patch ${catalog.patch}`);
}
if (require.main === module) syncAbilities().catch(e => { console.error(e); process.exitCode = 1; });
module.exports = { syncAbilities };
