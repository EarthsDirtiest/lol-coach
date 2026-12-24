import {HttpError} from './riot.mjs';
import {uuid} from './auth.mjs';
import {readLobby} from './multiplayer.mjs';
// Worker verified the signed-in user before dispatch. The RPC rechecks every
// ownership, friendship and waiting-lobby constraint transactionally.
export async function friendsRoute({path,method,store,owner,readBody}){
 if(path==='/api/friends'&&method==='GET')return {data:await store.friendList()};
 if(path!=='/api/friends/action'||method!=='POST')throw new HttpError(404,'Friends endpoint not found.');
 const input=await readBody(),action=input?.action;
 if(!['request','accept','decline','remove','invite','join','dismiss'].includes(action))throw new HttpError(400,'Unknown friends action.');
 let id=null,code=null,lobbyId=null;
 if(action==='request'){
  code=typeof input.code==='string'?input.code.trim().toUpperCase().replace(/[-\s]/g,''):'';
  if(!/^[A-F0-9]{24}$/.test(code))throw new HttpError(400,'Enter a valid 24-character friend code.');
 }else{
  id=input.id;
  if(!uuid.test(typeof id==='string'?id:''))throw new HttpError(400,'Invalid friendship or invitation.');
 }
 if(action==='invite'){
  lobbyId=input.lobbyId;
  if(!uuid.test(typeof lobbyId==='string'?lobbyId:''))throw new HttpError(400,'Invalid lobby.');
 }
 const result=await store.friendAction(action,{id,code,lobbyId});
 if(action==='join')return {data:{lobby:await readLobby(store,result.id,owner)}};
 return {data:await store.friendList()};
}
