// CommunityDragon exposes upgraded spell artwork missing from Data Dragon's summoner.json.
const fs = require('node:fs/promises');
const path = require('node:path');
const base = 'https://raw.communitydragon.org/latest/game/data/spells/icons2d/';
const variants = {
  S5_SummonerSmitePlayerGanker: ['Unleashed Smite', 'avatarsmite_firstupgrade.png'],
  SummonerSmiteAvatarOffensive: ['Primal Smite', '1101_smite.png'],
  SummonerSmiteAvatarUtility: ['Primal Smite', '1102_smite.png'],
  SummonerSmiteAvatarDefensive: ['Primal Smite', '1103_smite.png'],
};
async function main() {
  const out = path.join(__dirname, '../../../desktop/public/assets');
  const spells = {};
  for (const [id, [name, file]] of Object.entries(variants)) {
    const response = await fetch(base + file, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Error(`${response.status}: ${file}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw Error(`Not PNG: ${file}`);
    await fs.mkdir(path.join(out, 'spells'), { recursive: true });
    await fs.writeFile(path.join(out, 'spells', id + '.png'), bytes);
    spells[id] = { name, icon: `/assets/spells/${id}.png`, source: base + file };
  }
  await fs.writeFile(path.join(out, 'summoner-variants.json'), JSON.stringify({ updatedAt: new Date().toISOString(), spells }, null, 2));
  console.log(`Saved ${Object.keys(spells).length} upgraded summoner icons.`);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
