import test from 'node:test';
import assert from 'node:assert/strict';
import {createChallenge,mergeMatches,evaluate,normalizeMatch,normalizeRoster,validateRules} from '../engine.js';
import {createAppServer} from '../server.mjs';
const roster=[{id:'Ahri',key:103,name:'Ahri'},{id:'Aatrox',key:266,name:'Aatrox'},{id:'Akali',key:84,name:'Akali'}];
const account={gameName:'Test',tagLine:'EUW',region:'europe',puuid:'p'.repeat(78)};
const rules={mode:'ranked',roles:['JUNGLE'],condition:'wins',target:1};
const base=overrides=>createChallenge({rules:{...rules,...overrides},roster,patch:'test',account,now:1000,id:'fake'});
function match(id,championId=266,start=2000,overrides={}){return {id,start,end:start+1000000,duration:1000,queue:420,championId,role:'JUNGLE',win:true,remake:false,...overrides}}
test('roster freezes in alphabetical order',()=>{assert.equal(base().roster[0].name,'Aatrox');assert.equal(normalizeRoster({ahri:roster[0],aatrox:roster[1]})[0].name,'Aatrox')});
test('win advances; loss adds an attempt but does not advance',()=>{let c=mergeMatches(base(),[match('loss',266,2000,{win:false})]);assert.equal(evaluate(c).index,0);assert.equal(evaluate(c).losses,1);c=mergeMatches(c,[match('win',266,1004000)]);assert.equal(evaluate(c).current.name,'Ahri')});
test('wrong champion, role, queue, pre-start, remake and missing role are ignored',()=>{let c=mergeMatches(base(),[match('champ',103),match('role',266,2000,{role:'TOP'}),match('queue',266,2000,{queue:400}),match('before',266,10),match('remake',266,2000,{remake:true}),match('unknown',266,2000,{role:''})]);assert.equal(evaluate(c).index,0);assert.equal(evaluate(c).attempts,0);assert.equal(evaluate(c).ignored,6)});
test('duplicate match IDs do not advance twice, delayed matches are ordered',()=>{const later=match('b',103,1004000),earlier=match('a');let c=mergeMatches(base(),[later]);assert.equal(evaluate(c).index,0);c=mergeMatches(c,[earlier,later,earlier]);assert.equal(evaluate(c).index,2);assert.equal(evaluate(c).attempts,2)});
test('two wins required with several selected roles and draft',()=>{let c=base({mode:'draft',roles:['TOP','JUNGLE'],target:2});c=mergeMatches(c,[match('1',266,2000,{role:'TOP',queue:400}),match('2',266,1004000,{queue:400})]);assert.equal(evaluate(c).index,1)});
test('completed games condition accepts losses',()=>{let c=mergeMatches(base({condition:'games',target:2}),[match('1',266,2000,{win:false}),match('2',266,1004000,{win:false})]);assert.equal(evaluate(c).index,1);assert.equal(evaluate(c).losses,2)});
test('overlapping match cannot count towards next champion',()=>{const c=mergeMatches(base(),[match('1'),match('2',103,3000)]);assert.equal(evaluate(c).index,1)});
test('reject invalid rules',()=>{assert.throws(()=>validateRules({...rules,roles:[]}));assert.throws(()=>validateRules({...rules,target:0}));assert.throws(()=>validateRules({...rules,mode:'aram'}))});
test('match normalizes the specified participant only',()=>{let raw={metadata:{matchId:'EUW1_123'},info:{gameStartTimestamp:2000,gameEndTimestamp:1002000,gameDuration:1000,queueId:420,participants:[{puuid:'other',championId:1},{puuid:account.puuid,championId:266,teamPosition:'JUNGLE',win:true,kills:5,deaths:3,assists:2}]}};assert.equal(normalizeMatch(raw,account.puuid).championId,266);assert.equal(normalizeMatch(raw,'not found'),null)});
test('server protects secrets, account route uses Riot header, validates match requests',async t=>{
 let requests=[];const s=createAppServer({riotKey:'fake-key',accessToken:'private-token',fetcher:async(url,opt)=>{requests.push([url,opt]);return Response.json({puuid:account.puuid,gameName:'Test',tagLine:'EUW'})}});
 await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));t.after(()=>s.close());const baseURL='http://127.0.0.1:'+s.address().port;
 const path='/api/account?region=europe&name=Test&tag=EUW';
 let r=await fetch(baseURL+path);assert.equal(r.status,401);
 const headers={Authorization:'Bearer private-token'};
 r=await fetch(baseURL+path,{headers});assert.equal(r.status,200);assert.equal((await r.json()).gameName,'Test');assert.equal(requests[0][1].headers['X-Riot-Token'],'fake-key');assert.ok(requests[0][0].endsWith('/Test/EUW'));
 r=await fetch(baseURL+'/api/match?region=wrong',{headers});assert.equal(r.status,400);
 r=await fetch(baseURL+'/.env');assert.equal(r.status,404);
 r=await fetch(baseURL+'/');assert.equal(r.status,200);assert.match(await r.text(),/Rift Odyssey/);
});

