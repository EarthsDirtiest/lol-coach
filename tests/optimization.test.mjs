import test from 'node:test';
import assert from 'node:assert/strict';
import {riotClient,HttpError} from '../worker/riot.mjs';
import {syncRow,publicChallenge} from '../worker/sync.mjs';
import {compactProgress,delayForIdle} from '../worker/optimization.mjs';
import {supabaseStore} from '../worker/store.mjs';
import {makeWorker} from '../worker/index.mjs';
import {createChallenge,mergeMatches} from '../engine.js';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',id='33333333-3333-4333-8333-333333333333';
const now=1700000000000,account={gameName:'Test',tagLine:'EUW',region:'europe',puuid:'p'.repeat(78)},other={...account,puuid:'q'.repeat(78)};
const matchId='EUW1_123',rules={mode:'ranked',roles:['JUNGLE'],condition:'wins',target:1};
const roster=[{id:'Aatrox',key:266,name:'Aatrox'},{id:'Ahri',key:103,name:'Ahri'}];
const makeChallenge=()=>createChallenge({rules,roster,patch:'test',account,now,id});
const raw={metadata:{matchId},info:{gameStartTimestamp:now+1000,gameEndTimestamp:now+601000,gameDuration:600,queueId:420,participants:[{puuid:account.puuid,championId:266,teamPosition:'JUNGLE',win:true},{puuid:other.puuid,championId:103,teamPosition:'TOP',win:false}]}};
const match={id:matchId,start:now+1000,end:now+601000,duration:600,queue:420,championId:266,role:'JUNGLE',win:true,remake:false};
test('shared budget denies outbound calls before contacting Riot and records upstream cooldown',async()=>{
 let requests=0,blocked;
 const deny={permit:async()=>({allowed:false,retry:17})};
 const riot=riotClient({RIOT_API_KEY:'fake'},async()=>{requests++;return Response.json({})},deny);
 await assert.rejects(riot.ids(account,1,2,0),e=>e.status===429&&e.retry===17);
 assert.equal(requests,0);
 const control={permit:async()=>({allowed:true}),block:async(region,seconds)=>blocked=[region,seconds]};
 const limited=riotClient({RIOT_API_KEY:'fake'},async()=>{requests++;return new Response(null,{status:429,headers:{'Retry-After':'35'}})},control);
 await assert.rejects(limited.ids(account,1,2,0),e=>e.status===429&&e.retry===35);
 assert.deepEqual(blocked,['europe',35]);assert.equal(requests,1);
});
test('cache serves two different players from a single Riot match download',async()=>{
 let payload=null,downloads=0,permits=0;
 const control={claimMatch:async()=>payload?{status:'hit',participants:payload}:{status:'claimed'},permit:async()=>{permits++;return {allowed:true}},finishMatch:async(r,i,t,p)=>{payload=p;return true},releaseMatch:async()=>{}};
 const riot=riotClient({RIOT_API_KEY:'fake'},async()=>{downloads++;return Response.json(raw)},control);
 const first=await riot.match(account,matchId),second=await riot.match(other,matchId);
 assert.equal(first.championId,266);assert.equal(second.championId,103);assert.equal(downloads,1);assert.equal(permits,1);
 assert.equal(payload[account.puuid].puuid,undefined); // only normalized participant stats retained
});
test('busy cache avoids concurrent download; failure releases claim',async()=>{
 const busy=riotClient({RIOT_API_KEY:'fake'},async()=>{throw Error('must not fetch')},{claimMatch:async()=>({status:'busy'})});
 await assert.rejects(busy.match(account,matchId),e=>e.retry===30);
 let released=0;const bad=riotClient({RIOT_API_KEY:'fake'},async()=>Response.json({}, {status:500}),{claimMatch:async()=>({status:'claimed'}),permit:async()=>({allowed:true}),releaseMatch:async()=>released++});
 await assert.rejects(bad.match(account,matchId));assert.equal(released,1);
});
function mockSync(){
 let row={id,challenge:makeChallenge(),revision:0,active:true,next_sync:new Date(now).toISOString(),scan:null,cursor:0,idle_checks:0,last_attempt:null};
 const store={optimization:true,get:async()=>structuredClone(row),async update(old,changes){if(old.revision!==row.revision)return null;row={...row,...structuredClone(changes),revision:row.revision+1};return structuredClone(row)}};
 return {store,get:()=>structuredClone(row)};
}
test('idle challenges progressively back off, manual sync respects lease and cooldown, activity resets backoff',async()=>{
 const f=mockSync();let calls=0,nextIds=[];
 const riot={ids:async()=>{calls++;return nextIds},match:async()=>match};
 await syncRow(f.store,riot,f.get(),now,{opt:true});
 assert.equal(f.get().idle_checks,1);assert.equal(Date.parse(f.get().next_sync),now+300000);
 await syncRow(f.store,riot,f.get(),now+60000,{opt:true,manual:true});assert.equal(calls,1);
 await syncRow(f.store,riot,f.get(),now+180000,{opt:true,manual:true});assert.equal(calls,2);assert.equal(f.get().idle_checks,2);assert.equal(Date.parse(f.get().next_sync),now+180000+600000);
 nextIds=[matchId];await syncRow(f.store,riot,f.get(),now+800000,{opt:true});assert.equal(f.get().idle_checks,0);assert.equal(f.get().challenge.matches[matchId].id,matchId);assert.equal(delayForIdle(20),3600000);
});
test('optimized progress keeps counts but omits full matches and list-card roster',()=>{
 const c=mergeMatches(makeChallenge(),[match]),p=compactProgress(c);
 const row={id,challenge:c,progress:p,next_sync:new Date(now).toISOString()};
 assert.equal(p.index,1);assert.equal(p.slots[0].matches,undefined);
 const detail=publicChallenge(row,true);assert.equal(detail.matches,undefined);assert.equal(detail.progress.slots.length,2);
 const card=publicChallenge(row,true,true);assert.equal(card.roster,undefined);assert.equal(card.rosterCount,2);assert.equal(card.progress.activity,undefined);assert.equal(card.progress.index,1);
});
const env={AUTH_ENABLED:'true',OPTIMIZATION_ENABLED:'true',AUTH_ALLOWED_EMAILS:'a@example.test,b@example.test',AUTH_ADMIN_USER_IDS:a,SUPABASE_URL:'https://test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',SUPABASE_SECRET_KEY:'sb_secret_test'};
test('optimized commit sends owner, revision and only new normalized matches',async()=>{
 const requests=[],store=supabaseStore(env,async(url,opt)=>{requests.push({url,opt});return Response.json(null)},a);
 const old={id,revision:7,challenge:mergeMatches(makeChallenge(),[match])};
 const newer={...match,id:'EUW1_124',start:now+700000,end:now+1300000};
 await store.update(old,{challenge:mergeMatches(old.challenge,[newer]),active:true,next_sync:new Date(now).toISOString(),cursor:2,scan:null,sync_error:null});
 const body=JSON.parse(requests[0].opt.body);assert.match(requests[0].url,/rpc\/odyssey_commit_challenge/);assert.equal(body.p_owner,a);assert.equal(body.p_revision,7);assert.deepEqual(Object.keys(body.p_new_matches),[newer.id]);assert.equal(body.p_changes.challenge.matches,undefined);
 await store.list(id);const list=JSON.parse(requests[1].opt.body);assert.equal(list.p_owner,a);assert.equal(list.p_detail,id);
});
test('admin metrics require verified administrator identity, not merely an authenticated user',async()=>{
 let reads=0;
 const worker=makeWorker({fetcher:async(url,opt)=>{const uid=opt.headers.Authorization==='Bearer a'?a:b;return Response.json({id:uid,role:'authenticated',email:uid===a?'a@example.test':'b@example.test',email_confirmed_at:'2025-01-01'})},storeFactory:()=>({adminStats:async()=>{reads++;return {users:2}},profile:async()=>null,profileState:async()=>({account:null,archivedAccount:null})})});
 const req=(path,token)=>worker.fetch(new Request('https://worker.test'+path,{headers:{Authorization:'Bearer '+token}}),env);
 assert.equal((await req('/api/admin','b')).status,403);assert.equal(reads,0);
 assert.equal((await req('/api/admin','a')).status,200);assert.equal(reads,1);
 assert.equal((await (await req('/api/profile','b')).json()).admin,false);
 assert.equal((await (await req('/api/profile','a')).json()).admin,true);
});
