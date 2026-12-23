export const ROLES = [
  { id: 'TOP', label: 'Top' }, { id: 'JUNGLE', label: 'Jungle' },
  { id: 'MIDDLE', label: 'Mid' }, { id: 'BOTTOM', label: 'ADC' },
  { id: 'UTILITY', label: 'Support' }
];
export const MODES = [
  { id: 'ranked', label: 'Ranked', description: 'Solo/Duo and Flex', queues: [420,440] },
  { id: 'draft', label: 'Draft Pick', description: 'Normal draft games', queues: [400] },
  { id: 'both', label: 'Ranked + Draft', description: 'Any of the above', queues: [420,440,400] }
];
export const CONDITIONS = [
  { id: 'wins', label: 'Wins', description: 'Win the required number of matches with each champion.' },
  { id: 'games', label: 'Completed games', description: 'Play the required number of eligible matches, regardless of result.' }
];
export function sortRoster(champions) {
  return [...champions].sort((a,b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}
export function normalizeRoster(data) {
  return sortRoster(Object.values(data).map(c => ({ id: String(c.id), name: c.name, key: Number(c.key) })));
}
export function validateRules(rules) {
  if (!MODES.some(x => x.id === rules.mode)) throw Error('Select a game mode.');
  if (!Array.isArray(rules.roles) || !rules.roles.length || rules.roles.some(x=>!ROLES.some(r=>r.id===x)) || new Set(rules.roles).size!==rules.roles.length) throw Error('Select at least one valid role.');
  if (!CONDITIONS.some(c=>c.id===rules.condition) || ![1,2,3,5].includes(rules.target)) throw Error('Select a valid completion condition.');
  return true;
}
export const DEFAULT_NAME='A–Z Challenge';
export const titleOf=c=>c.name||DEFAULT_NAME;
export const stateOf=c=>c.status||'active';
export function cleanName(value=DEFAULT_NAME){
  if(typeof value!=='string'||!value.trim()||value.trim().length>80)throw Error('Use a challenge name of 1–80 characters.');
  return value.trim();
}
const championList=(ids,keys)=>{
  if(ids===undefined)return [];
  if(!Array.isArray(ids)||ids.length>300||ids.some(id=>!Number.isInteger(id)||!keys.has(id)))throw Error('Invalid champion selection. Refresh the roster.');
  return [...new Set(ids)];
};
export function normalizePool(options={},roster){
  const keys=new Set(roster.map(c=>c.key));
  const excluded=championList(options.excluded,keys), start=options.start??null;
  if(start!==null&&(!Number.isInteger(start)||!keys.has(start)||excluded.includes(start)))throw Error('Choose an eligible starting champion.');
  const included=sortRoster(roster).filter(c=>!excluded.includes(c.key));
  if(!included.length)throw Error('At least one champion must remain eligible.');
  const i=start===null?0:included.findIndex(c=>c.key===start);
  return {roster:[...included.slice(i),...included.slice(0,i)],pool:{excluded,start}};
}
export function validatePreferences(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid preferences.');
  const mode=input.mode??'ranked',role=input.role??'JUNGLE';
  if(!MODES.some(m=>m.id===mode)||!ROLES.some(r=>r.id===role))throw Error('Invalid default mode or role.');
  const champions={};
  if(input.champions!==undefined){
    if(!input.champions||typeof input.champions!=='object'||Array.isArray(input.champions)||Object.keys(input.champions).length>300)throw Error('Invalid champion preferences.');
    for(const [key,value] of Object.entries(input.champions)){
      if(!/^\d{1,5}$/.test(key)||!value||!['unknown','owned','unowned'].includes(value.ownership)||typeof value.disabled!=='boolean'||!Array.isArray(value.roles)||value.roles.some(r=>!ROLES.some(x=>x.id===r)))throw Error('Invalid champion preference.');
      champions[key]={ownership:value.ownership,disabled:value.disabled,roles:[...new Set(value.roles)]};
    }
  }
  const presets=input.presets??[];
  if(!Array.isArray(presets)||presets.length>15)throw Error('Save up to 15 presets.');
  return {mode,role,champions,presets:presets.map(p=>{validateRules(p.rules);return {name:cleanName(p.name),rules:{mode:p.rules.mode,roles:p.rules.roles,condition:p.rules.condition,target:p.rules.target},pool:{respectDisabled:Boolean(p.pool?.respectDisabled),ownedOnly:Boolean(p.pool?.ownedOnly),start:Number.isInteger(p.pool?.start)?p.pool.start:null}};})};
}
export function createChallenge({rules, roster, account, patch, name=DEFAULT_NAME, pool={}, now=Date.now(), id=globalThis.crypto.randomUUID()}) {
  validateRules(rules);
  if (!account?.puuid || !account?.region) throw Error('Connect a Riot account first.');
  if (!roster?.length) throw Error('The champion roster is unavailable.');
  const normalized=normalizePool(pool,roster);
  return { id, type:'az', name:cleanName(name), status:'active', account:{...account}, patch, startedAt:now, rules:{...rules,roles:[...rules.roles]}, roster:normalized.roster, pool:normalized.pool, matches:{}, pauses:[], skips:[], lastSync: null };
}
export function matchReason(m,challenge){
  if(!m||typeof m.id!=='string'||!m.id||!Number.isFinite(m.start)||!Number.isFinite(m.end)||m.end<m.start||typeof m.win!=='boolean'||!Number.isInteger(m.championId))return 'Incomplete match data';
  if(m.start<challenge.startedAt)return 'Before challenge started';
  if(m.duration<300||m.remake===true)return 'Remake or under 5 minutes';
  if(!MODES.find(x=>x.id===challenge.rules.mode)?.queues.includes(m.queue))return 'Wrong game mode';
  if(!challenge.rules.roles.includes(m.role))return 'Wrong or unrecognized role';
  if((challenge.pauses||[]).some(p=>m.start<(p.end??Infinity)&&m.end>p.start))return 'Challenge was paused or archived';
  return null;
}
export function validMatch(m, challenge) {return !matchReason(m,challenge);}
export function mergeMatches(challenge, entries) {
  const matches = {...challenge.matches};
  for (const m of entries) if (m && typeof m.id === 'string' && m.id && Number.isFinite(m.start) && Number.isFinite(m.end)) matches[m.id]=m;
  return {...challenge, matches};
}
export function evaluate(challenge) {
  const slots = challenge.roster.map(c => ({...c, wins:0, losses:0, attempts:0, duration:0, completedAt:null, skippedAt:null, matches:[]}));
  let index=0, ignored=0, lastCompletion=challenge.startedAt;
  const events=[...Object.values(challenge.matches||{}).map(m=>({at:m.end,m})),...(challenge.skips||[]).map(s=>({at:s.at,s}))].sort((a,b)=>a.at-b.at||(a.m&&!b.m?-1:!a.m&&b.m?1:0)||(a.m&&b.m?(a.m.start-b.m.start||a.m.id.localeCompare(b.m.id)):0));
  const activity=[];
  for (const event of events) {
    const slot=slots[index];
    if(event.s){if(slot&&slot.key===event.s.key){slot.skippedAt=event.at;lastCompletion=event.at;index++;}continue;}
    const m=event.m;
    if(!slot)continue;
    let reason=matchReason(m,challenge);
    if(!reason&&m.start<lastCompletion)reason='Started before previous champion was completed or skipped';
    if(!reason&&m.championId!==slot.key)reason='Different champion (expected '+slot.name+')';
    if(reason){ignored++;activity.push({...m,eligible:false,reason});continue;}
    slot.attempts++;slot.wins+=Number(m.win);slot.losses+=Number(!m.win);slot.duration+=Number(m.duration)||0;slot.matches.push(m.id);
    activity.push({...m,eligible:true,reason:m.win?'Win':'Loss'});
    if((challenge.rules.condition==='wins'?slot.wins:slot.attempts)>=challenge.rules.target){slot.completedAt=m.end;lastCompletion=m.end;index++;}
  }
  const completed=slots.filter(s=>s.completedAt!==null).length, skipped=slots.filter(s=>s.skippedAt!==null).length;
  return {slots,index,current:slots[index]||null,finished:index===slots.length,completed,skipped,remaining:slots.length-index,ignored,
    wins:slots.reduce((a,s)=>a+s.wins,0),losses:slots.reduce((a,s)=>a+s.losses,0),attempts:slots.reduce((a,s)=>a+s.attempts,0),duration:slots.reduce((a,s)=>a+s.duration,0),activity:activity.reverse()};
}
export function changeChallenge(challenge,input,now=Date.now()){
  const c={...challenge},status=stateOf(c),p=evaluate(c);
  switch(input?.action){
    case 'rename':return {...c,name:cleanName(input.name)};
    case 'pause':case 'archive':{
      if(input.action==='pause'&&(status!=='active'||p.finished))throw Error('Only an active challenge can be paused.');
      const pauses=[...(c.pauses||[])];if(status==='active'&&!p.finished)pauses.push({start:now,end:null});
      return {...c,status:input.action==='pause'?'paused':'archived',pauses};
    }
    case 'resume':{
      if(status==='active')throw Error('Challenge is already active.');
      return {...c,status:'active',pauses:(c.pauses||[]).map(p=>p.end===null?{...p,end:now}:p)};
    }
    case 'skip':{
      if(status!=='active'||!p.current||input.key!==p.current.key||input.reason!=='unowned')throw Error('Only the current champion can be skipped as not owned. Refresh and retry.');
      return {...c,skips:[...(c.skips||[]),{key:p.current.key,at:now,reason:'unowned'}]};
    }
    default:throw Error('Unknown challenge action.');
  }
}
export function restartChallenge(c,now=Date.now(),id=globalThis.crypto.randomUUID()){
  return {...c,id,startedAt:now,status:'active',matches:{},pauses:[],skips:[],lastSync:null};
}
export function normalizeMatch(raw, puuid) {
  const p = raw?.info?.participants?.find(p=>p.puuid===puuid);
  const info=raw?.info;
  if (!p || !raw?.metadata?.matchId || !info) return null;
  const start = Number(info.gameStartTimestamp || info.gameCreation);
  const duration = Number(info.gameDuration || 0);
  const end = Number(info.gameEndTimestamp || (start+duration*1000));
  return { id:raw.metadata.matchId, start, end, duration, queue:Number(info.queueId),
    championId:Number(p.championId), championName:p.championName||'', role:p.teamPosition||'',
    win:p.win, remake:Boolean(p.gameEndedInEarlySurrender || duration<300),
    kills:Number(p.kills||0), deaths:Number(p.deaths||0), assists:Number(p.assists||0) };
}
