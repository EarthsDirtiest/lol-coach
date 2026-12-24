export const ROLES = [
  { id: 'TOP', label: 'Top' }, { id: 'JUNGLE', label: 'Jungle' },
  { id: 'MIDDLE', label: 'Mid' }, { id: 'BOTTOM', label: 'ADC' },
  { id: 'UTILITY', label: 'Support' }
];
// These preferences are not match roles. None asks the player to choose for
// each challenge; All selects the five real roles without expanding validation.
export const PREFERRED_ROLES = [
  {id:'NONE',label:'None',description:'Choose each challenge'},
  ...ROLES,
  {id:'ALL',label:'All',description:'Select every role'}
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
export const BINGO_PATTERNS=[
 {id:'classic',label:'Classic Bingo',description:'Complete any row, column or diagonal.'},
 {id:'double',label:'Double Bingo',description:'Complete any two different lines.'},
 {id:'corners',label:'Four Corners',description:'Complete all four corners.'},
 {id:'cross',label:'Cross',description:'Complete both diagonals.'},
 {id:'blackout',label:'Blackout',description:'Complete every square.'}
];
export const BINGO_DEFAULT={size:5,pattern:'classic',layout:'randomized',joker:false};
export const BINGO_JOKER_WINS=3;
export const BINGO_NAME='Champion Bingo';
export const YUUMI_NAME='Yuumi: Five Roles';
// Versioned, original adventure framing. Champion names are gameplay objectives;
// the narrative is not presented as official Riot lore.
export const STORIES=[
 {id:'lantern-trail',version:1,title:'The Lantern Trail',description:'Five lanterns have gone dark along an old trade route. Follow the trail, restore the lights and guide the travellers home.',ending:'The last lantern shines across the valley. The road is safe again, and the travellers return home beneath a sky full of stars.',chapters:[
  {title:'The Frozen Pass',champion:'Ashe',role:'BOTTOM',text:'A winter storm has swept through the mountain pass, burying the road beneath snow and ice. A caravan carrying supplies for the valley is stranded, unable to find its way through the whiteout. Near the edge of a frozen cliff stands the first lantern, its flame lost to the wind. Relight it and guide the travellers towards the sheltered forest below.'},
  {title:'The Forgotten Grove',champion:'Ivern',role:'JUNGLE',text:'Beyond the mountains, the road vanishes into an ancient forest. Twisted roots have swallowed the trail markers, and even the caravan\'s most experienced guide cannot find the way. Deep among the trees, a faint glow reveals an abandoned shelter and the second lantern. Restore its flame, then follow the old path towards a watchtower overlooking the valley.'},
  {title:'The Silent Watchtower',champion:'Garen',role:'TOP',text:'The watchtower once warned travellers of danger along the trade route, but its beacon has fallen silent. Inside, you discover a message left by the last watchkeeper: a storm damaged the road ahead, and the city has lost its lights. Relight the beacon to signal that the mountain road is open, then lead the caravan down towards the city.'},
  {title:'The City of Shadows',champion:'Lux',role:'MIDDLE',text:'The city gates stand open, but its streets are dark and almost deserted. Without the lanterns, merchants have closed their shops and families wait inside for news of the missing caravan. Carry the flame through the winding streets to the central square. As the fourth lantern burns again, the townspeople reveal the final obstacle: a broken bridge outside the city.'},
  {title:'Homeward Bound',champion:'Braum',role:'UTILITY',text:'Only one lantern remains, standing on the far side of the river. The storm has damaged the bridge, leaving the travellers separated from the villages they call home. Help them cross the river safely and carry the flame to the final beacon. As its light spreads across the valley, the villages answer with lights of their own. The Lantern Trail is whole again.'}
 ]}
];
export const fixedType=t=>t==='yuumi'||t==='story';
export function fixedObjective(type,roster,storyId){
 if(type==='yuumi'){
  const c=roster.find(c=>c.id==='Yuumi');if(!c)throw Error('Yuumi is unavailable. Refresh the champion roster.');
  return {roster:ROLES.map(r=>({...c,role:r.id,objectiveId:r.id})),name:YUUMI_NAME};
 }
 if(type==='story'){
  const story=STORIES.find(s=>s.id===storyId);if(!story)throw Error('Story not found.');
  const chapters=story.chapters.map((chapter,i)=>{
   const c=roster.find(c=>c.id===chapter.champion);if(!c)throw Error('A story champion is unavailable. Refresh the champion roster.');
   return {...c,role:chapter.role,objectiveId:story.id+'-'+(i+1),chapter:chapter.title,description:chapter.text};
  });
  return {roster:chapters,name:story.title,story:{id:story.id,version:story.version,title:story.title,description:story.description,ending:story.ending}};
 }
 throw Error('Invalid fixed objective.');
}

export function validateBingo(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid bingo settings.');
 const {size=5,pattern='classic',layout='randomized',joker=false}=input;
 if(![3,4,5].includes(size)||!BINGO_PATTERNS.some(p=>p.id===pattern)||!['shared','randomized'].includes(layout)||typeof joker!=='boolean')throw Error('Select a valid board size, bingo pattern and layout.');
 return {size,pattern,layout,joker};
}
export function shuffleRoster(roster,random=Math.random){const items=[...roster];for(let i=items.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[items[i],items[j]]=[items[j],items[i]];}return items;}
export function eligibleBingoPool(roster,pool={},preferences={}){
 const excluded=championList(pool.excluded,new Set(roster.map(c=>c.key)));
 const disabled=preferences.champions||{};
 return normalizePool({excluded:[...new Set([...excluded,...roster.filter(c=>disabled[c.key]?.disabled||disabled[c.key]?.ownership==='unowned').map(c=>c.key)])]},roster);
}
export function bingoLines(size){
 const indexes=Array.from({length:size},(_,i)=>i),lines=[];
 for(const row of indexes)lines.push(indexes.map(col=>row*size+col));
 for(const col of indexes)lines.push(indexes.map(row=>row*size+col));
 lines.push(indexes.map(i=>i*size+i),indexes.map(i=>i*size+(size-1-i)));
 return lines;
}
function bingoGoal(slots,bingo){
 const {size,pattern}=bingo,done=i=>slots[i]?.completedAt!=null,lines=bingoLines(size),complete=lines.filter(line=>line.every(done));
 const corners=[0,size-1,size*(size-1),size*size-1],cross=[...new Set(lines.slice(-2).flat())],all=slots.map((_,i)=>i);
 let winning=[],sets=lines;
 if(pattern==='classic')winning=complete[0]||[];
 if(pattern==='double'){sets=lines.flatMap((line,i)=>lines.slice(i+1).map(other=>[...new Set([...line,...other])]));if(complete.length>=2)winning=[...new Set([...complete[0],...complete[1]])];}
 if(pattern==='corners'||pattern==='cross'||pattern==='blackout'){sets=[pattern==='corners'?corners:pattern==='cross'?cross:all];if(sets[0].every(done))winning=sets[0];}
 const remaining=Math.min(...sets.map(set=>set.filter(i=>!done(i)).length));
 return {finished:winning.length>0,winningCells:winning,lineCount:complete.length,toBingo:remaining};
}
export function evaluateBingo(challenge){
 const bingo=validateBingo(challenge.bingo),slots=challenge.roster.map(c=>({...c,wins:0,losses:0,attempts:0,duration:0,completedAt:null,skippedAt:null,joker:false,matches:[]}));
 const byKey=new Map(slots.map(s=>[s.key,s])),activity=[],jokerChampions=new Set();let ignored=0,completedAt=null,jokerUsed=false;
 const events=[...Object.values(challenge.matches||{}).map(m=>({at:m.end,m})),...(challenge.jokerClaim?[{at:challenge.jokerClaim.at,claim:challenge.jokerClaim}]:[])].sort((a,b)=>a.at-b.at||(a.m&&!b.m?-1:!a.m&&b.m?1:0)||(a.m&&b.m?(a.m.start-b.m.start||a.m.id.localeCompare(b.m.id)):0));
 for(const event of events){
  if(completedAt!==null)break;
  if(event.claim){const slot=byKey.get(event.claim.key);if(bingo.joker&&!jokerUsed&&jokerChampions.size>=BINGO_JOKER_WINS&&slot&&slot.completedAt===null){slot.completedAt=event.at;slot.joker=true;jokerUsed=true;}else if(bingo.joker&&!jokerUsed&&jokerChampions.size>=BINGO_JOKER_WINS&&slot){/* A late verified match can fill the chosen tile first; the joker remains spent. */jokerUsed=true;}}
  else{
   const m=event.m,slot=byKey.get(m.championId);let reason=matchReason(m,challenge);
   if(!reason&&!slot){if(bingo.joker&&m.win&&!jokerChampions.has(m.championId)&&jokerChampions.size<BINGO_JOKER_WINS){jokerChampions.add(m.championId);activity.push({...m,eligible:true,reason:'Joker progress'});}else reason='Champion is not on your bingo board';if(!reason)continue;}
   if(!reason&&slot.completedAt!==null)reason='Square already complete';
   if(reason){ignored++;activity.push({...m,eligible:false,reason});continue;}
   slot.attempts++;slot.wins+=Number(m.win);slot.losses+=Number(!m.win);slot.duration+=Number(m.duration)||0;slot.matches.push(m.id);
   activity.push({...m,eligible:true,reason:m.win?'Square completed':'Loss — try again'});
   if(m.win)slot.completedAt=m.end;
  }
  if(bingoGoal(slots,bingo).finished)completedAt=event.at;
 }
 const goal=bingoGoal(slots,bingo),completed=slots.filter(s=>s.completedAt!==null).length;
 return {...goal,slots,index:completed,current:null,completed,skipped:0,remaining:slots.length-completed,ignored,completedAt,jokerWins:jokerChampions.size,jokerUsed,jokerAvailable:bingo.joker&&!jokerUsed&&!goal.finished&&jokerChampions.size>=BINGO_JOKER_WINS,
 wins:slots.reduce((a,s)=>a+s.wins,0),losses:slots.reduce((a,s)=>a+s.losses,0),attempts:slots.reduce((a,s)=>a+s.attempts,0),duration:slots.reduce((a,s)=>a+s.duration,0),activity:activity.reverse()};
}
export function validatePreferences(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid preferences.');
  const mode=input.mode??'ranked',role=input.role??'JUNGLE';
  if(!MODES.some(m=>m.id===mode)||!PREFERRED_ROLES.some(r=>r.id===role))throw Error('Invalid default mode or role.');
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
export function createChallenge({rules, roster, account, patch, name, pool={}, type='az', bingo, storyId, preferences={}, now=Date.now(), id=globalThis.crypto.randomUUID(), random=Math.random}) {
  validateRules(rules);
  if (!account?.puuid || !account?.region) throw Error('Connect a Riot account first.');
  if (!roster?.length) throw Error('The champion roster is unavailable.');
  if(!['az','bingo','yuumi','story'].includes(type))throw Error('Select a valid challenge type.');
  if(fixedType(type)){
   const fixed=fixedObjective(type,roster,storyId);
   if(rules.condition!=='wins'||rules.target!==1||rules.roles.length!==ROLES.length||!ROLES.every(r=>rules.roles.includes(r.id)))throw Error('This challenge requires one win in each assigned role.');
   return {id,type,name:cleanName(name??fixed.name),...(fixed.story?{story:fixed.story}:{}),status:'active',account:{...account},patch,startedAt:now,rules:{...rules,roles:[...rules.roles]},roster:fixed.roster,pool:{excluded:[],start:null},matches:{},pauses:[],skips:[],lastSync:null};
  }
  const normalized=type==='bingo'?eligibleBingoPool(roster,pool,preferences):normalizePool(pool,roster);
  const settings=type==='bingo'?validateBingo(bingo):null;
  if(settings&&(rules.condition!=='wins'||rules.target!==1))throw Error('Bingo squares require one victory.');
  if(settings&&normalized.roster.length<settings.size**2)throw Error('Not enough enabled champions for this board. Choose a smaller board or enable more champions.');
  const board=settings?shuffleRoster(normalized.roster,random).slice(0,settings.size**2):normalized.roster;
  return { id, type, name:cleanName(name??(settings?BINGO_NAME:DEFAULT_NAME)),...(settings?{bingo:settings}:{}), status:'active', account:{...account}, patch, startedAt:now, rules:{...rules,roles:[...rules.roles]}, roster:board, pool:normalized.pool, matches:{}, pauses:[], skips:[], lastSync: null };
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
export function evaluateYuumi(challenge){
 const slots=challenge.roster.map(c=>({...c,wins:0,losses:0,attempts:0,duration:0,completedAt:null,skippedAt:null,matches:[]}));
 const activity=[];let ignored=0,completedAt=null;
 const events=Object.values(challenge.matches||{}).sort((a,b)=>a.end-b.end||a.start-b.start||a.id.localeCompare(b.id));
 for(const m of events){
  if(slots.every(s=>s.completedAt!==null))break;
  const slot=slots.find(s=>s.role===m.role);let reason=matchReason(m,challenge);
  if(!reason&&(!slot||m.championId!==slot.key))reason='Play Yuumi in one of the five roles';
  if(!reason&&slot.completedAt!==null)reason='Role already completed';
  if(reason){ignored++;activity.push({...m,eligible:false,reason});continue;}
  slot.attempts++;slot.wins+=Number(m.win);slot.losses+=Number(!m.win);slot.duration+=Number(m.duration)||0;slot.matches.push(m.id);
  if(m.win){slot.completedAt=m.end;completedAt=m.end;}
  activity.push({...m,eligible:true,reason:m.win?'Role completed':'Loss — try again'});
 }
 const completed=slots.filter(s=>s.completedAt!==null).length,finished=completed===slots.length;
 return {slots,index:completed,current:null,finished,completed,skipped:0,remaining:slots.length-completed,ignored,completedAt:finished?completedAt:null,wins:slots.reduce((a,s)=>a+s.wins,0),losses:slots.reduce((a,s)=>a+s.losses,0),attempts:slots.reduce((a,s)=>a+s.attempts,0),duration:slots.reduce((a,s)=>a+s.duration,0),activity:activity.reverse()};
}
export function evaluate(challenge) {
  if(challenge.type==='bingo')return evaluateBingo(challenge);
  if(challenge.type==='yuumi')return evaluateYuumi(challenge);
  const slots = challenge.roster.map(c => ({...c, wins:0, losses:0, attempts:0, duration:0, completedAt:null, skippedAt:null, matches:[]}));
  let index=0, ignored=0, lastCompletion=challenge.startedAt;
  const events=[...Object.values(challenge.matches||{}).map(m=>({at:m.end,m})),...(challenge.skips||[]).map(s=>({at:s.at,s}))].sort((a,b)=>a.at-b.at||(a.m&&!b.m?-1:!a.m&&b.m?1:0)||(a.m&&b.m?(a.m.start-b.m.start||a.m.id.localeCompare(b.m.id)):0));
  const activity=[];
  for (const event of events) {
    const slot=slots[index];
    if(event.s){if(!fixedType(challenge.type)&&slot&&slot.key===event.s.key){slot.skippedAt=event.at;lastCompletion=event.at;index++;}continue;}
    const m=event.m;
    if(!slot)continue;
    let reason=matchReason(m,challenge);
    if(!reason&&m.start<lastCompletion)reason='Started before previous champion was completed or skipped';
    if(!reason&&m.championId!==slot.key)reason='Different champion (expected '+slot.name+')';
    if(!reason&&slot.role&&m.role!==slot.role)reason='Wrong role (expected '+(ROLES.find(r=>r.id===slot.role)?.label||slot.role)+')';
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
    case 'joker':{
      if(c.type!=='bingo'||status!=='active'||!p.jokerAvailable||c.jokerClaim||!p.slots.some(s=>s.key===input.key&&s.completedAt===null))throw Error('Earn your joker first and choose an unfinished square.');
      return {...c,jokerClaim:{key:input.key,at:now}};
    }
    case 'skip':{
      if(c.type==='bingo')throw Error('Bingo squares cannot be skipped.');
      if(fixedType(c.type))throw Error('Required roles or story chapters cannot be skipped.');
      if(status!=='active'||!p.current||input.key!==p.current.key||input.reason!=='unowned')throw Error('Only the current champion can be skipped as not owned. Refresh and retry.');
      return {...c,skips:[...(c.skips||[]),{key:p.current.key,at:now,reason:'unowned'}]};
    }
    default:throw Error('Unknown challenge action.');
  }
}
export function restartChallenge(c,now=Date.now(),id=globalThis.crypto.randomUUID()){
  const {jokerClaim,...original}=c;return {...original,id,startedAt:now,status:'active',matches:{},pauses:[],skips:[],lastSync:null};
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

