import {normalizeMatch, normalizeRoster} from '../engine.js';
export class HttpError extends Error {
  constructor(status, message, retry=0) {super(message);this.status=status;this.retry=retry;}
}
export const regions=new Set(['europe','americas','asia','sea']);
export function validateAccount(input) {
  const name=typeof input?.name==='string'?input.name.trim():'',tag=typeof input?.tag==='string'?input.tag.trim():'',region=input?.region;
  if(!regions.has(region)||!name||name.length>32||!tag||tag.length>12)throw new HttpError(400,'Enter a valid Riot ID and match region.');
  return {name,tag,region};
}
let rosterCache=null;
export function riotClient(env, fetcher=(...args)=>globalThis.fetch(...args),control=null) {
  async function get(region,path) {
    if(!env.RIOT_API_KEY)throw new HttpError(503,'Riot API key is not configured.');
    if(!regions.has(region))throw new HttpError(400,'Invalid Riot region.');
    if(control){const permit=await control.permit(region);if(!permit?.allowed)throw new HttpError(429,'Shared Riot request budget reached. Will retry.',Math.max(1,Number(permit?.retry)||60));}
    let r;try{r=await fetcher('https://'+region+'.api.riotgames.com'+path,{headers:{'X-Riot-Token':env.RIOT_API_KEY},signal:AbortSignal.timeout(15000),redirect:'manual'});}catch(e){console.error('Riot outbound request failed', {type:e?.name||'Error'});throw new HttpError(502,'Could not reach Riot API from the Worker.');}
    if(r.status===429){const retry=Math.max(1,Math.ceil(Number(r.headers.get('Retry-After'))||60));if(control)await control.block(region,retry);throw new HttpError(429,'Riot rate limit reached. Try again later.',retry);}
    if(r.status===401||r.status===403)throw new HttpError(503,'Riot rejected the API key. Check that it is active and approved.',300);
    if(r.status===404)throw new HttpError(404,'Riot account or match not found.');
    if(!r.ok)throw new HttpError(502,'Riot API temporarily unavailable.');
    return r.json();
  }
  return {
    async account(input) {
      const {name,tag,region}=validateAccount(input);
      const a=await get(region==='sea'?'asia':region,'/riot/account/v1/accounts/by-riot-id/'+encodeURIComponent(name)+'/'+encodeURIComponent(tag));
      if(typeof a.puuid!=='string'||!a.puuid)throw new HttpError(502,'Invalid Riot account response.');
      return {puuid:a.puuid,gameName:a.gameName||name,tagLine:a.tagLine||tag,region};
    },
    async ids(account, since, end, offset) {
      const query=new URLSearchParams({startTime:String(since),endTime:String(end),start:String(offset),count:'20'});
      const ids=await get(account.region,'/lol/match/v5/matches/by-puuid/'+encodeURIComponent(account.puuid)+'/ids?'+query);
      if(!Array.isArray(ids)||ids.length>20||ids.some(x=>typeof x!=='string'||!/^([A-Z0-9]+)_[0-9]+$/.test(x)))throw new HttpError(502,'Invalid Riot match list.');
      return ids;
    },
    async match(account,id) {
      const normalize=(raw,puuid)=>{const m=normalizeMatch(raw,puuid);return m&&m.id===id&&Number.isFinite(m.start)&&Number.isFinite(m.end)&&typeof m.win==='boolean'?m:null};
      if(!control){const m=normalize(await get(account.region,'/lol/match/v5/matches/'+encodeURIComponent(id)),account.puuid);if(!m)throw new HttpError(502,'Incomplete Riot match data. Will retry.');return m;}
      const token=crypto.randomUUID(),claim=await control.claimMatch(account.region,id,token);
      if(claim?.status==='hit'){
        const m=Object.hasOwn(claim.participants||{},account.puuid)?claim.participants[account.puuid]:null;
        if(!m)throw new HttpError(502,'Player not present in cached match.');
        return m;
      }
      if(claim?.status!=='claimed')throw new HttpError(429,'Match is being downloaded by another sync. Will retry.',30);
      try{
        const raw=await get(account.region,'/lol/match/v5/matches/'+encodeURIComponent(id));
        const m=normalize(raw,account.puuid);
        if(!m)throw new HttpError(502,'Incomplete Riot match data. Will retry.');
        const participants=Object.fromEntries((raw.info.participants||[]).filter(p=>typeof p.puuid==='string'&&p.puuid).map(p=>[p.puuid,normalize(raw,p.puuid)]).filter(([,m])=>m));
        if(!await control.finishMatch(account.region,id,token,participants))throw new HttpError(502,'Match cache lease expired. Will retry.');
        return m;
      }catch(e){try{await control.releaseMatch(account.region,id,token)}catch{}throw e;}
    },
    async roster() {
      if(control&&rosterCache&&Date.now()-rosterCache.at<600000)return rosterCache.value;
      async function dd(path){const r=await fetcher('https://ddragon.leagueoflegends.com/'+path,{signal:AbortSignal.timeout(15000),redirect:'manual'});if(!r.ok)throw new HttpError(502,'Champion roster unavailable.');return r.json();}
      const patch=(await dd('api/versions.json'))[0];
      if(typeof patch!=='string'||!/^\d+\.\d+\.\d+$/.test(patch))throw new HttpError(502,'Invalid Data Dragon patch.');
      const roster=normalizeRoster((await dd('cdn/'+patch+'/data/en_US/champion.json')).data);
      if(roster.length<100)throw new HttpError(502,'Champion roster incomplete.');
      const value={patch,roster};if(control)rosterCache={at:Date.now(),value};return value;
    }
  };
}
