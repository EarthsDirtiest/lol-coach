import {HttpError} from './riot.mjs';
// Private, single-installation table. The service key never reaches the frontend.
export function supabaseStore(env,fetcher=(...args)=>globalThis.fetch(...args)) {
  const base=(env.SUPABASE_URL||'').replace(/\/$/,'');
  const key=env.SUPABASE_SECRET_KEY;
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)||!key)throw new HttpError(503,'Supabase is not configured.');
  async function request(query,method='GET',body) {
    const headers={apikey:key,'Content-Type':'application/json',Prefer:'return=representation'};
    // Legacy JWT service-role key support; modern sb_secret keys use apikey only.
    if(key.startsWith('eyJ'))headers.Authorization='Bearer '+key;
    let r;try{r=await fetcher(base+'/rest/v1/odyssey_challenges?'+new URLSearchParams(query),{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:'manual'});}catch(e){console.error('Supabase outbound request failed', {type:e?.name||'Error'});throw new HttpError(502,'Could not reach Supabase from the Worker.');}
    if(!r.ok)throw new HttpError(502,'Challenge database unavailable.');
    return r.json();
  }
  return {
    list:()=>request({select:'*',order:'created_at.desc',limit:'100'}),
    async get(id){return (await request({id:'eq.'+id,limit:'1'}))[0]||null},
    async insert(row){return (await request({},'POST',row))[0]},
    async update(row,changes){return (await request({id:'eq.'+row.id,revision:'eq.'+row.revision},'PATCH',{...changes,revision:row.revision+1}))[0]||null},
    async remove(id){return (await request({id:'eq.'+id},'DELETE')).length>0},
    async due(now){return (await request({active:'eq.true',next_sync:'lte.'+new Date(now).toISOString(),order:'next_sync.asc',limit:'1'}))[0]||null}
  };
}
