import {createChallenge,validateRules} from '../engine.js';
import {HttpError,riotClient} from './riot.mjs';
import {supabaseStore} from './store.mjs';
import {publicChallenge,syncRow} from './sync.mjs';

import {authEnabled,publicAuthConfig,verifyUser,uuid} from './auth.mjs';
async function authorized(request,env){
  const key=env.API_ACCESS_TOKEN||'';
  if(key.length<32)throw new HttpError(503,'Backend access token must be configured (at least 32 characters).');
  const enc=new TextEncoder();
  const a=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(request.headers.get('Authorization')||'')));
  const b=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode('Bearer '+key)));
  let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
  if(diff)throw new HttpError(401,'Backend access token missing or incorrect. Check Settings.');
}
async function body(request){
  if(!(request.headers.get('content-type')||'').startsWith('application/json'))throw new HttpError(415,'Expected JSON.');
  const reader=request.body?.getReader();if(!reader)throw new HttpError(400,'Expected JSON body.');
  let size=0,parts=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();throw new HttpError(413,'Request too large.')}parts.push(value)}
  try{return JSON.parse(new TextDecoder().decode(await new Blob(parts).arrayBuffer()))}catch{throw new HttpError(400,'Invalid JSON.')}
}
export function makeWorker({fetcher=(...args)=>globalThis.fetch(...args),storeFactory=supabaseStore,riotFactory=riotClient,clock=Date.now}={}){
  return {
    async fetch(request,env){
      const origin=request.headers.get('Origin');
      const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'};
      if(origin&&origin===env.ALLOWED_ORIGIN)headers['Access-Control-Allow-Origin']=origin;
      const json=(data,status=200)=>Response.json(data,{status,headers});
      try{
        if(origin&&origin!==env.ALLOWED_ORIGIN)throw new HttpError(403,'Origin not allowed.');
        if(request.method==='OPTIONS'){
          if(!origin)throw new HttpError(403,'Origin required.');
          return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'GET, POST, DELETE, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Max-Age':'600'}});
        }
        const url=new URL(request.url),path=url.pathname,method=request.method;
        if(path==='/api/config'&&method==='GET')return json(publicAuthConfig(env));
        const multi=authEnabled(env);
        let ownerId=null;
        if(multi)ownerId=await verifyUser(request,env,fetcher);else await authorized(request,env);
        const riot=riotFactory(env,fetcher);
        if(!multi&&path==='/api/account'&&method==='GET')return json(await riot.account({name:url.searchParams.get('name'),tag:url.searchParams.get('tag'),region:url.searchParams.get('region')}));
        const store=storeFactory(env,fetcher,ownerId);
        if(multi&&path==='/api/profile'&&method==='GET')return json({account:(await store.profile())?.account||null});
        if(multi&&path==='/api/profile'&&method==='POST'){
          const previous=await store.profile();
          if(previous?.linked_at&&clock()-Date.parse(previous.linked_at)<60000)throw new HttpError(429,'Wait one minute before changing your linked Riot account.');
          const account=await riot.account(await body(request));
          return json({account:(await store.saveProfile(account)).account});
        }
        if(path==='/api/challenges'&&method==='GET')return json({challenges:(await store.list()).map(publicChallenge)});
        if(path==='/api/challenges'&&method==='POST'){
          const input=await body(request);
          try{validateRules(input?.rules||{})}catch(e){throw new HttpError(400,e.message)}
          if((await store.list()).length>=(multi?10:100))throw new HttpError(409,'Delete an old challenge before creating another.');
          const account=multi?(await store.profile())?.account:await riot.account(input.account);
          if(!account)throw new HttpError(400,'Link a Riot account first.');
          const {roster,patch}=await riot.roster();
          const rules={mode:input.rules.mode,roles:input.rules.roles,condition:input.rules.condition,target:input.rules.target};
          const now=clock(),challenge=createChallenge({rules,roster,patch,account,now});
          const row=await store.insert({id:challenge.id,challenge,revision:0,active:true,cursor:0,scan:null,next_sync:new Date(now).toISOString()});
          return json(publicChallenge(row),201);
        }
        const match=path.match(/^\/api\/challenges\/([^/]+)(\/sync)?$/);
        if(match&&uuid.test(match[1])){
          const row=await store.get(match[1]);if(!row)throw new HttpError(404,'Challenge not found.');
          if(match[2]&&method==='POST'){
            const result=await syncRow(store,riot,row,clock());
            if(!result)throw new HttpError(404,'Challenge was deleted.');
            return json(publicChallenge(result));
          }
          if(!match[2]&&method==='DELETE'){await store.remove(row.id);return json({deleted:true})}
          if(!match[2]&&method==='GET')return json(publicChallenge(row));
        }
        throw new HttpError(404,'Endpoint not found.');
      }catch(e){if(!(e instanceof HttpError))console.error('Worker request failed', {route:new URL(request.url).pathname, type:e?.name||'Error'});return json({error:e instanceof HttpError?e.message:'Backend temporarily unavailable.'},e instanceof HttpError?e.status:502)}
    },
    async scheduled(_event,env,ctx){
      ctx.waitUntil((async()=>{const store=storeFactory(env,fetcher),now=clock(),row=await store.due(now);if(row)await syncRow(store,riotFactory(env,fetcher),row,now)})());
    }
  };
}
export default makeWorker();
