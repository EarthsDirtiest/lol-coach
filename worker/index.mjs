import {friendsRoute} from './friends.mjs';
import {multiplayerRoute,readLobby} from './multiplayer.mjs';
import {createChallenge,validateRules,validatePreferences,changeChallenge,restartChallenge,evaluate,stateOf} from '../engine.js';
import {HttpError,riotClient} from './riot.mjs';
import {supabaseStore} from './store.mjs';
import {publicChallenge,syncRow} from './sync.mjs';

import {authEnabled,publicAuthConfig,verifyUser,uuid,emailAllowed} from './auth.mjs';
import {optimized,isAdmin} from './optimization.mjs';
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
  let size=0,parts=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536){await reader.cancel();throw new HttpError(413,'Request too large.')}parts.push(value)}
  try{return JSON.parse(new TextDecoder().decode(await new Blob(parts).arrayBuffer()))}catch{throw new HttpError(400,'Invalid JSON.')}
}
export function makeWorker({fetcher=(...args)=>globalThis.fetch(...args),storeFactory=supabaseStore,riotFactory=riotClient,clock=Date.now}={}){
  return {
    async fetch(request,env){
      const origin=request.headers.get('Origin');
      const allowedOrigins=(env.ALLOWED_ORIGIN||'').split(',').map(value=>value.trim()).filter(Boolean);
      const originAllowed=Boolean(origin&&allowedOrigins.includes(origin));
      const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'};
      if(originAllowed)headers['Access-Control-Allow-Origin']=origin;
      const json=(data,status=200)=>Response.json(data,{status,headers});
      try{
        if(origin&&!originAllowed)throw new HttpError(403,'Origin not allowed.');
        if(request.method==='OPTIONS'){
          if(!origin)throw new HttpError(403,'Origin required.');
          return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'GET, POST, DELETE, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Max-Age':'600'}});
        }
        const url=new URL(request.url),path=url.pathname,method=request.method;
        if(path==='/api/config'&&method==='GET')return json({...publicAuthConfig(env),...(optimized(env)?{multiplayer:true,friends:true,specialChallenges:true}:{})});
        const multi=authEnabled(env);
        let ownerId=null,user=null;
        if(multi){user=await verifyUser(request,env,fetcher);ownerId=user.id;}else await authorized(request,env);
        const opt=optimized(env),preStore=opt?storeFactory(env,fetcher,ownerId):null;
        const admin=multi&&isAdmin(env,ownerId);
        if(!multi&&path==='/api/account'&&method==='GET')return json(await riotFactory(env,fetcher,opt?preStore:null).account({name:url.searchParams.get('name'),tag:url.searchParams.get('tag'),region:url.searchParams.get('region')}));
        const store=preStore||storeFactory(env,fetcher,ownerId);
        if(multi&&env.AUTH_ALLOW_PUBLIC!=='true'&&!admin&&!emailAllowed(env,user.email)&&!await store.approved()){
          if(path==='/api/profile'&&method==='GET')return json({account:null,access:'pending'});
          throw new HttpError(403,'Your Rift Odyssea account is awaiting administrator approval.');
        }
        if(path==='/api/admin/approvals'){
          if(!admin)throw new HttpError(403,'Administrator access required.');
          if(method==='GET')return json({public:env.AUTH_ALLOW_PUBLIC==='true',pending:(await store.registrations()).filter(u=>!isAdmin(env,u.owner_id)&&!emailAllowed(env,u.email))});
          if(method==='POST'){
            const input=await body(request);
            if(!uuid.test(input?.id||''))throw new HttpError(400,'Invalid account ID.');
            await store.approve(input.id);return json({approved:true});
          }
        }
        const riot=riotFactory(env,fetcher,opt?preStore:null);
        if(path==='/api/friends'||path.startsWith('/api/friends/')){
          if(!multi||!opt)throw new HttpError(503,'Friends require authenticated cloud tracking.');
          const result=await friendsRoute({path,method,store,owner:ownerId,readBody:()=>body(request)});
          return json(result.data,result.status||200);
        }
        if(path==='/api/lobbies'||path.startsWith('/api/lobbies/')){
          if(!multi||!opt)throw new HttpError(503,'Multiplayer requires authenticated cloud tracking.');
          const result=await multiplayerRoute({path,method,store,riot,owner:ownerId,readBody:()=>body(request),clock,opt});return json(result.data,result.status||200);
        }
        if(path==='/api/admin'&&method==='GET'){
          if(!opt||!isAdmin(env,ownerId))throw new HttpError(403,'Administrator access required.');
          return json(await store.adminStats());
        }
        if(multi&&path==='/api/profile'&&method==='GET'){const state=await store.profileState();return json({...state,...(opt?{admin,optimized:true}:admin?{admin:true}:{})});}
        if(multi&&path==='/api/profile'&&method==='DELETE'){const input=await body(request);if(input?.confirm!==true)throw new HttpError(400,'Confirm that you want to unlink your Riot account.');return json(await store.unlinkProfile());}
        if(multi&&path==='/api/preferences'){
          if(method==='GET'){const saved=await store.preferences();return json({preferences:validatePreferences(saved||{}),setupRequired:!saved});}
          if(method==='POST'){
            let preferences;try{preferences=validatePreferences(await body(request))}catch(e){if(e instanceof HttpError)throw e;throw new HttpError(400,e.message)}
            await store.savePreferences(preferences);return json({preferences});
          }
        }
        if(multi&&path==='/api/bug-reports'&&method==='POST'){
          const input=await body(request),message=typeof input?.message==='string'?input.message.trim():'';
          if(message.length<5||message.length>2000)throw new HttpError(400,'Enter a report of 5–2000 characters.');
          if(await store.recentReports(clock())>=5)throw new HttpError(429,'You can send up to five bug reports per hour.');
          return json({report:await store.reportBug(message)},201);
        }
        if(multi&&path==='/api/admin/bug-reports'&&method==='GET'){
          if(!admin)throw new HttpError(403,'Administrator access required.');
          return json({reports:await store.bugReports()});
        }
        if(multi&&path==='/api/profile'&&method==='POST'){
          const input=await body(request);
          const previous=await store.profile();
          if(previous)throw new HttpError(409,'Unlink your current Riot account first.');
          const account=await riot.account(input);
          return json(await store.saveProfile(account,input.confirmReset===true));
        }
        if(path==='/api/challenges'&&method==='GET'){
          const detail=uuid.test(url.searchParams.get('detail')||'')?url.searchParams.get('detail'):null;
          const rows=await store.list(detail);
          // Finished pre-migration challenges never enter the cron queue. Materialize
          // one at a time during reads, preserving all history in the new table.
          if(opt&&detail){const i=rows.findIndex(row=>row.id===detail);if(i!==-1){const hydrated=await store.get(detail);if(hydrated)rows[i]={...hydrated,progress:null};}}
          if(opt){
            const i=rows.findIndex(row=>row.active===false&&!row.progress&&row.id!==detail);
            if(i!==-1){
              const row=await store.get(rows[i].id);
              const materialized=row&&await store.update(row,{challenge:row.challenge,active:false,cursor:row.cursor,scan:row.scan,next_sync:row.next_sync,sync_error:row.sync_error,idle_checks:row.idle_checks||0});
              if(materialized)rows[i]=materialized;
            }
          }
          return json({challenges:rows.map(row=>publicChallenge(row,opt,opt&&row.id!==detail))});
        }
        if(path==='/api/challenges'&&method==='POST'){
          const input=await body(request);
          try{validateRules(input?.rules||{})}catch(e){throw new HttpError(400,e.message)}
          if((await store.list()).length>=(multi?10:100))throw new HttpError(409,'Delete an old challenge before creating another.');
          const account=multi?(await store.profile())?.account:await riot.account(input.account);
          if(!account)throw new HttpError(400,'Link a Riot account first.');
          const {roster,patch}=await riot.roster();
          const rules={mode:input.rules.mode,roles:input.rules.roles,condition:input.rules.condition,target:input.rules.target};
          const now=clock();let challenge;
          try{challenge=createChallenge({rules,roster,patch,account,now,name:input.name,pool:input.pool,type:input.type??'az',bingo:input.bingo,storyId:input.storyId,preferences:multi&&input.type==='bingo'?(await store.preferences())||{}:{}});}catch(e){throw new HttpError(400,e.message)}
          const row=await store.insert({id:challenge.id,challenge,revision:0,active:true,cursor:0,scan:null,next_sync:new Date(now).toISOString()});
          return json(publicChallenge(row,opt),201);
        }
        const match=path.match(/^\/api\/challenges\/([^/]+)(\/sync|\/manage)?$/);
        if(match&&uuid.test(match[1])){
          const row=await store.get(match[1]);if(!row)throw new HttpError(404,'Challenge not found.');
          if(row.lobby_id||row.challenge.lobbyId)throw new HttpError(409,'Manage multiplayer challenges through their lobby.');
          if(match[2]==='/manage'&&method==='POST'){
            const input=await body(request),now=clock();
            if(input.action==='restart'){
              if((await store.list()).length>=(multi?10:100))throw new HttpError(409,'Delete an old challenge before creating another.');
              const challenge=restartChallenge(row.challenge,now);
              const created=await store.insert({id:challenge.id,challenge,revision:0,active:true,cursor:0,scan:null,next_sync:new Date(now).toISOString()});
              return json(publicChallenge(created,opt),201);
            }
            let challenge;try{challenge=changeChallenge(row.challenge,input,now)}catch(e){throw new HttpError(400,e.message)}
            const active=stateOf(challenge)==='active'&&(!evaluate(challenge).finished||input.action==='joker'&&Boolean(row.scan));
            const changes={challenge,active,cursor:row.cursor,scan:row.scan,next_sync:input.action==='resume'?new Date(now).toISOString():row.next_sync,sync_error:row.sync_error,idle_checks:row.idle_checks||0};
            const saved=await store.update(row,changes);
            if(!saved)throw new HttpError(409,'Challenge changed during synchronization. Refresh and retry.');
            return json(publicChallenge(saved,opt));
          }
          if(match[2]==='/sync'&&method==='POST'){
            const result=await syncRow(store,riot,row,clock(),{manual:true,opt});
            if(!result)throw new HttpError(404,'Challenge was deleted.');
            return json(publicChallenge(result,opt));
          }
          if(!match[2]&&method==='DELETE'){await store.remove(row.id);return json({deleted:true})}
          if(!match[2]&&method==='GET')return json(publicChallenge(opt?{...row,progress:null}:row,opt));
        }
        throw new HttpError(404,'Endpoint not found.');
      }catch(e){if(!(e instanceof HttpError))console.error('Worker request failed', {route:new URL(request.url).pathname, type:e?.name||'Error'});return json({error:e instanceof HttpError?e.message:'Backend temporarily unavailable.'},e instanceof HttpError?e.status:502)}
    },
    async scheduled(_event,env,ctx){
      ctx.waitUntil((async()=>{
        const opt=optimized(env),scheduledTime=_event?.scheduledTime,now=clock();
        if(!opt&&Number.isFinite(scheduledTime)&&new Date(scheduledTime).getUTCMinutes()%5!==0)return;
        const store=storeFactory(env,fetcher);
        if(opt&&Number.isFinite(scheduledTime)){const date=new Date(scheduledTime);if(date.getUTCHours()===3&&date.getUTCMinutes()===0)await store.prune();}
        const row=await store.due(now);
        if(row){await syncRow(store,riotFactory(env,fetcher,opt?store:null),row,now,{opt});if(row.lobby_id&&row.owner_id)await readLobby(store,row.lobby_id,row.owner_id);}
      })());
    }
  };
}
export default makeWorker();


