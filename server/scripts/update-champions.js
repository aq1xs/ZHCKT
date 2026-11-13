import { mkdirSync, writeFileSync } from 'node:fs';

async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('Data Dragon returned ' + response.status);
  return response.json();
}

const version = process.argv[2] ?? (await json('https://ddragon.leagueoflegends.com/api/versions.json'))[0];
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a Data Dragon version, for example 16.22.1.');
const source = locale => `https://ddragon.leagueoflegends.com/cdn/${version}/data/${locale}/champion.json`;
const [english, russian] = await Promise.all([json(source('en_US')), json(source('ru_RU'))]);
if (english.version !== version || russian.version !== version) throw new Error('Catalog version mismatch.');
const champions = Object.values(english.data).map(champion => {
  const ru = russian.data[champion.id];
  if (!/^[A-Za-z0-9]+$/.test(champion.id) || !/^\d+$/.test(champion.key) || !ru?.name || ru.key !== champion.key) {
    throw new Error('Invalid champion: ' + champion.id);
  }
  return { id: champion.id.toLowerCase(), key: champion.key, name: champion.name, nameRu: ru.name };
}).sort((a, b) => a.id.localeCompare(b.id));
if (champions.length < 150 || new Set(champions.map(c => c.id)).size !== champions.length) {
  throw new Error('Incomplete catalog.');
}
mkdirSync(new URL('../src/data/', import.meta.url), { recursive: true });
writeFileSync(new URL('../src/data/champions.json', import.meta.url), JSON.stringify({
  version, sources: [source('en_US'), source('ru_RU')], champions,
}, null, 2) + '\n');
console.log(`Saved ${champions.length} champions from Data Dragon ${version}.`);
