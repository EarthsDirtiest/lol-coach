import test from 'node:test';
import assert from 'node:assert/strict';
import {makeWorker} from '../worker/index.mjs';
import {supabaseStore} from '../worker/store.mjs';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const outsider='44444444-4444-4444-8444-444444444444';
const id='33333333-3333-4333-8333-333333333333';
const env={AUTH_ENABLED:'true',AUTH_ADMIN_USER_IDS:a,AUTH_ALLOWED_EMAILS:'a@example.test,b@example.test',SUPABASE_URL:'https://test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',SUPABASE_SECRET_KEY:'sb_secret_test',API_ACCESS_TOKEN:'legacy-token-'.repeat(4)};
const account={gameName:'Tester',tagLine:'EUW',region:'europe',puuid:'p'.repeat(78)};
const rules={mode:'ranked',roles:['JUNGLE'],condition:'wins',target:1};
const roster=[{id:'Aatrox',key:266,name:'Aatrox'}];
function fixture(){
  const rows=new Map(),profiles=new Map(),archived=new Map(),approvals=new Map(),calls=[];
  const fetcher=async(url,opt)=>{
    const u=new URL(url);assert.equal(u.origin,env.SUPABASE_URL);
    if(u.pathname==='/auth/v1/user'){
      assert.equal(opt.headers.apikey,env.SUPABASE_PUBLISHABLE_KEY);
      const token=opt.headers.Authorization;
      if(token==='Bearer token-a')return Response.json({id:a,role:'authenticated',email:'a@example.test',email_confirmed_at:'2025-01-01'});
      if(token==='Bearer token-b')return Response.json({id:b,role:'authenticated',email:'b@example.test',email_confirmed_at:'2025-01-01'});
      if(token==='Bearer token-outsider')return Response.json({id:outsider,role:'authenticated',email:'outside@example.test',email_confirmed_at:'2025-01-01'});
      if(token==='Bearer token-unconfirmed')return Response.json({id:a,role:'authenticated',email:'a@example.test'});
      return Response.json({}, {status:401});
    }
    assert.equal(opt.headers.apikey,env.SUPABASE_SECRET_KEY);
    assert.ok(u.pathname.startsWith('/rest/v1/odyssey_')||u.pathname.startsWith('/rest/v1/rpc/odyssey_'));
    calls.push({path:u.pathname,method:opt.method,query:Object.fromEntries(u.searchParams),body:opt.body&&JSON.parse(opt.body)});
    if(u.pathname.includes('/rpc/')){
      const {p_owner:owner,p_account:next,p_confirm_reset:confirm}=JSON.parse(opt.body);const state=()=>({account:profiles.get(owner)?.account||null,archivedAccount:archived.get(owner)||null});
      if(u.pathname.endsWith('odyssey_riot_link_state'))return Response.json(state());
      if(u.pathname.endsWith('odyssey_unlink_riot')){if(profiles.has(owner)){archived.set(owner,profiles.get(owner).account);profiles.delete(owner);for(const r of rows.values())if(r.owner_id===owner){r.unlinked_active=r.active;r.active=false;r.revision++;}}return Response.json(state());}
      if(u.pathname.endsWith('odyssey_link_riot')){const old=archived.get(owner),switched=old&&old.puuid!==next.puuid;
        if(switched&&!confirm)return Response.json({error:'Confirm reset',status:409});
        if([...profiles].some(([id,p])=>id!==owner&&p.account.puuid===next.puuid))return Response.json({error:'Already linked',status:409});
        profiles.set(owner,{owner_id:owner,account:next});for(const [id,r] of rows)if(r.owner_id===owner){if(switched)rows.delete(id);else if(old){r.active=r.unlinked_active;delete r.unlinked_active;r.revision++;}}archived.delete(owner);return Response.json({...state(),outcome:switched?'reset':old?'restored':'linked'});}
    }
    if(u.pathname.endsWith('odyssey_registrations'))return Response.json([{owner_id:outsider,email:'outside@example.test',email_confirmed_at:'2025-01-01',approved:false}].filter(x=>!approvals.has(x.owner_id)&&(!u.searchParams.get('owner_id')||u.searchParams.get('owner_id')==='eq.'+x.owner_id)));
    const db=u.pathname.endsWith('approvals')?approvals:u.pathname.endsWith('profiles')?profiles:rows;
    const owner=u.searchParams.get('owner_id')?.slice(3);
    const rowId=u.searchParams.get('id')?.slice(3);
    const filters=x=>(!owner||x.owner_id===owner)&&(!rowId||x.id===rowId)&&(!u.searchParams.has('unlinked_active')||x.unlinked_active==null);
    if(opt.method==='GET')return Response.json([...db.values()].filter(filters));
    if(opt.method==='POST'){const row=JSON.parse(opt.body);db.set(row.id||row.owner_id,row);return Response.json([row]);}
    if(opt.method==='DELETE'){const deleted=[...db.values()].filter(filters);deleted.forEach(row=>db.delete(row.id));return Response.json(deleted);}
    throw Error('Unexpected mocked request');
  };
  const riot={account:async input=>input.name==='Other'?{...account,gameName:'Other',puuid:'q'.repeat(78)}:account,roster:async()=>({roster,patch:'test'})};
  const worker=makeWorker({fetcher,riotFactory:()=>riot});
  const request=(path,token,method='GET',body)=>worker.fetch(new Request('https://worker.test'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env);
  return {request,rows,profiles,calls,approvals,archived};
}
test('public auth configuration exposes only the publishable key and not backend credentials',async()=>{
  const {request}=fixture();const r=await request('/api/config');assert.equal(r.status,200);assert.deepEqual(await r.json(),{enabled:true,url:env.SUPABASE_URL,key:env.SUPABASE_PUBLISHABLE_KEY});
  const worker=makeWorker();const bad=await worker.fetch(new Request('https://worker.test/api/config'),{...env,SUPABASE_PUBLISHABLE_KEY:env.SUPABASE_SECRET_KEY});
  assert.equal(bad.status,503);assert.ok(!(await bad.text()).includes(env.SUPABASE_SECRET_KEY));
});
test('auth mode rejects legacy access token, invalid JWT, unconfirmed email and uninvited user',async()=>{
  const {request,calls}=fixture();
  for(const token of [null,env.API_ACCESS_TOKEN,'token-invalid','token-unconfirmed'])assert.equal((await request('/api/challenges',token)).status,401);
  assert.equal((await request('/api/challenges','token-outsider')).status,403);assert.ok(calls.every(c=>c.path.endsWith('odyssey_account_approvals')));
});
test('user challenge creation uses the saved profile and scopes list/get/delete/sync by authenticated owner',async()=>{
  const {request,rows,profiles,calls}=fixture();
  assert.equal((await request('/api/challenges','token-a','POST',{rules})).status,400);
  assert.equal((await request('/api/profile','token-a','POST',{name:'Tester',tag:'EUW',region:'europe',owner_id:b})).status,200);
  assert.equal(profiles.get(a).account.puuid,account.puuid);assert.equal(profiles.has(b),false);
  assert.deepEqual(await (await request('/api/profile','token-b')).json(),{account:null,archivedAccount:null});
  const created=await request('/api/challenges','token-a','POST',{rules,account:{puuid:'fake'},owner_id:b});
  assert.equal(created.status,201);const c=await created.json();assert.equal(c.account.puuid,account.puuid);assert.equal(rows.get(c.id).owner_id,a);
  assert.equal((await (await request('/api/challenges','token-a')).json()).challenges.length,1);
  assert.equal((await (await request('/api/challenges','token-b')).json()).challenges.length,0);
  for(const [suffix,method] of [['','GET'],['','DELETE'],['/sync','POST']])assert.equal((await request('/api/challenges/'+c.id+suffix,'token-b',method)).status,404);
  assert.ok(rows.has(c.id));assert.equal((await request('/api/challenges/'+c.id,'token-a','DELETE')).status,200);
  assert.ok(calls.every(x=>x.path.includes('odyssey_user_challenges')||x.path.includes('odyssey_profiles')||x.path.includes('/rpc/odyssey_')));
});
test('authenticated updates are both owner and revision scoped; cron uses the user table',async()=>{
  const calls=[];const f=async(url,opts)=>{calls.push({url:new URL(url),opts});return Response.json([])};
  await supabaseStore(env,f,a).update({id,revision:0},{active:false});
  assert.equal(calls[0].url.searchParams.get('owner_id'),'eq.'+a);assert.equal(calls[0].url.searchParams.get('revision'),'eq.0');
  await supabaseStore(env,f).due(Date.now());assert.match(calls[1].url.pathname,/odyssey_user_challenges$/);assert.equal(calls[1].url.searchParams.has('owner_id'),false);
  await supabaseStore({...env,AUTH_ENABLED:'false'},f).list();assert.match(calls[2].url.pathname,/odyssey_challenges$/);
});


test('new registrations stay pending until an administrator approves their verified account UUID',async()=>{
  const {request,approvals,calls}=fixture();
  const status=await request('/api/profile','token-outsider');
  assert.deepEqual(await status.json(),{account:null,access:'pending'});
  assert.equal((await request('/api/profile','token-outsider','POST',{name:'Tester',tag:'EUW'})).status,403);
  assert.equal((await request('/api/admin/approvals','token-b')).status,403);
  assert.equal((await request('/api/admin/approvals','token-b','POST',{id:outsider})).status,403);
  assert.equal((await request('/api/admin/approvals','token-outsider','POST',{id:outsider})).status,403);
  assert.equal(approvals.size,0);
  assert.equal((await (await request('/api/admin/approvals','token-a')).json()).pending[0].owner_id,outsider);
  assert.equal((await request('/api/admin/approvals','token-a','POST',{id})).status,400);
  assert.equal((await request('/api/admin/approvals','token-a','POST',{id:outsider})).status,200);
  assert.equal(approvals.has(outsider),true);
  assert.equal((await request('/api/profile','token-outsider','POST',{name:'Tester',tag:'EUW',region:'europe'})).status,200);
  assert.equal((await request('/api/challenges','token-outsider')).status,200);
});

test('unlink hides challenges, same PUUID restores, and a confirmed different link irreversibly resets only that owner',async()=>{
 const {request,rows,archived}=fixture();const p='/api/profile',c='/api/challenges';
 assert.equal((await request(p,'token-a','POST',{name:'Tester'})).status,200);
 const created=await(await request(c,'token-a','POST',{rules})).json();
 assert.equal((await request(p,'token-a','DELETE',{})).status,400);
 assert.equal((await request(p,'token-a','DELETE',{confirm:true})).status,200);
 assert.equal(rows.get(created.id).active,false);assert.equal(archived.get(a).puuid,account.puuid);
 assert.equal((await(await request(c,'token-a')).json()).challenges.length,0);
 assert.equal((await request(c+'/'+created.id,'token-a','GET')).status,404);
 assert.equal((await request(p,'token-a','POST',{name:'Other'})).status,409);
 assert.equal(rows.has(created.id),true);
 assert.equal((await(await request(p,'token-a','POST',{name:'Renamed Tester'})).json()).outcome,'restored');
 assert.equal(rows.get(created.id).active,true);assert.equal((await(await request(c,'token-a')).json()).challenges.length,1);
 await request(p,'token-a','DELETE',{confirm:true});
 assert.equal((await(await request(p,'token-a','POST',{name:'Other',confirmReset:true})).json()).outcome,'reset');
 assert.equal(rows.has(created.id),false);await request(p,'token-a','DELETE',{confirm:true});
 await request(p,'token-a','POST',{name:'Tester',confirmReset:true});assert.equal((await(await request(c,'token-a')).json()).challenges.length,0);
});
