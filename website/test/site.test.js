import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as model from '../../cloud/src/public-model.js';
import { projectTournament } from '../../cloud/src/model.js';

const source=readFileSync(new URL('../src/app.js',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'');
function fixture(){
  const participants=Array.from({length:8},(_,i)=>({id:'player-'+i,nickname:'Игрок '+i,slot:i+1}));
  const first=projectTournament({id:'one',name:'Первый архивный',format:'double',best_of:1,round_formats:'{}',grand_final_reset:1,event_date:null,started_at:null},participants,[]);
  const second={...first,id:'two',name:'Новый <турнир>'};
  return {schemaVersion:1,version:1,featuredTournamentId:'one',players:participants,tournaments:[first,second]};
}
function setup(initial){
  let remote=initial;const element={innerHTML:'',querySelector(){return {textContent:'',disabled:false,focus(){}};}};
  const context=vm.createContext({...model,art:{},URLSearchParams,AbortSignal,console,
    document:{getElementById:()=>element,addEventListener(){},hidden:false},
    window:{addEventListener(){}},location:{hash:'',origin:'https://site.example'},history:{replaceState(){},pushState(){}},
    localStorage:{getItem(){return null;},setItem(){}},setInterval(){},
    fetch:async url=>({ok:true,json:async()=>String(url).includes('/predictions')?model.predictionSummary(remote.tournaments[0],[]):structuredClone(remote)})});
  element.addEventListener=()=>{};
  vm.runInContext(source,context);
  return {context,element,setRemote(value){remote=value;}};
}
test('approved frontend follows cloud feature changes without losing the archive and handles an unplayed tournament',async()=>{
  const original=fixture(),f=setup(original);await new Promise(resolve=>setImmediate(resolve));
  assert.match(f.element.innerHTML,/<h1>Первый архивный<\/h1>/);
  assert.match(f.element.innerHTML,/data-tournament="two"/);
  assert.doesNotMatch(f.element.innerHTML,/undefined|NaN|bezdar|35 игр/);
  const next={...original,version:2,featuredTournamentId:'two'};f.setRemote(next);
  await vm.runInContext('refresh()',f.context);
  assert.match(f.element.innerHTML,/<h1>Новый &lt;турнир&gt;<\/h1>/);
  assert.match(f.element.innerHTML,/data-tournament="one"/);
  vm.runInContext("selectTournament('one');s.page='bracket';render()",f.context);
  f.setRemote({...next,version:3});await vm.runInContext('refresh()',f.context);
  assert.match(f.element.innerHTML,/<h1>Первый архивный<\/h1>/);
  vm.runInContext("s.page='stats';render()",f.context);assert.doesNotMatch(f.element.innerHTML,/undefined|NaN/);
  vm.runInContext("s.page='picks';render()",f.context);assert.match(f.element.innerHTML,/Приём открыт/);assert.doesNotMatch(f.element.innerHTML,/Пример|макет/);
});
test('private edit link is removed from address bar, names are escaped and started tournament closes picks',async()=>{
  const doc=fixture();doc.tournaments[0].startedAt='2026-11-14';doc.tournaments[0].status='in_progress';
  const f=setup(doc);await new Promise(resolve=>setImmediate(resolve));
  f.context.location.hash='#t=one&page=picks&edit='+'a'.repeat(43);
  let replaced='';f.context.history.replaceState=(a,b,url)=>{replaced=url;};
  vm.runInContext('restoreRoute()',f.context);
  assert.ok(!replaced.includes('edit='));assert.match(f.element.innerHTML,/Приём закрыт/);assert.match(f.element.innerHTML,/data-save-picks disabled/);
});
test('website and server use identical public statistics and forecast rules',()=>{
  assert.equal(readFileSync(new URL('../src/public-model.js',import.meta.url),'utf8'),readFileSync(new URL('../../cloud/src/public-model.js',import.meta.url),'utf8'));
});
test('homepage viewer opinion shows first-place shares and counts, without private viewer selections',async()=>{
  const f=setup(fixture());await new Promise(resolve=>setImmediate(resolve));
  const html=vm.runInContext("s.summary=predictionSummary(t,Array.from({length:4},(_,i)=>({nickname:'Private viewer '+i,playerIds:i<3?t.participants.map(p=>p.id):[t.participants[1].id,t.participants[0].id,...t.participants.slice(2).map(p=>p.id)]})));home()",f.context);
  assert.match(html,/Мнение зрителей/);assert.match(html,/75%/);assert.match(html,/3 из 4/);assert.match(html,/25%/);
  assert.doesNotMatch(html,/Private viewer/);
});
