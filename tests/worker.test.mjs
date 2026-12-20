import test from 'node:test';
import assert from 'node:assert/strict';
import {makeWorker} from '../worker/index.mjs';
import {syncRow} from '../worker/sync.mjs';
import {riotClient,HttpError} from '../worker/riot.mjs';
import {supabaseStore} from '../worker/store.mjs';
const token='test-only-'.repeat(4),env={API_ACCESS_TOKEN:token,ALLOWED_ORIGIN:'https://example.test'};
const headers={Authorization:'Bearer '+token,Origin:env.ALLOWED_ORIGIN,'Content-Type':'application/json'};
const player={gameName:'Test',tagLine:'EUW',region:'europe',puuid:'p'.repeat(78)};
const roster=[{id:'Ahri',key:103,name:'Ahri'},{id:'Aatrox',key:266,name:'Aatrox'}];
const rules={mode:'ranked',roles:['JUNGLE'],condition:'wins',target:1};
const base=1700000000000;
const clone=x=>structuredClone(x);
function memory(){
 let map=new Map();
 return {list:async()=>clone([...map.values()]),get:async id=>clone(map.get(id)||null),
 insert:async row=>{map.set(row.id,clone(row));return clone(row)},
 update:async(row,changes)=>{const latest=map.get(row.id);if(!latest||latest.revision!==row.revision)return null;const newRow={...latest,...clone(changes),revision:row.revision+1};map.set(row.id,newRow);return clone(newRow)},
 remove:async id=>map.delete(id),due:async now=>clone([...map.values()].filter(r=>r.active&&Date.parse(r.next_sync)<=now).sort((a,b)=>a.next_sync.localeCompare(b.next_sync))[0]||null)};
}
function fixture(){
 let time=base,ids=[],matches={},calls=0;
 const store=memory(),riot={account:async()=>player,roster:async()=>({roster,patch:'1.2.3'}),ids:async(a,s,e,o)=>{calls++;return ids.slice(o,o+20)},match:async(a,id)=>{let m=matches[id];if(m instanceof Error)throw m;return m}};
 const worker=makeWorker({storeFactory:()=>store,riotFactory:()=>riot,clock:()=>time});
 const req=(path,method='GET',data,h=headers)=>worker.fetch(new Request('https://worker.test'+path,{method,headers:h,...(data?{body:JSON.stringify(data)}:{})}),env);
 const create=async()=>{const r=await req('/api/challenges','POST',{rules,account:{name:'Test',tag:'EUW',region:'europe'},matches:{forged:true},startedAt:1,roster:[]});assert.equal(r.status,201);return r.json()};
 const tick=async()=>{let job;await worker.scheduled({},env,{waitUntil(p){job=p}});await job};
 return {store,riot,req,create,tick,setTime:t=>time=t,setMatches:(list,values)=>{ids=list;matches=values},calls:()=>calls};
}
function match(id,key,start,extra={}){return {id,start,end:start+600000,duration:600,queue:420,championId:key,championName:'test',role:'JUNGLE',win:true,remake:false,...extra}}
test('Worker fails closed, restricts CORS and rejects invalid rules',async()=>{
 const f=fixture();
 assert.equal((await f.req('/api/challenges','GET',null,{})).status,401);
 assert.equal((await f.req('/api/challenges','GET',null,{...headers,Origin:'https://evil.test'})).status,403);
 assert.equal((await f.req('/api/challenges','OPTIONS')).status,204);
 assert.equal((await f.req('/api/challenges','POST',{rules:{...rules,target:99}})).status,400);
 const c=await f.create();assert.equal(c.startedAt,base);assert.equal(c.roster[0].name,'Aatrox');assert.deepEqual(c.matches,{});assert.equal(c.account.puuid,player.puuid);
 assert.equal((await f.req('/api/challenges/'+c.id,'PATCH',{matches:{}})).status,404);
});
test('cron validates real server-side match summaries, persists progress, and deduplicates',async()=>{
 const f=fixture(),c=await f.create();
 const a=match('EUW1_1',266,base+1000),b=match('EUW1_2',103,base+700000),wrong=match('EUW1_3',266,base-1000);
 f.setMatches([b.id,a.id,a.id,wrong.id],{[a.id]:a,[b.id]:b,[wrong.id]:wrong});
 f.setTime(base+1500000);await f.tick();
 const result=await (await f.req('/api/challenges/'+c.id)).json();
 assert.equal(result.progress.index,2);assert.equal(result.progress.attempts,2);assert.equal(result.progress.ignored,1);
 assert.equal((await f.store.get(c.id)).active,false);
 await f.tick();assert.equal(f.calls(),1);
 assert.equal((await f.req('/api/challenges/'+c.id,'DELETE')).status,200);
 assert.equal((await f.req('/api/challenges/'+c.id)).status,404);
});
test('batch sync resumes after Riot rate limit and honors cooldown',async()=>{
 const f=fixture(),c=await f.create(),a=match('EUW1_1',266,base+1000),b=match('EUW1_2',103,base+700000);
 f.setMatches([a.id,b.id],{[a.id]:a,[b.id]:new HttpError(429,'Rate limited',600)});
 f.setTime(base+1500000);await f.tick();
 let row=await f.store.get(c.id);assert.equal(row.challenge.matches[a.id].id,a.id);assert.deepEqual(row.scan.ids,[b.id]);assert.equal(row.sync_error,'Rate limited');
 await f.req('/api/challenges/'+c.id+'/sync','POST');assert.equal(f.calls(),1);
 f.setMatches([a.id,b.id],{[a.id]:a,[b.id]:b});f.setTime(base+2100001);await f.tick();
 row=await f.store.get(c.id);assert.equal(row.active,false);assert.equal(row.scan,null);assert.equal(row.sync_error,null);
});
test('concurrent sync requests claim one lease and avoid double processing',async()=>{
 const f=fixture(),c=await f.create(),row=await f.store.get(c.id);
 await Promise.all([syncRow(f.store,f.riot,row,base),syncRow(f.store,f.riot,row,base)]);
 assert.equal(f.calls(),1);
});
test('multiple pages and batches can resume without skipping IDs',async()=>{
 const f=fixture(),c=await f.create(),values={};const ids=Array.from({length:25},(_,i)=>'EUW1_'+(i+1));
 ids.forEach((id,i)=>values[id]=match(id,266,base+1000+i*700000,{win:false}));
 f.setMatches(ids,values);
 for(let i=0;i<4;i++){f.setTime(base+20000000+i*300000);await f.tick();}
 const row=await f.store.get(c.id);assert.equal(Object.keys(row.challenge.matches).length,25);assert.equal(row.scan,null);assert.ok(row.cursor>0);
});
test('Riot client keeps credentials in header, encodes ID and routes SEA account lookup via Asia',async()=>{
 let seen;const riot=riotClient({RIOT_API_KEY:'fake-test-key'},async(url,opts)=>{seen={url,opts};return Response.json(player)});
 await riot.account({name:'Test User',tag:'EUW',region:'sea'});
 assert.match(seen.url,/^https:\/\/asia\.api\.riotgames\.com\/riot\/account\/v1\/accounts\/by-riot-id\/Test%20User\/EUW$/);
 assert.equal(seen.opts.headers['X-Riot-Token'],'fake-test-key');assert.equal(seen.opts.redirect,'manual');
 await assert.rejects(riot.account({name:'A',tag:'B',region:'bad'}),/valid Riot ID/);
});
test('Supabase update is revision-scoped and secret is only in server header',async()=>{
 let seen;const store=supabaseStore({SUPABASE_URL:'https://sample.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_test'},async(url,opts)=>{seen={url,opts};return Response.json([])});
 assert.equal(await store.update({id:'abc',revision:4},{active:false}),null);
 const url=new URL(seen.url);assert.equal(url.searchParams.get('id'),'eq.abc');assert.equal(url.searchParams.get('revision'),'eq.4');assert.equal(seen.opts.headers.apikey,'sb_secret_test');assert.equal(JSON.parse(seen.opts.body).revision,5);
});
test('default fetch preserves runtime global receiver for Riot and Supabase',async()=>{
 const realFetch=globalThis.fetch;
 const envWithSecrets={...env,RIOT_API_KEY:'fake-test-key',SUPABASE_URL:'https://test.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_test'};
 try{
   globalThis.fetch=async function(url){
     assert.equal(this,globalThis,'Worker fetch must retain its global receiver');
     if(url.startsWith('https://europe.api.riotgames.com/'))return Response.json(player);
     if(url.startsWith('https://test.supabase.co/'))return Response.json([]);
     throw Error('Unexpected request');
   };
   const worker=makeWorker();
   const account=await worker.fetch(new Request('https://worker.test/api/account?region=europe&name=Test&tag=EUW',{headers}),envWithSecrets);
   assert.equal(account.status,200);assert.equal((await account.json()).puuid,player.puuid);
   const list=await worker.fetch(new Request('https://worker.test/api/challenges',{headers}),envWithSecrets);
   assert.equal(list.status,200);assert.deepEqual(await list.json(),{challenges:[]});
 }finally{globalThis.fetch=realFetch;}
});
test('outbound clients reject redirect responses without following them',async()=>{
 const riot=riotClient({RIOT_API_KEY:'fake-test-key'},async(url,opts)=>{assert.equal(opts.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://example.test'}})});
 await assert.rejects(riot.account({name:'Test',tag:'EUW',region:'europe'}),/temporarily unavailable/);
 const store=supabaseStore({SUPABASE_URL:'https://test.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_test'},async(url,opts)=>{assert.equal(opts.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://example.test'}})});
 await assert.rejects(store.list(),/database unavailable/);
});

test('CORS allows each exact configured frontend during domain migration',async()=>{
 const worker=makeWorker();const config={ALLOWED_ORIGIN:'https://earthsdirtiest.github.io, https://riftodyssea.com, https://www.riftodyssea.com'};
 for(const origin of config.ALLOWED_ORIGIN.split(',').map(v=>v.trim())){
  const r=await worker.fetch(new Request('https://worker.test/api/config',{method:'OPTIONS',headers:{Origin:origin}}),config);assert.equal(r.status,204);assert.equal(r.headers.get('Access-Control-Allow-Origin'),origin);
 }
 for(const origin of ['https://riftodyssea.com.evil.test','http://riftodyssea.com','null']){
  const r=await worker.fetch(new Request('https://worker.test/api/config',{method:'OPTIONS',headers:{Origin:origin}}),config);assert.equal(r.status,403);assert.equal(r.headers.get('Access-Control-Allow-Origin'),null);
 }
});
