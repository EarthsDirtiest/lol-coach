import {HttpError} from './riot.mjs';
import {authEnabled} from './auth.mjs';
// Separate legacy and multi-user tables; only the Worker may write either.
export function supabaseStore(env,fetcher=(...args)=>globalThis.fetch(...args),ownerId=null) {
  const base=(env.SUPABASE_URL||'').replace(/\/$/,'');
  const key=env.SUPABASE_SECRET_KEY;
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)||!key)throw new HttpError(503,'Supabase is not configured.');
  const table=authEnabled(env)?'odyssey_user_challenges':'odyssey_challenges';
  const scope=ownerId?{owner_id:'eq.'+ownerId}:{};
  async function request(query,method='GET',body,target=table,prefer='return=representation') {
    const headers={apikey:key,'Content-Type':'application/json',Prefer:prefer};
    if(key.startsWith('eyJ'))headers.Authorization='Bearer '+key;
    let r;try{r=await fetcher(base+'/rest/v1/'+target+'?'+new URLSearchParams(query),{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:'manual'});}catch(e){console.error('Supabase outbound request failed', {type:e?.name||'Error'});throw new HttpError(502,'Could not reach Supabase from the Worker.');}
    if(!r.ok)throw new HttpError(502,'Challenge database unavailable.');
    return r.json();
  }
  return {
    list:()=>request({select:'*',order:'created_at.desc',limit:'100',...scope}),
    async get(id){return (await request({id:'eq.'+id,limit:'1',...scope}))[0]||null},
    async insert(row){return (await request({},'POST',{...row,...(ownerId?{owner_id:ownerId}:{})}))[0]},
    async update(row,changes){return (await request({id:'eq.'+row.id,revision:'eq.'+row.revision,...scope},'PATCH',{...changes,revision:row.revision+1}))[0]||null},
    async remove(id){return (await request({id:'eq.'+id,...scope},'DELETE')).length>0},
    async due(now){return (await request({active:'eq.true',next_sync:'lte.'+new Date(now).toISOString(),order:'next_sync.asc',limit:'1'}))[0]||null},
    async profile(){if(!ownerId)throw new HttpError(401,'Sign in first.');return (await request({owner_id:'eq.'+ownerId,limit:'1'},'GET',undefined,'odyssey_profiles'))[0]||null},
    async saveProfile(account){if(!ownerId)throw new HttpError(401,'Sign in first.');return (await request({on_conflict:'owner_id'},'POST',{owner_id:ownerId,account,linked_at:new Date().toISOString()},'odyssey_profiles','resolution=merge-duplicates,return=representation'))[0]},
  };
}
