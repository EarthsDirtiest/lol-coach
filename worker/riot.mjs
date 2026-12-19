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
export function riotClient(env, fetcher=(...args)=>globalThis.fetch(...args)) {
  async function get(region,path) {
    if(!env.RIOT_API_KEY)throw new HttpError(503,'Riot API key is not configured.');
    if(!regions.has(region))throw new HttpError(400,'Invalid Riot region.');
    let r;try{r=await fetcher('https://'+region+'.api.riotgames.com'+path,{headers:{'X-Riot-Token':env.RIOT_API_KEY},signal:AbortSignal.timeout(15000),redirect:'manual'});}catch(e){console.error('Riot outbound request failed', {type:e?.name||'Error'});throw new HttpError(502,'Could not reach Riot API from the Worker.');}
    if(r.status===429)throw new HttpError(429,'Riot rate limit reached. Try again later.',Math.max(60,Number(r.headers.get('Retry-After'))||60));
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
      const raw=await get(account.region,'/lol/match/v5/matches/'+encodeURIComponent(id));
      const m=normalizeMatch(raw,account.puuid);
      if(!m||m.id!==id||!Number.isFinite(m.start)||!Number.isFinite(m.end)||typeof m.win!=='boolean')throw new HttpError(502,'Incomplete Riot match data. Will retry.');
      return m;
    },
    async roster() {
      async function dd(path){const r=await fetcher('https://ddragon.leagueoflegends.com/'+path,{signal:AbortSignal.timeout(15000),redirect:'manual'});if(!r.ok)throw new HttpError(502,'Champion roster unavailable.');return r.json();}
      const patch=(await dd('api/versions.json'))[0];
      if(typeof patch!=='string'||!/^\d+\.\d+\.\d+$/.test(patch))throw new HttpError(502,'Invalid Data Dragon patch.');
      const roster=normalizeRoster((await dd('cdn/'+patch+'/data/en_US/champion.json')).data);
      if(roster.length<100)throw new HttpError(502,'Champion roster incomplete.');
      return {patch,roster};
    }
  };
}
