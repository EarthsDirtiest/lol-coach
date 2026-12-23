import {evaluate,mergeMatches,stateOf} from '../engine.js';
import {HttpError} from './riot.mjs';
import {compactProgress,delayForIdle} from './optimization.mjs';
const OVERLAP=48*3600, BATCH=8;
const iso=t=>new Date(t).toISOString();
export function publicChallenge(row,opt=false,summary=false) {
  if(!opt)return {...row.challenge,progress:evaluate(row.challenge),syncError:row.sync_error||'',syncPending:Boolean(row.scan)};
  const {matches,...metadata}=row.challenge;
  const progress=row.progress||compactProgress(row.challenge);
  if(summary){const {roster,...small}=metadata;const {slots,activity,...brief}=progress;return {...small,rosterCount:small.rosterCount||roster?.length||0,progress:brief,syncError:row.sync_error||'',syncPending:Boolean(row.scan),nextSync:row.next_sync};}
  return {...metadata,progress,syncError:row.sync_error||'',syncPending:Boolean(row.scan),nextSync:row.next_sync,idleChecks:row.idle_checks||0,lastAttempt:row.last_attempt||null};
}
// A compare-and-swap lease claims the row before network calls; crashed invocations retry after expiry.
export async function syncRow(store,riot,row,now=Date.now(),{manual=false,opt=Boolean(store.optimization)}={}) {
  const early=opt&&manual&&!row.sync_error&&(!row.last_attempt||now-Date.parse(row.last_attempt)>=180000);
  if(stateOf(row.challenge)!=='active'||!row.active||(Date.parse(row.next_sync)>now&&!early))return row;
  let locked=await store.update(row,{next_sync:iso(now+180000),...(opt?{last_attempt:iso(now)}:{})});
  if(!locked)return await store.get(row.id);
  // Optimized rows have metadata only; preserve the revision-checked, hydrated history.
  if(opt)locked={...locked,challenge:row.challenge};
  let challenge=locked.challenge,scan=locked.scan;
  try {
    if(!scan)scan={since:Math.max(Math.floor(challenge.startedAt/1000), (locked.cursor||0)-OVERLAP),end:Math.floor(now/1000),offset:0,ids:null,more:false,...(opt?{newCount:0}:{})};
    if(scan.ids===null){
      const ids=await riot.ids(challenge.account,scan.since,scan.end,scan.offset);
      scan={...scan,ids:[...new Set(ids.filter(id=>!Object.hasOwn(challenge.matches||{},id)))],more:ids.length===20,offset:scan.offset+ids.length};
    }
    for(const id of scan.ids.slice(0,opt?5:BATCH)){
      const match=await riot.match(challenge.account,id);
      challenge=mergeMatches(challenge,[match]);
      scan={...scan,ids:scan.ids.slice(1),...(opt?{newCount:(scan.newCount||0)+1}:{})};
    }
    if(!scan.ids.length&&scan.more)scan={...scan,ids:null};
    const complete=scan.ids!==null&&!scan.ids.length&&!scan.more;
    const cursor=complete?scan.end:locked.cursor;
    const idleChecks=complete?((scan.newCount||0)>0?0:Math.min(5,(locked.idle_checks||0)+1)):(locked.idle_checks||0);
    if(complete)challenge={...challenge,lastSync:now};
    const delay=opt?(complete?(idleChecks?delayForIdle(idleChecks):180000):60000):(complete?120000:60000);
    return await store.update(locked,{challenge,scan:complete?null:scan,cursor,active:!complete||!evaluate(challenge).finished,next_sync:iso(now+delay),sync_error:null,...(opt?{idle_checks:idleChecks}:{})})||await store.get(row.id);
  }catch(e){
    const delay=Math.max(120,e instanceof HttpError?e.retry:0)*1000;
    return await store.update(locked,{challenge,scan,next_sync:iso(now+delay),sync_error:e instanceof HttpError?e.message:'Match sync temporarily unavailable.'})||await store.get(row.id);
  }
}
