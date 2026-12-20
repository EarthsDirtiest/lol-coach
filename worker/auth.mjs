import {HttpError} from './riot.mjs';
export const authEnabled=env=>env.AUTH_ENABLED==='true';
export const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function publicAuthConfig(env){
  if(!authEnabled(env))return {enabled:false};
  const url=(env.SUPABASE_URL||'').replace(/\/$/,'');
  const key=env.SUPABASE_PUBLISHABLE_KEY||'';
  // Reject all other key types, including legacy JWTs and service secrets.
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))
    throw new HttpError(503,'User authentication is not configured.');
  return {enabled:true,url,key};
}
export async function verifyUser(request,env,fetcher){
  const {url,key}=publicAuthConfig(env);
  const authorization=request.headers.get('Authorization')||'';
  if(!/^Bearer [A-Za-z0-9_.-]+$/.test(authorization)||authorization.length>8192)throw new HttpError(401,'Please sign in.');
  let response;
  try{response=await fetcher(url+'/auth/v1/user',{headers:{apikey:key,Authorization:authorization},redirect:'manual',signal:AbortSignal.timeout(10000)})}
  catch{throw new HttpError(503,'Sign-in verification is temporarily unavailable.')}
  if([400,401,403].includes(response.status))throw new HttpError(401,'Your session expired. Please sign in again.');
  if(!response.ok)throw new HttpError(503,'Sign-in verification is temporarily unavailable.');
  const user=await response.json();
  if(!uuid.test(user.id||'')||user.role!=='authenticated'||!user.email_confirmed_at)throw new HttpError(401,'Please confirm your email and sign in.');
  const allowed=(env.AUTH_ALLOWED_EMAILS||'').split(',').map(email=>email.trim().toLowerCase()).filter(Boolean);
  if(env.AUTH_ALLOW_PUBLIC!=='true'&&!allowed.includes(String(user.email||'').toLowerCase()))
    throw new HttpError(403,'This account is not part of the private test group yet.');
  return user.id;
}
