import {evaluate} from '../engine.js';
export const optimized=env=>env.AUTH_ENABLED==='true'&&env.OPTIMIZATION_ENABLED==='true';
export const isAdmin=(env,ownerId)=>Boolean(ownerId)&&String(env.AUTH_ADMIN_USER_IDS||'').split(',').map(s=>s.trim().toLowerCase()).includes(ownerId.toLowerCase());
export function compactProgress(challenge){
  const progress=evaluate(challenge);
  // Individual match IDs and old activity remain in the database, not each dashboard response.
  return {...progress,slots:progress.slots.map(({matches,...slot})=>slot),current:progress.current?(({matches,...slot})=>slot)(progress.current):null,activity:progress.activity.slice(0,60)};
}
export function delayForIdle(idleChecks){
  return Math.min(60,5*2**Math.max(0,idleChecks-1))*60000;
}
