// Explicit, one-time cleanup requested by the operator. Default is a dry run.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { DatabaseSync, backup } from 'node:sqlite';
import { transaction } from '../src/database.js';

const base = new URL('../data/', import.meta.url);
const seed = JSON.parse(readFileSync(new URL('rift-import.json', base), 'utf8'));
const original = new DatabaseSync(new URL('backups/zhckt-2026-11-13T15-35-50.321Z.sqlite', base), { readOnly: true });
const db = new DatabaseSync(process.env.ZHCKT_DB_PATH || new URL('zhckt.sqlite', base));
db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
try {
  const originals = original.prepare('SELECT * FROM players').all();
  const originalIds = new Set(originals.map(p => p.id));
  const importedIds = seed.players.filter(p => !seed.migrationPlayerLinks?.[p.id] && !originalIds.has(p.id)).map(p => p.id);
  const tournamentIds = new Set(seed.tournaments.map(t => t.id));
  const row = db.prepare('SELECT * FROM studio_workspace WHERE id=1').get();
  const state = JSON.parse(row.state);
  const removed = state.tournaments.filter(t => tournamentIds.has(t.id));
  const kept = state.tournaments.filter(t => !tournamentIds.has(t.id));
  for (const id of importedIds) {
    assert.equal(db.prepare('SELECT count(*) AS n FROM participants WHERE player_id=?').get(id).n, 0, 'Imported player now has official history; review required.');
    assert(!JSON.stringify(kept).includes(id), 'Imported player is used by a new studio tournament; review required.');
  }
  const plan = { removeTournaments: removed.length, removeGames: removed.flatMap(t => t.matches.flatMap(m => m.games)).length,
    removePlayers: importedIds.filter(id => db.prepare('SELECT 1 FROM players WHERE id=?').get(id)).length,
    retainOriginalPlayers: originals.length, officialTournaments: db.prepare('SELECT count(*) AS n FROM tournaments').get().n,
    officialGames: db.prepare('SELECT count(*) AS n FROM games').get().n };
  if (process.argv.includes('--apply')) {
    const backupDirectory = new URL('backups/', base); mkdirSync(backupDirectory, { recursive: true });
    const backupPath = new URL('before-rift-removal-' + new Date().toISOString().replaceAll(':', '-') + '.sqlite', backupDirectory);
    await backup(db, backupPath);
    transaction(db, () => {
      state.tournaments = kept;
      const importedTeamIds = new Set(seed.teams.map(t => t.id));
      state.teams = state.teams.filter(t => !importedTeamIds.has(t.id));
      for (const p of seed.players) delete state.playerMeta[seed.migrationPlayerLinks?.[p.id] || p.id];
      if (tournamentIds.has(state.tournamentId)) { state.tournamentId = null; state.matchId = null; }
      for (const id of importedIds) db.prepare('DELETE FROM players WHERE id=?').run(id);
      // Undo only fields still equal to the imported values. Later operator edits survive.
      for (const old of originals) {
        const source = seed.players.find(p => seed.migrationPlayerLinks?.[p.id] === old.id);
        const current = db.prepare('SELECT * FROM players WHERE id=?').get(old.id);
        assert(current, 'Original profile is missing');
        if (!source) continue;
        const nickname = current.nickname === source.name ? old.nickname : current.nickname;
        const riotId = current.riot_id === source.riotId ? old.riot_id : current.riot_id;
        if (nickname !== current.nickname || riotId !== current.riot_id)
          db.prepare('UPDATE players SET nickname=?,riot_id=?,revision=revision+1 WHERE id=?').run(nickname, riotId, old.id);
      }
      db.prepare('UPDATE studio_workspace SET state=?,revision=revision+1 WHERE id=1').run(JSON.stringify(state));
      assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
    });
    plan.applied = true;
    plan.backup = backupPath.pathname;
  }
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  console.log(JSON.stringify(plan, null, 2));
} finally { original.close(); db.close(); }
