const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const upstreamPort = Number(process.env.ZHCKT_BLUEBOTTLE_UPSTREAM_PORT ?? 58869);
if (!Number.isInteger(upstreamPort) || upstreamPort < 1 || upstreamPort > 65535) throw new Error('Invalid BlueBottle port.');
const endpoint = 'ws://127.0.0.1:' + upstreamPort + '/ws/in';
const port = Number(process.env.RIFT_BROADCAST_RELAY_PORT ?? 58870);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid RIFT_BROADCAST_RELAY_PORT.');
const destination = path.join(__dirname, 'latest.json');
let socket;
let connected = false;
let snapshot = null;
let receivedAt = null;
let gameState = null;
let paused = false;
let reconnect;
let stopping = false;
const streamId = randomUUID();
let sequence = 0;
let game = 0;
const frames = [];

function clearGame() {
  snapshot = null;
  receivedAt = null;
  pendingPush = null;
  frames.length = 0;
  game++;
}
const pushUrl = process.env.RIFT_BROADCAST_PUSH_URL ? new URL(process.env.RIFT_BROADCAST_PUSH_URL) : null;
const pushToken = process.env.RIFT_BROADCAST_PUSH_TOKEN;
if (pushUrl && (pushUrl.username || pushUrl.password ||
    (pushUrl.protocol !== 'https:' && !(pushUrl.protocol === 'http:' && pushUrl.hostname === '127.0.0.1')))) {
  throw new Error('Push URL must use HTTPS (HTTP is allowed for 127.0.0.1).');
}
if (pushUrl?.protocol === 'https:' && !pushToken) throw new Error('RIFT_BROADCAST_PUSH_TOKEN is required for HTTPS push.');
let pushing = false;
let pendingPush = null;
let pushRetry;
let lastPushAt = null;
let pushError = null;

function status() {
  return {
    connected, gameState, paused, receivedAt,
    stale: !connected || !snapshot || (!paused && Date.now() - Date.parse(receivedAt) > 5000),
    push: { enabled: !!pushUrl, lastSuccessAt: lastPushAt, error: pushError },
  };
}

function publish(state) {
  if (state.gameStatus === 2 || state.gameStatus === 3) { gameState = state.gameStatus; paused = gameState === 3; }
  if (snapshot && state.gameTime < snapshot.state.gameTime) clearGame();
  const now = new Date().toISOString();
  const next = { schema: 'rift-bluebottle-relay@1', source: 'bluebottle', receivedAt: now, state };
  snapshot = next;
  receivedAt = now;
  frames.push({ seq: ++sequence, game, receivedAt: now, state: {
    gameTime: state.gameTime,
    tabs: Object.fromEntries(['Order', 'Chaos'].map(side => [side, {
      players: Array.isArray(state.tabs?.[side]?.players) ? state.tabs[side].players.map(player => player && ({
        playerName: player.playerName,
        playerHashtag: player.playerHashtag,
        champion: player.championAssets?.alias ?? player.championAssets?.name,
        creepScore: player.creepScore,
        kills: player.kills,
      })) : [],
    }])),
    scoreboard: { teams: state.scoreboard?.teams?.map(team => ({ kills: team.kills, towers: team.towers })) },
    scoreboardBottom: { teams: state.scoreboardBottom?.teams?.map(team => ({
      id:team.id, players: team.players?.map(player => player && ({ name:player.name, champion:player.champion?.alias, creepScore: player.creepScore, kills: player.kills })),
    })) },
  } });
  if (frames.length > 180) frames.shift();
  if (pushUrl) {
    pendingPush = next;
    void sendPending();
  }
  if (process.env.ZHCKT_MANAGED_RELAY !== '1') {
    const temporary = `${destination}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(next));
    fs.renameSync(temporary, destination);
  }
}

async function sendPending() {
  if (!pendingPush || pushing || pushRetry || stopping || status().stale) return;
  const frame = pendingPush;
  pendingPush = null;
  pushing = true;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (pushToken) headers.Authorization = `Bearer ${pushToken}`;
    const response = await fetch(pushUrl, {
      method: 'POST', headers, body: JSON.stringify(frame),
      signal: AbortSignal.timeout(4000), redirect: 'error',
    });
    if (response.body) await response.body.cancel();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    lastPushAt = new Date().toISOString();
    pushError = null;
  } catch (error) {
    pushError = /^HTTP \d{3}$/.test(error.message) ? error.message : 'DELIVERY_FAILED';
    if (connected && snapshot && !stopping) {
      pendingPush ??= snapshot;
      pushRetry = setTimeout(() => { pushRetry = null; void sendPending(); }, 3000);
    }
  } finally {
    pushing = false;
  }
  if (pendingPush && !pushRetry) void sendPending();
}

function connect() {
  const client = new WebSocket(endpoint);
  socket = client;
  const deadline = setTimeout(() => client.close(), 5000);
  client.onopen = () => { clearTimeout(deadline); connected = true; };
  client.onmessage = ({ data }) => {
    if (typeof data !== 'string') return;
    let frame;
    try { frame = JSON.parse(data); } catch { return; }
    if (frame?.type === 'gameStatus') {
      gameState = frame.gameState;
      paused = gameState === 3;
      if (gameState !== 2 && !paused) clearGame();
      return;
    }
    if (frame?.type !== 'ingame-state-update' || frame.state?.isTestingEnvironment !== false ||
        !Number.isFinite(frame.state.gameTime) || frame.state.gameTime < 0) return;
    if (frame.state.gameStatus != null && ![2,3].includes(frame.state.gameStatus)) { clearGame(); return; }
    try { publish(frame.state); }
    catch (error) { console.error(`Unable to save snapshot: ${error.message}`); }
  };
  client.onclose = () => {
    clearTimeout(deadline);
    connected = false;
    gameState = null;
    paused = false;
    clearGame();
    if (!stopping) reconnect = setTimeout(connect, 1500);
  };
  client.onerror = () => client.close();
}

const server = http.createServer((request, response) => {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const url = new URL(request.url, 'http://localhost');
  if (request.method !== 'GET' || !['/status', '/snapshot', '/frames'].includes(url.pathname)) {
    response.writeHead(404, headers).end(JSON.stringify({ error: 'NOT_FOUND' }));
    return;
  }
  const state = status();
  const after = Number(url.searchParams.get('after') ?? 0);
  const result = url.pathname === '/status' ? state : url.pathname === '/frames'
    ? { ...state, streamId, game, frames: url.searchParams.has('after') ?
      frames.filter(frame => frame.seq > after) : frames.slice(-1) }
    : { ...state, snapshot };
  response.writeHead(url.pathname === '/snapshot' && state.stale ? 503 : 200, headers).end(JSON.stringify(result));
});
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => {
  console.log(`BlueBottle JSON relay: http://127.0.0.1:${port}/snapshot`);
  connect();
});

function stop() {
  stopping = true;
  clearTimeout(reconnect);
  clearTimeout(pushRetry);
  socket?.close();
  server.close();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
