import test from 'node:test';
import assert from 'node:assert/strict';
import {createChallenge,evaluate,mergeMatches,changeChallenge,restartChallenge,validateBingo,BINGO_PATTERNS} from '../engine.js';
import {lobbyConfig,lobbyView,bingoRaceFinished,BINGO_SETTLE_MS,multiplayerRoute,readLobby} from '../worker/multiplayer.mjs';
import {makeWorker} from '../worker/index.mjs';
import {compactProgress} from '../worker/optimization.mjs';
const roster=Array.from({length:35},(_,i)=>({id:'C'+(i+1),key:i+1,name:'Champion '+(i+1)}));
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',id='33333333-3333-4333-8333-333333333333';
const account={gameName:'Test',tagLine:'EUW',region:'europe',puuid:'p'.repeat(78)},rules={mode:'ranked',roles:['JUNGLE'],condition:'wins',target:1};
const base=(opts={})=>createChallenge({type:'bingo',rules,roster,patch:'test',account,now:1000,random:()=>.5,bingo:{size:3,...opts}});
const game=(key,i,extra={})=>({id:'game-'+i,championId:key,start:10000+i*400000,end:310000+i*400000,duration:300,win:true,queue:420,role:'JUNGLE',...extra});
const fill=(c,indexes)=>mergeMatches(c,indexes.map((idx,i)=>game(c.roster[idx].key,i)));
test('bingo randomly draws unique board squares, excludes disabled champions, and validates settings',()=>{
 const c=createChallenge({type:'bingo',rules,roster,account,patch:'test',bingo:{size:5},preferences:{champions:{1:{disabled:true},2:{ownership:'unowned'}}},pool:{excluded:[3]},random:()=>.6});
 assert.equal(c.roster.length,25);assert.equal(new Set(c.roster.map(x=>x.key)).size,25);assert.ok(c.roster.every(x=>![1,2,3].includes(x.key)));assert.equal(c.bingo.layout,'randomized');assert.equal(c.name,'Champion Bingo');
 assert.throws(()=>createChallenge({type:'bingo',rules,roster:roster.slice(0,8),account,bingo:{size:3}}));assert.throws(()=>validateBingo({size:2}));assert.throws(()=>validateBingo({pattern:'invalid'}));assert.throws(()=>validateBingo({layout:'invalid'}));assert.throws(()=>validateBingo({joker:'true'}));assert.throws(()=>createChallenge({type:'bingo',rules:{...rules,condition:'games'},roster,account}));
});
test('a square can be completed in any order by a verified win; duplicate, wrong role, queue and remake do not count',()=>{
 const c=base(),k=c.roster.map(x=>x.key);
 const p=evaluate(mergeMatches(c,[game(k[8],0),game(k[3],1,{win:false}),game(k[3],2,{role:'TOP'}),game(k[4],3,{queue:400}),game(k[5],4,{remake:true}),game(k[8],5),game(k[7],6,{start:0}),game(k[0],7)]));
 assert.equal(p.completed,2);assert.equal(p.slots[8].wins,1);assert.equal(p.slots[3].losses,1);assert.equal(p.ignored,5);assert.equal(p.finished,false);assert.equal(p.toBingo,1);assert.equal(p.current,null);
});
test('all five bingo patterns respect board geometry and actual completion time',()=>{
 for(const pattern of BINGO_PATTERNS.map(p=>p.id)){
  const c=base({pattern}),indexes={classic:[2,1,0],double:[0,1,2,3,6],corners:[0,2,6,8],cross:[0,2,4,6,8],blackout:[0,1,2,3,4,5,6,7,8]}[pattern];
  assert.equal(evaluate(fill(c,indexes.slice(0,-1))).finished,false,pattern);
  const p=evaluate(fill(c,indexes));assert.equal(p.finished,true,pattern);assert.equal(p.completedAt,game(1,indexes.length-1).end);assert.equal(p.toBingo,0);assert.ok(p.winningCells.length>=3);
 }
 const c=base({size:4,pattern:'cross'});assert.equal(evaluate(fill(c,[0,3,5,6,9,10,12,15])).completed,8);assert.ok(evaluate(fill(c,[0,3,5,6,9,10,12,15])).finished);
 assert.ok(evaluate(fill(base(),[6,3,0])).finished);assert.ok(evaluate(fill(base(),[8,4,0])).finished);
});
test('joker requires 3 distinct verified outside-board wins, spends once, and can complete a line',()=>{
 let c=base({joker:true});const outside=roster.filter(x=>!c.roster.some(s=>s.key===x.key));
 c=mergeMatches(c,[game(outside[0].key,0),game(outside[0].key,1),game(outside[1].key,2,{win:false}),game(outside[1].key,3),game(outside[2].key,4,{queue:400})]);
 assert.equal(evaluate(c).jokerWins,2);assert.throws(()=>changeChallenge(c,{action:'joker',key:c.roster[0].key},3000000));
 c=mergeMatches(c,[game(outside[2].key,5),game(c.roster[0].key,6),game(c.roster[1].key,7)]);assert.equal(evaluate(c).jokerAvailable,true);assert.throws(()=>changeChallenge(c,{action:'joker',key:c.roster[0].key},4000000));
 c=changeChallenge(c,{action:'joker',key:c.roster[2].key},4000000);const p=evaluate(c);assert.equal(p.finished,true);assert.equal(p.completedAt,4000000);assert.equal(p.slots[2].joker,true);assert.equal(p.jokerUsed,true);assert.throws(()=>changeChallenge(c,{action:'joker',key:c.roster[3].key},5000000));assert.throws(()=>changeChallenge(c,{action:'skip',key:c.roster[3].key,reason:'unowned'}));assert.equal(restartChallenge(c).jokerClaim,undefined);assert.equal(evaluate(restartChallenge(c)).completed,0);
});
test('paused bingo cannot count games played while paused',()=>{
 let c=base();c=changeChallenge(c,{action:'pause'},5000);c=changeChallenge(c,{action:'resume'},1000000);c=mergeMatches(c,[game(c.roster[0].key,0),game(c.roster[1].key,3)]);assert.equal(evaluate(c).completed,1);
});
function snapshot(one,two){return {id,status:'active',host_id:a,started_at:new Date(1000).toISOString(),config:lobbyConfig({mode:'race',type:'bingo',bingo:{size:3},name:'Bingo',rules},roster,'test'),members:[{owner_id:a,account,ready:true,run:{id:a,challenge:one,progress:compactProgress(one),active:!evaluate(one).finished,cursor:0,scan:null}},{owner_id:b,account:{...account,gameName:'Rival'},ready:true,run:{id:b,challenge:two,progress:compactProgress(two),active:!evaluate(two).finished,cursor:0,scan:null}}]};}
test('competitive bingo waits for all contenders to sync past the earliest win and shows independent boards',()=>{
 const one=fill(base(),[0,1,2]),two=fill(base(),[0,1]);let s=snapshot(one,two),view=lobbyView(s,a);assert.equal(view.type,'bingo');assert.equal(view.players[0].progress.completed,3);assert.equal(view.players[1].progress.slots.length,9);assert.equal(view.finished,false);assert.equal(view.players[0].progress.completedAt,evaluate(one).completedAt);
 s.members[1].run.cursor=Math.ceil((evaluate(one).completedAt+BINGO_SETTLE_MS)/1000);assert.equal(bingoRaceFinished(s.members),true);s.members[1].run.scan={};assert.equal(bingoRaceFinished(s.members),false);s.members[1].run.scan=null;
 s.members[1].run.unlinked_active=true;assert.equal(bingoRaceFinished(s.members),true);
 const early=mergeMatches(base(),[game(two.roster[0].key,0),game(two.roster[1].key,1),game(two.roster[2].key,2,{start:600000,end:900000})]);s=snapshot(one,early);view=lobbyView(s,a);assert.equal(view.players[0].name,'Rival');assert.equal(view.finished,true);
 assert.ok(!JSON.stringify(view).includes(account.puuid));
});
test('bingo lobby config rejects co-op, wrong requirements and too-small enabled pools',()=>{
 const input={mode:'race',type:'bingo',bingo:{size:3},rules};assert.throws(()=>lobbyConfig({...input,mode:'coop'},roster,'test'));assert.throws(()=>lobbyConfig({...input,rules:{...rules,target:2}},roster,'test'));assert.throws(()=>lobbyConfig(input,roster.slice(0,8),'test'));
 assert.equal(lobbyConfig(input,roster,'test',{champions:{1:{disabled:true}}}).roster.length,34);
});
test('authenticated worker draws solo board from trusted champion roster and enforces disabled preferences',async()=>{
 const rows=new Map(),env={AUTH_ENABLED:'true',AUTH_ALLOW_PUBLIC:'true',OPTIMIZATION_ENABLED:'true',SUPABASE_URL:'https://test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'};
 const worker=makeWorker({fetcher:async()=>Response.json({id:a,role:'authenticated',email_confirmed_at:'2025-01-01'}),storeFactory:()=>({list:async()=>[],profile:async()=>({account}),preferences:async()=>({champions:{1:{disabled:true},2:{ownership:'unowned'}}}),insert:async row=>{rows.set(row.id,row);return row;}}),riotFactory:()=>({roster:async()=>({roster,patch:'test'})})});
 const r=await worker.fetch(new Request('https://test/api/challenges',{method:'POST',headers:{Authorization:'Bearer token','Content-Type':'application/json'},body:JSON.stringify({type:'bingo',bingo:{size:4,pattern:'corners'},rules,roster:[{key:999,id:'fake'}]})}),env);assert.equal(r.status,201);const c=await r.json();assert.equal(c.roster.length,16);assert.ok(c.roster.every(x=>![1,2,999].includes(x.key)));assert.equal(c.progress.finished,false);
});
test('lobby joker validates verified history, owner and state; internal settle is not a public route',async()=>{
 let one=base({joker:true}),other=base({joker:true});const excluded=roster.filter(x=>!one.roster.some(s=>s.key===x.key));one=mergeMatches(one,excluded.slice(0,3).map((x,i)=>game(x.key,i)));let s=snapshot(one,other);s.config.bingo=one.bingo;const run=s.members[0].run;run.revision=0;run.next_sync=new Date(5000000).toISOString();let updates=0;
 const store={lobbySnapshot:async()=>s,get:async()=>run,update:async(_row,changes)=>{updates++;Object.assign(run,changes,{progress:compactProgress(changes.challenge)});return run;},lobbyAction:async()=>{}};
 const args={path:'/api/lobbies/'+id+'/joker',method:'POST',store,owner:a,readBody:async()=>({key:one.roster[0].key}),clock:()=>5000000};
 const result=await multiplayerRoute(args);assert.equal(updates,1);assert.equal(result.data.players.find(p=>p.you).progress.jokerUsed,true);await assert.rejects(multiplayerRoute(args),e=>e.status===400);await assert.rejects(multiplayerRoute({...args,path:'/api/lobbies/'+id+'/settle'}),e=>e.status===404);
 s.members[0].forfeited_at='now';await assert.rejects(multiplayerRoute(args),e=>e.status===409);
});
test('a finalized bingo result is preserved even if the winner disconnects or changes linked accounts',()=>{
 const s=snapshot(fill(base(),[0,1,2]),fill(base(),[0,1,2]));s.status='finished';s.config.bingoResult={completedAt:evaluate(s.members[0].run.challenge).completedAt,winners:[a]};s.members[0].run.unlinked_active=false;let view=lobbyView(s,b);assert.equal(view.players[0].winner,true);assert.equal(view.players[1].winner,false);s.members.shift();view=lobbyView(s,b);assert.equal(view.finished,true);assert.equal(view.players[0].winner,false);
});
