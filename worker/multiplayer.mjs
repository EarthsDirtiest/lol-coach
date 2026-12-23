import {cleanName,validateRules,normalizePool,evaluate,matchReason} from '../engine.js';
import {HttpError} from './riot.mjs';
import {syncRow} from './sync.mjs';
import {uuid} from './auth.mjs';
export function lobbyConfig(input,roster,patch){
  if(!['race','coop'].includes(input?.mode))throw new HttpError(400,'Choose Race or Co-op.');
  try{validateRules(input.rules);const {roster:eligible,pool}=normalizePool(input.pool||{},roster);
    const {mode,roles,condition,target}=input.rules;return {mode:input.mode,name:cleanName(input.name),rules:{mode,roles,condition,target},roster:eligible,pool,patch};
  }catch(e){throw new HttpError(400,e.message)}
}
function info(p){return {completed:p.completed,index:p.index,finished:p.finished,wins:p.wins,losses:p.losses,attempts:p.attempts,current:p.current?{key:p.current.key,id:p.current.id,name:p.current.name,wins:p.current.wins,attempts:p.current.attempts}:null,completedAt:p.finished?p.slots.at(-1)?.completedAt??null:null};}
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
  const {config,members}=snapshot,team=config.mode==='coop'&&snapshot.started_at?cooperativeProgress(snapshot):null;
  const players=members.map(m=>{
    const progress=m.run?(m.run.progress||evaluate(m.run.challenge)):null;
    const contribution=team?team.activity.filter(game=>game.eligible&&game.member===m.owner_id):[];
    return {contribution:{games:contribution.length,wins:contribution.filter(game=>game.win).length},name:m.account.gameName,tag:m.account.tagLine,you:m.owner_id===owner,host:m.owner_id===snapshot.host_id,ready:m.ready,forfeited:!!m.forfeited_at,progress:progress?info(progress):null,lastSync:m.run?.challenge.lastSync||null,syncError:!!m.run?.sync_error};
  });
  if(config.mode==='race')players.sort((a,b)=>Number(a.forfeited)-Number(b.forfeited)||Number(!!b.progress?.finished)-Number(!!a.progress?.finished)||(a.progress?.completedAt&&b.progress?.completedAt?a.progress.completedAt-b.progress.completedAt:0)||(b.progress?.completed||0)-(a.progress?.completed||0));
  const contenders=members.filter(m=>!m.forfeited_at),finished=!!(team?.finished||(config.mode==='race'&&contenders.length&&contenders.every(m=>m.run&&!m.run.active&&!m.run.scan&&(m.run.progress||evaluate(m.run.challenge)).finished))); 
  const me=players.find(p=>p.you);
  return {id:snapshot.id,status:snapshot.status,mode:config.mode,name:config.name,code:snapshot.status==='waiting'?snapshot.code:null,startedAt:snapshot.started_at,host:snapshot.host_id===owner,ready:me?.ready||false,forfeited:me?.forfeited||false,rules:config.rules,patch:config.patch,roster:config.roster,players,team:team?info(team):null,finished};
}
export async function readLobby(store,id,owner){
  let snapshot=await store.lobbySnapshot(id,owner),view=lobbyView(snapshot,owner);
  if(view.status==='active'&&view.finished){try{await store.lobbyAction('finish',{id},owner);}catch(e){if(!(e instanceof HttpError)||e.status!==409)throw e;}snapshot=await store.lobbySnapshot(id,owner);view=lobbyView(snapshot,owner);}
  return view;
}
export async function multiplayerRoute({path,method,store,riot,owner,readBody,clock,opt}){
  if(path==='/api/lobbies'&&method==='GET')return {data:{lobbies:await store.lobbyList()}};
  if(path==='/api/lobbies'&&method==='POST'){
    const input=await readBody();if(!['race','coop'].includes(input?.mode))throw new HttpError(400,'Choose Race or Co-op.');
    const {roster,patch}=await riot.roster();const config=lobbyConfig(input,roster,patch);
    const {id}=await store.lobbyAction('create',{config});return {data:await readLobby(store,id,owner),status:201};
  }
  if(path==='/api/lobbies/join'&&method==='POST'){
    const input=await readBody(),code=String(input?.code||'').trim().toUpperCase().replace(/[-\s]/g,'');
    if(!/^[A-F0-9]{12}$/.test(code))throw new HttpError(400,'Enter a valid 12-character invite code.');
    const {id}=await store.lobbyAction('join',{code});return {data:await readLobby(store,id,owner)};
  }
  const match=path.match(/^\/api\/lobbies\/([^/]+)(?:\/(ready|start|leave|sync))?$/);
  if(!match||!uuid.test(match[1]))throw new HttpError(404,'Lobby endpoint not found.');
  const [,id,action]=match;
  if(!action&&method==='GET')return {data:await readLobby(store,id,owner)};
  if(!action||method!=='POST')throw new HttpError(404,'Lobby endpoint not found.');
  if(action==='sync'){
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
