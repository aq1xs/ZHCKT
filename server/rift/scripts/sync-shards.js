const fs = require('node:fs/promises');
const path = require('node:path');
const names = { 5001: 'HealthScaling', 5002: 'Armor', 5003: 'MagicRes', 5005: 'AttackSpeed', 5007: 'CDRScaling', 5008: 'AdaptiveForce', 5010: 'MovementSpeed', 5011: 'HealthPlus', 5013: 'Tenacity' };
async function main() {
  const files = await Promise.all(Object.entries(names).map(async ([id, name]) => {
    const r = await fetch(`https://ddragon.leagueoflegends.com/cdn/img/perk-images/StatMods/StatMods${name}Icon.png`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw Error(`Shard ${id}: HTTP ${r.status}`);
    const bytes = Buffer.from(await r.arrayBuffer());
    if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw Error(`Shard ${id}: invalid PNG`);
    return { id, bytes };
  }));
  const root = path.join(__dirname, '../../../desktop/public/assets/shards'); await fs.mkdir(root, { recursive: true });
  for (const { id, bytes } of files) { const file = path.join(root, `${id}.png`); await fs.writeFile(file + '.tmp', bytes); await fs.rename(file + '.tmp', file); }
  console.log(`Stat shards: ${files.length} original Riot icons.`);
}
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
