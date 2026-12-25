import test from 'node:test';
import assert from 'node:assert/strict';
import {makeWorker} from '../worker/index.mjs';
import {HttpError} from '../worker/riot.mjs';
import {friendsRoute} from '../worker/friends.mjs';
import {supabaseStore} from '../worker/store.mjs';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',fid='33333333-3333-4333-8333-333333333333',lobby='44444444-4444-4444-8444-444444444444';
const env={AUTH_ENABLED:'true',AUTH_ALLOW_PUBLIC:'true',OPTIMIZATION_ENABLED:'true',SUPABASE_URL:'https://test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'};
test('friend endpoints use only verified caller identity, reject invalid actions and IDs, require sign-in',async()=>{
 const calls=[],worker=makeWorker({fetcher:async(_url,opts)=>Response.json({id:opts.headers.Authorization==='Bearer a'?a:b,role:'authenticated',email_confirmed_at:'2026-01-01'}),storeFactory:(_e,_f,owner)=>({
  friendList:async()=>({code:'F'.repeat(24),friends:[],invites:[]}),
  friendAction:async(action,args)=>{calls.push({owner,action,args});if(owner!==a)throw new HttpError(404,'Friendship not found.');return {ok:true};}
 }),riotFactory:()=>({})});
 const req=(path,who='a',method='GET',body)=>worker.fetch(new Request('https://test'+path,{method,headers:{...(who?{Authorization:'Bearer '+who}:{}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env);
 assert.equal((await req('/api/friends','')).status,401);
 assert.equal((await req('/api/friends')).status,200);
 assert.equal((await req('/api/friends/action','a','POST',{action:'request',code:'nope'})).status,400);
 assert.equal((await req('/api/friends/action','a','POST',{action:'unknown',id:fid})).status,400);
 assert.equal((await req('/api/friends/action','a','POST',{action:'invite',id:fid,lobbyId:'invalid'})).status,400);
 assert.equal(calls.length,0);
 assert.equal((await req('/api/friends/action','a','POST',{action:'request',code:'aa'.repeat(12),owner_id:b})).status,200);
 assert.equal(calls[0].owner,a);assert.equal(calls[0].args.code,'AA'.repeat(12));assert.equal((await req('/api/friends/action','b','POST',{action:'accept',id:fid,owner_id:a})).status,404);
 assert.equal(calls[1].owner,b);
 assert.equal((await req('/api/friends/action','a','POST',{action:'invite',id:fid,lobbyId:lobby})).status,200);assert.equal(calls[2].args.lobbyId,lobby);
});
test('database calls are scoped to server-authenticated owner and RPC errors propagate',async()=>{
 const calls=[],store=supabaseStore({...env,SUPABASE_SECRET_KEY:'sb_secret_test'},async(url,opts)=>{calls.push([url,JSON.parse(opts.body)]);return Response.json(url.includes('snapshot')?{code:'a',friends:[],invites:[]}:{error:'No friendship.',status:404})},a);
 await store.friendList();
 await assert.rejects(store.friendAction('invite',{id:fid,lobbyId:lobby}),e=>e.status===404);
 assert.equal(calls[0][1].p_owner,a);assert.equal(calls[1][1].p_owner,a);assert.equal(calls[1][1].p_lobby,lobby);
});
test('accepting lobby invitation returns canonical lobby view instead of exposing code or owner IDs',async()=>{
 const config={mode:'race',name:'Race',rules:{mode:'draft',roles:['TOP'],condition:'wins',target:1},roster:[{id:'Yuumi',key:350,name:'Yuumi'}],patch:'test'};
 const store={friendAction:async(action,args)=>{assert.equal(action,'join');assert.equal(args.id,fid);return{id:lobby}},lobbySnapshot:async(id,owner)=>{assert.equal(id,lobby);assert.equal(owner,a);return {id,host_id:b,status:'waiting',code:'ABCDEF123456',config,members:[{owner_id:b,account:{gameName:'Friend',tagLine:'EUW'},ready:false},{owner_id:a,account:{gameName:'Me',tagLine:'EUW'},ready:false}]}}};
 const result=await friendsRoute({path:'/api/friends/action',method:'POST',store,owner:a,readBody:async()=>({action:'join',id:fid})});
 assert.equal(result.data.lobby.id,lobby);assert.equal(result.data.lobby.players.length,2);assert.equal(result.data.lobby.players.find(p=>p.you).name,'Me');assert.ok(!JSON.stringify(result.data).includes(a));
});

test('friend requests accept exact Riot IDs, email and legacy codes without exposing the lookup',async()=>{
 const calls=[],snapshot={code:'A'.repeat(24),friends:[],invites:[]};
 const store={friendAction:async(action,args)=>{calls.push({action,args});return {ok:true}},friendList:async()=>snapshot};
 const send=identifier=>friendsRoute({path:'/api/friends/action',method:'POST',store,owner:a,readBody:async()=>({action:'request',identifier,owner:b})});
 assert.deepEqual((await send('  Player Name#EUW  ')).data,snapshot);
 assert.equal(calls.at(-1).args.code,'riot:Player Name#EUW');
 assert.deepEqual((await send('Person@example.test')).data,snapshot);
 assert.equal(calls.at(-1).args.code,'email:Person@example.test');
 await send('AAAA-AAAA-AAAA-AAAA-AAAA-AAAA');
 assert.equal(calls.at(-1).args.code,'A'.repeat(24));
 for(const invalid of ['Player Name','Player#','Player#TAG#Extra','not-an-email@','x'.repeat(255),'a\n#EUW'])await assert.rejects(send(invalid),e=>e.status===400);
 assert.equal(calls.length,3);
});
