import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { backup, DatabaseSync } from 'node:sqlite';

const databasePath = process.env.ZHCKT_DB_PATH ||
  fileURLToPath(new URL('../data/zhckt.sqlite', import.meta.url));
const directory = new URL('../data/backups/', import.meta.url);
mkdirSync(directory, { recursive: true });
const date = new Date().toISOString().replaceAll(':', '-');
const target = fileURLToPath(new URL('zhckt-' + date + '.sqlite', directory));
const db = new DatabaseSync(databasePath, { readOnly: true });
try {
  await backup(db, target);
  const copy = new DatabaseSync(target, { readOnly: true });
  try {
    if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
      copy.prepare('PRAGMA foreign_key_check').get()) throw new Error('Backup integrity check failed.');
  } finally {
    copy.close();
  }
  console.log(target);
} finally {
  db.close();
}
