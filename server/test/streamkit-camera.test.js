import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createStreamkitCamera, isStreamkitUrl } from '../src/streamkit-camera.js';

const url = 'https://streamkit.discord.com/overlay/voice/123/456';
const tick = () => new Promise(resolve => setImmediate(resolve));
function renderer() {
  const pages = [], contexts = [];
  let launches = 0;
  const browser = Object.assign(new EventEmitter(), {
    async newContext(options) {
      const socket = new EventEmitter();
      const page = Object.assign(new EventEmitter(), {
        socket, captures: 0, mainFrame() { return page; }, url() { return url; },
        async goto() { page.emit('websocket', Object.assign(socket, { url: () => 'ws://127.0.0.1:6463/' })); socket.emit('framereceived', { payload: JSON.stringify({cmd:'GET_CHANNEL',data:{voice_states:[]}}) }); return { ok: () => true }; },
        async addStyleTag({content}) { page.css = content; },
        async screenshot() { page.captures++; await tick(); return Buffer.from('frame '+pages.indexOf(page)); },
      });
      pages.push(page);
      const context = Object.assign(new EventEmitter(), {
        async grantPermissions(p, scope) { assert.equal(scope.origin, 'https://streamkit.discord.com'); },
        async route(_pattern, fn) { context.filter = fn; },
        async newPage() { return page; },
        async close() { context.closed = true; }, options,
      });
      contexts.push(context); return context;
    }, async close() { browser.closed = true; },
  });
  const camera = createStreamkitCamera({launch:async()=>{launches++;return browser;},idleMs:100});
  return {camera,pages,contexts,browser,get launches(){return launches;}};
}

test('Streamkit renderer accepts only official voice URLs; no arbitrary server navigation', async () => {
  assert.ok(isStreamkitUrl(url));
  for(const value of ['http://streamkit.discord.com/overlay/voice/123/456','https://streamkit.discord.com.evil.test/overlay/voice/123/456','https://user@streamkit.discord.com/overlay/voice/123/456','https://streamkit.discord.com/','http://127.0.0.1:3000']) assert.equal(isStreamkitUrl(value),false);
  const f=renderer();try{assert.equal(await f.camera.frame('1',{url:'http://127.0.0.1',key:'bad'}),null);assert.equal(f.launches,0);}finally{await f.camera.close();}
});

test('Concurrent viewers share captures; CSS/side change clears old frame; disconnect never freezes avatar', async () => {
  const f=renderer(),source={url,key:'a',css:'body{color:red}'};
  try{
    await Promise.all([f.camera.frame('1',source),f.camera.frame('1',source)]);await tick();
    const frames=await Promise.all([f.camera.frame('1',source),f.camera.frame('1',source)]);
    assert.equal(f.launches,1);assert.equal(f.pages.length,1);assert.equal(f.pages[0].captures,1);assert.deepEqual(frames[0],frames[1]);assert.match(f.pages[0].css,/color:red/);
    f.pages[0].socket.emit('close');assert.equal(await f.camera.frame('1',source),null);assert.equal(f.camera.status('1','a'),'discord-disconnected');
    const next={...source,key:'b',css:'body{color:blue}'};
    assert.equal(await f.camera.frame('1',next),null);await tick();assert.ok(f.contexts[0].closed);
    assert.equal(String(await f.camera.frame('1',next)),'frame 1');assert.match(f.pages[1].css,/color:blue/);
    const requests=[];
    for(const u of ['http://127.0.0.1:3000/api','https://192.168.1.1/','https://evil.example/pixel'])await f.contexts[1].filter({request:()=>({url:()=>u,isNavigationRequest:()=>false}),abort:()=>requests.push('blocked'),continue:()=>requests.push('allowed')});
    assert.deepEqual(requests,['blocked','blocked','blocked']);
    await new Promise(r=>setTimeout(r,230));assert.ok(f.contexts[1].closed);
  }finally{await f.camera.close();assert.ok(f.browser.closed);}
});
