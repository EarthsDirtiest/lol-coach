import test from 'node:test';
import assert from 'node:assert/strict';
import {createChallenge,mergeMatches,evaluate,changeChallenge,restartChallenge,normalizePool,validatePreferences} from '../engine.js';
import {makeWorker} from '../worker/index.mjs';
import {syncRow} from '../worker/sync.mjs';
const roster=[{key:266,id:'Aatrox',name:'Aatrox'},{key:103,id:'Ahri',name:'Ahri'},{key:84,id:'Akali',name:'Akali'}];
const account={gameName:'Test',tagLine:'EUW',region:'europe',puuid:'p'.repeat(78)},rules={mode:'ranked',roles:['JUNGLE'],condition:'wins',target:1};
const base=()=>createChallenge({rules,roster,patch:'test',account,now:1000});
const game=(id,key,start,extra={})=>({id,championId:key,start,end:start+300000,duration:300,win:true,queue:420,role:'JUNGLE',remake:false,...extra});
test('optional exclusions and starting champion rotate without losing other champions',()=>{
 const p=normalizePool({excluded:[103],start:84},roster);assert.deepEqual(p.roster.map(c=>c.key),[84,266]);
 assert.deepEqual(normalizePool({},roster).roster.map(c=>c.key),[266,103,84]);
 assert.throws(()=>normalizePool({excluded:[266,103,84]},roster));assert.throws(()=>normalizePool({excluded:[103],start:103},roster));
 assert.throws(()=>normalizePool({excluded:[5]},roster));
});
test('skip remains separate from completion and is time bounded for subsequent champions',()=>{
 let c=changeChallenge(base(),{action:'skip',reason:'unowned',key:266},500000);
 assert.equal(evaluate(c).completed,0);assert.equal(evaluate(c).skipped,1);assert.equal(evaluate(c).current.key,103);
 c=mergeMatches(c,[game('before',103,200000),game('after',103,501000),game('last',84,900000)]);
 const p=evaluate(c);assert.equal(p.completed,2);assert.equal(p.skipped,1);assert.equal(p.remaining,0);assert.equal(p.finished,true);assert.equal(p.ignored,1);assert.equal(p.duration,600);
 assert.throws(()=>changeChallenge(c,{action:'skip',key:84,reason:'unowned'},1500000));
});
test('out-of-order real wins still count when they predate a skip',()=>{
 let c=changeChallenge(base(),{action:'skip',reason:'unowned',key:266},500000);
 c=mergeMatches(c,[game('late',266,2000)]);const p=evaluate(c);assert.equal(p.completed,1);assert.equal(p.skipped,0);assert.equal(p.current.key,103);
});
test('pause and archive prevent in-window or overlapping games from counting; resume retains history',()=>{
 let c=mergeMatches(base(),[game('a',266,2000)]);c=changeChallenge(c,{action:'pause'},500000);c=changeChallenge(c,{action:'resume'},1000000);c=changeChallenge(c,{action:'archive'},1450000);c=changeChallenge(c,{action:'resume'},2000000);
 c=mergeMatches(c,[game('overlap',103,400000),game('paused',103,600000),game('resumed',103,1100000),game('archive',84,1500000),game('restored',84,2100000)]);
 const p=evaluate(c);assert.equal(p.completed,3);assert.equal(p.ignored,3);assert.equal(p.activity.filter(m=>m.reason.includes('paused')).length,3);assert.equal(p.duration,900);
});
test('restart preserves rules, ordered champion pool and account without copying matches or pause events',()=>{
 let c=createChallenge({rules,roster,account,patch:'test',pool:{start:103,excluded:[266]},now:1000});c=changeChallenge(c,{action:'skip',key:103,reason:'unowned'},2000);c=changeChallenge(c,{action:'rename',name:'My challenge'},3000);
 const r=restartChallenge(c,4000);assert.notEqual(r.id,c.id);assert.equal(r.name,'My challenge');assert.deepEqual(r.roster,c.roster);assert.deepEqual(r.rules,c.rules);assert.equal(evaluate(r).index,0);assert.equal(evaluate(c).index,1);
});
test('preferences reject invalid roles, ownership and preset rules; preserve manual tags and settings',()=>{
 const p=validatePreferences({mode:'draft',role:'TOP',champions:{266:{ownership:'owned',disabled:true,roles:['TOP','TOP']}},presets:[{name:'Draft',rules,pool:{respectDisabled:true}}]});
 assert.deepEqual(p.champions[266],{ownership:'owned',disabled:true,roles:['TOP']});assert.equal(p.presets[0].pool.respectDisabled,true);
 assert.equal(validatePreferences({role:'NONE'}).role,'NONE');assert.equal(validatePreferences({role:'ALL'}).role,'ALL');assert.throws(()=>validatePreferences({role:'bad'}));assert.throws(()=>validatePreferences({champions:{266:{ownership:'bad',disabled:false,roles:[]}}}));assert.throws(()=>validatePreferences({presets:[{name:'x',rules:{...rules,target:99}}]}));
});
test('paused challenges do not make automated/manual Riot requests',async()=>{
 const c=changeChallenge(base(),{action:'pause'},5000),row={challenge:c,active:false,id:c.id};const result=await syncRow({}, {}, row,6000,{manual:true});assert.equal(result,row);
});
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const env={AUTH_ENABLED:'true',AUTH_ALLOW_PUBLIC:'true',AUTH_ADMIN_USER_IDS:a,SUPABASE_URL:'https://test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'};
function fixture(){const rows=new Map(),settings=new Map(),reports=[],profiles=new Map(),now=Date.now();const scope=owner=>({
 profile:async()=>profiles.get(owner)||null,saveProfile:async account=>{if([...profiles].some(([id,p])=>id!==owner&&p.account.puuid===account.puuid)){const {HttpError}=await import('../worker/riot.mjs');throw new HttpError(409,'Already linked');}const p={account,linked_at:new Date(now-120000).toISOString()};profiles.set(owner,p);return p;},
 preferences:async()=>settings.get(owner),savePreferences:async p=>settings.set(owner,p),recentReports:async()=>reports.filter(r=>r.owner===owner).length,reportBug:async message=>{reports.push({owner,message});return 'report';},bugReports:async()=>reports,
 list:async()=>[...rows.values()].filter(r=>r.owner===owner),get:async id=>rows.get(id)?.owner===owner?structuredClone(rows.get(id)):null,
 insert:async r=>{const row={...r,owner};rows.set(r.id,row);return row;},update:async(old,changes)=>{const r=rows.get(old.id);if(r?.owner!==owner||r.revision!==old.revision)return null;const n={...r,...changes,revision:r.revision+1};rows.set(r.id,n);return n;}
 });const worker=makeWorker({storeFactory:(_e,_f,owner)=>scope(owner),riotFactory:()=>({account:async input=>input.name==='Other'?{...account,puuid:'q'.repeat(78)}:account,roster:async()=>({roster,patch:'test'})}),clock:()=>now,fetcher:async(_url,opts)=>Response.json({id:opts.headers.Authorization==='Bearer a'?a:b,role:'authenticated',email:'test@example.com',email_confirmed_at:'2025-01-01'})});
 const req=(path,who='a',method='GET',body)=>worker.fetch(new Request('https://worker.test'+path,{method,headers:{Authorization:'Bearer '+who,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env);return{req,rows,settings,reports,profiles};}
test('management and preferences endpoints scope writes to the verified user; restart is non-destructive',async()=>{
 const{req,rows}=fixture();assert.equal((await req('/api/profile','a','POST',{name:'Test'})).status,200);assert.equal((await req('/api/profile','a','POST',{name:'Other'})).status,409);assert.equal((await req('/api/profile','b','POST',{name:'Test'})).status,409);
 assert.equal((await(await req('/api/preferences','a')).json()).setupRequired,true);assert.equal((await req('/api/preferences','a','POST',{mode:'draft',role:'TOP'})).status,200);assert.equal((await(await req('/api/preferences','a')).json()).setupRequired,false);assert.equal((await(await req('/api/preferences','b')).json()).preferences.mode,'ranked');
 const created=await req('/api/challenges','a','POST',{rules,name:'Test run',pool:{start:103,excluded:[84]}});assert.equal(created.status,201);const c=await created.json();assert.equal(c.progress.current.key,103);
 const path='/api/challenges/'+c.id+'/manage';assert.equal((await req(path,'b','POST',{action:'archive'})).status,404);assert.equal((await req(path,'a','POST',{action:'skip',key:266,reason:'unowned'})).status,400);
 const skip=await(await req(path,'a','POST',{action:'skip',key:103,reason:'unowned'})).json();assert.equal(skip.progress.skipped,1);assert.equal(skip.progress.completed,0);
 const paused=await(await req(path,'a','POST',{action:'pause'})).json();assert.equal(paused.status,'paused');assert.equal(rows.get(c.id).active,false);
 const resumed=await(await req(path,'a','POST',{action:'resume'})).json();assert.equal(resumed.status,'active');assert.equal(rows.get(c.id).active,true);
 const restart=await req(path,'a','POST',{action:'restart'});assert.equal(restart.status,201);const next=await restart.json();assert.equal(next.progress.skipped,0);assert.equal(next.progress.current.key,103);assert.equal(rows.size,2);
});
test('authenticated preference API saves and returns None and All without changing other accounts',async()=>{
 const {req}=fixture();
 for(const role of ['NONE','ALL']){
  assert.equal((await req('/api/preferences','a','POST',{role,mode:'draft'})).status,200);
  const loaded=await(await req('/api/preferences','a')).json();assert.equal(loaded.preferences.role,role);assert.equal(loaded.setupRequired,false);
  assert.equal((await(await req('/api/preferences','b')).json()).setupRequired,true);
 }
});
test('bug reports validate message and only administrators can read them',async()=>{
 const{req}=fixture();assert.equal((await req('/api/bug-reports','b','POST',{message:'x'})).status,400);assert.equal((await req('/api/bug-reports','b','POST',{message:'Test bug report'})).status,201);assert.equal((await req('/api/admin/bug-reports','b')).status,403);assert.equal((await(await req('/api/admin/bug-reports','a')).json()).reports.length,1);
});
