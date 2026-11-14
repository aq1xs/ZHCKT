import art from './art.js';
import { statistics,championStatistics,predictionsOpen,ranks } from './public-model.js';

const API='https://zhckt-api.vercel.app';
const el=document.getElementById('zhckt-arena');
let doc,t,data,players,winner,loading=false;
const s={page:'home',section:'winners',stats:'players',playerId:null,championId:null,matchId:null,
  picks:[],name:'',saved:false,openPicks:false,prediction:null,summary:null,pickMessage:'',saving:false};
const storage={get(key){try{return localStorage.getItem(key);}catch{return null;}},set(key,value){try{localStorage.setItem(key,value);return true;}catch{return false;}}};
const tokenKey=id=>'zhckt-prediction:'+id;
const statusLabel=status=>({completed:'Завершён',in_progress:'Идёт турнир',ready:'Скоро начало',drawing:'Жеребьёвка',awaiting_draw:'Ожидает жеребьёвки'}[status]??'Анонс');
const dateLabel=value=>value?new Date(value+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'}):'Дата будет объявлена';
async function request(path,options={}){
  const response=await fetch(API+path,{...options,credentials:'omit',signal:AbortSignal.timeout(20000),headers:{...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});
  const value=await response.json();
  if(!response.ok)throw Object.assign(new Error(value.message??'Ошибка сервера'),{status:response.status});
  return value;
}
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const pct=n=>n==null?'—':(n*100).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%';
 const nick=id=>players.get(id)?.nickname??'Участник определится';
 const champ=id=>({monkeyking:'Wukong',jarvaniv:'Jarvan IV',reksai:"Rek’Sai",khazix:"Kha’Zix",ksante:"K’Sante",aurelionsol:'Aurelion Sol',twistedfate:'Twisted Fate',missfortune:'Miss Fortune',drmundo:'Dr. Mundo',tahmkench:'Tahm Kench',leesin:'Lee Sin',xinzhao:'Xin Zhao',masteryi:'Master Yi',renataglasc:'Renata Glasc'}[id]??(id?id[0].toUpperCase()+id.slice(1):'—'));
 const icon=name=>'<span aria-hidden="true">'+({'arrow-up-right':'↗','arrow-right':'→','arrow-left':'←','arrow-up':'↑','arrow-down':'↓','chevrons-up-down':'↕','chevron-up':'↑','chevron-down':'↓','chevron-left':'‹','chevron-right':'›','trophy':'♜'}[name]??'')+'</span>';
 const avatar=id=>'<span class="zc-avatar" aria-hidden="true">'+esc(nick(id).slice(0,2).toUpperCase())+'</span>';
 const person=(id,cls='')=>'<button type="button" class="zc-link '+cls+'" data-player="'+esc(id)+'">'+esc(nick(id))+'</button>';
 const tag=(text,accent=false)=>'<span class="zc-tag '+(accent?'zc-tag-gold':'')+'">'+esc(text)+'</span>';
 const button=(text,view,primary=false)=>'<button type="button" class="zc-button '+(primary?'zc-primary':'')+'" data-page="'+view+'">'+text+'</button>';
 const table=(headers,rows,sorting=null)=>'<div class="zc-table-wrap"><table class="zc-table'+(sorting?' zc-table-sortable':'')+'"><thead><tr>'+headers.map(h=>{
  const sortable=sorting&&h.key,active=sortable&&sorting.sort===h.key;
  return '<th scope="col"'+(h.extra?' class="zc-extra"':'')+(sortable?' data-sort-column="'+h.key+'"':'')+(active?' aria-sort="'+(sorting.direction==='desc'?'descending':'ascending')+'"':'')+'>'+(sortable?'<button type="button" class="zc-sort-heading" data-sort="'+h.key+'" aria-label="'+esc(h.text)+': сортировать по '+(active&&sorting.direction==='desc'?'возрастанию':'убыванию')+'"><span>'+esc(h.text)+'</span>'+icon(active?(sorting.direction==='desc'?'arrow-down':'arrow-up'):'chevrons-up-down')+'</button>':esc(h.text??h))+'</th>';
 }).join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
 const championIcon=(id,extra='')=>'<button type="button" class="zc-champion-icon '+extra+'" data-champion="'+esc(id)+'" aria-label="'+esc(data.art[id]?.name??champ(id))+'" data-tooltip="'+esc(data.art[id]?.name??champ(id))+'"><img src="'+(data.art[id]?.src??'/champions/unknown.svg')+'" alt="" width="64" height="64" decoding="async"></button>';
 const sortOptions={players:[['games','Игры'],['wins','Победы'],['losses','Поражения'],['winRate','Винрейт'],['seriesWins','Победы в сериях'],['seriesLosses','Поражения в сериях']],champions:[['pickRate','Пикрейт'],['games','Пики'],['wins','Победы'],['losses','Поражения'],['winRate','Винрейт'],['players','Число игроков']]};
 const defaultFilters=kind=>({query:'',minGames:0,minWinRate:0,sort:kind==='players'?'wins':'pickRate',direction:'desc',page:1});
 const normalizeFilters=(candidate,kind)=>{
  const f=defaultFilters(kind),v=candidate&&typeof candidate==='object'?candidate:{};
  if(typeof v.query==='string')f.query=v.query.slice(0,80);
  if([0,3,5,10].includes(v.minGames))f.minGames=v.minGames;
  if([0,25,50,75,100].includes(v.minWinRate))f.minWinRate=v.minWinRate;
  if(sortOptions[kind].some(([key])=>key===v.sort))f.sort=v.sort;
  if(v.direction==='asc')f.direction='asc';
  if(Number.isSafeInteger(v.page)&&v.page>0)f.page=v.page;
  return f;
 };
 const searchText=value=>String(value).normalize('NFKC').toLocaleLowerCase('ru-RU').trim();
  function statsView(){
   const f=s.statsFilters[s.stats],isPlayer=s.stats==='players';
   const options=(items,value)=>items.map(([key,label])=>'<option value="'+esc(key)+'"'+(key===value?' selected':'')+'>'+esc(label)+'</option>').join('');
   const select=(field,label,items)=>'<label class="zc-field">'+label+'<select data-filter="'+field+'">'+options(items,f[field])+'</select></label>';
   return '<div class="zc-tournament-title"><div><span class="zc-eyebrow">Статистика · '+t.games.length+' игр</span><h1>'+(isPlayer?'Игроки':'Чемпионы')+'</h1></div>'+tag(t.name)+'</div>'+statsNavigation()+'<section class="zc-filters" aria-label="Фильтры статистики"><label class="zc-field">'+(isPlayer?'Поиск игрока':'Поиск чемпиона')+'<input type="search" data-filter="query" maxlength="80" autocomplete="off" placeholder="'+(isPlayer?'Никнейм':'Название чемпиона')+'" value="'+esc(f.query)+'"></label>'+select('minGames',isPlayer?'Минимум игр':'Минимум пиков',[[0,'Любое число'],[3,'От 3'],[5,'От 5'],[10,'От 10']])+select('minWinRate','Минимум винрейта',[[0,'Любой'],[25,'От 25%'],[50,'От 50%'],[75,'От 75%'],[100,'100%']])+'</section><div class="zc-row zc-between zc-results-meta"><span class="zc-small zc-muted" role="status" aria-live="polite" aria-atomic="true" data-filter-status></span><button type="button" class="zc-link zc-small" data-reset-filters>Сбросить фильтры</button></div><div class="zc-filter-results" data-filter-results>'+statsResults()+'</div><p class="zc-muted zc-small">'+(isPlayer?'Винрейт рассчитан по отдельным играм. Победы и поражения в сериях показаны отдельно.':'Пикрейт — доля игр с этим чемпионом. Пики — выборы игроками. Винрейт — доля побед среди пиков.')+'</p>';
  }
  function filteredStats(){
   const f=s.statsFilters[s.stats],isPlayer=s.stats==='players',source=isPlayer?data.players:data.champions;
   const name=row=>isPlayer?row.nickname:(data.art[row.champion]?.name??champ(row.champion));
   const metric=(row,key)=>key==='games'&&!isPlayer?row.picks:row[key];
   const rows=source.filter(row=>(isPlayer?searchText(name(row)):searchText(name(row)+' '+row.champion)).includes(searchText(f.query))&&metric(row,'games')>=f.minGames&&(f.minWinRate===0||row.winRate!=null&&row.winRate*100>=f.minWinRate));
   rows.sort((a,b)=>{
    const av=metric(a,f.sort),bv=metric(b,f.sort);
    if(av==null&&bv!=null)return 1;if(bv==null&&av!=null)return -1;
    return ((av??0)-(bv??0))*(f.direction==='asc'?1:-1)||metric(b,'games')-metric(a,'games')||name(a).localeCompare(name(b),'ru');
   });
   const pages=Math.max(1,Math.ceil(rows.length/10));f.page=Math.min(f.page,pages);
   return {rows,pages,total:source.length,start:(f.page-1)*10};
  }
  function statsResults(){
   const f=s.statsFilters[s.stats],isPlayer=s.stats==='players',{rows,pages,start}=filteredStats();
   if(!rows.length)return '<div class="zc-empty"><h3>Ничего не найдено</h3><p class="zc-muted zc-small">Измени поиск или снизь минимальные значения.</p></div>';
   const cell=(value,keys,cls='')=>'<td class="'+cls+'" data-sorted="'+keys.includes(f.sort)+'">'+value+'</td>';
   const items=rows.slice(start,start+10).map((row,i)=>'<tr data-stat-row="'+esc(isPlayer?row.id:row.champion)+'"><td class="zc-muted">'+(start+i+1)+'</td>'+(isPlayer?'<td><span class="zc-person">'+avatar(row.id)+person(row.id)+'</span></td>':'<td class="zc-champion-cell">'+championIcon(row.champion)+'</td>')+(!isPlayer?cell(pct(row.pickRate),['pickRate']):'')+cell(isPlayer?row.games:row.picks,['games'])+cell(row.wins,['wins'])+cell(row.losses,['losses'])+(isPlayer?cell(row.seriesWins,['seriesWins'])+cell(row.seriesLosses,['seriesLosses']):cell(row.players,['players']))+cell(rateBar(row.winRate),['winRate'])+'</tr>');
   const headers=['№',isPlayer?'Игрок':'Чемпион',...(!isPlayer?[{text:'Пикрейт',key:'pickRate'}]:[]),{text:isPlayer?'Игры':'Пики',key:'games'},{text:'Победы',key:'wins'},{text:'Поражения',key:'losses'},...(isPlayer?[{text:'Серии: победы',key:'seriesWins'},{text:'Серии: поражения',key:'seriesLosses'}]:[{text:'Игроков',key:'players'}]),{text:'Винрейт',key:'winRate'}];
   return table(headers,items,f)+(pages>1?'<div class="zc-pagination"><span class="zc-small zc-muted">'+(start+1)+'–'+Math.min(start+10,rows.length)+' из '+rows.length+'</span><div class="zc-row"><button type="button" class="zc-button" data-stats-page="-1"'+(f.page===1?' disabled':'')+'>'+icon('chevron-left')+' Назад</button><span class="zc-small">'+f.page+' / '+pages+'</span><button type="button" class="zc-button" data-stats-page="1"'+(f.page===pages?' disabled':'')+'>Далее '+icon('chevron-right')+'</button></div></div>':'');
  }
  function syncStatsControls(){
   if(s.page!=='stats')return;
   const f=s.statsFilters[s.stats],{rows,total}=filteredStats();
   el.querySelector('[data-filter-status]').textContent=(s.stats==='players'?'Игроков':'Чемпионов')+': '+rows.length+' из '+total+' · '+sortOptions[s.stats].find(([key])=>key===f.sort)[1]+(f.direction==='desc'?' ↓':' ↑');
   el.querySelector('[data-reset-filters]').disabled=!f.query&&f.minGames===0&&f.minWinRate===0&&f.sort===defaultFilters(s.stats).sort&&f.direction==='desc';
  }
  function updateStatsResults(){
   const scrollLeft=el.querySelector('[data-filter-results] .zc-table-wrap')?.scrollLeft??0;
   el.querySelector('[data-filter-results]').innerHTML=statsResults();syncStatsControls();
   const wrap=el.querySelector('[data-filter-results] .zc-table-wrap');if(wrap)wrap.scrollLeft=scrollLeft;
   if(globalThis.lucide)lucide.createIcons({attrs:{width:16,height:16}});
  }
  const reasonMeta=[['first_blood','Первая кровь','#bd922d'],['first_tower','Первая башня','#539ddd'],['100_cs','100 крипов','#b467b5']];

  function rateBar(value){
   const color=value>=.65?'var(--zc-positive)':value<.4?'var(--zc-negative)':'var(--zc-accent)';
   return '<span class="zc-winrate" style="--zc-rate-color:'+color+'"><span class="zc-rate-track" aria-hidden="true"><span style="width:'+(value??0)*100+'%"></span></span>'+pct(value)+'</span>';
  }
  const recordPair=(wins,losses)=>'<span class="zc-record-pair"><span class="zc-victory">'+wins+' П</span><span class="zc-defeat">'+losses+' Пр</span></span>';
  function statsNavigation(){return '<div class="zc-segments" aria-label="Вид статистики">'+[['players','Игроки'],['champions','Чемпионы']].map(([key,label])=>'<button type="button" data-stats="'+key+'" aria-pressed="'+(s.page==='stats'&&s.stats===key)+'">'+label+'</button>').join('')+'<button type="button" data-page="tournaments" aria-pressed="'+(s.page==='tournaments')+'">Турниры</button></div>';}
  function summaryCards(items){return '<div class="zc-stats-summary">'+items.map(([value,label])=>'<div><strong>'+value+'</strong>'+label+'</div>').join('')+'</div>';}
  function playerView(){
   const p=players.get(s.playerId),place=t.standings.find(x=>x.playerId===p.id)?.place;
   const pool=[...p.champions].sort((a,b)=>b.wins-a.wins||b.games-a.games);
   const head='<button type="button" class="zc-back" data-stat-back="players">'+icon('arrow-left')+' Игроки</button><section class="zc-profile-hero">'+avatar(p.id)+'<div><h1>'+esc(p.nickname)+'</h1><p class="zc-muted">'+(place?place+' место · ':'')+esc(t.name)+' · '+p.champions.length+' чемпионов</p></div></section>';
   const championRows=pool.map(c=>'<div class="zc-detail-row">'+championIcon(c.champion)+rateBar(c.winRate)+recordPair(c.wins,c.losses)+'</div>').join('');
   const opponents=[...p.opponents].sort((a,b)=>b.games-a.games).map(o=>'<div class="zc-detail-row">'+avatar(o.playerId)+person(o.playerId)+recordPair(o.wins,o.losses)+'</div>').join('');
   const timeline=t.matches.filter(m=>m.winnerId&&(m.playerA===p.id||m.playerB===p.id)).map(m=>{
    const won=m.winnerId===p.id,opponent=m.playerA===p.id?m.playerB:m.playerA;
    const ownScore=m.playerA===p.id?m.scoreA:m.scoreB,otherScore=m.playerA===p.id?m.scoreB:m.scoreA;
    return '<div class="zc-timeline-row"><span class="zc-small zc-muted">'+m.id+'</span><div class="zc-stack"><span class="zc-small zc-muted">'+(won?'Победа':'Поражение')+' против</span>'+person(opponent)+'</div><button type="button" class="zc-link" data-match="'+m.id+'" aria-label="Открыть серию '+m.id+'">'+ownScore+' : '+otherScore+'</button><div class="zc-chip-row">'+t.games.filter(g=>g.match_id===m.id).sort((a,b)=>a.number-b.number).map(g=>championIcon(g.player_a===p.id?g.champion_a:g.champion_b)).join('')+'</div></div>';
   }).join('');
   return head+summaryCards([[pct(p.winRate),'винрейт по играм'],[p.seriesWins+'–'+p.seriesLosses,'серии: победы / поражения'],[p.wins+'–'+p.losses,'игры: победы / поражения'],[p.champions.length,'разных чемпионов']])+'<div class="zc-chart-grid">'+chartCard(p.winsByReason,'Как побеждает','Пока нет побед','player-wins')+chartCard(p.lossesByReason,'Как проигрывает','Ни одного поражения','player-losses')+'</div><div class="zc-chart-grid"><section class="zc-stack"><h2>Чемпионы игрока</h2><div class="zc-detail-list">'+championRows+'</div></section><section class="zc-stack"><h2>Личные встречи · по играм</h2><div class="zc-detail-list">'+opponents+'</div></section></div><section class="zc-stack"><div class="zc-section-heading"><h2>Путь на турнире</h2><button type="button" class="zc-link zc-small" data-page="bracket">Сетка турнира ↗</button></div><div class="zc-timeline">'+timeline+'</div></section>';
  }
  function championPerformance(id){
   const summary=data.champions.find(c=>c.champion===id),winsByReason={},lossesByReason={},participants=new Map(),opponents=new Map();
   for(const g of t.games){
    for(const side of ['a','b']){
     if(g['champion_'+side]!==id)continue;
     const other=side==='a'?'b':'a',playerId=g['player_'+side],otherChampion=g['champion_'+other],won=g.winner_id===playerId;
     const counts=won?winsByReason:lossesByReason;counts[g.reason]=(counts[g.reason]??0)+1;
     for(const [collection,key] of [[participants,playerId],[opponents,otherChampion]]){
      const row=collection.get(key)??{id:key,wins:0,losses:0,games:0};row[won?'wins':'losses']++;row.games++;collection.set(key,row);
     }
    }
   }
   return {...summary,winsByReason,lossesByReason,participants:[...participants.values()].sort((a,b)=>b.wins-a.wins||b.games-a.games),opponents:[...opponents.values()].sort((a,b)=>b.games-a.games)};
  }
  function championView(){
   const id=s.championId,c=championPerformance(id),name=data.art[id]?.name??champ(id);
   const head='<button type="button" class="zc-back" data-stat-back="champions">'+icon('arrow-left')+' Чемпионы</button><section class="zc-profile-hero">'+championIcon(id)+'<div><h1>'+esc(name)+'</h1><p class="zc-muted">'+pct(c.winRate)+' винрейт · пики: '+c.picks+' · '+c.wins+'–'+c.losses+'</p></div></section>';
   const participants=c.participants.map(p=>'<div class="zc-detail-row">'+avatar(p.id)+person(p.id)+rateBar(p.wins/p.games)+recordPair(p.wins,p.losses)+'</div>').join('');
   const opponents=c.opponents.map(o=>'<div class="zc-detail-row">'+championIcon(o.id)+rateBar(o.wins/o.games)+recordPair(o.wins,o.losses)+'</div>').join('');
   const games=t.games.filter(g=>g.champion_a===id||g.champion_b===id).sort((a,b)=>t.matches.findIndex(m=>m.id===a.match_id)-t.matches.findIndex(m=>m.id===b.match_id)||a.number-b.number);
   const history=games.map(g=>'<div class="zc-timeline-row"><button type="button" class="zc-link zc-small" data-match="'+g.match_id+'">'+g.match_id+' · '+g.number+'</button><div class="zc-row">'+person(g.player_a)+'<span class="zc-muted zc-small">vs</span>'+person(g.player_b)+'</div><span class="zc-tag">'+({'first_blood':'FB','first_tower':'TWR','100_cs':'CS'}[g.reason]??'—')+'</span><div class="zc-chip-row">'+championIcon(g.champion_a)+championIcon(g.champion_b)+'<span class="zc-small zc-muted">Победа: '+esc(nick(g.winner_id))+'</span></div></div>').join('');
   return head+summaryCards([[pct(c.winRate),'винрейт'],[c.picks,'всего пиков'],[c.players,'число игроков'],[pct(c.pickRate),'пикрейт по играм']])+'<div class="zc-chart-grid">'+chartCard(c.winsByReason,'Как побеждает','Пока нет побед','champion-wins')+chartCard(c.lossesByReason,'Как проигрывает','Ни одного поражения','champion-losses')+'</div><div class="zc-chart-grid"><section class="zc-stack"><h2>Кто выбирал</h2><div class="zc-detail-list">'+participants+'</div></section><section class="zc-stack"><h2>Против чемпионов</h2><div class="zc-detail-list">'+opponents+'</div></section></div><section class="zc-stack"><h2>Все игры · '+games.length+'</h2><div class="zc-timeline">'+history+'</div></section>';
  }
  function tournamentCharts(){
   const counts={};for(const game of t.games)counts[game.reason]=(counts[game.reason]??0)+1;
   return '<div class="zc-chart-grid">'+chartCard(counts,'Условия победы','Нет завершённых игр','tournament-wins')+'<section class="zc-stack"><h2>Результаты игроков</h2><div class="zc-detail-list">'+[...data.players].sort((a,b)=>b.wins-a.wins).map(p=>'<div class="zc-detail-row">'+person(p.id)+recordPair(p.wins,p.losses)+'</div>').join('')+'</div></section></div>';
  }
  function matchView(){
   const m=t.matches.find(m=>m.id===s.matchId)??t.matches.at(-1),games=t.games.filter(g=>g.match_id===m.id);
   return '<button type="button" class="zc-back" data-page="bracket">'+icon('arrow-left')+' К турнирной сетке</button><div class="zc-tournament-title"><div><span class="zc-eyebrow">'+esc(t.name)+' · '+m.id+'</span><h1>'+(m.id==='F2'?'Ресет гранд-финала':m.id==='F1'?'Гранд-финал':'История серии')+'</h1></div>'+tag((m.winnerId?'Завершена':'Ожидает результата')+' · BO'+m.bestOf,true)+'</div><section class="zc-card"><div class="zc-final">'+person(m.playerA)+'<span class="zc-final-score">'+m.scoreA+' : '+m.scoreB+'</span>'+person(m.playerB)+'</div><span class="zc-small zc-muted">Победитель серии — '+esc(nick(m.winnerId))+'</span></section><div class="zc-section-heading"><h2>Игры серии</h2><span class="zc-small zc-muted">'+games.length+' игры</span></div>'+games.map(g=>'<section class="zc-card"><div class="zc-row zc-between"><h3>Игра '+g.number+'</h3>'+tag({'first_blood':'Первая кровь','100_cs':'100 крипов','first_tower':'Первая башня'}[g.reason])+'</div><div class="zc-row zc-between"><div class="zc-stack">'+person(g.player_a)+''+championIcon(g.champion_a,'zc-game-champion')+'</div><span class="zc-muted zc-small">VS</span><div class="zc-stack">'+person(g.player_b)+''+championIcon(g.champion_b,'zc-game-champion')+'</div></div><span class="zc-muted zc-small">Победа: '+esc(nick(g.winner_id))+' · '+(g.duration_seconds==null?'Длительность не записана':Math.floor(g.duration_seconds/60)+':'+String(g.duration_seconds%60).padStart(2,'0'))+'</span></section>').join('');
  }

s.statsFilters={players:defaultFilters('players'),champions:defaultFilters('champions')};
function selectTournament(id,{reset=true}={}){
  t=doc.tournaments.find(row=>row.id===id)??doc.tournaments.find(row=>row.id===doc.featuredTournamentId)??doc.tournaments[0];
  if(!t)return;
  data={art,players:statistics(t.participants,t.games,t.matches),champions:championStatistics([t])};
  players=new Map(data.players.map(p=>[p.id,p]));winner=players.get(t.standings.find(p=>p.place==='1')?.playerId);
  s.openPicks=predictionsOpen(t);
  if(reset){s.picks=[...t.participants].sort((a,b)=>(a.slot??99)-(b.slot??99)).map(p=>p.id);s.name='';s.prediction=null;s.summary=null;s.saved=false;s.dirtyPicks=false;s.pickMessage='';s.editToken=storage.get(tokenKey(t.id));}
  if(!players.has(s.playerId))s.playerId=t.participants[0]?.id;
  if(!data.champions.some(c=>c.champion===s.championId))s.championId=data.champions[0]?.champion;
  if(!t.matches.some(m=>m.id===s.matchId))s.matchId=t.matches.at(-1)?.id;
}
const nav=()=>'<header class="zc-top"><button type="button" class="zc-brand" data-page="home" aria-label="ЖЦКТ — главная"><span class="zc-brand-mark" aria-hidden="true">Z</span><span class="zc-wordmark">ЖЦКТ.<small>LEAGUE OF LEGENDS</small></span></button><nav class="zc-nav" aria-label="Разделы сайта">'+[['home','Турниры'],['stats','Статистика'],['picks','Пикемы'],['rules','Правила']].map(([page,label])=>'<button type="button" data-page="'+page+'"'+(s.page===page?' aria-current="page"':'')+'>'+label+'</button>').join('')+'</nav></header>';
const miniMeta=()=>'<div class="zc-mini-meta"><span>'+dateLabel(t.eventDate)+'</span><span>'+t.participants.length+' игроков</span><span>'+(t.format==='double'?'Double':'Single')+' Elimination</span><span>Howling Abyss</span></div>';
const podium=()=>'<div class="zc-podium">'+t.standings.slice(0,4).map(p=>'<div class="zc-podium-item"><span class="zc-place">'+esc(p.place)+' МЕСТО</span>'+person(p.playerId)+'<span class="zc-muted zc-small">Победы в играх: '+(players.get(p.playerId)?.wins??0)+'</span></div>').join('')+'</div>';
function tournamentCards(rows){return rows.map(row=>'<button type="button" class="zc-tournament-card" data-tournament="'+row.id+'"><span><strong>'+esc(row.name)+'</strong><span class="zc-muted zc-small">'+dateLabel(row.eventDate)+' · '+row.participants.length+' игроков · '+row.games.length+' игр</span></span>'+tag(row.id===doc.featuredTournamentId?'Главный · '+statusLabel(row.status):statusLabel(row.status),row.id===doc.featuredTournamentId)+'</button>').join('');}
function home(){
  const feature=winner?'<span class="zc-laurel">'+icon('trophy')+' Чемпион турнира</span><button type="button" class="zc-winner-name" data-player="'+winner.id+'">'+esc(winner.nickname)+'</button><div class="zc-record"><span><strong>'+winner.wins+'</strong>побед в играх</span><span><strong>'+pct(winner.winRate)+'</strong>винрейт</span></div><div class="zc-chip-row">'+winner.champions.slice(0,3).map(c=>championIcon(c.champion)).join('')+'</div>':'<span class="zc-laurel">'+statusLabel(t.status)+'</span><h2>'+(t.status==='in_progress'?'Каждая дуэль решает.':'Кто станет чемпионом?')+'</h2><div class="zc-chip-row">'+t.participants.map(p=>person(p.id)).join('')+'</div>'+button(s.openPicks?'Сделать прогноз':'Смотреть пикемы','picks',true);
  const archive=doc.tournaments.filter(row=>row.id!==t.id);
  return '<div class="zc-row zc-between"><span class="zc-eyebrow">Турниры сообщества</span><span class="zc-muted zc-small">League of Legends · 1v1</span></div><section class="zc-hero"><div class="zc-hero-copy"><div class="zc-row">'+tag('Главный турнир',true)+tag(statusLabel(t.status))+'</div><h1>'+esc(t.name)+'</h1><p>Восемь игроков. Один чемпион.<br>Личные дуэли на Воющей бездне.</p><div class="zc-row">'+button('Смотреть сетку '+icon('arrow-up-right'),'bracket',true)+'</div>'+miniMeta()+'</div><div class="zc-winner">'+feature+'</div></section>'+(winner?'<div class="zc-section-heading"><h2>Итоги турнира</h2><span class="zc-small zc-muted">'+t.games.length+' игр</span></div>'+podium():'')+'<section class="zc-card" data-prediction-summary>'+predictionSentiment()+'</section><div class="zc-pairs"><section class="zc-card"><span class="zc-eyebrow">За цифрами — игроки</span><h2>Кто побеждает и на чём</h2><p class="zc-muted">Игры, серии, чемпионы и способы победы.</p>'+button('Статистика турнира '+icon('arrow-right'),'stats')+'</section><section class="zc-card"><span class="zc-eyebrow">Твой взгляд на турнир</span><h2>Пикемы зрителей</h2><p class="zc-muted">Все восемь мест. Прогнозы принимаются до старта.</p>'+button('Открыть пикемы '+icon('arrow-right'),'picks')+'</section></div><div class="zc-section-heading"><h2>Архив турниров</h2></div>'+(archive.length?tournamentCards(archive):'<p class="zc-muted">Предыдущие турниры появятся здесь после публикации следующего.</p>');
}
const matchCard=m=>'<button type="button" class="zc-match" data-match="'+m.id+'" aria-label="'+esc(nick(m.playerA)+' против '+nick(m.playerB))+'"><span class="zc-match-meta"><span>'+m.id+'</span><span>BO'+m.bestOf+' · '+(m.winnerId?'завершена':'ожидание')+'</span></span>'+[[m.playerA,m.scoreA],[m.playerB,m.scoreB]].map(([id,score])=>'<span class="zc-match-side '+(m.winnerId===id?'zc-won':'')+'">'+avatar(id)+'<span>'+esc(nick(id))+'</span><strong>'+score+'</strong></span>').join('')+'</button>';
function bracketView(){
  const sections={winners:[['w1','Четвертьфинал'],['w2','Полуфинал'],['w3','Финал верхней']],losers:[['l1','Раунд 1'],['l2','Раунд 2'],['l3','Раунд 3'],['l4','Финал нижней']],final:[['F1','Гранд-финал'],['F2','Ресет финала']]};
  if(t.format==='single')s.section='winners';
  const rounds=(sections[s.section]??sections.winners).filter(([id])=>t.matches.some(m=>m.round===id||m.id===id));
  return '<section class="zc-compact-title"><div><span class="zc-eyebrow">Турнирный центр</span><h1>'+esc(t.name)+'</h1>'+miniMeta()+'</div>'+tag(statusLabel(t.status),true)+'</section>'+(t.format==='double'?'<div class="zc-segments" aria-label="Разделы сетки">'+[['winners','Верхняя сетка'],['losers','Нижняя сетка'],['final','Финал']].map(([v,label])=>'<button type="button" data-bracket="'+v+'" aria-pressed="'+(s.section===v)+'">'+label+'</button>').join('')+'</div>':'')+'<div class="zc-bracket '+(rounds.length===4?'zc-four':'')+'">'+rounds.map(([id,label])=>'<section class="zc-round"><h2 class="zc-round-label">'+label+'</h2><div class="zc-round-cards">'+t.matches.filter(m=>m.round===id||m.id===id).map(matchCard).join('')+'</div></section>').join('')+'</div>'+(t.standings.length?'<h2>Итоговые места</h2>'+podium():'<p class="zc-muted">'+(t.startedAt?'Результаты обновляются после записи игр в студии.':'Участники сетки определяются жеребьёвкой.')+'</p>')+tournamentCharts();
}
function tournamentsView(){return '<h1>Все турниры</h1><p class="zc-muted">Выбери турнир, чтобы посмотреть его сетку, статистику и пикемы.</p>'+tournamentCards(doc.tournaments);}
function chartCard(counts,label,empty,id){
  const total=reasonMeta.reduce((sum,[key])=>sum+(counts[key]??0),0);let offset=0;
  const segments=reasonMeta.map(([key,name,color])=>{const value=counts[key]??0,length=total?value/total*100:0;const circle='<circle cx="110" cy="110" r="76" fill="none" stroke="'+color+'" stroke-width="30" pathLength="100" stroke-dasharray="'+length+' '+(100-length)+'" stroke-dashoffset="'+(-offset)+'" transform="rotate(-90 110 110)"><title>'+name+': '+value+'</title></circle>';offset+=length;return circle;}).join('');
  const legend='<div class="zc-chart-legend">'+reasonMeta.map(([key,name,color])=>'<div class="zc-chart-legend-row"><span class="zc-swatch" style="--zc-swatch:'+color+'"></span><span>'+name+'</span><strong>'+(counts[key]??0)+'</strong><span class="zc-muted">'+pct(total?(counts[key]??0)/total:0)+'</span></div>').join('')+'</div>';
  return '<section class="zc-chart-block"><h2>'+label+'</h2><div class="zc-chart-card">'+(total?'<svg class="zc-donut" viewBox="0 0 220 220" role="img" aria-label="'+label+': '+total+'">'+segments+'<text x="110" y="108" text-anchor="middle" class="zc-donut-value">'+total+'</text><text x="110" y="132" text-anchor="middle" class="zc-donut-label">'+(id.endsWith('losses')?'всего поражений':'всего побед')+'</text></svg>'+legend:'<div class="zc-chart-empty">'+empty+'</div>')+'</div></section>';
}
async function loadPredictions(background=false){
  const id=t.id;
  try{
    const summary=await request('/api/tournaments/'+id+'/predictions');if(t.id!==id)return;s.summary=summary;s.openPicks=summary.open;
    if(s.page==='picks'&&s.editToken&&!s.prediction){const own=await request('/api/tournaments/'+id+'/predictions/mine',{headers:{'X-Prediction-Token':s.editToken}});if(t.id!==id)return;s.prediction=own;if(!s.dirtyPicks){s.picks=[...own.playerIds];s.name=own.nickname;s.saved=true;}}
  }catch(error){if(t.id!==id)return;s.pickMessage=error.status===404?'Прогноз по этой личной ссылке не найден.':'Не удалось загрузить пикемы. Попробуй ещё раз.';}
  if(s.page==='home'){const target=el.querySelector('[data-prediction-summary]');if(target)target.innerHTML=predictionSentiment();}
  else if(s.page==='picks'&&!s.dirtyPicks)render();
}
async function savePicks(){
  if(s.saving||!s.openPicks)return;
  if(!s.name.trim()){s.pickMessage='Введи никнейм.';render();return;}
  const id=t.id;s.saving=true;s.pickMessage='Сохраняем…';render();
  try{
    const own=s.prediction;
    const result=await request('/api/tournaments/'+id+'/predictions'+(own?'/mine':''),{method:own?'PUT':'POST',headers:own?{'X-Prediction-Token':s.editToken}:{},body:JSON.stringify({nickname:s.name.trim(),playerIds:s.picks,...(own?{revision:own.revision}:{})})});
    if(t.id!==id)return;s.prediction=result;s.editToken=result.editToken??s.editToken;s.saved=true;s.dirtyPicks=false;
    const stored=storage.set(tokenKey(id),s.editToken);s.pickMessage=stored?'Прогноз сохранён. Личная ссылка позволяет открыть его на другом устройстве.':'Прогноз сохранён. Браузер не разрешил сохранить доступ — обязательно скопируй личную ссылку.';
    s.summary=await request('/api/tournaments/'+id+'/predictions?revision='+encodeURIComponent(result.id+'-'+result.revision));
  }catch(error){if(t.id===id){s.pickMessage=error.status===409?'Приём закрыт или прогноз изменён в другой вкладке. Обнови страницу перед повторной отправкой.':error.status===429?'Слишком много попыток. Подожди минуту и повтори.':'Не удалось сохранить прогноз. Проверь подключение и повтори.';}}
  finally{s.saving=false;if(s.page==='picks')render();}
}
function predictionSentiment(){
  const summary=s.summary,total=summary?.total??0;
  const rows=summary?.percentages??[];
  const favorites=[...rows].sort((a,b)=>(b.places.find(p=>p.place==='1')?.count??0)-(a.places.find(p=>p.place==='1')?.count??0));
  return '<div class="zc-section-heading"><h2>Мнение зрителей</h2><span class="zc-muted zc-small">Прогнозов: '+(summary?total:'…')+'</span></div><p class="zc-muted zc-small">Кого поставили на первое место в '+esc(t.name)+'.</p>'+(!summary?'<p role="status">Загружаем прогнозы…</p>':!total?'<p class="zc-muted">Пока никто не оставил прогноз.</p>':table(['Игрок','За первое место','Доля прогнозов'],favorites.map(p=>{const first=p.places.find(place=>place.place==='1')??{percent:0,count:0};return '<tr><td>'+esc(p.nickname)+'</td><td>'+first.count+' из '+total+'</td><td>'+rateBar(first.percent/100)+'</td></tr>';})))+'<div>'+button('Все прогнозы по местам '+icon('arrow-right'),'picks')+'</div>';
}
function picksView(){
  const summary=s.summary,disabled=!s.openPicks||s.saving,placeLabels=ranks[t.format];
  const percentages=summary?.total?table(['Игрок',...summary.groups.map(p=>p+' место')],summary.percentages.map(p=>'<tr><td>'+esc(p.nickname)+'</td>'+p.places.map(p=>'<td>'+p.percent.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%</td>').join('')+'</tr>')):'<p class="zc-muted">Прогнозов пока нет.</p>';
  const personal=s.editToken?'<label class="zc-field">Личная ссылка — сохрани её для доступа<input readonly data-private-link value="'+esc(location.origin+'/#t='+t.id+'&page=picks&edit='+s.editToken)+'"></label><p class="zc-muted zc-small">Не публикуй эту ссылку: она даёт право изменять твой прогноз до старта.</p>':'';
  return '<div class="zc-tournament-title"><div><span class="zc-eyebrow">Твой взгляд на турнир</span><h1>Пикемы</h1><p class="zc-muted">'+esc(t.name)+' · Все восемь мест</p></div>'+tag(s.openPicks?'Приём открыт':'Приём закрыт',s.openPicks)+'</div>'+(!s.openPicks?'<div class="zc-notice">Турнир уже начался. Отправка и изменение прогнозов закрыты.</div>':'')+'<div class="zc-pick-layout"><section class="zc-stack"><div class="zc-section-heading"><h2>'+(s.prediction?'Мой прогноз':'Расстановка участников')+'</h2><span class="zc-small zc-muted">'+(s.saved?'Сохранён':s.openPicks?'Черновик':'Прогноз не отправлен')+'</span></div><ol class="zc-pick-list">'+s.picks.map((id,i)=>'<li><span class="zc-pick-place">'+placeLabels[i]+'</span>'+avatar(id)+'<span class="zc-pick-name">'+esc(nick(id))+'</span><div class="zc-move"><button type="button" data-move="'+i+':-1" aria-label="Поднять '+esc(nick(id))+'" '+(disabled||i===0?'disabled':'')+'>'+icon('chevron-up')+'</button><button type="button" data-move="'+i+':1" aria-label="Опустить '+esc(nick(id))+'" '+(disabled||i===7?'disabled':'')+'>'+icon('chevron-down')+'</button></div></li>').join('')+'</ol><p class="zc-muted zc-small">Порядок внутри общей группы мест не влияет на очки.</p></section><section class="zc-card"><h2>Мой прогноз</h2><label class="zc-field">Никнейм<input name="pick-nickname" maxlength="80" autocomplete="nickname" value="'+esc(s.name)+'" '+(disabled?'disabled':'')+'></label><button type="button" class="zc-button zc-primary" data-save-picks '+(disabled?'disabled':'')+'>Сохранить прогноз</button><p role="status" class="zc-small">'+esc(s.pickMessage)+'</p>'+personal+'<button type="button" class="zc-link" data-refresh-picks>Обновить пикемы</button><p class="zc-muted zc-small">Никнейм отображается в рейтинге. Организатор видит никнейм и полную расстановку мест.</p></section></div><h2>Мнение зрителей · '+(summary?.total??'…')+'</h2>'+percentages+(summary?.leaderboard?.length?'<h2>Рейтинг прогнозов</h2>'+table(['Зритель','Очки'],summary.leaderboard.map(p=>'<tr><td>'+esc(p.nickname)+'</td><td>'+p.points+'</td></tr>')):'')+button('Как начисляются очки','rules');
}
function rulesView(){return '<h1>Правила турнира</h1>'+miniMeta()+'<div class="zc-rules">'+[
 ['Условия победы','Первая кровь, 100 крипов или разрушение первой башни. Достаточно выполнить одно из трёх условий.'],
 ['Fearless','Победный чемпион недоступен победившему игроку до конца серии. Проигравший может снова выбрать своего чемпиона.'],
 [t.format==='double'?'Две сетки':'Одна сетка',t.format==='double'?'После первого поражения участник переходит в нижнюю сетку. После второго выбывает. Формат серий и ресета указан в сетке.':'Поражение в серии означает выбывание из турнира. Формат каждой серии указан в сетке.'],
 ['Пикемы','Прогнозируются итоговые места всех восьми игроков. Отправка и изменение доступны до начала турнира.']
 ].map(([title,copy],i)=>'<section class="zc-card"><span class="zc-rule-num">0'+(i+1)+'</span><h3>'+title+'</h3><p>'+copy+'</p></section>').join('')+'<h2>Очки за прогноз</h2>'+(t.format==='double'?table(['Попадание','Очки'],[['Точное место в топ-4','3 за игрока'],['Топ-4 угадан, точное место — нет','1 за игрока'],['Верная группа 5–6','2 за игрока'],['Верная группа 7–8','1 за игрока']].map(([a,b])=>'<tr><td>'+a+'</td><td>'+b+'</td></tr>'))+'<p class="zc-muted">Максимум — 18 очков. Точное и неточное попадания не суммируются.</p>':'<p class="zc-muted">Система очков Single Elimination ещё не утверждена. Сохранённые прогнозы доступны организатору.</p>');}
function render(){
  if(!t){el.innerHTML=nav()+'<main class="zc-main"><h1>Скоро новый турнир</h1><p>Организатор ещё не опубликовал турнир.</p></main>';return;}
  if(s.page==='champion'&&!s.championId)s.page='stats';
  const selector='<label class="zc-field zc-tournament-select">Турнир<select data-select-tournament>'+doc.tournaments.map(row=>'<option value="'+row.id+'"'+(row.id===t.id?' selected':'')+'>'+esc(row.name)+(row.id===doc.featuredTournamentId?' · главный':' · архив')+'</option>').join('')+'</select></label>';
  const views={home,bracket:bracketView,stats:statsView,player:playerView,champion:championView,tournaments:tournamentsView,match:matchView,picks:picksView,rules:rulesView};
  el.innerHTML=nav()+'<main class="zc-main">'+(s.page==='home'?'':selector)+views[s.page]()+'</main><footer class="zc-footer"><span>ЖЦКТ · ТУРНИРЫ СООБЩЕСТВА</span><button type="button" class="zc-link" data-page="tournaments">Все турниры и архив</button></footer>';
  syncStatsControls();
  document.title=(s.page==='home'?t.name:s.page==='tournaments'?'Архив турниров':t.name+' · '+({stats:'Статистика',player:nick(s.playerId),champion:art[s.championId]?.name,bracket:'Сетка',match:'Серия',picks:'Пикемы',rules:'Правила'}[s.page]??'ЖЦКТ'))+' — ЖЦКТ';
}
function remember(replace=false){const params=new URLSearchParams({t:t.id,page:s.page});if(s.page==='player')params.set('player',s.playerId);if(s.page==='champion')params.set('champion',s.championId);if(s.page==='match')params.set('match',s.matchId);history[replace?'replaceState':'pushState'](null,'','#'+params);}
function restoreRoute(){
  const params=new URLSearchParams(location.hash.slice(1)),page=params.get('page');
  s.page=['home','bracket','stats','player','champion','tournaments','match','picks','rules'].includes(page)?page:'home';
  const id=s.page==='home'?doc.featuredTournamentId:params.get('t');selectTournament(id);
  if(!t){render();return;}
  if(players.has(params.get('player')))s.playerId=params.get('player');
  if(data.champions.some(c=>c.champion===params.get('champion')))s.championId=params.get('champion');
  if(t.matches.some(m=>m.id===params.get('match')))s.matchId=params.get('match');
  const token=params.get('edit');if(token&&/^[A-Za-z0-9_-]{43}$/.test(token)){s.editToken=token;storage.set(tokenKey(t.id),token);}
  remember(true);render();if(['home','picks'].includes(s.page))void loadPredictions();
}
async function refresh(initial=false){
  if(loading)return;loading=true;
  try{
    const next=await request('/api/site');
    if(initial){doc=next;restoreRoute();}
    else if(doc.version!==next.version){const oldId=t?.id,wasOpen=s.openPicks;doc=next;const id=s.page==='home'?doc.featuredTournamentId:oldId;selectTournament(id,{reset:id!==oldId});if(s.page!=='picks'||wasOpen!==s.openPicks)render();}
    if(!initial&&s.page==='home')void loadPredictions(true);
  }catch(error){if(initial){el.innerHTML='<main class="zc-main"><h1>Не удалось загрузить турниры</h1><p>Проверь подключение и попробуй ещё раз.</p><button type="button" class="zc-button" data-retry>Повторить</button></main>';}}
  finally{loading=false;}
}
el.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b||b.disabled)return;
  if(b.hasAttribute('data-retry')){void refresh(true);return;}
  if(b.dataset.sort){const key=b.dataset.sort,f=s.statsFilters[s.stats];if(!sortOptions[s.stats].some(([id])=>key===id))return;f.direction=f.sort===key&&f.direction==='desc'?'asc':'desc';f.sort=key;f.page=1;updateStatsResults();el.querySelector('[data-sort="'+key+'"]').focus({preventScroll:true});return;}
  if(b.hasAttribute('data-reset-filters')){s.statsFilters[s.stats]=defaultFilters(s.stats);render();return;}
  if(b.dataset.statsPage){s.statsFilters[s.stats].page+=Number(b.dataset.statsPage);updateStatsResults();return;}
  if(b.dataset.move){const [i,d]=b.dataset.move.split(':').map(Number);if(!s.openPicks||s.saving||!s.picks[i+d])return;[s.picks[i],s.picks[i+d]]=[s.picks[i+d],s.picks[i]];s.saved=false;s.dirtyPicks=true;render();return;}
  if(b.hasAttribute('data-save-picks')){void savePicks();return;}
  if(b.hasAttribute('data-refresh-picks')){s.prediction=null;void loadPredictions();return;}
  if(s.saving)return;
  if(b.dataset.page){s.page=b.dataset.page;if(s.page==='home')selectTournament(doc.featuredTournamentId,{reset:t.id!==doc.featuredTournamentId});}
  else if(b.dataset.tournament){selectTournament(b.dataset.tournament);s.page='bracket';}
  else if(b.dataset.player&&players.has(b.dataset.player)){s.playerId=b.dataset.player;s.page='player';}
  else if(b.dataset.match){s.matchId=b.dataset.match;s.page='match';}
  else if(b.dataset.bracket)s.section=b.dataset.bracket;
  else if(b.dataset.stats){s.stats=b.dataset.stats;s.page='stats';}
  else if(b.dataset.statBack){s.stats=b.dataset.statBack;s.page='stats';}
  else if(b.dataset.champion){s.championId=b.dataset.champion;s.page='champion';}
  else return;
  render();remember();window.scrollTo({top:0,behavior:'instant'});if(['home','picks'].includes(s.page))void loadPredictions();
});
el.addEventListener('input',e=>{if(e.target.name==='pick-nickname'){s.name=e.target.value;s.saved=false;s.dirtyPicks=true;}if(e.target.dataset.filter==='query'){s.statsFilters[s.stats].query=e.target.value.slice(0,80);s.statsFilters[s.stats].page=1;updateStatsResults();}});
el.addEventListener('change',e=>{if(e.target.hasAttribute('data-select-tournament')){if(s.saving)return;selectTournament(e.target.value);render();remember();if(['home','picks'].includes(s.page))void loadPredictions();return;}const key=e.target.dataset.filter;if(!['minGames','minWinRate'].includes(key))return;const f=s.statsFilters[s.stats];f[key]=Number(e.target.value);f.page=1;s.statsFilters[s.stats]=normalizeFilters(f,s.stats);updateStatsResults();});
el.addEventListener('click',e=>{if(e.target.hasAttribute('data-private-link'))e.target.select();});
el.addEventListener('error',e=>{if(e.target.tagName==='IMG'&&!e.target.src.endsWith('/unknown.svg'))e.target.src='/champions/unknown.svg';},true);
window.addEventListener('popstate',()=>{if(doc)restoreRoute();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh(!doc);});
setInterval(()=>{if(!document.hidden)void refresh(!doc);},30000);
void refresh(true);
