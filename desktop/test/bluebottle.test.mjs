import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observe, readGame } from '../src/bluebottle.js';

const ids = ['A#EUW', 'B#EUW'];
function frame({ time = 60, kills = 0, cs = 99, towers = 0, otherKills = 0 } = {}) {
  return { gameTime: time, tabs: {
    Order: { players: [{ playerName: 'B', playerHashtag: 'EUW', champion: 'Jax', kills: otherKills, creepScore: 30 }] },
    Chaos: { players: [{ playerName: 'A', playerHashtag: 'EUW', champion: 'Ahri', kills, creepScore: cs }] },
  }, scoreboard: { teams: [{ towers: 0 }, { towers }] } };
}

test('Matches Riot IDs regardless of side and rejects unrelated or incomplete players', () => {
  assert.deepEqual(readGame(frame(), ids).players.map(player => player.champion), ['Ahri', 'Jax']);
  assert.equal(readGame(frame(), ['A#NA', 'B#EUW']), null);
  assert.equal(readGame(frame(), [null, 'B#EUW']), null);
  const extra = frame();
  extra.tabs.Order.players.push({ playerName: 'C', playerHashtag: 'EUW' });
  assert.equal(readGame(extra, ids), null);
});

test('Recognizes all three win conditions and refuses to guess their order', () => {
  const previous = observe(null, readGame(frame(), ids));
  assert.equal(previous.status, 'tracking');
  for (const [update, reason] of [[{ kills: 1 }, 'first_blood'], [{ cs: 100 }, '100_cs'], [{ towers: 1 }, 'first_tower']]) {
    assert.deepEqual(observe(previous, readGame(frame(update), ids)), { status: 'winner', index: 0, reason });
  }
  assert.deepEqual(observe(previous, readGame(frame({ otherKills: 1 }), ids)),
    { status: 'winner', index: 1, reason: 'first_blood' });
  assert.equal(observe(null, readGame(frame({ kills: 1 }), ids)).status, 'ambiguous');
  assert.equal(observe(previous, readGame(frame({ kills: 1, cs: 100 }), ids)).status, 'ambiguous');
  assert.equal(observe(previous, readGame(frame({ time: 30, towers: 1 }), ids)).status, 'ambiguous');
  assert.equal(observe(previous, readGame(frame({ cs: 30, kills: 1 }), ids)).status, 'ambiguous');
});
