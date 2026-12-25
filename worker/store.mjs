import {HttpError} from './riot.mjs';
import {authEnabled} from './auth.mjs';
import {optimized,compactProgress} from './optimization.mjs';
// Separate legacy and multi-user tables; only the Worker may write either.
export function supabaseStore(env,fetcher=(...args)=>globalThis.fetch(...args),ownerId=null) {
  const base=(env.SUPABASE_URL||'').replace(/\/$/,'');
  const key=env.SUPABASE_SECRET_KEY;
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)||!key)throw new HttpError(503,'Supabase is not configured.');
  const table=authEnabled(env)?'odyssey_user_challenges':'odyssey_challenges';
  const opt=optimized(env);
  const scope=ownerId?{owner_id:'eq.'+ownerId}:{};
  const visible=authEnabled(env)?{unlinked_active:'is.null'}:{};
  async function request(query,method='GET',body,target=table,prefer='return=representation') {
    const headers={apikey:key,'Content-Type':'application/json',Prefer:prefer};
    if(key.startsWith('eyJ'))headers.Authorization='Bearer '+key;
    let r;try{r=await fetcher(base+'/rest/v1/'+target+'?'+new URLSearchParams(query),{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:'manual'});}catch(e){console.error('Supabase outbound request failed', {type:e?.name||'Error'});throw new HttpError(502,'Could not reach Supabase from the Worker.');}
    if(r.status===409&&target==='odyssey_profiles')throw new HttpError(409,'This Riot account is already linked. Each Rift Odyssea account can link only one Riot account.');
    if(r.status===400&&target==='odyssey_user_challenges'&&method==='POST')throw new HttpError(409,'Your linked Riot account changed. Refresh and retry.');
    if(!r.ok)throw new HttpError(502,'Challenge database unavailable.');
    const text=await r.text();return text?JSON.parse(text):null;
  }
  const rpc=(name,args={})=>request({},'POST',args,'rpc/'+name);
  return {
    optimization:opt,
    async friendList(){return rpc('odyssey_friends_snapshot',{p_owner:ownerId})},
    async friendAction(action,{id=null,code=null,lobbyId=null}={}){
      const result=await rpc('odyssey_friend_action',{p_owner:ownerId,p_action:action,p_id:id,p_code:code,p_lobby:lobbyId});
      if(result?.error)throw new HttpError(result.status||409,result.error);
      return result;
    },
    async lobbyList(){return rpc('odyssey_lobby_list',{p_owner:ownerId})},
    async hideLobby(id){const result=await rpc('odyssey_hide_lobby',{p_owner:ownerId,p_id:id});if(result?.error)throw new HttpError(result.status||409,result.error);return result},
    async lobbySnapshot(id,owner=ownerId){return rpc('odyssey_lobby_snapshot',{p_owner:owner,p_id:id})},
    async lobbyAction(action,{id=null,code=null,config=null,ready=null}={},owner=ownerId){
      const result=await rpc('odyssey_lobby_action',{p_owner:owner,p_action:action,p_id:id,p_code:code,p_config:config,p_ready:ready});
      if(result?.error)throw new HttpError(result.status||409,result.error);return result;
    },
    async permit(region){return rpc('odyssey_riot_permit',{p_region:region})},
    async block(region,seconds){return rpc('odyssey_riot_block',{p_region:region,p_seconds:seconds})},
    async claimMatch(region,id,token){return rpc('odyssey_cache_claim',{p_region:region,p_match:id,p_token:token})},
    async finishMatch(region,id,token,participants){return rpc('odyssey_cache_finish',{p_region:region,p_match:id,p_token:token,p_participants:participants})},
    async releaseMatch(region,id,token){return rpc('odyssey_cache_release',{p_region:region,p_match:id,p_token:token})},
    async approved(){if(!ownerId)return false;return (await request({owner_id:'eq.'+ownerId,select:'owner_id',limit:'1'},'GET',undefined,'odyssey_account_approvals')).length>0},
    async registrations(){return request({select:'*',order:'created_at.desc',approved:'eq.false',limit:'200'},'GET',undefined,'odyssey_registrations')},
    async approve(id){
      const user=(await request({owner_id:'eq.'+id,limit:'1'},'GET',undefined,'odyssey_registrations'))[0];
      if(!user?.email_confirmed_at)throw new HttpError(400,'Account must exist and confirm its email first.');
      await request({on_conflict:'owner_id'},'POST',{owner_id:id},'odyssey_account_approvals','resolution=ignore-duplicates,return=minimal');
    },
    async adminStats(){return rpc('odyssey_admin_stats')},
    async prune(){return rpc('odyssey_prune_optimization')},
    list:(detail=null)=>opt?rpc('odyssey_list_challenges',{p_owner:ownerId,p_detail:detail}):request({select:'*',order:'created_at.desc',limit:'100',...scope,...visible}),
    async get(id){if(opt)return rpc('odyssey_hydrate_challenge',{p_id:id,p_owner:ownerId});return (await request({id:'eq.'+id,limit:'1',...scope,...visible}))[0]||null},
    async insert(row){if(opt){const {matches,...metadata}=row.challenge;row={...row,challenge:metadata,progress:compactProgress(row.challenge)}}return (await request({},'POST',{...row,...(ownerId?{owner_id:ownerId}:{})}))[0]},
    async update(row,changes){
      if(opt&&changes.challenge){
        const {matches,...metadata}=changes.challenge;
        const delta=Object.fromEntries(Object.entries(matches||{}).filter(([id])=>!Object.hasOwn(row.challenge.matches||{},id)));
        return rpc('odyssey_commit_challenge',{p_id:row.id,p_owner:ownerId,p_revision:row.revision,p_changes:{...changes,challenge:metadata},p_new_matches:delta,p_progress:compactProgress(changes.challenge)});
      }
      return (await request({id:'eq.'+row.id,revision:'eq.'+row.revision,...scope,...visible},'PATCH',{...changes,revision:row.revision+1}))[0]||null;
    },
    async remove(id){return (await request({id:'eq.'+id,...scope,...visible},'DELETE')).length>0},
    async due(now){const row=(await request({active:'eq.true',next_sync:'lte.'+new Date(now).toISOString(),order:'next_sync.asc',limit:'1',...(opt?{select:'id'}:{})}))[0];return row?(opt?rpc('odyssey_hydrate_challenge',{p_id:row.id,p_owner:null}):row):null},
    async preferences(){return (await request({...scope,limit:'1'},'GET',undefined,'odyssey_preferences'))[0]?.preferences||null},
    async savePreferences(preferences){await request({on_conflict:'owner_id'},'POST',{owner_id:ownerId,preferences},'odyssey_preferences','resolution=merge-duplicates,return=minimal')},
    async recentReports(now){return (await request({...scope,created_at:'gte.'+new Date(now-3600000).toISOString(),select:'id',limit:'5'},'GET',undefined,'odyssey_bug_reports')).length},
    async reportBug(message){return (await request({},'POST',{owner_id:ownerId,message},'odyssey_bug_reports'))[0].id},
    async bugReports(){return request({select:'id,message,created_at',order:'created_at.desc',limit:'100'},'GET',undefined,'odyssey_bug_reports')},
    async profile(){if(!ownerId)throw new HttpError(401,'Sign in first.');return (await request({owner_id:'eq.'+ownerId,limit:'1'},'GET',undefined,'odyssey_profiles'))[0]||null},
    async profileState(){return rpc('odyssey_riot_link_state',{p_owner:ownerId})},
    async unlinkProfile(){const result=await rpc('odyssey_unlink_riot',{p_owner:ownerId});if(result?.error)throw new HttpError(result.status||409,result.error);return result},
    async saveProfile(account,confirmReset=false){if(!ownerId)throw new HttpError(401,'Sign in first.');const result=await rpc('odyssey_link_riot',{p_owner:ownerId,p_account:account,p_confirm_reset:confirmReset});if(result?.error)throw new HttpError(result.status||409,result.error);return result},
  };
}


