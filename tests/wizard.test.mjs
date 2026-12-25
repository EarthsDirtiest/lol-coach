import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import * as engine from '../engine.js';

// Exercise frontend event handlers in a minimal DOM harness without changing
// production module boundaries or adding browser dependencies.
function appHarness(source,preferences){
  const roster=[{id:'Aatrox',key:266,name:'Aatrox'},{id:'Ahri',key:103,name:'Ahri'}];
  const initial={account:{gameName:'Test',tagLine:'EUW',region:'europe',puuid:'p'.repeat(78)},roster,patch:'test',preferences};
  const data=new Map([['rift-odyssey.v1',JSON.stringify(initial)]]);
  const storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)};
  const elements=new Map();
  const dialog={open:false,showModal(){this.open=true},close(){this.open=false}};
  const champGrid={scrollTop:0,tiles:[],html:'',get innerHTML(){return this.html},set innerHTML(markup){this.html=markup;this.tiles=Array.from(markup.matchAll(/<button[^>]*data-pref-key="(\d+)"[^>]*aria-pressed="(true|false)"/g),([_,key,pressed])=>({dataset:{prefKey:key},pressed:pressed==='true',focus(){},click(){this.onclick?.()}}))},querySelectorAll(){return this.tiles}};
  elements.set('#modal',dialog);elements.set('#modal-body',{querySelectorAll(){return []}});elements.set('#champ-pref-list',champGrid);
  let html='',buttons=[];
  const root={
    get innerHTML(){return html},
    set innerHTML(markup){
      html=markup;buttons=Array.from(markup.matchAll(/<button\b([^>]*)>/g),([_,attrs])=>{
        const dataset={};for(const [__,name,value] of attrs.matchAll(/data-(act|choice|open)="([^"]*)"/g))dataset[name]=value;
        return {dataset,disabled:/\bdisabled\b/.test(attrs),attrs,focus(){},async click(){if(!this.disabled)await this.onclick?.()}};
      });
    },
    querySelectorAll(selector){const key=selector.match(/data-(act|choice|open)/)?.[1];return buttons.filter(b=>key&&Object.hasOwn(b.dataset,key))}
  };
  const doc={hidden:false,querySelector(selector){if(selector==='#app')return root;if(selector==='#roster-search')return null;if(!elements.has(selector))elements.set(selector,{});return elements.get(selector)},addEventListener(){}};
  const context={...engine,document:doc,location:{hostname:'localhost',origin:'http://localhost'},localStorage:storage,sessionStorage:{getItem:()=>null,setItem(){}},crypto:globalThis.crypto,URLSearchParams,URL,AbortSignal,fetch:async url=>Response.json(String(url).includes('versions.json')?['test']:{ids:[]}),setInterval(){},setTimeout(){},clearTimeout(){},confirm:()=>true,console};
  vm.runInNewContext(source.replace(/^import .*?from '\.\/engine\.js(?:\?[^']*)?';\s*/,''),context);
  function button(key,value){const b=buttons.find(b=>b.dataset[key]===value);assert.ok(b,'Missing '+key+': '+value);return b}
  return {root,run:code=>vm.runInNewContext(code,context),element:selector=>doc.querySelector(selector),button,act:value=>button('act',value).click(),choose:value=>button('choice',value).click(),saved:()=>JSON.parse(data.get('rift-odyssey.v1'))};
}
test('four-step wizard retains settings, blocks invalid selections and launches with original rules',async()=>{
  const source=await readFile(new URL('../app.js',import.meta.url),'utf8'), h=appHarness(source);
  await h.act('start');assert.match(h.root.innerHTML,/Step 1 of 4 · Players/);
  assert.equal(h.button('choice','multi').disabled,true);assert.equal(h.button('act','next').disabled,true);
  await h.choose('solo');await h.act('next');assert.match(h.root.innerHTML,/Step 2 of 4 · Challenge/);
  assert.equal(h.button('act','next').disabled,true);await h.choose('az');await h.act('next');
  assert.match(h.root.innerHTML,/Step 3 of 4 · Settings/);assert.equal((h.root.innerHTML.match(/<fieldset class="setting-group">/g)||[]).length,4);
  await h.choose('mode:draft');await h.act('clearroles');assert.equal(h.button('act','next').disabled,true);
  await h.choose('role:TOP');await h.choose('role:UTILITY');await h.choose('condition:games');await h.choose('count:3');await h.act('next');
  assert.match(h.root.innerHTML,/Step 4 of 4 · Overview/);
  for(const label of ['Single player','Draft Pick','Top, Support','3 completed games per champion'])assert.ok(h.root.innerHTML.includes(label),label);
  await h.act('prev');assert.match(h.button('choice','count:3').attrs,/aria-pressed="true"/);assert.match(h.button('choice','role:UTILITY').attrs,/aria-pressed="true"/);
  await h.act('next');await h.act('launch');
  assert.deepEqual(h.saved().challenges[0].rules,{mode:'draft',roles:['TOP','UTILITY'],condition:'games',target:3});
});

test('quality-of-life wizard previews a rotated roster with a custom challenge name',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await h.act('start');await h.choose('solo');await h.act('next');await h.choose('az');await h.act('next');
 const name=h.element('#challenge-name');name.value='My rotated run';name.oninput();
 const start=h.element('#starting-champion');start.value='103';start.onchange();
 await h.act('next');assert.match(h.root.innerHTML,/My rotated run/);assert.match(h.root.innerHTML,/Starting champion<\/span><strong>Ahri/);
 await h.act('launch');const c=h.saved().challenges[0];assert.equal(c.name,'My rotated run');assert.deepEqual(c.roster.map(x=>x.key),[103,266]);
});


test('champion grid toggles individual portraits, enables/disables all even during search, and persists the selection',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await h.act('champions');const grid=h.element('#champ-pref-list');
 const tile=key=>grid.tiles.find(t=>Number(t.dataset.prefKey)===key);
 assert.equal(grid.tiles.length,2);assert.ok(grid.tiles.every(t=>t.pressed));
 assert.doesNotMatch(h.element('#modal-body').innerHTML,/Role tag|Ownership<select|Not owned/);
 assert.equal(h.element('#champ-enable-all').disabled,true);
 tile(266).click();assert.equal(tile(266).pressed,false);assert.equal(tile(103).pressed,true);
 assert.match(h.element('#champ-pref-count').innerHTML,/1 enabled.*1 disabled/);
 const search=h.element('#champ-pref-search');search.oninput({target:{value:'Ahri'}});assert.equal(grid.tiles.length,1);
 h.element('#champ-disable-all').onclick();assert.equal(tile(103).pressed,false);assert.match(h.element('#champ-pref-count').innerHTML,/0 enabled.*2 disabled/);
 h.element('#champ-enable-all').onclick();assert.equal(tile(103).pressed,true);search.oninput({target:{value:''}});assert.ok(grid.tiles.every(t=>t.pressed));
 tile(103).click();await h.element('#champ-pref-save').onclick();assert.deepEqual(h.saved().preferences.champions,{'103':{ownership:'unknown',disabled:true,roles:[]}});
 await h.act('champions');assert.equal(tile(103).pressed,false);assert.equal(tile(266).pressed,true);
});
test('legacy not-owned champions are disabled and the wizard uses the simplified optional exclusion',async()=>{
 const source=await readFile(new URL('../app.js',import.meta.url),'utf8'), h=appHarness(source,{champions:{266:{ownership:'unowned',disabled:false,roles:['TOP']}}});
 await h.act('champions');const grid=h.element('#champ-pref-list');assert.equal(grid.tiles.find(t=>t.dataset.prefKey==='266').pressed,false);
 await h.element('#champ-pref-save').onclick();assert.deepEqual(h.saved().preferences.champions,{266:{ownership:'unknown',disabled:true,roles:[]}});
 await h.act('start');await h.choose('solo');await h.act('next');await h.choose('az');await h.act('next');
 assert.doesNotMatch(h.root.innerHTML,/exclude-unowned/);
 const exclude=h.element('#exclude-disabled');exclude.checked=true;exclude.onchange();assert.match(h.root.innerHTML,/1 eligible champions · 1 excluded/);
 await h.act('next');await h.act('launch');assert.deepEqual(h.saved().challenges[0].roster.map(c=>c.key),[103]);
});


test('authenticated multiplayer wizard creates a co-op lobby and uses ready/start/sync actions',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await new Promise(resolve=>setImmediate(resolve));
 h.run(`multiUser=true;optimizationActive=true;authSession={user:{id:'test'}};accessState='approved';cloud=true;qolReady=true;
 let calls=[];let mockLobby={id:'lobby-test',name:'A–Z Challenge',mode:'coop',status:'waiting',code:'ABCD12345678',host:true,ready:false,forfeited:false,players:[{name:'Test',tag:'EUW',you:true,host:true,ready:false},{name:'Friend',tag:'EUW',ready:true}],roster,patch,rules:{mode:'ranked',roles:['JUNGLE'],condition:'wins',target:1}};
 getAPI=async(path,method,payload)=>{calls.push({path,method,payload});if(path==='/api/lobbies'&&method==='POST')return mockLobby;if(path.endsWith('/ready')){mockLobby={...mockLobby,ready:true,players:mockLobby.players.map(p=>({...p,ready:true}))};return mockLobby;}if(path.endsWith('/start')){mockLobby={...mockLobby,status:'active',code:null,team:{completed:0,wins:0,losses:0,attempts:0,current:{...roster[0],wins:0,attempts:0}},players:mockLobby.players.map(p=>({...p,contribution:{games:0,wins:0}}))};return mockLobby;}if(path.endsWith('/sync'))return mockLobby;throw Error('Unexpected request '+path);};render();`);
 await h.act('start');assert.equal(h.button('choice','multi').disabled,false);await h.choose('multi');await h.choose('coop');await h.act('next');await h.choose('az');await h.act('next');await h.act('next');assert.match(h.root.innerHTML,/Multiplayer · Co-op/);assert.match(h.root.innerHTML,/Create lobby/);
 await h.act('launch');assert.match(h.root.innerHTML,/ABCD12345678/);assert.equal(h.button('act','mp-start').disabled,true);
 await h.act('mp-ready');assert.equal(h.button('act','mp-start').disabled,false);await h.act('mp-start');assert.match(h.root.innerHTML,/Shared progress/);assert.match(h.root.innerHTML,/Aatrox/);await h.act('mp-sync');
 assert.equal(h.run('calls[0].payload.mode'),'coop');assert.equal(h.run('calls.at(-1).path'),'/api/lobbies/lobby-test/sync');
});


test('first-time setup requires both choices, persists them, and preselects new challenge rules',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await new Promise(resolve=>setImmediate(resolve));
 h.run(`multiUser=true;authSession={user:{id:'test'}};accessState='approved';qolReady=true;setupRequired=true;let savedPrefs;getAPI=async(path,method,payload)=>{if(path==='/api/preferences'&&method==='POST'){savedPrefs=payload;return {preferences:payload}}throw Error('Unexpected request');};render();`);
 assert.match(h.root.innerHTML,/First-time setup/);assert.match(h.root.innerHTML,/id="finish-setup" disabled/);
 await h.choose('TOP');assert.match(h.root.innerHTML,/id="finish-setup" disabled/);
 await h.choose('draft');assert.doesNotMatch(h.root.innerHTML,/id="finish-setup" disabled/);
 await h.element('#finish-setup').onclick();assert.match(h.root.innerHTML,/Your challenges/);
 assert.equal(h.run('savedPrefs.role'),'TOP');assert.equal(h.run('savedPrefs.mode'),'draft');await h.act('start');assert.equal(h.run('wizard.roles[0]'),'TOP');assert.equal(h.run('wizard.mode'),'draft');
});
test('setup None and All are persisted and translate into distinct challenge role defaults',async()=>{
 const source=await readFile(new URL('../app.js',import.meta.url),'utf8');
 for(const role of ['NONE','ALL']){
  const h=appHarness(source);await new Promise(resolve=>setImmediate(resolve));
  h.run(`multiUser=true;authSession={user:{id:'test'}};accessState='approved';qolReady=true;setupRequired=true;account=null;let savedPrefs;getAPI=async(path,method,payload)=>{if(path==='/api/preferences'&&method==='POST'){savedPrefs=payload;return {preferences:payload}}throw Error('Unexpected request');};render();`);
  assert.match(h.root.innerHTML,/data-choice="NONE"/);assert.match(h.root.innerHTML,/data-choice="ALL"/);
  await h.choose(role);await h.choose('both');assert.doesNotMatch(h.root.innerHTML,/id="finish-setup" disabled/);
  await h.element('#finish-setup').onclick();assert.equal(h.run('savedPrefs.role'),role);assert.equal(h.run('account'),null);
  h.run('preferencesDialog()');assert.match(h.element('#modal-body').innerHTML,new RegExp('value="'+role+'" selected'));h.element('#modal').close();
  await h.act('start');assert.equal(h.run('wizard.roles.length'),role==='NONE'?0:5);
  await h.choose('solo');await h.act('next');await h.choose('az');await h.act('next');assert.equal(h.button('act','next').disabled,role==='NONE');
  if(role==='NONE'){await h.choose('role:TOP');assert.equal(h.button('act','next').disabled,false);}
 }
});
test('setup links Riot account through the original verified server flow and retains selections',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));await new Promise(resolve=>setImmediate(resolve));
 h.run(`multiUser=true;authSession={user:{id:'test'}};accessState='approved';qolReady=true;setupRequired=true;account=null;let fail=true,linkedPayload;getAPI=async(path,method,payload)=>{if(path==='/api/profile'&&method==='POST'){linkedPayload=payload;if(fail)throw Error('Riot ID not found');return {account:{gameName:'RiotPlayer',tagLine:'EUW',region:'europe',puuid:'test'},outcome:'linked'}}if(path==='/api/preferences'&&method==='POST')return {preferences:payload};throw Error('Unexpected request');};globalFormData();function globalFormData(){globalThis.FormData=class{get(k){return {riotId:'RiotPlayer#EUW',region:'europe'}[k]}has(){return false}}};render();`);
 await h.choose('ALL');await h.choose('draft');h.element('#setup-link').onclick();assert.match(h.element('#modal-body').innerHTML,/name="riotId"/);
 const submit=h.element('#account-form').onsubmit,event={preventDefault(){},currentTarget:{querySelector(){return {disabled:false,textContent:''}}}};
 await submit(event);assert.equal(h.element('#form-error').textContent,'Riot ID not found');assert.equal(h.run('account'),null);assert.equal(h.run('setupRole'),'ALL');
 h.run('fail=false');await submit(event);assert.equal(h.run('linkedPayload.name'),'RiotPlayer');assert.equal(h.run('linkedPayload.region'),'europe');assert.equal(h.run('account.gameName'),'RiotPlayer');assert.equal(h.element('#modal').open,false);assert.match(h.root.innerHTML,/Riot account linked/);assert.match(h.root.innerHTML,/RiotPlayer#EUW/);assert.equal(h.run('setupRole'),'ALL');assert.equal(h.run('setupMode'),'draft');
 await h.element('#finish-setup').onclick();assert.match(h.root.innerHTML,/Your challenges/);assert.equal(h.run('preferences.role'),'ALL');
});
test('unlink confirmation warns of permanent deletion on switch and clears challenge views only after success',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await new Promise(resolve=>setImmediate(resolve));
 h.run(`multiUser=true;authSession={user:{id:'test'}};accessState='approved';qolReady=true;let called=false;getAPI=async(path,method,payload)=>{if(path==='/api/profile'&&method==='DELETE'&&payload.confirm){called=true;return {account:null,archivedAccount:account}}throw Error('Unexpected request');};accountDialog();`);
 h.element('#unlink-account').onclick();assert.match(h.element('#modal-body').innerHTML,/permanently deletes/);assert.equal(h.run('called'),false);
 await h.element('#unlink-confirm').onclick();assert.equal(h.run('called'),true);assert.equal(h.run('account'),null);assert.match(h.root.innerHTML,/Challenges saved temporarily/);
 h.run('accountDialog()');assert.match(h.element('#modal-body').innerHTML,/Warning: connecting a different account permanently deletes/);assert.match(h.element('#modal-body').innerHTML,/name="confirmReset"/);
});

test('bingo wizard selects board size and winning pattern, excludes disabled champions, and renders the solo board',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await new Promise(resolve=>setImmediate(resolve));
 h.run(`roster=Array.from({length:14},(_,i)=>({id:'C'+(i+1),key:i+1,name:'Champion '+(i+1)}));preferences=validatePreferences({champions:{1:{ownership:'unowned',disabled:true,roles:[]}}});render();`);
 await h.act('start');await h.choose('solo');await h.act('next');await h.choose('bingo');await h.act('next');assert.equal(h.button('act','next').disabled,true);
 await h.choose('size:3');await h.choose('pattern:corners');await h.choose('joker:on');assert.equal(h.button('act','next').disabled,false);await h.act('next');assert.match(h.root.innerHTML,/3×3 · Four Corners/);await h.act('launch');
 assert.equal(h.saved().challenges[0].type,'bingo');assert.equal(h.saved().challenges[0].roster.length,9);assert.ok(h.saved().challenges[0].roster.every(c=>c.key!==1));assert.match(h.root.innerHTML,/Your board/);assert.match(h.root.innerHTML,/Joker/);assert.equal((h.root.innerHTML.match(/class="bingo-tile /g)||[]).length,9);
});

test('bingo multiplayer wizard creates a race with chosen layout and board rules',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));await new Promise(resolve=>setImmediate(resolve));
 h.run(`roster=Array.from({length:30},(_,i)=>({id:'C'+(i+1),key:i+1,name:'Champion '+(i+1)}));multiUser=true;optimizationActive=true;authSession={user:{id:'test'}};accessState='approved';cloud=true;qolReady=true;let request;getAPI=async(path,method,payload)=>{request=payload;return {id:'test',status:'waiting',type:'bingo',name:'Champion Bingo',bingo:payload.bingo,mode:'race',rules:payload.rules,roster,players:[{name:'Me',tag:'EUW',you:true,host:true,ready:false}],host:true,ready:false,code:'ABCD12345678',patch};};render();`);
 await h.act('start');await h.choose('multi');await h.choose('race');await h.act('next');await h.choose('bingo');await h.act('next');await h.choose('size:4');await h.choose('layout:shared');await h.choose('pattern:double');await h.act('next');await h.act('launch');
 assert.equal(h.run('request.type'),'bingo');assert.equal(h.run('request.bingo.size'),4);assert.equal(h.run('request.bingo.layout'),'shared');assert.equal(h.run('request.bingo.pattern'),'double');assert.match(h.root.innerHTML,/Draw boards &amp; start/);assert.match(h.root.innerHTML,/ABCD12345678/);
});


test('first-time home has one obvious primary action and a way to explore before linking',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await new Promise(resolve=>setImmediate(resolve));
 h.run('account=null;render()');
 assert.match(h.root.innerHTML,/Connect your Riot account/);
 assert.match(h.button('act','connect').attrs,/class="primary"/);
 assert.match(h.button('act','start').attrs,/class="ghost"/);
 h.run("account={gameName:'Test',tagLine:'EUW',region:'europe',puuid:'test'};render()");
 assert.equal((h.root.innerHTML.match(/data-act="start"/g)||[]).length,1);
 assert.match(h.button('act','start').attrs,/class="primary"/);
});

test('disabled champions are excluded automatically from new A–Z runs, but full roster is selectable',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'),{champions:{266:{ownership:'unknown',disabled:true,roles:[]}}});
 await h.act('start');await h.choose('solo');await h.act('next');await h.choose('az');await h.act('next');
 assert.match(h.root.innerHTML,/1 eligible champions · 1 excluded/);
 assert.match(h.root.innerHTML,/id="exclude-disabled" type="checkbox" checked/);
 assert.match(h.root.innerHTML,/Completion: 1 win per champion/);
 assert.match(h.root.innerHTML,/Optional: name, starting champion and presets/);
 const exclude=h.element('#exclude-disabled');exclude.checked=false;exclude.onchange();
 assert.match(h.root.innerHTML,/2 eligible champions · 0 excluded/);
 await h.act('next');await h.act('launch');assert.deepEqual(h.saved().challenges[0].roster.map(c=>c.key),[266,103]);
 assert.match(h.root.innerHTML,/You need 1 more win with Aatrox/);
 assert.ok(h.root.innerHTML.indexOf('Match activity')<h.root.innerHTML.indexOf('Champion roster'));
 assert.doesNotMatch(h.root.innerHTML,/class="champion current"/);
 await h.act('roster-toggle');assert.match(h.root.innerHTML,/class="champion current"/);
 await h.act('roster-toggle');assert.doesNotMatch(h.root.innerHTML,/class="champion current"/);
 assert.match(h.root.innerHTML,/Manage challenge/);
});

test('linking a Riot account from overview preserves the wizard draft and rules',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));await new Promise(resolve=>setImmediate(resolve));
 h.run("multiUser=true;authSession={user:{id:'test'}};accessState='approved';qolReady=true;account=null;getAPI=async(path,method,payload)=>{if(path==='/api/profile'&&method==='POST')return {account:{gameName:'Linked',tagLine:'EUW',region:'europe',puuid:'test'},outcome:'linked'};throw Error('Unexpected request');};globalThis.FormData=class{get(k){return {riotId:'Linked#EUW',region:'europe'}[k]}has(){return false}};render()");
 await h.act('start');await h.choose('solo');await h.act('next');await h.choose('az');await h.act('next');await h.choose('mode:draft');await h.choose('count:3');await h.act('next');
 assert.equal(h.button('act','launch').disabled,true);
 await h.act('connect');
 await h.element('#account-form').onsubmit({preventDefault(){},currentTarget:{querySelector(){return {disabled:false,textContent:''}}}});
 assert.equal(h.run('view'),'wizard');assert.equal(h.run('wizard.step'),3);assert.equal(h.run('wizard.mode'),'draft');assert.equal(h.run('wizard.target'),3);
 assert.match(h.root.innerHTML,/Linked#EUW/);assert.equal(h.button('act','launch').disabled,false);
});

test('co-op explicitly disables unsupported Bingo and keeps Race available',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));await new Promise(resolve=>setImmediate(resolve));
 h.run("multiUser=true;optimizationActive=true;authSession={user:{id:'test'}};accessState='approved';render()");
 await h.act('start');await h.choose('multi');await h.choose('coop');await h.act('next');assert.equal(h.button('choice','bingo').disabled,true);assert.match(h.root.innerHTML,/Go back and choose Race/);
 await h.act('prev');await h.choose('race');await h.act('next');assert.equal(h.button('choice','bingo').disabled,false);
});

test('champion pool can filter disabled champions without changing the saved selection',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'),{champions:{266:{ownership:'unknown',disabled:true,roles:[]}}});
 await h.act('champions');const grid=h.element('#champ-pref-list');
 h.element('#champ-pref-filter').onchange({target:{value:'disabled'}});
 assert.deepEqual(grid.tiles.map(t=>t.dataset.prefKey),['266']);
 h.element('#champ-pref-filter').onchange({target:{value:'enabled'}});
 assert.deepEqual(grid.tiles.map(t=>t.dataset.prefKey),['103']);
 await h.element('#champ-pref-save').onclick();
 assert.deepEqual(h.saved().preferences.champions,{266:{ownership:'unknown',disabled:true,roles:[]}});
});

test('Yuumi wizard requires all 5 roles and shows fixed objective instead of pool settings',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 h.run("roster=[...roster,{id:'Yuumi',name:'Yuumi',key:350}];specialChallenges=true;render()");
 await h.act('start');await h.choose('solo');await h.act('next');await h.choose('yuumi');await h.act('next');
 assert.match(h.root.innerHTML,/one victory in each of five roles/);
 assert.doesNotMatch(h.root.innerHTML,/Champion pool|Which roles count/);
 await h.act('next');assert.match(h.root.innerHTML,/1 verified win in each of 5 roles/);
 await h.act('launch');assert.match(h.root.innerHTML,/Your five-role journey/);
 const c=h.saved().challenges[0];assert.equal(c.type,'yuumi');assert.equal(c.roster.length,5);assert.equal(c.rules.mode,'draft');
});
test('Stories is a separate library, with a fixed chapter order and launch',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 h.run("roster=[...roster,...STORIES[0].chapters.map((c,i)=>({id:c.champion,name:c.champion,key:i+1000}))];specialChallenges=true;view='stories';render()");
 assert.match(h.root.innerHTML,/The Lantern Trail/);assert.match(h.root.innerHTML,/Begin story/);
 await h.run("startStory('lantern-trail')");
 assert.match(h.root.innerHTML,/The Frozen Pass/);assert.match(h.root.innerHTML,/assets\/story\/frozen-pass.webp/);assert.match(h.root.innerHTML,/<p data-reveal style="--delay:260ms">/);
 assert.doesNotMatch(h.root.innerHTML,/Check for matches|Locked — finish the previous chapter/);
 await h.act('story-objective');assert.match(h.root.innerHTML,/Win a game with Ashe in ADC/);assert.match(h.root.innerHTML,/Locked — finish the previous chapter/);assert.match(h.root.innerHTML,/assets\/story\/frozen-pass.webp/);
 assert.equal(h.run('progressOf(current()).index'),0);h.run('render()');assert.match(h.root.innerHTML,/Check for matches/);
 await h.act('story-reread');assert.match(h.root.innerHTML,/data-act="story-objective"/);assert.doesNotMatch(h.root.innerHTML,/Check for matches/);
 const c=h.saved().challenges[0];assert.equal(c.type,'story');assert.equal(c.story.id,'lantern-trail');
 await h.run("act('home')");assert.doesNotMatch(h.root.innerHTML,/The Lantern Trail/);
 await h.run("act('stories')");assert.match(h.root.innerHTML,/Continue story/);
});
test('illustrated story uses verified progress, alternating artwork and a locked epilogue',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 h.run("roster=[...roster,...STORIES[0].chapters.map((c,i)=>({id:c.champion,name:c.champion,key:i+1000}))];specialChallenges=true;view='stories';render()");
 await h.run("startStory('lantern-trail')");
 const files=['frozen-pass','forgotten-grove','silent-watchtower','city-of-shadows','homeward-bound'];
 // Mimic the exact compact progress returned by the real sync endpoint.
 h.run("cloud=true;let ms=current().startedAt;function verified(role,win){const c=current(),slot=progressOf(c).current;ms+=600000;const updated=mergeMatches(c,[{id:'m'+ms,championId:slot.key,championName:slot.name,role,queue:400,win,duration:400,start:ms,end:ms+400000}]);updated.progress=evaluate(updated);challenges=challenges.map(x=>x.id===updated.id?updated:x);render();}");
 for(let i=0;i<files.length;i++){
  assert.equal(h.run('progressOf(current()).index'),i);
  assert.ok(h.root.innerHTML.includes('assets/story/'+files[i]+'.webp'));
  assert.equal(h.root.innerHTML.includes('left-hero'),i%2===1);
  assert.doesNotMatch(h.root.innerHTML,/assets\/story\/epilogue.webp/);
  await h.act('story-objective');assert.equal(h.run('progressOf(current()).index'),i);assert.match(h.root.innerHTML,/Locked — finish the previous chapter/);
  if(i===0){
   h.run("verified('TOP',true)");assert.equal(h.run('progressOf(current()).index'),0);
   h.run("verified('BOTTOM',false)");assert.equal(h.run('progressOf(current()).index'),0);assert.match(h.root.innerHTML,/Check for matches/);
  }
  h.run('verified(progressOf(current()).current.role,true)');
 }
 assert.equal(h.run('progressOf(current()).finished'),true);
 assert.match(h.root.innerHTML,/assets\/story\/epilogue.webp/);assert.match(h.root.innerHTML,/scene epilogue/);assert.match(h.root.innerHTML,/A Light in the Darkness/);
 assert.doesNotMatch(h.root.innerHTML,/data-act="story-objective"|data-act="sync"/);
});
test('friends view shows inbound requests, invitations and accepted friends; Challenge preselects a race',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 h.run(`multiUser=true;authSession={user:{id:'test'}};accessState='approved';optimizationActive=true;friendsEnabled=true;specialChallenges=true;cloud=true;qolReady=true;
 friendState={code:'A'.repeat(24),friends:[{id:'friend',name:'Duo',tag:'EUW',linked:true,status:'accepted'},{id:'r',name:'New Friend',tag:'EUW',linked:true,status:'pending',incoming:true}],invites:[{id:'i',name:'Duo',tag:'EUW',lobbyName:'Bingo Night'}]};view='friends';render();`);
 assert.match(h.root.innerHTML,/My friends \(1\)/);assert.match(h.root.innerHTML,/Bingo Night/);assert.match(h.root.innerHTML,/New Friend#EUW/);
 await h.run("doFriendAction('challenge','friend')");
 assert.match(h.root.innerHTML,/Choose your challenge/);assert.equal(h.run("wizard.playerMode"),'multi');assert.equal(h.run("wizard.inviteFriend.id"),'friend');
});

test('realtime friend changes update the open Friends screen, nav, notices and preserve the request draft',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await new Promise(resolve=>setImmediate(resolve));
 h.run(`multiUser=true;authSession={user:{id:'test'}};accessState='approved';optimizationActive=true;friendsEnabled=true;cloud=true;qolReady=true;
 view='friends';friendDraft='Searching#EUW';let server={code:'A'.repeat(24),friends:[],invites:[]},calls=0,callbacks={},status,unsubscribed=false;
 getAPI=async(path)=>{if(path==='/api/friends'){calls++;return structuredCloneShim(server)}throw Error('Unexpected request '+path)};
 function structuredCloneShim(x){return JSON.parse(JSON.stringify(x))}
 authClient={channel(){return {on(kind,filter,cb){callbacks[filter.event]=cb;return this},subscribe(cb){status=cb;cb('SUBSCRIBED');return this}}},removeChannel(){unsubscribed=true}};
 render();socialTick();`);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(h.root.innerHTML,/PlayerName#TAG/);
 h.run(`server.friends=[{id:'r',name:'Duo',tag:'EUW',linked:true,status:'pending',incoming:true}];callbacks.INSERT();socialTick();`);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(h.root.innerHTML,/Duo#EUW/);assert.match(h.root.innerHTML,/Wants to be friends/);
 assert.match(h.root.innerHTML,/value="Searching#EUW"/);
 assert.match(h.element('#main-nav').innerHTML,/Friends \(1\)/);
 assert.match(h.element('#toast').textContent,/sent you a friend request/);
 h.run(`server.friends=[{id:'r',name:'Duo',tag:'EUW',linked:true,status:'accepted'}];server.invites=[{id:'i',name:'Duo',tag:'EUW',lobbyName:'Co-op night'}];callbacks.UPDATE();socialTick();`);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(h.root.innerHTML,/My friends \(1\)/);assert.match(h.root.innerHTML,/Co-op night/);
 assert.match(h.element('#toast').textContent,/invited you/);
 h.run(`stopSocialUpdates();`);assert.equal(h.run('unsubscribed'),true);
});

test('open lobby updates on live signal and disconnected fallback; quiet reads do not lock ready actions',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await new Promise(resolve=>setImmediate(resolve));
 h.run(`multiUser=true;authSession={user:{id:'test'}};accessState='approved';optimizationActive=true;friendsEnabled=true;cloud=true;qolReady=true;view='lobby';
 let serverLobby={id:'l',name:'Co-op test',mode:'coop',status:'waiting',code:'ABCD12345678',host:true,ready:true,players:[{name:'Test',tag:'EUW',you:true,host:true,ready:true}],roster,patch,rules:{mode:'draft',roles:['TOP'],condition:'wins',target:1}};
 lobby=serverLobby;friendState={code:'A'.repeat(24),friends:[],invites:[]};let calls=0,hold=null;
 getAPI=async(path,method)=>{if(path==='/api/friends')return friendState;if(path==='/api/lobbies/l'){calls++;return JSON.parse(JSON.stringify(serverLobby))}if(path.endsWith('/ready'))return {...serverLobby,ready:false};throw Error('Unexpected '+path)};
 socialLive=true;socialDirtyFriends=false;lastFriendsRefresh=Date.now();lastLobbyRefresh=Date.now();socialDirtyLobby=false;render();`);
 assert.equal(h.button('act','mp-start').disabled,true);
 h.run(`serverLobby={...serverLobby,players:[...serverLobby.players,{name:'Duo',tag:'EUW',ready:true}]};socialDirtyLobby=true;socialTick();`);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(h.root.innerHTML,/2 \/ 8 players/);assert.equal(h.button('act','mp-start').disabled,false);
 h.run(`socialLive=false;serverLobby={...serverLobby,players:[serverLobby.players[0],{...serverLobby.players[1],ready:false}]};lastLobbyRefresh=Date.now()-6000;socialTick();`);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(h.root.innerHTML,/1 of 2 ready/);assert.equal(h.button('act','mp-start').disabled,true);
 h.run(`getAPI=async(path,method)=>path.endsWith('/ready')?{...serverLobby,ready:false}:path==='/api/lobbies/l'?new Promise(resolve=>{hold=resolve}):friendState;socialDirtyLobby=true;socialTick();`);
 assert.equal(h.run('lobbyRefreshing'),true);assert.equal(h.run('lobbyLoading'),false);
 await h.act('mp-ready');assert.equal(h.run('lobby.ready'),false);
 h.run('hold(serverLobby)');
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.run('lobby.ready'),false,'stale response cannot undo ready action');
});

test('challenge tabs make online lobbies visible and group removable history separately',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await new Promise(resolve=>setImmediate(resolve));
 h.run(`multiUser=true;authSession={user:{id:'test'}};accessState='approved';optimizationActive=true;friendsEnabled=true;cloud=true;qolReady=true;view='home';
 const base={name:'Lobby',type:'az',mode:'coop',created_at:'2026-12-24T11:00:00Z',players:2};
 let serverLobbies=[{...base,id:'active',status:'active',name:'Active race'},{...base,id:'waiting',status:'waiting',name:'Waiting lobby'},{...base,id:'closed',status:'cancelled',name:'Closed lobby'},{...base,id:'forfeited',status:'active',forfeited:true,name:'Forfeited race'},{...base,id:'completed',status:'finished',name:'Completed game'}];
 let apiCalls=[];getAPI=async(path,method)=>{apiCalls.push({path,method});if(path.endsWith('/hide'))serverLobbies=serverLobbies.filter(x=>x.id!==path.split('/')[3]);return{lobbies:serverLobbies}};render();`);
 assert.match(h.root.innerHTML,/Solo challenges/);assert.match(h.root.innerHTML,/Online lobbies/);
 await h.act('mp-home');
 const active=h.root.innerHTML.split('Past lobbies')[0],past=h.root.innerHTML.split('Past lobbies')[1];
 assert.match(active,/Active race/);assert.match(active,/Waiting lobby/);assert.doesNotMatch(active,/Remove from list/);
 for(const name of ['Closed lobby','Forfeited race','Completed game'])assert.ok(past.includes(name),name);
 assert.equal((past.match(/Remove from list/g)||[]).length,3);assert.match(past,/Forfeited/);
 await h.run("hideLobbyFromList('active')");assert.equal(h.run("apiCalls.filter(c=>c.path.endsWith('/hide')).length"),0);
 await h.run("hideLobbyFromList('forfeited')");assert.doesNotMatch(h.root.innerHTML,/Forfeited race/);assert.match(h.root.innerHTML,/Active race/);
 assert.equal(h.run("apiCalls.at(-1).path"),'/api/lobbies/forfeited/hide');
 await h.act('mp-refresh');assert.doesNotMatch(h.root.innerHTML,/Forfeited race/);
 await h.act('home');assert.match(h.root.innerHTML,/Your challenges/);assert.match(h.root.innerHTML,/Online lobbies/);
});

test('player profile displays safe read-only progress, tabs, privacy and revocation', async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await new Promise(resolve=>setImmediate(resolve));
 h.run(`multiUser=true;authSession={user:{id:'test'}};accessState='approved';qolReady=true;friendsEnabled=true;cloud=true;
 let profileCalls=[],profileDenied=false,profileVisibility='friends';
 const fakeRun={id:'run-a',name:'Friend challenge',type:'az',status:'active',total:3,patch:'test',rules:{mode:'draft',roles:['TOP'],condition:'wins',target:1},progress:{completed:1,skipped:1,finished:false,wins:1,losses:1,attempts:2,current:'Braum',slots:[{id:'Ahri',name:'Ahri',completedAt:12345},{id:'Ashe',name:'Ashe',skippedAt:13000},{id:'Braum',name:'Braum'}]}};
 authClient={rpc:async(name,args)=>{profileCalls.push({name,args});if(profileDenied)return {data:{error:'Profile unavailable.'}};if(args.p_visibility)profileVisibility=args.p_visibility;return {data:{self:!args.p_riot_id,name:'Friend',tag:'EUW',friend:true,visibility:profileVisibility,challenges:[fakeRun,{...fakeRun,id:'story',type:'story',name:'Campaign',progress:{...fakeRun.progress,current:null,slots:[]}}],friends:[]}}}};
 view='friends';friendState={code:'123',friends:[{id:'f',name:'Friend',tag:'EUW',status:'accepted',linked:true}],invites:[]};render();`);
 assert.match(h.root.innerHTML,/data-player-profile="Friend#EUW"/);
 await h.run("openPlayerProfile('Friend#EUW')");
 assert.match(h.root.innerHTML,/Friend#EUW/);assert.match(h.root.innerHTML,/1 \/ 3 champions/);
 assert.doesNotMatch(h.root.innerHTML,/profile-visibility|data-open=|data-act="sync"/);
 h.run("playerProfileTab='challenges';render()");assert.match(h.root.innerHTML,/1 skipped/);assert.match(h.root.innerHTML,/View progress details/);assert.match(h.root.innerHTML,/Braum/);
 h.run("playerProfileTab='campaigns';render()");assert.match(h.root.innerHTML,/Story objectives and chapters are hidden/);assert.doesNotMatch(h.root.innerHTML,/Braum/);
 h.run("profileDenied=true");await h.run("loadPlayerProfile({quiet:true})");assert.match(h.root.innerHTML,/Profile unavailable/);assert.doesNotMatch(h.root.innerHTML,/Friend challenge/);
 h.run("profileDenied=false");await h.run("openPlayerProfile()");
 assert.match(h.root.innerHTML,/Profile visibility/);await h.run("loadPlayerProfile({visibility:'private'})");
 assert.equal(h.run("profileCalls.at(-1).args.p_visibility"),'private');
 assert.equal(h.run("playerProfile.visibility"),'private');assert.match(h.root.innerHTML,/value="private" selected/);
});
