import test from 'node:test';
import assert from 'node:assert/strict';
import {lobbyConfig,lobbyView,cooperativeProgress,multiplayerRoute,readLobby} from '../worker/multiplayer.mjs';
import {createChallenge,mergeMatches} from '../engine.js';
import {makeWorker} from '../worker/index.mjs';
import {HttpError} from '../worker/riot.mjs';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',id='33333333-3333-4333-8333-333333333333';
const roster=[{key:266,id:'Aatrox',name:'Aatrox'},{key:103,id:'Ahri',name:'Ahri'}],rules={mode:'ranked',roles:['JUNGLE'],condition:'wins',target:1};
const account=owner=>({gameName:owner===a?'Alpha':'Beta',tagLine:'EUW',region:'europe',puuid:'private-'+owner});
const game=(id,championId,start,more={})=>({id,championId,start,end:start+300000,duration:300,win:true,queue:420,role:'JUNGLE',...more});
const run=(owner,entries)=>({challenge:mergeMatches(createChallenge({rules,roster,patch:'test',account:account(owner),now:1000}),entries)});
const snap=(mode,one=[],two=[])=>({id,host_id:a,status:'active',code:'ABCD12345678',started_at:new Date(1000).toISOString(),config:lobbyConfig({mode,rules,name:'Friends'},roster,'test'),members:[{owner_id:a,account:account(a),ready:true,run:run(a,one)},{owner_id:b,account:account(b),ready:true,run:run(b,two)}]});
test('lobby configuration freezes server-validated roster and rejects invalid games/rules',()=>{
 const p=lobbyConfig({mode:'race',rules,name:'Friends',pool:{start:103,excluded:[266]}},roster,'test');assert.deepEqual(p.roster.map(c=>c.key),[103]);assert.throws(()=>lobbyConfig({mode:'unknown',rules},roster,'test'));assert.throws(()=>lobbyConfig({mode:'coop',rules:{...rules,target:999}},roster,'test'));assert.throws(()=>lobbyConfig({mode:'coop',rules,pool:{excluded:[103,266]}},roster,'test'));
});
test('co-op combines verified games from different members, avoids wrong roles and pre-start games, and deduplicates same champion and match',()=>{
 const s=snap('coop',[game('same',266,2000),game('old',103,0),game('wrong',103,400000,{role:'TOP'})],[game('same',266,2000),game('next',103,400000)]);
 const p=cooperativeProgress(s);assert.equal(p.completed,2);assert.equal(p.attempts,2);assert.equal(p.finished,true);const v=lobbyView(s,a);assert.equal(v.players[0].contribution.games,1);assert.equal(v.players[1].contribution.games,1);assert.equal(v.team.completed,2);assert.ok(v.finished);assert.ok(!JSON.stringify(v).includes('private-'));
});
test('co-op enforces chronology and does not count a next-champion game begun before previous champion completes',()=>{
 const p=cooperativeProgress(snap('coop',[game('one',266,2000)],[game('overlap',103,200000)]));assert.equal(p.completed,1);assert.equal(p.current.key,103);
});
test('race ranks by actual completion time independent of sync order; does not finish before remaining players finish',()=>{
 let s=snap('race',[game('a1',266,10000),game('a2',103,400000)],[game('b1',266,2000),game('b2',103,350000)]);let v=lobbyView(s,a);assert.equal(v.players[0].name,'Beta');assert.equal(v.finished,true);assert.equal(v.code,null);assert.equal(v.players[1].you,true);
 s=snap('race',[game('a1',266,10000)], [game('b1',266,2000),game('b2',103,350000)]);v=lobbyView(s,a);assert.equal(v.players[0].name,'Beta');assert.equal(v.finished,false);s.members[0].forfeited_at=new Date().toISOString();assert.equal(lobbyView(s,a).finished,true);
});
test('readLobby finalizes only a verified completed lobby; internal finish is not a browser action',async()=>{
 const s=snap('coop',[game('a1',266,2000)],[game('b2',103,400000)]);let calls=0;const store={lobbySnapshot:async()=>s,lobbyAction:async(action,args,owner)=>{assert.equal(action,'finish');assert.equal(owner,a);assert.equal(args.id,id);s.status='finished';calls++;}};assert.equal((await readLobby(store,id,a)).status,'finished');assert.equal(calls,1);await assert.rejects(multiplayerRoute({path:'/api/lobbies/'+id+'/finish',method:'POST',store,owner:a}),e=>e.status===404);
});
test('authenticated worker uses verified owner, protects internal challenges, and rejects outsiders and malformed invites',async()=>{
 const s=snap('race'),calls=[];s.status='waiting';s.started_at=null;for(const m of s.members)m.run=null;
 const env={AUTH_ENABLED:'true',AUTH_ALLOW_PUBLIC:'true',OPTIMIZATION_ENABLED:'true',SUPABASE_URL:'https://test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'};
 const worker=makeWorker({fetcher:async(_url,opts)=>Response.json({id:opts.headers.Authorization==='Bearer a'?a:b,role:'authenticated',email_confirmed_at:'2026-01-01'}),storeFactory:(_e,_f,owner)=>({lobbyList:async()=>[],lobbySnapshot:async()=>owner===a?s:null,lobbyAction:async(action,args)=>{calls.push({owner,action,args});if(owner!==a)throw new HttpError(404,'Lobby not found.');return{id};},get:async()=>({id,challenge:{lobbyId:id},lobby_id:id})}),riotFactory:()=>({roster:async()=>({roster,patch:'test'})})});
 const req=(path,who='a',method='GET',body)=>worker.fetch(new Request('https://test'+path,{method,headers:{Authorization:'Bearer '+who,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env);
 assert.equal((await req('/api/lobbies/'+id,'b')).status,404);assert.equal((await req('/api/lobbies/'+id,'a')).status,200);
 assert.equal((await req('/api/lobbies/join','b','POST',{code:'nope'})).status,400);assert.equal(calls.length,0);
 assert.equal((await req('/api/lobbies','a','POST',{mode:'race',rules,name:'Test',owner_id:b})).status,201);assert.equal(calls[0].owner,a);assert.equal(calls[0].args.config.roster.length,2);
 assert.equal((await req('/api/lobbies/'+id+'/ready','a','POST',{ready:'true'})).status,400);
 assert.equal((await req('/api/challenges/'+id+'/manage','a','POST',{action:'skip'})).status,409);assert.equal((await req('/api/challenges/'+id,'a','DELETE')).status,409);
 assert.equal((await req('/api/lobbies/'+id+'/finish','a','POST',{})).status,404);
});

test('hide lobby uses verified ownership, returns canonical list and rejects unsupported methods',async()=>{
 const calls=[],env={AUTH_ENABLED:'true',AUTH_ALLOW_PUBLIC:'true',OPTIMIZATION_ENABLED:'true',SUPABASE_URL:'https://test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'};
 const worker=makeWorker({fetcher:async(_url,opts)=>Response.json({id:opts.headers.Authorization==='Bearer a'?a:b,role:'authenticated',email_confirmed_at:'2026-01-01'}),storeFactory:(_env,_fetch,owner)=>({
  hideLobby:async(lobbyId)=>{calls.push({owner,lobbyId});if(owner!==a)throw new HttpError(409,'You are still playing this lobby.');},
  lobbyList:async()=>[{id:'another-lobby',status:'active'}]
 }),riotFactory:()=>({})});
 const send=(owner,method='POST',lobbyId=id)=>worker.fetch(new Request('https://test/api/lobbies/'+lobbyId+'/hide',{method,headers:{Authorization:'Bearer '+owner,'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify({owner_id:b})}:{})}),env);
 const result=await send('a');assert.equal(result.status,200);assert.deepEqual(await result.json(),{lobbies:[{id:'another-lobby',status:'active'}]});
 assert.deepEqual(calls[0],{owner:a,lobbyId:id});
 assert.equal((await send('b')).status,409);
 assert.equal((await send('a','GET')).status,404);
 assert.equal((await send('a','POST','bad-id')).status,404);
 assert.equal(calls.length,2);
});

test('hide RPC is scoped to the signed-in user and propagates membership/state denial',async()=>{
 const {supabaseStore}=await import('../worker/store.mjs');
 let sent,ok=true;
 const store=supabaseStore({AUTH_ENABLED:'true',OPTIMIZATION_ENABLED:'true',SUPABASE_URL:'https://test.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_test'},async(url,opts)=>{sent={url,body:JSON.parse(opts.body)};return Response.json(ok?{ok:true}:{status:404,error:'Lobby not found.'})},a);
 await store.hideLobby(id);
 assert.match(sent.url,/rpc\/odyssey_hide_lobby/);assert.deepEqual(sent.body,{p_owner:a,p_id:id});
 ok=false;await assert.rejects(store.hideLobby(id),e=>e.status===404);
});
