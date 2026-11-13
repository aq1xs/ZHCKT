import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {WebSocketServer} from 'ws';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('Real relay handles native pause, disconnect, rewind and non-live packets without retaining stale games',async t=>{
  const upstream=new WebSocketServer({host:'127.0.0.1',port:0});await once(upstream,'listening');
  const reserve=createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
  const connected=once(upstream,'connection');
  const child=spawn(process.execPath,[fileURLToPath(new URL('../../BlueBottle-Background/relay.cjs',import.meta.url))],{
    windowsHide:true,stdio:'ignore',env:{...process.env,RIFT_BROADCAST_RELAY_PORT:String(port),ZHCKT_BLUEBOTTLE_UPSTREAM_PORT:String(upstream.address().port),ZHCKT_MANAGED_RELAY:'1',RIFT_BROADCAST_PUSH_URL:'',RIFT_BROADCAST_PUSH_TOKEN:''}});
  t.after(async()=>{for(const ws of upstream.clients)ws.terminate();child.kill();await new Promise(resolve=>upstream.close(resolve));});
  const [socket]=await connected;
  const get=async path=>(await fetch('http://127.0.0.1:'+port+path)).json();
  async function until(predicate,path='/snapshot'){for(let i=0;i<80;i++){const data=await get(path);if(predicate(data))return data;await delay(25);}assert.fail('Relay did not reach expected state');}
  const state=JSON.parse(readFileSync(new URL('./fixtures/bluebottle-1.14.json',import.meta.url))).snapshot.state;
  socket.send(JSON.stringify({type:'ingame-state-update',state}));
  await until(d=>d.paused&&!d.stale&&d.snapshot?.state.gameTime===state.gameTime);
  const frames=await get('/frames');assert.equal(frames.frames[0].state.tabs.Chaos.players[1].champion,'FiddleSticks');assert.equal(frames.frames[0].state.scoreboardBottom.teams[1].players[0].name,'Player6#TEST');
  socket.send(JSON.stringify({type:'ingame-state-update',state:{...state,isTestingEnvironment:true,gameTime:9000}}));
  await delay(5200);assert.equal((await get('/snapshot')).stale,false);
  socket.send(JSON.stringify({type:'gameStatus',gameState:2}));await until(d=>d.stale);
  socket.send(JSON.stringify({type:'ingame-state-update',state:{...state,gameStatus:2,gameTime:10}}));
  await until(d=>!d.paused&&!d.stale&&d.snapshot?.state.gameTime===10);
  assert.ok((await get('/frames')).game>frames.game);
  socket.close();await until(d=>!d.connected&&d.snapshot===null&&d.stale);
});
