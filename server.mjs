import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {timingSafeEqual} from 'node:crypto';
import {normalizeMatch} from './engine.js';
const root=new URL('./',import.meta.url);
const regionSet=new Set(['europe','americas','asia','sea']);
const staticFiles=new Map([
  ['/','index.html'],['/index.html','index.html'],['/styles.css','styles.css'],['/app.js','app.js'],['/engine.js','engine.js'],['/vendor/supabase-2.120.1.js','vendor/supabase-2.120.1.js'],
  ...['frozen-pass.webp', 'forgotten-grove.webp', 'silent-watchtower.webp', 'city-of-shadows.webp', 'homeward-bound.webp', 'epilogue.webp', 'cormorant-bold.woff', 'noto-serif.woff', 'cormorant-license.txt', 'noto-serif-license.txt'].map(name=>['/assets/story/'+name,'assets/story/'+name])
]);
const mime={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',webp:'image/webp',woff:'font/woff',txt:'text/plain; charset=utf-8'};
class HttpError extends Error{constructor(status,message){super(message);this.status=status}}
function region(q){const r=q.get('region');if(!regionSet.has(r))throw new HttpError(400,'Invalid match region.');return r}
function puuid(q){const value=q.get('puuid');if(!value||!/^[a-zA-Z0-9_-]{78}$/.test(value))throw new HttpError(400,'Invalid Riot PUUID.');return value}
function bounded(q,name,min,max){const raw=q.get(name),n=Number(raw);if(raw===null||!Number.isInteger(n)||n<min||n>max)throw new HttpError(400,'Invalid '+name+'.');return n}
function equal(a,b){const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y)}
export function createAppServer({riotKey='',accessToken='',allowedOrigin='',fetcher=fetch}={}){
 async function riot(r,path){if(!riotKey)throw new HttpError(503,'Riot API key is not configured on the backend.');const response=await fetcher('https://'+r+'.api.riotgames.com'+path,{headers:{'X-Riot-Token':riotKey},signal:AbortSignal.timeout(20000)});
  if(!response.ok){const status=response.status;if(status===429)throw new HttpError(429,'Riot rate limit reached. Retry after '+(response.headers.get('Retry-After')||'a short wait')+' seconds.');if(status===401||status===403)throw new HttpError(403,'Riot rejected the API key. Check that the key is active and approved for this product.');if(status===404)throw new HttpError(404,'Riot could not find this account or match. Verify the Riot ID and region.');throw new HttpError(502,'Riot API is temporarily unavailable ('+status+').')}
  return response.json();
 }
 return createServer(async(req,res)=>{
  const origin=req.headers.origin;
  const cors=origin&&origin===allowedOrigin?{'Access-Control-Allow-Origin':origin,'Vary':'Origin'}:{};
  const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...cors});res.end(JSON.stringify(data))};
  try{
   const url=new URL(req.url,'http://localhost'),q=url.searchParams;
   if(req.method==='OPTIONS'&&url.pathname.startsWith('/api/')){if(!cors['Access-Control-Allow-Origin'])return json(403,{error:'Origin not allowed.'});res.writeHead(204,{...cors,'Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'Authorization','Access-Control-Max-Age':'600'});return res.end()}
   if(req.method!=='GET')return json(405,{error:'Method not allowed.'});
   if(url.pathname.startsWith('/api/')){
    if(origin&&origin!==allowedOrigin&&origin!==('http://'+req.headers.host)&&origin!==('https://'+req.headers.host))throw new HttpError(403,'Origin not allowed.');
    if(accessToken&&!equal(req.headers.authorization,'Bearer '+accessToken))throw new HttpError(401,'Backend access token missing or incorrect. Check Settings.');
    if(url.pathname==='/api/account'){
      const r=region(q),name=q.get('name')?.trim(),tag=q.get('tag')?.trim();
      if(!name||name.length>32||!tag||tag.length>12)throw new HttpError(400,'Invalid Riot ID.');
      const a=await riot(r==='sea'?'asia':r,'/riot/account/v1/accounts/by-riot-id/'+encodeURIComponent(name)+'/'+encodeURIComponent(tag));
      return json(200,{puuid:a.puuid,gameName:a.gameName||name,tagLine:a.tagLine||tag,region:r});
    }
    if(url.pathname==='/api/match-ids'){
      const r=region(q),p=puuid(q),max=Math.floor(Date.now()/1000)+60,since=bounded(q,'since',0,max),end=bounded(q,'end',since,max),start=bounded(q,'start',0,10000);
      const query=new URLSearchParams({startTime:String(since),endTime:String(end),start:String(start),count:'100'});
      const ids=await riot(r,'/lol/match/v5/matches/by-puuid/'+encodeURIComponent(p)+'/ids?'+query);
      if(!Array.isArray(ids))throw new HttpError(502,'Unexpected Riot match list.');
      return json(200,{ids});
    }
    if(url.pathname==='/api/match'){
      const r=region(q),p=puuid(q),id=q.get('id');if(!id||!/^[A-Z0-9]+_[0-9]+$/.test(id))throw new HttpError(400,'Invalid match ID.');
      const raw=await riot(r,'/lol/match/v5/matches/'+encodeURIComponent(id));
      return json(200,normalizeMatch(raw,p));
    }
    return json(404,{error:'Endpoint not found.'});
   }
   const name=staticFiles.get(url.pathname);if(!name)return json(404,{error:'Not found.'});
   const data=await readFile(new URL(name,root));res.writeHead(200,{'Content-Type':mime[name.split('.').pop()],'X-Content-Type-Options':'nosniff','Cache-Control':'no-cache','Referrer-Policy':'no-referrer'});res.end(data);
  }catch(e){if(e instanceof HttpError)return json(e.status,{error:e.message});console.error('Request failed:',e?.name||'Error');return json(502,{error:'Could not contact Riot. Check the backend connection and try again.'})}
 });
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
 const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||8787),token=process.env.API_ACCESS_TOKEN||'';
 if(!['127.0.0.1','localhost','::1'].includes(host)&&!token){console.error('Set API_ACCESS_TOKEN before exposing the server to the network.');process.exit(1)}
 createAppServer({riotKey:process.env.RIOT_API_KEY||'',accessToken:token,allowedOrigin:process.env.ALLOWED_ORIGIN||''}).listen(port,host,()=>console.log('Rift Odyssey available at http://'+host+':'+port));
}


