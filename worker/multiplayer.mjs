import {cleanName,validateRules,normalizePool,eligibleBingoPool,validateBingo,BINGO_NAME,YUUMI_NAME,fixedObjective,ROLES,evaluate,matchReason,changeChallenge} from '../engine.js';
import {HttpError} from './riot.mjs';
import {syncRow} from './sync.mjs';
import {uuid} from './auth.mjs';
export function lobbyConfig(input,roster,patch,preferences={}){
  if(!['race','coop'].includes(input?.mode))throw new HttpError(400,'Choose Race or Co-op.');
  try{validateRules(input.rules);const type=input.type??'az';if(!['az','bingo','yuumi'].includes(type))throw Error('Choose a valid challenge.');
    if(type==='yuumi'){
      if(input.mode!=='race'||input.rules.condition!=='wins'||input.rules.target!==1||input.rules.roles.length!==ROLES.length||!ROLES.every(r=>input.rules.roles.includes(r.id)))throw Error('Yuumi multiplayer is a race to win in all five roles.');
      const fixed=fixedObjective(type,roster);
      return {type,mode:'race',name:cleanName(input.name??YUUMI_NAME),rules:{mode:input.rules.mode,roles:ROLES.map(r=>r.id),condition:'wins',target:1},roster:fixed.roster,pool:{excluded:[],start:null},patch};
    }
    const bingo=type==='bingo'?validateBingo(input.bingo):null;
    if(bingo&&(input.mode!=='race'||input.rules.condition!=='wins'||input.rules.target!==1))throw Error('Bingo multiplayer is a competitive race with one win per square.');
    const {roster:eligible,pool}=bingo?eligibleBingoPool(roster,input.pool||{},preferences):normalizePool(input.pool||{},roster);
    if(bingo&&eligible.length<bingo.size**2)throw Error('Not enough enabled champions. Choose a smaller bingo board.');
    const {mode,roles,condition,target}=input.rules;return {mode:input.mode,name:cleanName(input.name??(bingo?BINGO_NAME:undefined)),...(bingo?{type,bingo}:{}),rules:{mode,roles,condition,target},roster:eligible,pool,patch};
  }catch(e){throw new HttpError(400,e.message)}
}
function info(p,bingo=false,yuumi=false){return {completed:p.completed,index:p.index,finished:p.finished,wins:p.wins,losses:p.losses,attempts:p.attempts,current:p.current?{key:p.current.key,id:p.current.id,name:p.current.name,wins:p.current.wins,attempts:p.current.attempts}:null,completedAt:p.finished?(bingo||yuumi?p.completedAt:p.slots.at(-1)?.completedAt??null):null,...(yuumi?{slots:p.slots.map(({key,id,name,role,completedAt,wins,attempts})=>({key,id,name,role,completedAt,wins,attempts}))}:{}),...(bingo?{slots:p.slots.map(({key,id,name,completedAt,joker})=>({key,id,name,completedAt,joker})),winningCells:p.winningCells,lineCount:p.lineCount,toBingo:p.toBingo,jokerWins:p.jokerWins,jokerAvailable:p.jokerAvailable,jokerUsed:p.jokerUsed}:{})};}
// Riot games can take time to appear. Finish only after every connected contender
// has finished a scan covering the provisional winning time plus a short grace period.
export const BINGO_SETTLE_MS=120000;
export function bingoRaceFinished(members){
 const contenders=members.filter(m=>!m.forfeited_at&&m.run&&m.run.unlinked_active==null);
 const times=contenders.map(m=>m.run.progress||evaluate(m.run.challenge)).filter(p=>p.finished&&Number.isFinite(p.completedAt)).map(p=>p.completedAt);
 if(!times.length)return false;const first=Math.min(...times);
 return contenders.every(m=>{const r=m.run,p=r.progress||evaluate(r.challenge);return !r.scan&&(!r.active&&p.finished||Number(r.cursor)*1000>=first+BINGO_SETTLE_MS);});
} 
// Co-op uses the full verified history, not each collector's individual completion.
// A single game on a champion counts once even if two lobby members played that champion.
export function cooperativeProgress(snapshot){
  const matches={},challenge={roster:snapshot.config.roster,rules:snapshot.config.rules,startedAt:Date.parse(snapshot.started_at),pauses:[],skips:[]};
  for(const member of snapshot.members){
    for(const m of Object.values(member.run?.challenge?.matches||{})){
      if(matchReason(m,challenge))continue;
      const key=m.id+':'+m.championId;
      if(!matches[key]||(!matches[key].win&&m.win))matches[key]={...m,id:key,member:member.owner_id};
    }
  }
  return evaluate({...challenge,matches});
}
export function lobbyView(snapshot,owner){
  if(!snapshot)throw new HttpError(404,'Lobby not found.');
  const {config,members}=snapshot,bingo=config.type==='bingo',result=bingo&&snapshot.status==='finished'?config.bingoResult:null,team=config.mode==='coop'&&snapshot.started_at?cooperativeProgress(snapshot):null;
  const players=members.map(m=>{
    const progress=m.run?(m.run.progress||evaluate(m.run.challenge)):null;
    const contribution=team?team.activity.filter(game=>game.eligible&&game.member===m.owner_id):[];
    return {contribution:{games:contribution.length,wins:contribution.filter(game=>game.win).length},name:m.account.gameName,tag:m.account.tagLine,you:m.owner_id===owner,host:m.owner_id===snapshot.host_id,ready:m.ready,forfeited:!!m.forfeited_at,progress:progress?info(progress,bingo,config.type==='yuumi'):null,...(bingo?{disconnected:m.run?.unlinked_active!=null,winner:!!result?.winners?.includes(m.owner_id)}:{}),lastSync:m.run?.challenge.lastSync||null,syncError:!!m.run?.sync_error};
  });
  if(config.mode==='race')players.sort((a,b)=>Number(!!b.winner)-Number(!!a.winner)||Number(a.forfeited||a.disconnected)-Number(b.forfeited||b.disconnected)||Number(!!b.progress?.finished)-Number(!!a.progress?.finished)||(a.progress?.completedAt&&b.progress?.completedAt?a.progress.completedAt-b.progress.completedAt:0)||(bingo?(a.progress?.toBingo??Infinity)-(b.progress?.toBingo??Infinity):0)||(b.progress?.completed||0)-(a.progress?.completed||0));
  const contenders=members.filter(m=>!m.forfeited_at),finished=!!(bingo?(snapshot.status==='finished'||bingoRaceFinished(members)):(team?.finished||(config.mode==='race'&&contenders.length&&contenders.every(m=>m.run&&!m.run.active&&!m.run.scan&&(m.run.progress||evaluate(m.run.challenge)).finished)))); 
  const me=players.find(p=>p.you);
  return {id:snapshot.id,status:snapshot.status,mode:config.mode,type:bingo?'bingo':config.type==='yuumi'?'yuumi':'az',...(bingo?{bingo:config.bingo}:{}),name:config.name,code:snapshot.status==='waiting'?snapshot.code:null,startedAt:snapshot.started_at,host:snapshot.host_id===owner,ready:me?.ready||false,forfeited:me?.forfeited||false,rules:config.rules,patch:config.patch,roster:config.roster,players,team:team?info(team):null,finished};
}
export async function readLobby(store,id,owner){
  let snapshot=await store.lobbySnapshot(id,owner),view=lobbyView(snapshot,owner);
  if(view.status==='active'&&view.type==='bingo'&&!view.finished){const winner=view.players.find(p=>!p.forfeited&&!p.disconnected&&p.progress?.finished);if(winner&&(snapshot.config.settleAt!==winner.progress.completedAt||snapshot.members.some(m=>{const r=m.run,t=winner.progress.completedAt+BINGO_SETTLE_MS;return r?.active&&r.unlinked_active==null&&!m.forfeited_at&&!r.scan&&!r.sync_error&&Number(r.cursor)*1000<t&&Date.parse(r.next_sync)>Math.max(Date.now(),Math.ceil(t/1000)*1000,r.last_attempt?Date.parse(r.last_attempt)+180000:0)+1000;}))){try{await store.lobbyAction('settle',{id},owner)}catch(e){if(!(e instanceof HttpError)||e.status!==409)throw e;}}}
  if(view.status==='active'&&view.finished){try{await store.lobbyAction('finish',{id},owner);}catch(e){if(!(e instanceof HttpError)||e.status!==409)throw e;}snapshot=await store.lobbySnapshot(id,owner);view=lobbyView(snapshot,owner);}
  return view;
}
export async function multiplayerRoute({path,method,store,riot,owner,readBody,clock,opt}){
  if(path==='/api/lobbies'&&method==='GET')return {data:{lobbies:await store.lobbyList()}};
  if(path==='/api/lobbies'&&method==='POST'){
    const input=await readBody();if(!['race','coop'].includes(input?.mode))throw new HttpError(400,'Choose Race or Co-op.');
    const {roster,patch}=await riot.roster();const config=lobbyConfig(input,roster,patch,input.type==='bingo'?(await store.preferences())||{}:{});
    const {id}=await store.lobbyAction('create',{config});return {data:await readLobby(store,id,owner),status:201};
  }
  if(path==='/api/lobbies/join'&&method==='POST'){
    const input=await readBody(),code=String(input?.code||'').trim().toUpperCase().replace(/[-\s]/g,'');
    if(!/^[A-F0-9]{12}$/.test(code))throw new HttpError(400,'Enter a valid 12-character invite code.');
    const {id}=await store.lobbyAction('join',{code});return {data:await readLobby(store,id,owner)};
  }
  const match=path.match(/^\/api\/lobbies\/([^/]+)(?:\/(ready|start|leave|sync|joker|hide))?$/);
  if(!match||!uuid.test(match[1]))throw new HttpError(404,'Lobby endpoint not found.');
  const [,id,action]=match;
  if(!action&&method==='GET')return {data:await readLobby(store,id,owner)};
  if(!action||method!=='POST')throw new HttpError(404,'Lobby endpoint not found.');
  if(action==='hide'){
    await store.hideLobby(id);
    return {data:{lobbies:await store.lobbyList()}};
  }
  if(action==='joker'){
    const input=await readBody(),snapshot=await store.lobbySnapshot(id,owner);if(!snapshot)throw new HttpError(404,'Lobby not found.');
    const member=snapshot.members.find(m=>m.owner_id===owner);
    if(snapshot.status!=='active'||snapshot.config.type!=='bingo'||member?.forfeited_at||!member?.run)throw new HttpError(409,'You are not actively playing bingo.');
    const row=await store.get(member.run.id);if(!row)throw new HttpError(404,'Challenge not found.');
    const now=clock();let challenge;try{challenge=changeChallenge(row.challenge,{action:'joker',key:input?.key},now)}catch(e){throw new HttpError(400,e.message)}
    const saved=await store.update(row,{challenge,active:!evaluate(challenge).finished||Boolean(row.scan),cursor:row.cursor,scan:row.scan,next_sync:row.next_sync,sync_error:row.sync_error,idle_checks:row.idle_checks||0});
    if(!saved)throw new HttpError(409,'Challenge changed during synchronization. Refresh and retry.');
  }else if(action==='sync'){
    const snapshot=await store.lobbySnapshot(id,owner);if(!snapshot)throw new HttpError(404,'Lobby not found.');
    const member=snapshot.members.find(m=>m.owner_id===owner);
    if(snapshot.status!=='active'||member?.forfeited_at||!member?.run)throw new HttpError(409,'You are not actively playing this challenge.');
    const row=await store.get(member.run.id);if(row)await syncRow(store,riot,row,clock(),{manual:true,opt});
  }else{
    const input=action==='ready'?await readBody():{};
    if(action==='ready'&&typeof input?.ready!=='boolean')throw new HttpError(400,'Choose ready or not ready.');
    const result=await store.lobbyAction(action,{id,ready:input.ready});if(result.left)return {data:{left:true}};
  }
  return {data:await readLobby(store,id,owner)};
}

