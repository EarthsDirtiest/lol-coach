import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import * as engine from '../engine.js';
for(const site of [{hostname:'earthsdirtiest.github.io',pathname:'/lol-coach/'},{hostname:'riftodyssea.com',pathname:'/'},{hostname:'www.riftodyssea.com',pathname:'/'}])test('hosted sign-in uses discovered config at '+site.hostname,async()=>{
  const source=(await readFile(new URL('../app.js',import.meta.url),'utf8'))
    .replace(/^import .*?from '\.\/engine\.js(?:\?[^']*)?';\s*/,'')
    .replace("await import('./vendor/supabase-2.120.1.js')","mockSDK");
  const values=new Map(),sessionValues=new Map();
  const storage=map=>({getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)});
  const elements=new Map(),root={innerHTML:'',querySelectorAll:()=>[]};
  const document={hidden:false,querySelector(selector){if(selector==='#app')return root;if(!elements.has(selector))elements.set(selector,{setAttribute(){},close(){this.open=false},showModal(){this.open=true}});return elements.get(selector)},addEventListener(){}};
  const session={access_token:'user-session-token',user:{id:'user-a',email:'a@example.test'}};
  let current=null,listener,signupArgs,recoveryArgs,pending=true;
  const auth={onAuthStateChange(fn){listener=fn},async getSession(){return {data:{session:current}}},async signInWithPassword(args){assert.equal(args.email,'a@example.test');current=session;listener('SIGNED_IN',current);return {data:{session:current}}},async signOut(){current=null;listener('SIGNED_OUT',null);return {}},async signUp(args){signupArgs=args;return {data:{session:null}}},async resetPasswordForEmail(...args){recoveryArgs=args;return {}}};
  const calls=[];
  const fetch=async(url,opt={})=>{
    calls.push({url,opt});
    if(String(url).endsWith('/api/config'))return Response.json({enabled:true,url:'https://test.supabase.co',key:'sb_publishable_test'});
    if(String(url).endsWith('/api/profile')&&pending)return Response.json({account:null,access:'pending'});
    if(String(url).endsWith('/api/profile'))return Response.json({account:{gameName:'Tester',tagLine:'EUW'},optimized:true,admin:true});
    if(String(url).endsWith('/api/challenges'))return Response.json({challenges:[]});
    if(String(url).endsWith('/api/admin/approvals'))return Response.json({public:false,pending:[{owner_id:'test-id',email:'new@example.test',created_at:'2025-01-01',email_confirmed_at:'2025-01-01'}]});
    if(String(url).endsWith('/api/admin'))return Response.json({users:12,profiles:9,active:7,errors:0,daily:[],regions:[],recent_errors:[]});
    if(String(url).endsWith('versions.json'))return Response.json([]);
    throw new Error('Unexpected request');
  };
  const ctx={...engine,document,location:{...site,origin:'https://'+site.hostname,hash:''},localStorage:storage(values),sessionStorage:storage(sessionValues),crypto:globalThis.crypto,URLSearchParams,URL,AbortSignal,fetch,FormData:class{constructor(el){this.values=el.values}get(k){return this.values[k]??null}has(k){return Object.hasOwn(this.values,k)}},mockSDK:{createClient(url,key){assert.equal(url,'https://test.supabase.co');assert.equal(key,'sb_publishable_test');return {auth}}},setInterval(){},setTimeout(fn){queueMicrotask(fn)},clearTimeout(){},confirm:()=>true,console};
  vm.runInNewContext(source,ctx);
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  await settle();assert.match(root.innerHTML,/Welcome back/);assert.match(root.innerHTML,/League challenges, made simple/);assert.match(root.innerHTML,/No Riot password required/);assert.doesNotMatch(root.innerHTML,/Backend URL/);assert.equal(calls.find(c=>c.url.endsWith('/api/config')).url,(site.hostname.endsWith('.github.io')?'https://lol-coach.rene-reuvekamp.workers.dev':'https://api.riftodyssea.com')+'/api/config');
  const click=id=>elements.get('#'+id).onclick();
  const submit=async values=>elements.get('#auth-form').onsubmit({preventDefault(){},currentTarget:{values}});
  click('auth-signup');await submit({email:'a@example.test',password:'test-password'});assert.equal(signupArgs.options.emailRedirectTo,'https://'+site.hostname+site.pathname);assert.match(root.innerHTML,/Check your email/);
  click('auth-forgot');await submit({email:'a@example.test'});assert.equal(recoveryArgs[0],'a@example.test');assert.match(root.innerHTML,/check your email/i);
  click('auth-login');await submit({email:'a@example.test',password:'test-password',remember:'on'});await settle();
  assert.match(root.innerHTML,/Awaiting approval/);assert.equal(elements.get('#account-btn').hidden,true);assert.ok(!calls.some(c=>c.url.endsWith('/api/challenges')));
  pending=false;await click('access-refresh');await settle();
  assert.match(root.innerHTML,/Your challenges/);assert.equal(elements.get('#account-btn').textContent,'Tester#EUW');
  assert.ok(calls.filter(c=>c.url.endsWith('/api/profile')||c.url.endsWith('/api/challenges')).every(c=>c.opt.headers.Authorization==='Bearer user-session-token'));
  elements.get('#settings-btn').onclick();elements.get('#profile-admin').onclick();await settle();assert.match(root.innerHTML,/Admin dashboard/);assert.match(root.innerHTML,/Registered users/);assert.match(root.innerHTML,/>12</);assert.match(root.innerHTML,/Account approvals/);assert.match(root.innerHTML,/new@example.test/);assert.match(root.innerHTML,/Email verified · Awaiting approval/);assert.match(root.innerHTML,/data-approve="test-id"[^>]*>Approve account/);assert.match(root.innerHTML,/class="card approval-card"/);
  elements.get('#settings-btn').onclick();await elements.get('#profile-logout').onclick();await settle();
  assert.match(root.innerHTML,/Welcome back/);assert.equal(elements.get('#account-btn').hidden,true);
});

test('insecure hosted startup upgrades to HTTPS without contacting the API',async()=>{
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const redirectScript=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  let replaced;
  vm.runInNewContext(redirectScript,{location:{protocol:'http:',hostname:'riftodyssea.com',href:'http://riftodyssea.com/?x=1#type=recovery',replace:v=>{replaced=v}}});
  assert.equal(replaced,'https://riftodyssea.com/?x=1#type=recovery');
  replaced=undefined;
  vm.runInNewContext(redirectScript,{location:{protocol:'http:',hostname:'localhost',href:'http://localhost:8787/',replace:v=>{replaced=v}}});
  assert.equal(replaced,undefined);
});

test('hosted startup exposes the failing stage and hides legacy connection settings',async()=>{
  const source=(await readFile(new URL('../app.js',import.meta.url),'utf8'))
    .replace(/^import .*?from '\.\/engine\.js(?:\?[^']*)?';\s*/,'')
    .replace("await import('./vendor/supabase-2.120.1.js')","mockSDK");
  const elements=new Map(),root={innerHTML:'',querySelectorAll:()=>[]};
  const document={hidden:false,querySelector(selector){if(selector==='#app')return root;if(!elements.has(selector))elements.set(selector,{setAttribute(){}});return elements.get(selector)},addEventListener(){}};
  const storage={getItem:()=>null,setItem(){},removeItem(){}};
  const context={...engine,document,location:{hostname:'riftodyssea.com',protocol:'https:',origin:'https://riftodyssea.com',pathname:'/',hash:''},localStorage:storage,sessionStorage:storage,URLSearchParams,URL,AbortSignal,fetch:async()=>{throw Error('Load failed')},setTimeout,clearTimeout,setInterval(){},mockSDK:{}};
  vm.runInNewContext(source,context);await new Promise(resolve=>setImmediate(resolve));
  assert.match(root.innerHTML,/Secure API unavailable/);
  assert.equal(elements.get('#account-btn').hidden,true);
  assert.equal(elements.get('#settings-btn').hidden,true);
  assert.equal(typeof elements.get('#auth-retry').onclick,'function');
});


