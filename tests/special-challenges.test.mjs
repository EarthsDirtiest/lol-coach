import test from 'node:test';
import assert from 'node:assert/strict';
import {ROLES,STORIES,createChallenge,evaluate,mergeMatches,changeChallenge,restartChallenge} from '../engine.js';
import {lobbyConfig,lobbyView} from '../worker/multiplayer.mjs';
import {compactProgress} from '../worker/optimization.mjs';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const roster=[['Yuumi',350],['Ashe',22],['Ivern',427],['Garen',86],['Lux',99],['Braum',201]].map(([id,key])=>({id,key,name:id}));
const rules={mode:'draft',roles:ROLES.map(r=>r.id),condition:'wins',target:1};
const account={gameName:'Test',tagLine:'EUW',region:'europe',puuid:'test'};
const make=(type,more={})=>createChallenge({type,storyId:STORIES[0].id,rules,roster,patch:'test',account,now:1000,...more});
const match=(id,key,role,start,more={})=>({id,championId:key,championName:roster.find(c=>c.key===key)?.name,role,start,end:start+300000,duration:300,win:true,queue:400,...more});
test('Yuumi has five required role slots; preferences and pool cannot bypass the objective',()=>{
 const c=make('yuumi',{pool:{excluded:[350]},preferences:{champions:{350:{disabled:true}}}});
 assert.deepEqual(c.roster.map(x=>[x.name,x.role]),ROLES.map(r=>['Yuumi',r.id]));
 assert.throws(()=>make('yuumi',{rules:{...rules,roles:['TOP']}}),/one win/);
 assert.throws(()=>make('yuumi',{rules:{...rules,condition:'games'}}),/one win/);
 assert.throws(()=>changeChallenge(c,{action:'skip',key:350,reason:'unowned'}),/cannot be skipped/);
});
test('Yuumi roles count once in any order, losses and wrong picks do not advance',()=>{
 const c=make('yuumi');let now=2000;
 const games=[match('loss',350,'TOP',now,{win:false}),match('other',22,'TOP',now+=400000),match('bad-role',350,'UNKNOWN',now+=400000),match('bad-queue',350,'TOP',now+=400000,{queue:450}),match('before',350,'TOP',0),match('remake',350,'TOP',now+=400000,{remake:true}),match('supp',350,'UTILITY',now+=400000),match('duplicate-role',350,'UTILITY',now+=400000)];
 let p=evaluate(mergeMatches(c,games));assert.equal(p.completed,1);assert.equal(p.attempts,2);assert.equal(p.losses,1);assert.equal(p.ignored,6);
 for(const role of ['MIDDLE','TOP','BOTTOM','JUNGLE'])games.push(match(role,350,role,now+=400000));
 p=evaluate(mergeMatches(c,games.reverse()));assert.equal(p.finished,true);assert.equal(p.completed,5);assert.equal(p.completedAt,now+300000);
 assert.ok(p.slots.every(s=>s.completedAt!==null));assert.equal(compactProgress(mergeMatches(c,games)).slots.length,5);
});
test('story has frozen versioned chapter objectives and unlocks each successive chapter',()=>{
 const c=make('story');assert.equal(c.story.version,1);assert.equal(c.story.id,STORIES[0].id);
 const first=c.roster[0],second=c.roster[1],p0=evaluate(c);assert.equal(p0.current.chapter,STORIES[0].chapters[0].title);
 let p=evaluate(mergeMatches(c,[match('out-of-order',second.key,second.role,2000),match('wrong-role',first.key,'TOP',402000),match('correct-first',first.key,first.role,802000)]));
 assert.equal(p.completed,1);assert.equal(p.current.key,second.key);assert.equal(p.ignored,2);
 const games=c.roster.map((slot,i)=>match('chapter'+i,slot.key,slot.role,2000+i*400000));
 p=evaluate(mergeMatches(c,games.reverse()));assert.ok(p.finished);assert.equal(p.completed,c.roster.length);
 const fresh=restartChallenge(c,9000000);assert.deepEqual(fresh.story,c.story);assert.equal(evaluate(fresh).completed,0);
 assert.throws(()=>changeChallenge(c,{action:'skip',key:first.key,reason:'unowned'}),/cannot be skipped/);
 assert.throws(()=>make('story',{storyId:'unknown'}),/Story not found/);
});
test('Yuumi race freezes same role objectives and exposes per-player completion, rejects co-op',()=>{
 const config=lobbyConfig({mode:'race',type:'yuumi',rules},roster,'test');assert.equal(config.type,'yuumi');assert.equal(config.roster.length,5);
 assert.throws(()=>lobbyConfig({mode:'coop',type:'yuumi',rules},roster,'test'),/race/);
 const game=match('top',350,'TOP',2000),c=mergeMatches(make('yuumi'),[game]);
 const snapshot={id:'lobby',host_id:a,status:'active',config,started_at:new Date(1000).toISOString(),members:[{owner_id:a,account,ready:true,run:{challenge:c}},{owner_id:b,account:{...account,gameName:'Friend'},ready:true,run:{challenge:make('yuumi')}}]};
 const result=lobbyView(snapshot,a);assert.equal(result.type,'yuumi');assert.equal(result.players[0].progress.completed,1);assert.equal(result.players[0].progress.slots.find(x=>x.role==='TOP').completedAt,game.end);assert.equal(result.players[1].progress.completed,0);
});
