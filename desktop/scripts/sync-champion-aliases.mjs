import { copyFileSync } from 'node:fs';
copyFileSync(new URL('../../server/src/data/champions.json', import.meta.url), new URL('../public/assets/champion-aliases.json', import.meta.url));
