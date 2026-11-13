import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { bracket } from './bracket.js';
import { championId } from './champions.js';
import { openDatabase, transaction } from './database.js';

const sourceUrl = process.env.ZHCKT_IMPORT_SOURCE_URL || 'https://vote.tibbers.lol/data/tournaments.json';
// Personal historical imports stay outside Git; tests supply an anonymized fixture explicitly.
const sourcePath = process.env.ZHCKT_IMPORT_PATH || new URL('../data/imports/zhckt-1.json', import.meta.url);
const source = JSON.parse(readFileSync(sourcePath, 'utf8').replace(/^\uFEFF/, ''));
const reasons = { fb: 'first_blood', cs: '100_cs', tower: 'first_tower' };
// Map by bracket dependencies. Poll IDs on the site's home page differ in the lower bracket.
const matchCodes = ['M01', 'M02', 'M03', 'M04', 'M05', 'M06', 'M07',
  'M09', 'M08', 'M11', 'M10', 'M12', 'M13', 'M14', 'M15'];
const matchIds = ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7',
  'L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'F1', 'F2'];
const sourceMatches = new Map(source.matches.map(match => [match.code, match]));
const db = openDatabase();
try {
  const result = transaction(db, () => {
    const existing = db.prepare('SELECT id FROM tournaments WHERE source_url = ? AND source_key = ?')
      .get(sourceUrl, source.id);
    if (existing) return { id: existing.id, alreadyImported: true };
    if (source.status !== 'done' || source.players.length !== 8 || sourceMatches.size !== 15) {
      throw new Error('Unexpected source tournament shape.');
    }
    const id = randomUUID();
    db.prepare(`INSERT INTO tournaments (id, name, format, best_of, round_formats, final_best_of,
      reset_final_best_of, grand_final_reset, started_at, created_at, revision, source_url, source_key, event_date)
      VALUES (?, ?, 'double', 3, '{}', ?, ?, 1, ?, ?, 1, ?, ?, ?)`).run(
      id, source.name, sourceMatches.get('M14').bo, sourceMatches.get('M15').bo,
      source.date, new Date().toISOString(), sourceUrl, source.id, source.date
    );
    const tournament = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
    const insertPlayer = db.prepare('INSERT INTO players (id, name, nickname) VALUES (?, ?, ?)');
    const players = new Map();
    for (const player of source.players) {
      const playerId = randomUUID();
      insertPlayer.run(playerId, player.name, player.nick);
      players.set(player.id, playerId);
    }
    const participants = matchCodes.slice(0, 4).flatMap(code => {
      const match = sourceMatches.get(code);
      return [match.a, match.b];
    }).map((sourcePlayerId, index) => ({ id: players.get(sourcePlayerId), slot: index + 1 }));
    const insertParticipant = db.prepare('INSERT INTO participants VALUES (?, ?, ?)');
    for (const player of participants) insertParticipant.run(id, player.id, player.slot);
    const insertGame = db.prepare(`INSERT INTO games (tournament_id, match_id, number, request_id,
      player_a, player_b, champion_a, champion_b, winner_id, reason, source_match_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const games = [];
    for (const [index, code] of matchCodes.entries()) {
      const sourceMatch = sourceMatches.get(code);
      const matchId = matchIds[index];
      const match = bracket(tournament, participants, games).matches.find(match => match.id === matchId);
      const playerA = players.get(sourceMatch.a);
      const playerB = players.get(sourceMatch.b);
      const reversed = match?.playerA === playerB && match?.playerB === playerA;
      if (match?.status !== 'ready' || match.bestOf !== sourceMatch.bo ||
        (!reversed && (match.playerA !== playerA || match.playerB !== playerB))) {
        throw new Error('Source match does not fit bracket: ' + code);
      }
      for (const [gameIndex, game] of sourceMatch.games.entries()) {
        if (!['a', 'b'].includes(game.winner) || !Object.hasOwn(reasons, game.by) || !game.a || !game.b) {
          throw new Error('Invalid source game: ' + code);
        }
        const winnerId = game.winner === 'a' ? playerA : playerB;
        const championA = championId(reversed ? game.b : game.a);
        const championB = championId(reversed ? game.a : game.b);
        insertGame.run(id, matchId, gameIndex + 1, randomUUID(), match.playerA, match.playerB,
          championA, championB, winnerId, reasons[game.by], code);
        games.push({ match_id: matchId, winner_id: winnerId, player_a: match.playerA,
          player_b: match.playerB, champion_a: championA, champion_b: championB });
      }
      const completed = bracket(tournament, participants, games).matches.find(match => match.id === matchId);
      if (completed.status !== 'completed' || completed.scoreA + completed.scoreB > completed.bestOf ||
        completed.winnerId !== games.at(-1)?.winner_id ||
        Math.max(completed.scoreA, completed.scoreB) !== Math.floor(completed.bestOf / 2) + 1) {
        throw new Error('Invalid final score for ' + code);
      }
    }
    const { standings } = bracket(tournament, participants, games);
    if (standings.length !== 8 || new Set(standings.map(row => row.playerId)).size !== 8) {
      throw new Error('Incomplete tournament standings.');
    }
    return { id, players: participants.length, series: matchIds.length, games: games.length };
  });
  console.log(JSON.stringify(result));
} finally {
  db.close();
}
