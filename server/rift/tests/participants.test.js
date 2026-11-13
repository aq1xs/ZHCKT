const { test } = require('node:test');
const assert = require('node:assert/strict');
const { initialState, active, apply, participantIds, locks } = require('../lib/domain');
const { autoSides } = require('../lib/auto-sides');

test('tournament registration is isolated and controls series and bracket eligibility', () => {
  let s = initialState(); const original = s.tournamentId, [a,b] = s.teams.map(t => t.id);
  s = apply(s, 'tournament', { name:'Second cup', mode:'5v5', bestOf:3 });
  assert.deepEqual(participantIds(active(s).tournament), []);
  assert.throws(() => apply(s, 'series', { blue:a, red:b }), /registered/);
  assert.throws(() => apply(s, 'bracket', { teamIds:[a,b] }), /registered/);
  s = apply(s, 'participants', { participantIds:[a,b] });
  s = apply(s, 'series', { blue:a, red:b });
  assert.throws(() => apply(s, 'participants', { participantIds:[a] }), /must remain/);
  assert.equal(s.tournaments.find(t=>t.id===original).matches.length, 1);
  assert.equal(active(s).tournament.matches.length, 1);
});

test('solo players need no team and preserve score and winner-only locks after a side swap', async () => {
  let s = apply(initialState(), 'tournament', { name:'Solo cup', mode:'1v1', bestOf:3, fearless:true });
  s = apply(s, 'player', { name:'Duelist A', riotId:'One#EUW' });
  s = apply(s, 'player', { name:'Duelist B', riotId:'Two#EUW' });
  const [a,b] = s.players.map(p=>p.id);
  assert.equal(s.players[0].teamId, null);
  assert.deepEqual(participantIds(active(s).tournament), [a,b]);
  assert.throws(() => apply(s, 'participants', { participantIds:s.teams.map(t=>t.id) }), /individual players/);
  s = apply(s, 'series', { blue:a, red:b });
  const session = { myTeam:{players:[{team:2,riotId:'One#EUW'}]}, theirTeam:{players:[{team:1,riotId:'Two#EUW'}]} };
  assert.deepEqual(autoSides(session, s, active(s).match).teamIds, [b,a]);
  s = apply(s, 'draft', { blue:{picks:['Camille']}, red:{picks:['Fiora']} });
  s = apply(s, 'result', { winner:a, expectedGame:1 });
  s = apply(s, 'swap');
  assert.equal(active(s).match.games[0].winner, a);
  assert.deepEqual(locks(active(s).tournament, active(s).match, a)[0].champions, ['Camille']);
  assert.throws(()=>apply(s, 'deletePlayer', {id:a}), /used by a series/);
  const {team} = await import('../../../desktop/src/rift/shared.js');
  const {registeredPlayer} = await import('../../../desktop/src/rift/player-order.js');
  assert.equal(team(s,a).name,'Duelist A'); assert.equal(team(s,a).logo,'');
  assert.equal(registeredPlayer(s.players,{riotId:'One#EUW'},a).id,a);
  assert.equal(registeredPlayer(s.players,{riotId:'Two#EUW'},a),null);
});

test('legacy participant enrollment derives only from its series without rewriting history', () => {
  let s=initialState(); const t=active(s).tournament; delete t.participantIds; t.mode='1v1';
  const ids=[...active(s).match.teamIds];
  s=apply(s,'draft',{blue:{picks:['Camille']},red:{picks:['Fiora']}});
  s=apply(s,'result',{winner:ids[0],expectedGame:1});
  const history=structuredClone(active(s).match.games);
  s=apply(s,'participants',{participantIds:ids});
  assert.deepEqual(active(s).match.games,history);
  s=apply(s,'player',{name:'Legacy player',teamId:ids[0],riotId:'Legacy#EUW'});
  assert.deepEqual(participantIds(active(s).tournament),ids);
  assert.throws(()=>apply(s,'participants',{participantIds:[...ids,s.players[0].id]}),/legacy entry/);
});

test('deleting an unused solo player removes only their tournament registrations', () => {
  let s=apply(initialState(),'tournament',{name:'Solo cup',mode:'1v1'});
  s=apply(s,'player',{name:'A'}); const id=s.players[0].id;
  s=apply(s,'deletePlayer',{id});
  assert.deepEqual(participantIds(active(s).tournament),[]);
  assert.equal(s.players.length,0);
});
