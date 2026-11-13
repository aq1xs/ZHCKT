// Download into a versioned directory; publish manifests only after all jobs pass.
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const ROOT = path.join(__dirname, '../../../desktop/public', 'assets');
function run(script, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, script)], { env: { ...process.env, ...env }, windowsHide: true, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(Error(`${script} exited ${code}`)));
  });
}
async function main() {
  const response = await fetch('https://ddragon.leagueoflegends.com/api/versions.json', { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error(`Version check: HTTP ${response.status}`);
  const patch = (await response.json())[0];
  if (!/^\d+\.\d+\.\d+$/.test(patch)) throw Error('Invalid Data Dragon version');
  let current;
  try { current = JSON.parse(await fs.readFile(path.join(ROOT, 'catalog.json'), 'utf8')).patch; } catch {}
  if (current === patch && !process.argv.includes('--force')) {
    console.log(`Data Dragon ${patch}: already current.`);
    let variants;
    try { variants = JSON.parse(await fs.readFile(path.join(ROOT,'spell-variants.json'),'utf8')); } catch {}
    if (variants?.patch !== patch || variants?.format !== 2) await run('sync-spell-variants.js', {});
    return;
  }
  const cacheId = current === patch ? `${patch}-${Date.now()}` : patch;
  const output = path.join(ROOT, 'ddragon', cacheId);
  const env = { ASSET_OUTPUT: output, ASSET_PREFIX: `/assets/ddragon/${cacheId}`, ASSET_PATCH: patch };
  console.log(`Data Dragon: ${current || 'missing'} → ${patch}`);
  for (const script of ['sync-assets.js', 'sync-abilities.js', 'sync-draft-art.js']) await run(script, env);
  await run('sync-shards.js', {});
  await run('sync-spell-variants.js', env);
  // Validate every referenced local image before changing the active manifests.
  const names = ['catalog.json', 'abilities.json', 'draft-art.json', 'spell-variants.json'];
  const manifests = await Promise.all(names.map(name => fs.readFile(path.join(output, name), 'utf8')));
  const refs = new Set();
  function collect(v) { if (typeof v === 'string' && v.startsWith(env.ASSET_PREFIX + '/')) refs.add(v); else if (v && typeof v === 'object') Object.values(v).forEach(collect); }
  manifests.forEach(text => collect(JSON.parse(text)));
  for (const ref of refs) { const stat = await fs.stat(path.join(ROOT, ref.slice('/assets/'.length))); if (!stat.isFile() || !stat.size) throw Error(`Missing asset: ${ref}`); }
  for (let i = 0; i < names.length; i++) { const file = path.join(ROOT, names[i]); await fs.writeFile(file + '.tmp', manifests[i]); await fs.rename(file + '.tmp', file); }
  // ARAM is a separate source/version; a failed refresh preserves its old cache.
  try { const aram = await fs.readFile(path.join(output, 'aram.json')); const file = path.join(ROOT, 'aram.json'); await fs.writeFile(file + '.tmp', aram); await fs.rename(file + '.tmp', file); } catch {}
  console.log(`Data Dragon ${patch} ready. Reload browser sources to use it.`);
}
if (require.main === module) main().catch(e => { console.error(`[Data Dragon] ${e.message}; previous active cache retained if download failed.`); process.exitCode = 1; });
