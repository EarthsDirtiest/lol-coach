import {evaluate,mergeMatches} from '../engine.js';
import {HttpError} from './riot.mjs';
const OVERLAP=48*3600, BATCH=8;
const iso=t=>new Date(t).toISOString();
export function publicChallenge(row) {
  return {...row.challenge,progress:evaluate(row.challenge),syncError:row.sync_error||'',syncPending:Boolean(row.scan)};
}
// Claim with compare-and-swap before network calls; a crashed invocation can retry after lease expiry.
export async function syncRow(store,riot,row,now=Date.now()) {
  if(!row.active||Date.parse(row.next_sync)>now)return row;
  let locked=await store.update(row,{next_sync:iso(now+180000)});
  if(!locked)return await store.get(row.id);
  let challenge=locked.challenge,scan=locked.scan;
  try {
    if(!scan)scan={since:Math.max(Math.floor(challenge.startedAt/1000), (locked.cursor||0)-OVERLAP),end:Math.floor(now/1000),offset:0,ids:null,more:false};
    if(scan.ids===null){
      const ids=await riot.ids(challenge.account,scan.since,scan.end,scan.offset);
      scan={...scan,ids:ids.filter(id=>!Object.hasOwn(challenge.matches,id)),more:ids.length===20,offset:scan.offset+ids.length};
    }
    for(const id of scan.ids.slice(0,BATCH)){
      const match=await riot.match(challenge.account,id);
      challenge=mergeMatches(challenge,[match]);
      scan={...scan,ids:scan.ids.slice(1)};
    }
    if(!scan.ids.length&&scan.more)scan={...scan,ids:null};
    const complete=scan.ids!==null&&!scan.ids.length&&!scan.more;
    const cursor=complete?scan.end:locked.cursor;
    if(complete)challenge={...challenge,lastSync:now};
    return await store.update(locked,{challenge,scan:complete?null:scan,cursor,active:!complete||!evaluate(challenge).finished,next_sync:iso(now+(complete?120000:60000)),sync_error:null})||await store.get(row.id);
  }catch(e){
    const delay=Math.max(120,e instanceof HttpError?e.retry:0)*1000;
    return await store.update(locked,{challenge,scan,next_sync:iso(now+delay),sync_error:e instanceof HttpError?e.message:'Match sync temporarily unavailable.'})||await store.get(row.id);
  }
}
