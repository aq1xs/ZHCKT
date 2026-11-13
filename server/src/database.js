import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { migrateChampionIds } from './champions.js';

export function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openDatabase(path = process.env.ZHCKT_DB_PATH ||
  fileURLToPath(new URL('../data/zhckt.sqlite', import.meta.url))) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    const migrations = new URL('./migrations/', import.meta.url);
    transaction(db, () => {
      db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY) STRICT');
      const applied = db.prepare('SELECT 1 FROM schema_migrations WHERE name = ?');
      const record = db.prepare('INSERT INTO schema_migrations VALUES (?)');
      for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
        if (applied.get(name)) continue;
        db.exec(readFileSync(new URL(name, migrations), 'utf8'));
        record.run(name);
      }
      migrateChampionIds(db);
      if (db.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('Database migration left invalid references.');
      }
    });
    db.exec('PRAGMA foreign_keys = ON');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
