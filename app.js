import {ROLES,PREFERRED_ROLES,MODES,CONDITIONS,BINGO_PATTERNS,BINGO_DEFAULT,BINGO_NAME,YUUMI_NAME,STORIES,fixedType,fixedObjective,BINGO_JOKER_WINS,validateBingo,normalizeRoster,validateRules,createChallenge,mergeMatches,evaluate,titleOf,stateOf,normalizePool,validatePreferences,changeChallenge,restartChallenge,cleanName} from './engine.js?v=20261224-story-art';
const $=s=>document.querySelector(s), app=$('#app'), modal=$('#modal');
const storageKey='rift-odyssey.v1';
function load(){try{return JSON.parse(localStorage.getItem(storageKey))||{}}catch{return {}}}
let persisted=load(), cloud=Boolean(persisted.cloud), localChallenges=Array.isArray(persisted.challenges)?persisted.challenges:[], challenges=cloud?[]:localChallenges, account=persisted.account||null;
let cloudLoading=false, optimizationActive=false, adminAllowed=false, adminLoading=false, adminData=null, adminError='', lastCloudRefresh=0;
const HOSTED_BACKEND=['riftodyssea.com','www.riftodyssea.com'].includes(location.hostname)?'https://api.riftodyssea.com':'https://lol-coach.rene-reuvekamp.workers.dev';
const hosted=['earthsdirtiest.github.io','riftodyssea.com','www.riftodyssea.com'].includes(location.hostname);
let authBooting=hosted, multiUser=false, authClient=null, authSession=null, authScreen='login', authError='', authNotice='', authEmail='', authBusy=false, authRecovery=false, authGeneration=0;
let authInitError='', remember=true, accessState='checking', approvals=null, approvalBusy=false;
let backend=Object.hasOwn(persisted,'backend')?persisted.backend:((location.hostname==='localhost'||location.hostname==='127.0.0.1')?'':(location.hostname.endsWith('.github.io')?null:location.origin));
let accessToken=sessionStorage.getItem('odyssey.access')||'';
let roster=Array.isArray(persisted.roster)?persisted.roster:[], patch=persisted.patch||'';
let selected=cloud?persisted.cloudSelected||null:challenges.find(c=>c.id===persisted.selected)?.id||challenges[0]?.id||null;
let preferences=(()=>{try{return validatePreferences(persisted.preferences||{})}catch{return validatePreferences({})}})(),qolReady=!hosted,preferencesBusy=false,reportList=[],showHistory=false,matchFilter='all',slotFilter='all',notifications=[],preferenceError='';
let archivedAccount=null,accountBusy=false,setupRequired=false,preferencesLoading=false,setupBusy=false,setupError='',setupRole='',setupMode='';
let friendsEnabled=false,specialChallenges=!hosted&&!cloud,friendState={code:null,friends:[],invites:[]},friendsLoading=false,friendsBusy=false,friendsError='',lastFriendsRefresh=0,storyMode='draft';
let lobby=null,lobbies=[],lobbyLoading=false,lobbyBusy=false,lobbyError='',lastLobbyRefresh=0;
let playerSearchDraft='',friendDraft='',friendEpoch=0,friendSnapshotKnown=false,friendsManualLoading=false,friendReadPromise=null,lobbyEpoch=0,lobbyRefreshing=false,lobbyLoadSeq=0;
let socialChannel=null,socialLive=false,socialDirtyFriends=true,socialDirtyLobby=true;
let view=selected?'challenge':'home', wizard=null, syncing=false, syncError='', rosterError='', syncMessage='', filter='', rosterExpanded=false, matchesExpanded=false;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const save=()=>{
  if(multiUser){
    // Do not store authenticated user data in legacy browser storage.
    persisted={...persisted,roster,patch};localStorage.setItem(storageKey,JSON.stringify(persisted));return;
  }
  if(!cloud)localChallenges=challenges;
  persisted={...persisted,challenges:localChallenges,account,backend,roster,patch,cloud,preferences,...(cloud?{cloudSelected:selected}:{selected})};
  localStorage.setItem(storageKey,JSON.stringify(persisted));
};
const roleText=roles=>roles.length===ROLES.length&&ROLES.every(r=>roles.includes(r.id))?'All roles':roles.map(id=>ROLES.find(r=>r.id===id)?.label||id).join(', ');
const modeText=id=>MODES.find(m=>m.id===id)?.label||id;
const ruleText=r=>r.target+' '+(r.condition==='wins'?(r.target===1?'win':'wins'):(r.target===1?'completed game':'completed games'))+' per champion';
const date=t=>new Date(t).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
const toast=msg=>{const el=$('#toast');el.textContent=msg;el.hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.hidden=true,4200)};
function asset(c,version=patch){return 'https://ddragon.leagueoflegends.com/cdn/'+encodeURIComponent(version)+'/img/champion/'+encodeURIComponent(c.id)+'.png'}
function splash(c){return 'https://ddragon.leagueoflegends.com/cdn/img/champion/splash/'+encodeURIComponent(c.id)+'_0.jpg'}
function current(){return challenges.find(c=>c.id===selected)}
async function fetchJSON(url,options={}){
  const {timeout=25000,...request}=options;
  // Older Safari versions do not provide AbortSignal.timeout().
  const nativeSignal=request.signal||(typeof AbortSignal.timeout==='function'?AbortSignal.timeout(timeout):null);
  const controller=nativeSignal?null:new AbortController();
  const timer=controller?setTimeout(()=>controller.abort(),timeout):null;
  try{
    const response=await fetch(url,{...request,signal:nativeSignal||controller.signal});
    if(!response.ok){let msg='Request failed ('+response.status+').';try{msg=(await response.json()).error||msg}catch{}throw Error(msg)}
    return await response.json();
  }finally{if(timer!==null)clearTimeout(timer)}
}
async function getAPI(path,method='GET',body){let token=accessToken;if(multiUser){const generation=authGeneration;const {data,error}=await authClient.auth.getSession();if(generation!==authGeneration||error||!data.session)throw Error('Please sign in again.');token=data.session.access_token;}if(backend===null)throw Error('Configure your secure Riot backend in Settings first.');return fetchJSON(backend.replace(/\/$/,'')+path,{method,timeout:method==='POST'?150000:25000,headers:{...(token?{'Authorization':'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})})}
const progressOf=c=>cloud&&c.progress?c.progress:evaluate(c);
const completedOf=p=>p.completed??p.index;
const skippedOf=p=>p.skipped??0;
const stateLabel=(c,p)=>stateOf(c)==='archived'?'Archived':p.finished?(skippedOf(p)?'Finished with skips':'Completed'):stateOf(c)==='paused'?'Paused':'In progress';
const percentage=(wins,attempts)=>attempts?Math.round(wins/attempts*100)+'%':'—';
const timePlayed=seconds=>Math.floor((seconds||0)/3600)+'h '+Math.floor((seconds||0)%3600/60)+'m';
// Legacy 'not owned' selections are equivalent to disabled in the simplified picker.
const championDisabled=key=>Boolean(preferences.champions[key]?.disabled||preferences.champions[key]?.ownership==='unowned');
function notifyUser(message){notifications.unshift({message,time:Date.now()});notifications=notifications.slice(0,30);toast(message)}
function detectProgress(before,after){for(const c of after){const previous=before.find(old=>old.id===c.id);if(!previous)continue;const delta=completedOf(progressOf(c))-completedOf(progressOf(previous));if(delta>0)notifyUser(titleOf(c)+': '+delta+' champion'+(delta===1?'':'s')+' completed!');if(c.syncError&&c.syncError!==previous.syncError)notifyUser(titleOf(c)+': synchronization will retry.');}}
async function loadPreferences(){if(!multiUser||preferencesLoading)return;const generation=authGeneration;preferencesLoading=true;try{const data=await getAPI('/api/preferences');if(generation===authGeneration){preferences=validatePreferences(data.preferences);qolReady=true;preferenceError='';if(data.setupRequired&&!setupRequired){setupRole='';setupMode='';setupRequired=true;if(modal.open)modal.close();}else if(!data.setupRequired)setupRequired=false;}}catch(e){if(generation===authGeneration)preferenceError=e.message;}finally{if(generation===authGeneration){preferencesLoading=false;render();}}}
async function savePreferences(next){const checked=validatePreferences(next),generation=authGeneration;if(preferencesBusy)throw Error('Wait for preferences to save.');preferencesBusy=true;try{if(multiUser){const data=await getAPI('/api/preferences','POST',checked);if(generation!==authGeneration)return;preferences=validatePreferences(data.preferences);}else{preferences=checked;save();}notifyUser('Preferences saved.');}finally{if(generation===authGeneration)preferencesBusy=false;}}
function wizardPool(w=wizard){if(w?.type==='bingo')return {excluded:roster.filter(c=>championDisabled(c.key)).map(c=>c.key),start:null};const settings=w?.pool||{};if(settings.fixed)return settings.fixed;return {excluded:roster.filter(c=>(settings.respectDisabled||settings.ownedOnly)&&championDisabled(c.key)).map(c=>c.key),start:settings.start??null};}
function poolPreview(w=wizard){try{return normalizePool(wizardPool(w),roster);}catch{return null;}}

async function refreshCloud(){
  if(!cloud||cloudLoading||accountBusy)return;
  cloudLoading=true;const generation=authGeneration,requested=optimizationActive&&view==='challenge'?selected:null;
  try {
    const wasPending=accessState!=='approved';
    const profile=multiUser?await getAPI('/api/profile'):null;
    if(generation!==authGeneration)return;
    if(profile?.access==='pending'){accessState='pending';syncError='';return;}
    if(multiUser)accessState='approved';
    const data=await getAPI('/api/challenges'+(requested?'?detail='+encodeURIComponent(requested):''));
    if(!cloud||generation!==authGeneration)return;
    detectProgress(challenges,data.challenges);challenges=data.challenges;if(profile){account=profile.account;archivedAccount=profile.archivedAccount||null;optimizationActive=Boolean(profile.optimized);adminAllowed=Boolean(profile.admin);}lastCloudRefresh=Date.now();
    if(profile&&!account){++lobbyEpoch;lobby=null;lobbies=[];friendState={...friendState,code:null,invites:[]};if(['lobby','multiplayer','challenge'].includes(view))view='home';}
    if(!challenges.some(c=>c.id===selected)){selected=challenges[0]?.id||null;if(view==='challenge'&&!selected)view='home';}
    syncError='';save();if(multiUser&&wasPending){loadRoster();loadPreferences();}
  }catch(e){if(generation===authGeneration)syncError=e.message;}
  finally{if(generation===authGeneration){cloudLoading=false;render();if(optimizationActive&&view==='challenge'&&current()&&!progressOf(current()).slots&&requested!==selected&&!syncError)refreshCloud();}}
}
async function loadRoster(){
  try{const versions=await fetchJSON('https://ddragon.leagueoflegends.com/api/versions.json');const latest=versions[0];
    if(!latest)throw Error('No current patch returned.');
    if(latest!==patch||!roster.length){const payload=await fetchJSON('https://ddragon.leagueoflegends.com/cdn/'+encodeURIComponent(latest)+'/data/en_US/champion.json');const list=normalizeRoster(payload.data);if(list.length<100)throw Error('Champion roster is incomplete.');roster=list;patch=latest;save()}
    rosterError='';
  }catch(e){rosterError=roster.length?'Using cached roster; could not check for a new patch.':'Unable to load champion roster. Check your connection.'}
  render();
}
function renderNav(){
 const nav=$('#main-nav');if(!nav)return;
 const available=(!multiUser||authSession&&accessState==='approved')&&!authBooting&&!authInitError&&!authRecovery&&!setupRequired&&(!multiUser||qolReady);
 nav.hidden=!available||!(friendsEnabled||specialChallenges);
 if(nav.hidden)return;
 const section=view==='stories'||view==='challenge'&&current()?.type==='story'?'stories':(view==='friends'||view==='player-profile'&&playerProfileBack==='friends')?'friends':'home';
 const pending=friendState.friends.filter(f=>f.status==='pending'&&f.incoming).length+friendState.invites.length;
 nav.innerHTML=[['home','Challenges'],...(specialChallenges?[['stories','Stories']]:[]),...(friendsEnabled?[['friends','Friends'+(pending?' ('+pending+')':'')]]:[])].map(([id,label])=>'<button type="button" class="nav-tab '+(section===id?'active':'')+'" data-nav="'+id+'" '+(section===id?'aria-current="page"':'')+'>'+esc(label)+'</button>').join('');
 nav.querySelectorAll?.('[data-nav]').forEach(b=>b.onclick=()=>{if(!syncing&&!accountBusy&&!lobbyBusy&&!friendsBusy)act(b.dataset.nav)});
}
const fixedRules=mode=>({mode,roles:ROLES.map(r=>r.id),condition:'wins',target:1});
function roleChecklist(slots){
 return '<ul class="role-checklist" aria-label="Role progress">'+slots.map(s=>'<li class="'+(s.completedAt!=null?'done':'')+'"><span class="role-status" aria-hidden="true">'+(s.completedAt!=null?'✓':'○')+'</span><span>'+esc(roleText([s.role]))+'</span><span class="small">'+(s.completedAt!=null?'Won':'Win needed')+'</span></li>').join('')+'</ul>';
}
function renderStories(){
 app.innerHTML='<div class="heading-row"><div><h1>Stories</h1><p class="muted">Explore original adventures, one verified champion victory at a time.</p></div></div>'+
 (!account?'<div class="notice"><strong>Connect your Riot account to begin an adventure.</strong> <button class="ghost" data-act="connect">Connect account</button></div>':'')+
 (syncError?'<div class="notice error">'+esc(syncError)+' <button class="ghost" data-act="refresh-home">Retry</button></div>':'')+
 '<section class="story-library" aria-label="Available stories">'+STORIES.map(story=>{
   const runs=challenges.filter(c=>c.type==='story'&&c.story?.id===story.id);
   const active=runs.find(c=>stateOf(c)!=='archived'&&!progressOf(c).finished);
   const completed=runs.some(c=>progressOf(c).finished);
   const unavailable=story.chapters.some(ch=>!roster.some(r=>r.id===ch.champion));
   return '<article class="card story-cover"><div class="story-cover-art '+(story.id==='lantern-trail'?'lantern-cover':'')+'" aria-hidden="true">'+(story.id==='lantern-trail'?'':'<span>✦</span>')+'</div><div class="story-cover-copy"><span class="eyebrow">'+story.chapters.length+' chapters · Solo adventure</span><h2>'+esc(story.title)+'</h2><p class="muted">'+esc(story.description)+'</p>'+(completed?'<span class="pill gold">Story completed</span>':'')+(active?'<div class="track"><span style="width:'+100*completedOf(progressOf(active))/story.chapters.length+'%"></span></div><p class="small">'+completedOf(progressOf(active))+' of '+story.chapters.length+' chapters complete</p><button class="primary" data-open="'+esc(active.id)+'">Continue story</button>':'<label>Game mode<select data-story-mode aria-label="Story game mode">'+selectOptions(MODES.map(m=>[m.id,m.label]),storyMode)+'</select></label><p class="small">Win one match with the required champion and role to unlock the next chapter.</p><button class="primary" data-story-start="'+esc(story.id)+'" '+(!account||unavailable||syncing||cloudLoading?'disabled':'')+'>'+(syncing?'Starting…':completed?'Replay story':'Begin story')+'</button>'+(unavailable&&account?'<p class="small">Waiting for the story champion roster. <button class="ghost" data-act="retry-roster">Retry</button></p>':'') )+'</div></article>'+
   (runs.filter(c=>c!==active).length?'<section class="section"><h3>Previous adventures</h3><div class="history-grid">'+runs.filter(c=>c!==active).map(challengeCard).join('')+'</div></section>':'');
 }).join('')+'</section><p class="small section">Original fan-made stories, separate from official League of Legends lore. New adventures can be added to this library.</p>';
 bind();
 app.querySelectorAll('[data-story-mode]').forEach(el=>el.onchange=()=>{storyMode=el.value;});
 app.querySelectorAll('[data-story-start]').forEach(b=>b.onclick=()=>startStory(b.dataset.storyStart));
}
async function startStory(storyId){
 if(!specialChallenges||!account||syncing||cloudLoading)return;
 const story=STORIES.find(x=>x.id===storyId);if(!story)return;
 const generation=authGeneration,mode=storyMode;syncing=true;render();
 try{
  const rules=fixedRules(mode);
  const c=cloud?await getAPI('/api/challenges','POST',{type:'story',storyId,rules,...(!multiUser?{account:{name:account.gameName,tag:account.tagLine,region:account.region}}:{})}):createChallenge({type:'story',storyId,rules,roster,patch,account});
  if(generation!==authGeneration)return;
  challenges=[c,...challenges];selected=c.id;view='challenge';syncMessage='';syncError='';save();
 }catch(e){if(generation===authGeneration)toast(e.message)}
 finally{if(generation===authGeneration){syncing=false;render();}}
}
// The reader never changes match progress. Its phase is only an in-session UI preference.
// The server's verified progress index is the sole source of truth for chapter unlocks.
let storyReader=null;
const lanternArt=[
 {file:'frozen-pass',side:'right',position:'79%',paragraphs:[2,2]},
 {file:'forgotten-grove',side:'left',position:'20%',paragraphs:[2,2]},
 {file:'silent-watchtower',side:'right',position:'79%',paragraphs:[1,1,1]},
 {file:'city-of-shadows',side:'left',position:'20%',paragraphs:[2,2]},
 {file:'homeward-bound',side:'right',position:'84%',paragraphs:[2,2,1]}
];
const romanChapter=n=>['I','II','III','IV','V','VI','VII','VIII','IX','X'][n]||String(n+1);
const storyArtUrl=file=>'assets/story/'+file+'.webp';
const storyOrnament='<div class="ornament" aria-hidden="true"><i></i></div>';
const storyLock='<svg class="lock-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg>';
const storyBack='<svg class="back-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5l-7 7 7 7M7 12h14"/></svg>';
function storyDefinition(c){return STORIES.find(s=>s.id===c.story?.id&&s.version===c.story?.version);}
function chapterPresentation(c,slot,index){
 const definition=storyDefinition(c)?.chapters[index];
 const matches=definition&&definition.title===slot?.chapter&&definition.champion===slot?.id&&definition.role===slot?.role;
 // Current wording may improve without changing an existing run's frozen objectives.
 const art=matches&&c.story?.id==='lantern-trail'?lanternArt[index]:null;
 const text=String(matches?definition.text:slot?.description||'');
 const sentences=(text.match(/[^.!?]+(?:[.!?]+|$)/g)||[text]).map(s=>s.trim()).filter(Boolean);
 let paragraphs=[text];
 if(art){let start=0;paragraphs=art.paragraphs.map(count=>{const part=sentences.slice(start,start+count).join(' ');start+=count;return part;}).filter(Boolean);if(start<sentences.length)paragraphs.push(sentences.slice(start).join(' '));}
 return {art,paragraphs};
}
function storyReadState(c,p){
 if(!storyReader||storyReader.id!==c.id||storyReader.index!==p.index||storyReader.finished!==Boolean(p.finished))
  storyReader={id:c.id,index:p.index,finished:Boolean(p.finished),phase:p.finished?'ending':'read'};
 return storyReader;
}
function storyDots(p,total){
 return '<div class="chapter-dots" aria-label="Chapter '+Math.min(p.index+1,total)+' of '+total+'">'+Array.from({length:total},(_,i)=>'<span class="chapter-dot '+(p.finished||i<p.index?'past':i===p.index?'current':'')+'" aria-hidden="true"></span>').join('')+'<span class="chapter-count">'+Math.min(p.index+1,total)+' / '+total+'</span></div>';
}
function reveal(html,delay){return '<div data-reveal style="--delay:'+delay+'ms">'+html+'</div>';}
function storyReadingPanel(c,p,info,total,phase){
 const cur=p.current,finished=phase==='ending',title=finished?(c.story?.id==='lantern-trail'?'A Light in the Darkness':'Adventure complete'):cur?.chapter||'Current chapter';
 const stitle=c.story?.title||titleOf(c);
 const label=finished?stitle+' · Epilogue':'Chapter '+romanChapter(p.index)+' · '+stitle;
 const paragraphs=finished?[c.story?.ending||storyDefinition(c)?.ending||'Adventure complete.']:info.paragraphs;
 return '<div class="story-kicker" data-reveal style="--delay:40ms">'+esc(label)+'</div>'+
 '<h1 class="scene-title" id="scene-title" data-reveal style="--delay:100ms">'+esc(title)+'</h1>'+
 reveal(storyOrnament,160)+
 '<div class="narrative">'+paragraphs.map((text,i)=>'<p data-reveal style="--delay:'+(260+i*240)+'ms">'+esc(text)+'</p>').join('')+'</div>'+
 '<div class="scene-actions" data-reveal style="--delay:'+(320+paragraphs.length*240)+'ms"><button class="primary story-next" data-act="'+(finished?'stories':'story-objective')+'">'+(finished?'Stories':'Next')+'</button>'+storyDots(p,total)+'</div>';
}
function storyObjectivePanel(c,p,info,total){
 const cur=p.current,status=stateOf(c),next=p.slots[p.index+1],statusText=stateLabel(c,p);
 const objective='Win a game with '+cur.name+' in '+roleText([cur.role]);
 const title='Chapter '+romanChapter(p.index)+' · Objective';
 const thumbnail=info.art?storyArtUrl(info.art.file):asset(cur,c.patch);
 const syncNotice=syncError||c.syncError||syncMessage;
 const disabled=syncing||cloudLoading||status!=='active'||p.finished;
 const prompt=status==='active'?'Complete this challenge to continue the adventure.':'This story is '+(status==='archived'?'archived':'paused')+'. Resume it to count matches again.';
 return '<div class="story-kicker" data-reveal style="--delay:10ms">'+esc(title)+'</div>'+
 '<h1 class="scene-title" id="scene-title" data-reveal style="--delay:45ms">'+esc(cur.chapter)+'</h1>'+
 '<div class="objective-intro" data-reveal style="--delay:100ms">'+esc(prompt)+'</div>'+
 '<div class="objective-card" data-reveal style="--delay:155ms"><div class="objective-top"><img class="objective-portrait" src="'+esc(thumbnail)+'" alt=""'+(info.art?' style="object-position:'+info.art.position+' center"':'')+'><div><p>Win one game with</p><h3>'+esc(cur.name)+'</h3><p>'+esc(roleText([cur.role])+' · '+modeText(c.rules.mode))+'</p></div></div>'+
 '<p class="story-current-meta">'+esc(objective)+'</p>'+
 '<div class="objective-meta"><div><span>Wins</span><strong>'+esc(cur.wins)+' / 1</strong></div><div><span>Attempts</span><strong>'+esc(cur.attempts)+'</strong></div><div><span>Status</span><strong>'+esc(statusText)+'</strong></div></div>'+
 (status!=='active'?'<button class="primary story-match-check" data-act="resume" '+(syncing||cloudLoading?'disabled':'')+'>Resume story</button>':'<button class="primary story-match-check" data-act="sync" '+(disabled?'disabled':'')+'>'+(syncing?'Checking matches…':'Check for matches')+'</button>')+
 '<p class="small">'+esc(c.lastSync?'Last sync: '+date(c.lastSync):'Matches are checked automatically when cloud sync is enabled.')+'</p>'+
 '</div>'+
 '<div class="locked-next" data-reveal style="--delay:240ms">'+storyLock+'<div><strong>'+esc(next?'Chapter '+romanChapter(p.index+1)+' — '+next.chapter:'Epilogue')+'</strong><small>Locked — finish the previous chapter with a verified victory.</small></div><button class="locked-btn" disabled>Locked</button></div>'+
 (syncNotice?'<p role="status" class="story-sync-notice '+(syncError||c.syncError?'error':'')+'">'+esc(syncNotice)+'</p>':'')+
 '<div class="story-objective-controls" data-reveal style="--delay:340ms"><button class="ghost" data-act="story-reread">Read chapter again</button><button class="ghost" data-act="story-details">Story progress &amp; matches</button>'+storyDots(p,total)+'</div>';
}
function storyDetailsMarkup(c,p,total){
 const status=stateOf(c),busy=syncing||cloudLoading,lock=busy?' disabled':'';
 const chapterRows=p.slots.map((slot,i)=>'<article class="card chapter-row '+(slot.completedAt!=null?'done':i===p.index?'current':'locked')+'"><span class="chapter-number">'+(slot.completedAt!=null?'✓':i+1)+'</span><div><h3>'+esc(slot.chapter)+'</h3><p class="small">'+(slot.completedAt!=null?'Completed · '+esc(slot.name+' · '+roleText([slot.role])):i===p.index?'Current · '+esc(slot.name+' · '+roleText([slot.role])):'Locked — finish the previous chapter')+'</p>'+
 (slot.completedAt!=null?'<details><summary>Read chapter</summary>'+chapterPresentation(c,slot,i).paragraphs.map(t=>'<p class="muted">'+esc(t)+'</p>').join('')+'</details>':'')+'</div></article>').join('');
 const matches=(p.activity||[]).slice(0,12).map(m=>'<div class="rule"><div><strong>'+esc(m.championName||'Champion')+' · '+esc(roleText([m.role]))+'</strong><p class="small">'+esc(m.reason)+' · '+esc(date(m.end))+'</p></div><strong class="'+(m.win?'win':'loss')+'">'+(m.win?'Win':'Loss')+'</strong></div>').join('');
 return '<details class="ui-disclosure" id="story-progress-details"><summary>Story progress · '+completedOf(p)+' / '+total+' chapters</summary><div class="disclosure-body"><div class="story-progress-stats">'+[['Chapters',completedOf(p)+' / '+total],['Wins',p.wins],['Losses',p.losses],['Games',p.attempts]].map(([label,v])=>'<div class="stat"><strong>'+esc(v)+'</strong><span>'+label+'</span></div>').join('')+'</div><div class="track"><span style="width:'+100*completedOf(p)/Math.max(1,total)+'%"></span></div><div class="story-chapters story-chapter-list">'+chapterRows+'</div></div></details>'+
 '<details class="ui-disclosure" id="story-recent-matches"><summary>Recent matches</summary><div class="disclosure-body">'+(matches||'<p class="muted">No counted matches yet. Play League normally and check for matches.</p>')+'</div></details>'+
 '<details class="ui-disclosure" id="story-management"><summary>Manage story</summary><div class="row disclosure-body">'+(qolReady?'<button class="ghost" data-act="restart"'+lock+'>Restart</button>'+(!p.finished&&status==='active'?'<button class="ghost" data-act="pause"'+lock+'>Pause</button>':status!=='active'?'<button class="ghost" data-act="resume"'+lock+'>Resume</button>':'')+(status!=='archived'?'<button class="ghost" data-act="archive"'+lock+'>Archive</button>':''):'')+'<button class="ghost danger" data-act="delete"'+lock+'>Delete story progress</button></div></details>';
}
function storyScroll(target){if(typeof window!=='undefined'){if(target?.scrollIntoView)target.scrollIntoView({block:'start',behavior:'smooth'});else window.scrollTo({top:0,left:0,behavior:'instant'});}}
function renderStoryChallenge(c,p){
 const state=storyReadState(c,p),phase=state.phase,total=p.slots.length,finished=Boolean(p.finished);
 const info=finished?{art:c.story?.id==='lantern-trail'?{file:'epilogue',side:'center',position:'50%'}:null}:chapterPresentation(c,p.current,p.index);
 const art=info.art,artUrl=art?storyArtUrl(art.file):'',key=c.id+':'+p.index+':'+(finished?'ending':'chapter');
 const cssClass='scene '+(finished&&art?'epilogue':!art?'no-art':art.side==='left'?'left-hero':'');
 const panelMarkup=phase==='objective'?storyObjectivePanel(c,p,info,total):storyReadingPanel(c,p,info,total,phase);
 const detailsMarkup=phase==='read'?'':storyDetailsMarkup(c,p,total);
 document.body?.classList?.add('reading');
 const existing=app.querySelector?.('.scene[data-story-key]');
 const keepScene=existing?.dataset.storyKey===key;
 if(keepScene){
  const panel=existing.querySelector('.scene-panel'),details=app.querySelector('.story-reader-details');
  // Background refreshes must not interrupt a paragraph reveal, or reset the reader to page one.
  if(panel.dataset.phase===phase&&phase==='read')return;
  const samePhase=panel.dataset.phase===phase;
  const opened=details?Array.from(details.querySelectorAll('details[id][open]')).map(d=>d.id):[];
  if(samePhase&&phase==='ending')return;
  panel.dataset.phase=phase;panel.classList.toggle('challenge-panel',phase==='objective');
  panel.innerHTML=panelMarkup;
  if(samePhase)panel.classList.add('no-replay');else panel.classList.remove('no-replay');
  details.hidden=phase==='read';details.innerHTML=detailsMarkup;
  opened.forEach(id=>{const el=details.querySelector('#'+id);if(el)el.open=true;});
  bind();if(!samePhase)storyScroll();return;
 }
 app.innerHTML='<header class="reader-bar"><button class="reader-back" data-act="stories">'+storyBack+'<span>Stories</span></button><span class="reader-name">'+esc(c.story?.title||titleOf(c))+'</span><span class="reader-progress-label">'+esc(finished?'Complete':'Chapter '+(p.index+1)+' / '+total)+'</span></header>'+
 '<section class="'+cssClass+(art?'':' ready')+'" data-story-key="'+esc(key)+'" '+(art?'style="--hero-position:'+art.position+';--scene-image:url(\''+artUrl+'\')"':'')+' aria-labelledby="scene-title">'+
 (art?'<img class="scene-art" src="'+artUrl+'" alt="" decoding="async" fetchpriority="high">':'')+'<div class="scene-shade" aria-hidden="true"></div>'+
 '<article class="scene-panel '+(phase==='objective'?'challenge-panel':'')+'" data-phase="'+phase+'">'+panelMarkup+'</article></section>'+
 '<section class="story-reader-details" '+(phase==='read'?'hidden':'')+'>'+detailsMarkup+'</section>';
 bind();
 const scene=app.querySelector?.('.scene[data-story-key]'),img=scene?.querySelector('.scene-art');
 if(scene&&img){
  const revealScene=()=>{if(scene.isConnected)scene.classList.add('ready');};
  if(img.complete)revealScene();else{img.addEventListener('load',revealScene,{once:true});img.addEventListener('error',revealScene,{once:true});setTimeout(revealScene,1700);}
 }
 storyScroll();
}
function storyPresentationAction(action){
 const c=current();if(view!=='challenge'||c?.type!=='story')return;
 const p=progressOf(c);if(!p.slots||p.finished)return;
 const state=storyReadState(c,p);
 if(action==='story-details'){const details=app.querySelector?.('#story-progress-details');if(details){details.open=true;storyScroll(details);}return;}
 state.phase=action==='story-objective'?'objective':'read';render();
}

function renderFixedChallenge(c,p){
 const story=c.type==='story',cur=p.current,finished=p.finished,status=stateOf(c),total=c.roster.length;
 const intro=story?(finished?c.story?.ending:cur?.description):'Win once with Yuumi in every position. You can play the five roles in any order. Only verified matches after you start count.';
 const chapterTitle=story?(finished?'Adventure complete':cur?.chapter||'Current chapter'):finished?'All five roles completed!':'Your five-role journey';
 const objective=story&&cur?'Win a game with '+cur.name+' in '+roleText([cur.role]):'';
 app.innerHTML='<div class="heading-row"><div><button class="ghost" data-act="'+(story?'stories':'home')+'">← '+(story?'Stories':'My challenges')+'</button><h1>'+esc(titleOf(c))+'</h1><div class="row"><span class="pill">'+esc(stateLabel(c,p))+'</span><span class="pill gold">'+esc(modeText(c.rules.mode))+'</span></div></div><button class="primary" data-act="sync" '+(syncing||status!=='active'||finished?'disabled':'')+'>'+(syncing?'Checking matches…':'Check for matches')+'</button></div>'+
 (status!=='active'?'<div class="notice">Progress is paused. <button class="primary" data-act="resume">Resume '+(story?'story':'challenge')+'</button></div>':'')+
 '<div class="dashboard-grid"><article class="card fixed-hero '+(story?'story-chapter':'yuumi-challenge')+'">'+(story&&cur?'<span class="eyebrow">Chapter '+(p.index+1)+' of '+total+'</span>':'')+'<h2>'+esc(chapterTitle)+'</h2><p class="story-narration">'+esc(intro)+'</p>'+(objective?'<div class="objective"><img src="'+asset(cur,c.patch)+'" alt=""><div><span class="small">Your objective</span><strong>'+esc(objective)+'</strong><span class="small">'+esc(modeText(c.rules.mode))+' · '+cur.attempts+' attempts</span></div></div>':'')+
 (!story&&!finished?roleChecklist(p.slots):'')+'</article><aside class="card progress-card"><h2>'+ (story?'Story progress':'Role progress')+'</h2><div class="progress-title"><strong>'+completedOf(p)+' / '+total+'</strong><span class="small">'+(story?'Chapters':'Roles')+'</span></div><div class="track"><span style="width:'+100*completedOf(p)/total+'%"></span></div><div class="stat-grid"><div class="stat"><strong class="win">'+p.wins+'</strong><span>Wins</span></div><div class="stat"><strong class="loss">'+p.losses+'</strong><span>Losses</span></div><div class="stat"><strong>'+p.attempts+'</strong><span>Games</span></div></div><p class="small">'+(c.lastSync?'Last sync: '+esc(date(c.lastSync)):'No match sync yet')+'</p></aside></div>'+
 (story?'<section class="section"><h2>Chapters</h2><div class="story-chapters">'+p.slots.map((slot,i)=>'<article class="card chapter-row '+(slot.completedAt?'done':i===p.index?'current':'locked')+'"><span class="chapter-number">'+(slot.completedAt?'✓':i+1)+'</span><div><h3>'+esc(slot.chapter)+'</h3><p class="small">'+(slot.completedAt?'Completed · '+esc(slot.name+' · '+roleText([slot.role])):i===p.index?'Current · '+esc(slot.name+' · '+roleText([slot.role])):'Locked — finish the previous chapter')+'</p>'+(slot.completedAt?'<details><summary>Read chapter</summary><p class="muted">'+esc(slot.description)+'</p></details>':'')+'</div></article>').join('')+'</div></section>':'')+
 ((syncError||c.syncError)?'<div class="notice error">'+esc(syncError||c.syncError)+'</div>':syncMessage?'<div class="notice">'+esc(syncMessage)+'</div>':'')+
 '<section class="section"><h2>Recent matches</h2><div class="card bingo-matches">'+(p.activity.length?p.activity.slice(0,12).map(m=>'<div class="rule"><div><strong>'+esc(m.championName||'Champion')+' · '+esc(roleText([m.role]))+'</strong><p class="small">'+esc(m.reason)+' · '+esc(date(m.end))+'</p></div><strong class="'+(m.win?'win':'loss')+'">'+(m.win?'Win':'Loss')+'</strong></div>').join(''):'<p class="muted">No counted matches yet. Play League normally and check for matches.</p>')+'</div></section>'+
 '<details class="ui-disclosure management section"><summary>Manage '+(story?'story':'challenge')+'</summary><div class="row disclosure-body">'+(qolReady?(!story?'<button class="ghost" data-act="rename">Rename</button>':'')+'<button class="ghost" data-act="restart">Restart</button>'+(!finished&&status==='active'?'<button class="ghost" data-act="pause">Pause</button>':status!=='active'?'<button class="ghost" data-act="resume">Resume</button>':'')+(status!=='archived'?'<button class="ghost" data-act="archive">Archive</button>':''):'')+'<button class="ghost danger" data-act="delete">Delete '+(story?'story progress':'challenge')+'</button></div></details>';
 bind();
}
const friendName=f=>f.linked===false?'Riot account unlinked':(f.name?f.name+(f.tag?'#'+f.tag:''):'Friend');
function updateFriendSnapshot(data,announce=false){
 const before=friendState;
 if(announce&&friendSnapshotKnown){
  for(const f of data.friends){
   const old=before.friends.find(x=>x.id===f.id);
   if(f.status==='pending'&&f.incoming&&(!old||old.status!=='pending'||!old.incoming))notifyUser(friendName(f)+' sent you a friend request.');
   if(f.status==='accepted'&&old?.status==='pending'&&!old.incoming)notifyUser(friendName(f)+' accepted your friend request.');
  }
  for(const i of data.invites)if(!before.invites.some(x=>x.id===i.id))notifyUser(friendName(i)+' invited you to '+i.lobbyName+'.');
 }
 friendState=data;friendSnapshotKnown=true;
 return JSON.stringify(before)!==JSON.stringify(data);
}
async function loadFriends({quiet=false}={}){
 if(!friendsEnabled||!authSession||authRecovery||accessState!=='approved'||friendsBusy||accountBusy)return;
 if(friendsLoading)return friendReadPromise?.catch(()=>{});
 const generation=authGeneration,epoch=friendEpoch,oldError=friendsError;
 friendsLoading=true;friendsManualLoading=!quiet;lastFriendsRefresh=Date.now();socialDirtyFriends=false;if(!quiet&&view==='friends')render();
 let changed=false;
 try{friendReadPromise=getAPI('/api/friends');const data=await friendReadPromise;if(generation===authGeneration&&epoch===friendEpoch){changed=updateFriendSnapshot(data,true);friendsError='';}}
 catch(e){if(generation===authGeneration&&epoch===friendEpoch)friendsError=e.message;}
 finally{if(generation===authGeneration){friendsLoading=false;friendsManualLoading=false;friendReadPromise=null;if(view==='friends'&&!quiet)render();else if(epoch===friendEpoch){if(view==='friends'&&(changed||oldError!==friendsError))render();else if(changed)renderNav();}}}
}
function friendButton(action,id,label,primary=false,disabled=false){return '<button class="'+(primary?'primary':'ghost')+'" data-friend-action="'+esc(action)+'" data-friend-id="'+esc(id)+'" '+(friendsBusy||disabled?'disabled':'')+'>'+esc(label)+'</button>';}
function renderFriends(){
 const previousSearch=$('#player-search-form input'),restoreSearch=previousSearch&&document.activeElement===previousSearch,searchSelection=restoreSearch?[previousSearch.selectionStart,previousSearch.selectionEnd]:null;
 const previousInput=$('#friend-request-form input');
 const restoreFocus=previousInput&&document.activeElement===previousInput;
 const selection=restoreFocus?[previousInput.selectionStart,previousInput.selectionEnd]:null;
 const accepted=friendState.friends.filter(f=>f.status==='accepted'),incoming=friendState.friends.filter(f=>f.status==='pending'&&f.incoming),outgoing=friendState.friends.filter(f=>f.status==='pending'&&!f.incoming);
 const row=(name,meta,buttons)=>'<article class="card friend-row"><div class="friend-avatar" aria-hidden="true">'+esc(name.slice(0,1).toUpperCase())+'</div><div class="friend-name"><h3>'+esc(name)+'</h3><p class="small">'+esc(meta)+'</p></div><div class="row">'+buttons+'</div></article>';
 app.innerHTML='<div class="heading-row"><div><h1>Friends</h1><p class="muted">Add a player once, then challenge them without sharing lobby codes.</p></div><button class="ghost" data-act="friend-refresh" '+(friendsManualLoading||friendsBusy?'disabled':'')+'>'+(friendsManualLoading?'Refreshing…':'Refresh')+'</button></div>'+
 (friendsError?'<div class="notice error" role="alert">'+esc(friendsError)+'</div>':'')+
 (!account?'<div class="notice">Link your Riot account to add friends or join a lobby. <button class="ghost" data-act="connect">Link Riot account</button></div>':'')+
 (friendState.invites.length?'<section class="section"><h2>Lobby invitations</h2><div class="friends-list">'+friendState.invites.map(i=>row(friendName(i),'Invited you to '+i.lobbyName,profileLink(i.name,i.tag)+friendButton('join',i.id,'Join lobby',true,!account)+friendButton('dismiss',i.id,'Dismiss'))).join('')+'</div></section>':'')+
 (incoming.length?'<section class="section"><h2>Friend requests</h2><div class="friends-list">'+incoming.map(f=>row(friendName(f),'Wants to be friends',profileLink(f.name,f.tag)+friendButton('accept',f.id,'Accept',true)+friendButton('decline',f.id,'Decline'))).join('')+'</div></section>':'')+
 '<section class="section"><div class="section-head"><h2>My friends ('+accepted.length+')</h2></div><div class="friends-list">'+(accepted.length?accepted.map(f=>row(friendName(f),f.linked?'Riot account linked':'Temporarily unavailable',profileLink(f.name,f.tag)+friendButton('challenge',f.id,'Challenge',true,!account||!f.linked)+friendButton('remove',f.id,'Remove'))).join(''):'<article class="card progress-card"><h3>No friends yet</h3><p class="muted">Enter a player&#39;s Riot ID to send a request. Once accepted, they will appear here.</p></article>')+'</div></section>'+
 '<section class="section social-add"><article class="card"><h2>Add a friend</h2><form id="friend-request-form" class="form"><label>Riot ID, email or friend code<input name="identifier" maxlength="254" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="PlayerName#TAG" value="'+esc(friendDraft)+'" required '+(!account||friendsBusy?'disabled':'')+'></label><button class="primary" type="submit" '+(!account||friendsBusy?'disabled':'')+'>Send friend request</button></form></article><article class="card"><h2>Your friend code</h2><p class="muted">Share this code with people you want to add.</p>'+(friendState.code?'<div class="row"><input class="friend-code" readonly value="'+esc(friendState.code)+'" aria-label="Your friend code"><button class="ghost" data-act="friend-copy">Copy</button></div>':'<p class="small">'+(friendsLoading?'Loading…':'Link a Riot account to see your code.')+'</p>')+'</article></section>'+
  '<section class="section"><article class="card"><h2>Find a player profile</h2><form id="player-search-form" class="form"><label>Riot ID<input name="riotId" maxlength="64" placeholder="PlayerName#TAG" value="'+esc(playerSearchDraft)+'" required autocomplete="off"></label><button class="ghost" type="submit" '+(!account?'disabled':'')+'>View profile</button></form></article></section>'+
 (outgoing.length?'<section class="section"><h2>Sent requests</h2><div class="friends-list">'+outgoing.map(f=>row(friendName(f),'Pending',profileLink(f.name,f.tag)+friendButton('remove',f.id,'Cancel request'))).join('')+'</div></section>':'');
 bind();
 app.querySelectorAll('[data-friend-action]').forEach(b=>b.onclick=()=>doFriendAction(b.dataset.friendAction,b.dataset.friendId));
 const searchForm=$('#player-search-form');if(searchForm){const searchInput=$('#player-search-form input');if(searchInput){searchInput.oninput=e=>{playerSearchDraft=e.target.value};if(restoreSearch){searchInput.focus?.();if(searchSelection[0]!=null&&searchSelection[1]!=null)searchInput.setSelectionRange?.(...searchSelection);}}searchForm.onsubmit=e=>{e.preventDefault();const id=String(new FormData(searchForm).get('riotId')||'').trim();if(!/^[^#]+#[^#]+$/.test(id)){toast('Enter the full Riot ID including #TAG.');return;}openPlayerProfile(id);};}
 const form=$('#friend-request-form');if(form)form.onsubmit=e=>{e.preventDefault();friendDraft=new FormData(form).get('identifier')||'';doFriendAction('request',null,{identifier:friendDraft})};
 const input=$('#friend-request-form input');if(input){input.oninput=()=>{friendDraft=input.value};if(restoreFocus&&!friendsBusy){input.focus?.();if(selection[0]!=null&&selection[1]!=null)input.setSelectionRange?.(...selection);}}

}
async function doFriendAction(action,id,extra={}){
 if(!friendsEnabled||friendsBusy||!authSession)return;
 if(action==='challenge'){
  const friend=friendState.friends.find(f=>f.id===id&&f.status==='accepted'&&f.linked);
  if(!account||!friend)return;
  startWizard();wizard.playerMode='multi';wizard.multiplayerMode='race';wizard.step=1;wizard.inviteFriend={id,name:friendName(friend)};render();return;
 }
 if(action==='remove'&&!confirm('Remove this friend or cancel the friend request?'))return;
 const generation=authGeneration;++friendEpoch;friendsBusy=true;friendsError='';if(action==='join')++lobbyEpoch;if(view==='friends')render();
 try{
  const result=await getAPI('/api/friends/action','POST',{action,id,...extra});
  if(generation!==authGeneration)return;
  if(action==='join'){lobby=result.lobby;view='lobby';lastLobbyRefresh=Date.now();lobbyError='';if(modal.open)modal.close();friendState.invites=friendState.invites.filter(i=>i.id!==id);}
  else updateFriendSnapshot(result);
  if(action==='request')friendDraft='';
  toast(({request:'Friend request sent.',accept:'Friend added.',decline:'Friend request declined.',remove:'Friend removed.',invite:'Lobby invitation sent.',join:'Joined friend’s lobby.',dismiss:'Invitation dismissed.'})[action]||'Saved.');
 }catch(e){if(generation===authGeneration){friendsError=e.message;toast(e.message);}}
 finally{if(generation===authGeneration){friendsBusy=false;socialDirtyFriends=true;socialDirtyLobby=true;render();}}
}
async function inviteFriendsDialog(){
 if(!friendsEnabled||!lobby?.host||lobby.status!=='waiting'||friendsBusy)return;
 const id=lobby.id,generation=authGeneration;await loadFriends({quiet:true});
 if(generation!==authGeneration||view!=='lobby'||lobby?.id!==id||lobby.status!=='waiting')return;
 const eligible=friendState.friends.filter(f=>f.status==='accepted'&&f.linked&&!lobby.players.some(p=>p.name===f.name&&p.tag===f.tag));
 openDialog(dialogHeading('Invite friends')+(friendsError?'<p class="error-text">'+esc(friendsError)+'</p>':'')+(eligible.length?'<div class="form">'+eligible.map(f=>'<div class="rule"><strong>'+esc(friendName(f))+'</strong>'+friendButton('invite',f.id,'Invite',true)+'</div>').join('')+'</div>':'<p class="muted">No available friends yet. Add friends from the Friends tab, or share your lobby code.</p>'));
 $('#modal-body').querySelectorAll('[data-friend-action]').forEach(b=>b.onclick=async()=>{b.disabled=true;await doFriendAction('invite',b.dataset.friendId,{lobbyId:id});if(!friendsError)b.textContent='Invited';else b.disabled=false;});
}

const profileVisibilityOptions=[['friends','Friends only'],['public','Public'],['private','Private']];
let playerProfile=null,playerProfileTarget=null,playerProfileTab='overview',playerProfileBack='friends',playerProfileLoading=false,playerProfileError='',playerProfileSeq=0,playerProfileLastRefresh=0,playerProfileOpenRuns=new Set();
function resetPlayerProfile(){++playerProfileSeq;playerProfile=null;playerProfileTarget=null;playerProfileLoading=false;playerProfileError='';playerProfileLastRefresh=0;playerProfileOpenRuns.clear();}
const profileRiotId=(name,tag)=>name&&tag?name+'#'+tag:'';
function profileLink(name,tag,label='View profile'){
 const id=profileRiotId(name,tag);
 return id?'<button type="button" class="ghost profile-link" data-player-profile="'+esc(id)+'">'+esc(label)+'</button>':'';
}
function bindPlayerLinks(root=app){root.querySelectorAll('[data-player-profile]').forEach(b=>b.onclick=()=>openPlayerProfile(b.dataset.playerProfile||null));}
async function openPlayerProfile(target=null){
 const origin=view==='player-profile'?playerProfileBack:view;
 if(modal.open)modal.close();
 resetPlayerProfile();playerProfileTarget=target;playerProfileTab='overview';playerProfileBack=origin==='lobby'?'lobby':origin==='friends'?'friends':'home';view='player-profile';render();await loadPlayerProfile();
}
async function loadPlayerProfile({quiet=false,visibility=null}={}){
 if(!authClient?.rpc||view!=='player-profile'||!multiUser||!authSession||accessState!=='approved'||playerProfileLoading&&!visibility)return;
 const generation=authGeneration,seq=++playerProfileSeq,target=playerProfileTarget;
 playerProfileLoading=true;playerProfileLastRefresh=Date.now();if(!quiet)render();
 try{
  const {data,error}=await authClient.rpc('odyssey_player_profile',{p_riot_id:target,p_visibility:visibility});
  if(generation!==authGeneration||seq!==playerProfileSeq||view!=='player-profile')return;
  if(error)throw Error('Player profiles are temporarily unavailable. Try again.');
  if(!data||data.error)throw Error(data?.error||'Profile unavailable.');
  const changed=JSON.stringify(data)!==JSON.stringify(playerProfile)||!!playerProfileError;
  playerProfile=data;playerProfileError='';if(visibility)toast('Profile visibility saved.');
  if(changed||!quiet){playerProfileLoading=false;render();}
 }catch(e){if(generation===authGeneration&&seq===playerProfileSeq&&view==='player-profile'){playerProfile=null;playerProfileError=e.message;playerProfileLoading=false;render();}}
 finally{if(generation===authGeneration&&seq===playerProfileSeq){playerProfileLoading=false;if(!quiet&&view==='player-profile')render();}}
}
const profileFinished=c=>!!c.progress?.finished&&(!c.onlineMode||c.onlineMode==='race')&&c.onlineStatus!=='forfeited'&&c.onlineStatus!=='cancelled';
const profileActive=c=>!profileFinished(c)&&c.status!=='archived'&&!['finished','cancelled','forfeited'].includes(c.onlineStatus);
const profileTitle=c=>c.name||({bingo:'Champion Bingo',yuumi:'Yuumi: Five Roles',story:'Story'}[c.type]||'A–Z Challenge');
function profileStateLabel(c){
 if(c.onlineStatus==='forfeited')return 'Forfeited';
 if(c.onlineStatus==='cancelled')return 'Lobby closed';
 if(c.onlineMode==='coop'&&c.onlineStatus==='finished')return 'Team run ended';
 if(profileFinished(c))return c.progress?.skipped?'Finished with skips':'Completed';
 if(c.onlineStatus==='finished')return 'Race ended';
 return c.status==='archived'?'Archived':c.status==='paused'?'Paused':c.progress?'In progress':'Awaiting sync';
}
function profileProgressCard(c,compact=false){
 const p=c.progress,done=Number(p?.completed)||0,total=Number(c.total)||0,skips=Number(p?.skipped)||0,percent=total?Math.min(100,100*done/total):0;
 const roles=Array.isArray(c.rules?.roles)?roleText(c.rules.roles):'';
 const isStory=c.type==='story',isBingo=c.type==='bingo',unit=isStory?'chapters':isBingo?'squares':c.type==='yuumi'?'roles':'champions';
 const subtitle=[modeText(c.rules?.mode),roles,c.onlineMode==='coop'?'Co-op · personal progress':c.onlineMode==='race'?'Race':'Solo'].filter(Boolean).join(' · ');
 const status=profileStateLabel(c),slots=p?.slots||[];
 const slotGrid=isStory?'':slots.length?'<div class="profile-roster '+(isBingo?'profile-bingo':'')+'"'+(isBingo?' style="--profile-cols:'+Math.max(3,Math.min(5,Number(c.bingo?.size)||5))+'"':'')+'>'+slots.map((s,i)=>{
  const state=s.completedAt!=null?'done':s.skippedAt!=null?'skipped':!isBingo&&p.current===s.name?'current':'';
  return '<div class="profile-slot '+state+'"><img loading="lazy" src="'+esc(asset({id:s.id},c.patch||patch))+'" alt=""><div><strong>'+esc(s.name)+'</strong>'+(s.role?'<span class="small">'+esc(roleText([s.role]))+'</span>':'')+'<span class="small">'+(state==='done'?(s.joker?'Joker':'Won / completed'):state==='skipped'?'Skipped':state==='current'?'Current':'Remaining')+'</span></div></div>';
 }).join('')+'</div>':'';
 return '<article class="card profile-run"><div class="section-head"><h3>'+esc(profileTitle(c))+'</h3><span class="pill '+(profileFinished(c)?'gold':'')+'">'+esc(status)+'</span></div><p class="small">'+esc(subtitle)+'</p>'+(p?'<div class="track"><span style="width:'+percent+'%"></span></div><div class="row"><strong>'+done+' / '+total+' '+unit+'</strong><span class="small right">'+(skips?skips+' skipped · ':'')+(isStory?(p.finished?'Story finished':'Chapter '+Math.min(done+1,total)+' of '+total):isBingo?(p.finished?'Bingo!':(p.toBingo??'—')+' squares to bingo'):p.current?'Current: '+esc(p.current):'')+'</span></div>':'<p class="small">Progress has not been synced yet.</p>')+
 (compact?'':'<details class="profile-run-details" data-profile-run="'+esc(c.id)+'" '+(playerProfileOpenRuns.has(c.id)?'open':'')+'><summary>View progress details</summary><div class="stat-grid"><div class="stat"><strong class="win">'+(p?.wins??'—')+'</strong><span>Wins</span></div><div class="stat"><strong class="loss">'+(p?.losses??'—')+'</strong><span>Losses</span></div><div class="stat"><strong>'+percentage(p?.wins,p?.attempts)+'</strong><span>Win rate</span></div></div><div class="rules"><div class="rule"><span>Requirement</span><strong>'+esc(isStory?'Win each chapter objective':isBingo?'Win with each board champion':c.type==='yuumi'?'Win in all five roles':c.rules?.target?ruleText(c.rules):'—')+'</strong></div>'+(isBingo?'<div class="rule"><span>Pattern</span><strong>'+esc(BINGO_PATTERNS.find(b=>b.id===c.bingo?.pattern)?.label||'Bingo')+'</strong></div>':'')+(c.startedAt?'<div class="rule"><span>Started</span><strong>'+esc(date(c.startedAt))+'</strong></div>':'')+(profileFinished(c)?(()=>{const end=p.completedAt||Math.max(0,...slots.map(s=>Number(s.completedAt)||0),...slots.map(s=>Number(s.skippedAt)||0));return end?'<div class="rule"><span>Finished</span><strong>'+esc(date(end))+'</strong></div>':'';})():'')+'</div>'+slotGrid+(isStory?'<p class="small">Story objectives and chapters are hidden to avoid spoilers.</p>':'')+'</details>')+'</article>';
}
function renderPlayerProfile(){
 const d=playerProfile,back=playerProfileBack==='friends'?'Friends':playerProfileBack==='lobby'?'Lobby':'Challenges';
 const heading='<div class="heading-row"><button class="ghost" data-act="profile-back">← '+back+'</button><button class="ghost" data-act="profile-refresh" '+(playerProfileLoading?'disabled':'')+'>'+ (playerProfileLoading?'Refreshing…':'Refresh')+'</button></div>';
 if(!d){app.innerHTML=heading+'<section class="card progress-card"><h2>'+esc(playerProfileError||'Loading player profile…')+'</h2>'+(playerProfileError?'<button class="ghost" data-act="profile-refresh">Try again</button>':'')+'</section>';bind();return;}
 const all=d.challenges||[],solo=all.filter(c=>c.type!=='story'),stories=all.filter(c=>c.type==='story'),completed=all.filter(profileFinished),active=all.filter(profileActive),storyDone=stories.filter(profileFinished);
 const name=profileRiotId(d.name,d.tag)||'Your profile',role=PREFERRED_ROLES.find(r=>r.id===d.role)?.label,queue=MODES.find(m=>m.id===d.mode)?.label;
 const tabs=[['overview','Overview'],['challenges','Challenges'],['campaigns','Campaigns'],['achievements','Achievements'],['activity','Activity'],['friends','Friends']];
 const list=(items,empty,compact=false)=>items.length?'<div class="profile-runs">'+items.map(c=>profileProgressCard(c,compact)).join('')+'</div>':'<div class="card progress-card"><p class="muted">'+esc(empty)+'</p></div>';
 let content='';
 if(playerProfileTab==='overview')content='<section class="profile-stats stat-grid"><div class="stat card"><strong>'+completed.length+'</strong><span>Completed runs</span></div><div class="stat card"><strong>'+active.length+'</strong><span>In progress</span></div><div class="stat card"><strong>'+storyDone.length+'</strong><span>Campaigns completed</span></div></section><section class="section"><h2>Active challenges</h2>'+list(solo.filter(profileActive),'No active challenges.',true)+'</section><section class="section"><h2>Campaign progress</h2>'+list(stories,'No campaigns started.',true)+'</section>';
 if(playerProfileTab==='challenges')content='<section class="section"><h2>In progress</h2>'+list(solo.filter(profileActive),'No active challenges.')+'</section><section class="section"><h2>Finished and archived</h2>'+list(solo.filter(c=>!profileActive(c)),'No challenge history yet.')+'</section>';
 if(playerProfileTab==='campaigns')content='<section class="section"><h2>Campaigns</h2>'+list(stories,'No campaigns started.')+'</section>';
 if(playerProfileTab==='achievements'){
  const milestones=[['A–Z finisher','Complete an A–Z run without skips',completed.some(c=>c.type==='az'&&!c.progress.skipped)],['Bingo!','Complete a bingo objective',completed.some(c=>c.type==='bingo')],['Five roles','Complete Yuumi in every role',completed.some(c=>c.type==='yuumi')],['Story adventurer','Complete a campaign',storyDone.length>0]];
  content='<section class="section"><h2>Challenge milestones</h2><div class="profile-runs">'+milestones.map(([title,desc,earned])=>'<article class="card profile-milestone"><div class="friend-avatar">'+(earned?'✦':'○')+'</div><div><h3>'+esc(title)+'</h3><p class="small">'+esc(desc)+'</p></div><span class="pill '+(earned?'gold':'')+'">'+(earned?'Earned':'Locked')+'</span></article>').join('')+'</div></section>';
 }
 if(playerProfileTab==='activity'){
  const events=all.flatMap(c=>c.type==='story'? (profileFinished(c)?[{at:c.progress.completedAt,text:'Finished '+profileTitle(c)}]:[]):(c.progress?.slots||[]).filter(s=>s.completedAt!=null).map(s=>({at:s.completedAt,text:'Completed '+s.name+(s.role?' · '+roleText([s.role]):'')+' in '+profileTitle(c)}))).filter(e=>Number(e.at)>0).sort((a,b)=>Number(b.at)-Number(a.at)).slice(0,20);
  content='<section class="section"><h2>Recent objectives</h2>'+(events.length?'<div class="card form">'+events.map(e=>'<div class="rule"><strong>'+esc(e.text)+'</strong><span class="small">'+esc(date(e.at))+'</span></div>').join('')+'</div>':'<div class="card progress-card"><p class="muted">No recent objectives.</p></div>')+'</section>';
 }
 if(playerProfileTab==='friends')content='<section class="section"><h2>Friends</h2>'+((d.friends||[]).length?'<div class="friends-list">'+d.friends.map(f=>'<article class="card friend-row"><div class="friend-avatar">'+esc(f.name?.slice(0,1).toUpperCase())+'</div><div class="friend-name"><h3>'+esc(profileRiotId(f.name,f.tag))+'</h3></div>'+profileLink(f.name,f.tag)+'</article>').join('')+'</div>':'<div class="card progress-card"><p class="muted">No visible friends.</p></div>')+'</section>';
 app.innerHTML=heading+'<section class="card profile-hero"><div class="friend-avatar profile-avatar">'+esc(name.slice(0,1).toUpperCase())+'</div><div><h1>'+esc(name)+'</h1><p class="muted">'+esc([role,queue].filter(Boolean).join(' · '))+'</p>'+(d.memberSince?'<p class="small">Member since '+esc(new Date(d.memberSince).toLocaleDateString(undefined,{month:'long',year:'numeric'}))+'</p>':'')+'</div>'+(d.self?'<span class="pill gold">Your profile</span>':d.friend?'<span class="pill gold">Friend</span>':'')+'</section>'+
 (d.self?'<section class="card profile-privacy"><div><h3>Profile visibility</h3><p class="small">Choose who can see your progress. Public profiles are visible to signed-in, linked players.</p></div><select id="profile-visibility" aria-label="Profile visibility" '+(playerProfileLoading?'disabled':'')+'>'+selectOptions(profileVisibilityOptions,d.visibility)+'</select></section>':'')+
 '<nav class="profile-tabs" aria-label="Player profile sections">'+tabs.map(([id,label])=>'<button class="nav-tab '+(playerProfileTab===id?'active':'')+'" data-profile-tab="'+id+'" '+(playerProfileTab===id?'aria-current="page"':'')+'>'+label+'</button>').join('')+'</nav>'+content;
 bind();
 app.querySelectorAll('[data-profile-tab]').forEach(b=>b.onclick=()=>{playerProfileTab=b.dataset.profileTab;render();});
 app.querySelectorAll('[data-profile-run]').forEach(el=>el.ontoggle=()=>{if(el.open)playerProfileOpenRuns.add(el.dataset.profileRun);else playerProfileOpenRuns.delete(el.dataset.profileRun);});
 const visibility=$('#profile-visibility');if(visibility)visibility.onchange=()=>loadPlayerProfile({visibility:visibility.value});
}

function renderHeader(){const accountButton=$('#account-btn'),settings=$('#settings-btn');accountButton.textContent=account?account.gameName+'#'+account.tagLine:'Connect Riot account';accountButton.hidden=multiUser&&accessState!=='approved'||authBooting||Boolean(authInitError)||multiUser&&(!authSession||authRecovery);settings.hidden=multiUser&&accessState!=='approved'||authBooting||Boolean(authInitError)||multiUser&&(!authSession||authRecovery);if(setupRequired||preferencesLoading&&!qolReady)accountButton.hidden=true;if(multiUser){settings.textContent='Profile';settings.setAttribute?.('aria-label','Profile');settings.title='Your profile';}}
function render(){document.body?.classList?.remove('reading');renderHeader();renderNav();if(authBooting||authInitError||multiUser&&(!authSession||authRecovery)){renderAuth();return}if(multiUser&&accessState!=='approved'){renderAccess();return}if(multiUser&&preferencesLoading&&!qolReady){app.innerHTML='<section class="card progress-card"><h2>Preparing your profile…</h2></section>';return}if(multiUser&&setupRequired){renderSetup();return}if(view==='admin'&&adminAllowed)renderAdmin();else if(view==='player-profile'&&multiUser)renderPlayerProfile();else if(view==='friends'&&friendsEnabled)renderFriends();else if(view==='stories'&&specialChallenges)renderStories();else if(view==='multiplayer')renderMultiplayer();else if(view==='lobby')renderLobby();else if(view==='wizard')renderWizard();else if(view==='challenge'&&current())renderChallenge(current());else renderHome()}
function challengeCard(c){let p=progressOf(c),total=c.rosterCount||c.roster?.length||1;return '<button class="card history-card" data-open="'+esc(c.id)+'"><span class="pill '+(p.finished?'gold':'')+'">'+esc(stateLabel(c,p))+'</span><h3>'+esc(titleOf(c))+'</h3><div class="small">'+esc(modeText(c.rules.mode))+' · '+esc(roleText(c.rules.roles))+'</div><div class="track"><span style="width:'+100*completedOf(p)/total+'%"></span></div><div class="row"><strong>'+completedOf(p)+' / '+total+'</strong><span class="small right">'+(skippedOf(p)?skippedOf(p)+' skipped · ':'')+(c.type==='bingo'?esc(bingoStatus(p)):c.type==='yuumi'?esc((p.completed||0)+' of 5 roles'):p.current?esc(p.current.name):p.finished?'Finished':'Loading')+'</span></div><span class="card-link">'+(p.finished||stateOf(c)==='archived'?'View results':c.type==='story'?'Continue story':'Continue challenge')+' →</span></button>'}
function challengeTabs(section){
 if(!multiUser||!optimizationActive)return '';
 return '<nav class="challenge-tabs" aria-label="Challenge categories">'+[['home','Solo challenges'],['mp-home','Online lobbies']].map(([action,label])=>'<button type="button" class="challenge-tab '+(section===action?'active':'')+'" data-act="'+action+'" '+(section===action?'aria-current="page"':'')+'>'+label+'</button>').join('')+'</nav>';
}
function renderHome(){
 const regular=challenges.filter(c=>c.type!=='story'),active=regular.filter(c=>stateOf(c)!=='archived'&&!progressOf(c).finished),history=regular.filter(c=>!active.includes(c));
 app.innerHTML=`
  ${challengeTabs('home')}
  <div class="heading-row home-heading"><div><h1>Your challenges</h1><p class="muted">${active.length?'Pick up where you left off.':'Play League as usual. We track your challenge progress.'}</p></div>${account&&active.length?'<button class="primary" data-act="start">＋ Start challenge</button>':''}</div>
  ${archivedAccount&&!account?'<div class="notice"><strong>Challenges saved temporarily.</strong> Reconnect '+esc(archivedAccount.gameName+'#'+archivedAccount.tagLine)+' to restore them. A different Riot account permanently deletes them.</div>':''}
  ${!account?'<section class="card next-step"><div><h2>'+ (archivedAccount?'Reconnect your Riot account':'Connect your Riot account')+'</h2><p class="muted">Link your Riot ID so matches can count automatically. No Riot password is needed.</p></div><button class="primary" data-act="connect">'+(archivedAccount?'Reconnect account':'Connect account')+'</button></section>':''}
  ${syncError?'<div class="notice error">'+esc(syncError)+' <button class="ghost" data-act="refresh-home">Retry</button></div>':cloudLoading?'<p class="notice" role="status">Loading saved challenges…</p>':''}
  ${rosterError?'<div class="notice">'+esc(rosterError)+' <button class="ghost" data-act="retry-roster">Retry roster</button></div>':''}
  ${active.length?'<section class="section"><h2>In progress</h2><div class="history-grid">'+active.map(challengeCard).join('')+'</div></section>':''}
  ${!active.length&&!cloudLoading?'<section class="card empty-hero"><div><h2>Start your '+(challenges.length?'next':'first')+' challenge</h2><p class="muted">Complete champions in alphabetical order or win with champions on a Bingo board. Choose your own rules and play solo or with friends.</p>'+(!account?'<button class="ghost" data-act="start">Explore challenges →</button>':'<button class="primary" data-act="start">Start challenge →</button>')+'</div></section>':''}
  <section class="home-shortcuts section" aria-label="More ways to play">
   ${qolReady?'<article class="card shortcut"><h3>My champions</h3><p class="muted">Disable champions you don’t own or want to play. New challenges use your enabled roster by default.</p><button class="ghost" data-act="champions">Manage champion pool</button></article>':preferenceError?'<article class="card shortcut"><h3>Champion preferences</h3><button class="ghost" data-act="retry-preferences">Retry preferences</button></article>':''}
   ${qolReady?'<article class="card shortcut"><h3>Notifications'+(notifications.length?' ('+notifications.length+')':'')+'</h3><p class="muted">See recent challenge progress and match updates.</p><button class="ghost" data-act="notifications">View notifications</button></article>':''}
  </section>
  ${history.length?'<section class="section"><div class="section-head"><h2>Challenge history ('+history.length+')</h2><button class="ghost" data-act="history">'+(showHistory?'Hide':'Show')+'</button></div>'+(showHistory?'<div class="history-grid">'+history.map(challengeCard).join('')+'</div>':'')+'</section>':''}
  ${cloud&&!syncError&&!cloudLoading?'<p class="small home-sync">Your progress is saved online. Matches are checked automatically.</p>':''}
`;bind()}
function renderChallenge(c){const p=progressOf(c);
if(!p.slots){app.innerHTML='<div class="heading-row"><button class="ghost" data-act="'+(c.type==='story'?'stories':'home')+'">← '+(c.type==='story'?'Stories':'My challenges')+'</button></div><section class="card progress-card"><h2>'+esc(titleOf(c))+'</h2><p class="muted">'+esc(syncError||'Loading challenge details…')+'</p>'+(syncError?'<button class="ghost" data-act="details">Retry</button>':'')+'</section>';bind();return;}
if(c.type==='bingo'){renderBingoChallenge(c,p);return;}
if(c.type==='story'){renderStoryChallenge(c,p);return;}
if(fixedType(c.type)){renderFixedChallenge(c,p);return;}
const cur=p.current, status=stateOf(c), percent=Math.round(completedOf(p)/c.roster.length*1000)/10, active=cur?(c.rules.condition==='wins'?cur.wins:cur.attempts):c.rules.target;
const visible=p.slots.filter(s=>s.name.toLowerCase().includes(filter.toLowerCase())&&(slotFilter==='all'||slotFilter==='done'&&s.completedAt||slotFilter==='skipped'&&s.skippedAt||slotFilter==='failed'&&s.losses>0&&!s.completedAt&&!s.skippedAt||slotFilter==='remaining'&&!s.completedAt&&!s.skippedAt));const matchActivity=p.activity.filter(m=>matchFilter==='all'||(matchFilter==='eligible')===m.eligible);
app.innerHTML=`
  <div class="heading-row"><div><button class="ghost" data-act="home">← My challenges</button><h1>${esc(titleOf(c))}</h1><div class="row"><span class="pill">${esc(stateLabel(c,p))}</span><span class="pill gold">${esc(modeText(c.rules.mode))}</span><span class="pill">${esc(roleText(c.rules.roles))}</span><span class="pill">${esc(ruleText(c.rules))}</span></div></div><div class="row"><button class="primary" data-act="sync" ${syncing||status!=='active'||p.finished?'disabled':''}>${syncing?'Checking matches…':'Check for matches'}</button></div></div>
  ${qolReady&&stateOf(c)!=='active'?'<div class="notice"><strong>'+(stateOf(c)==='paused'?'Challenge paused':'Challenge archived')+'</strong> · Matches are not currently counted. <button class="primary" data-act="resume">'+(stateOf(c)==='paused'?'Resume challenge':'Unarchive')+'</button></div>':''}
  <div class="dashboard-grid">
    <article class="card hero" ${cur?'style="background-image:url('+splash(cur)+')"':''}><div class="hero-content"><span class="eyebrow">${cur?(status==='active'?'Current champion':'Next champion')+' · '+(p.index+1)+' of '+c.roster.length:'Challenge finished'}</span><h2>${cur?esc(cur.name):skippedOf(p)?'Journey finished':'Victory!'}</h2><div class="row"><span class="pill gold">${cur?active+' / '+c.rules.target+' '+(c.rules.condition==='wins'?'wins':'games'):skippedOf(p)?skippedOf(p)+' skipped':'All champions completed'}</span>${cur?'<span class="small">'+cur.attempts+' attempts</span>':''}${qolReady&&cur&&status==='active'?'<button class="ghost" data-act="skip">Skip · not owned</button>':''}</div>${cur&&status==='active'?'<p class="current-instruction">You need '+Math.max(0,c.rules.target-active)+' more '+(c.rules.condition==='wins'?'win':'game')+(c.rules.target-active===1?'':'s')+' with '+esc(cur.name)+' in '+esc(modeText(c.rules.mode))+' ('+esc(roleText(c.rules.roles))+').</p>':''}${cur&&p.slots[p.index+1]?'<p class="small up-next">Up next: '+esc(p.slots.slice(p.index+1,p.index+4).map(s=>s.name).join(' → '))+'</p>':''}</div></article>
    <article class="card progress-card"><h2>Overall progress</h2><div class="progress-title"><strong>${percent}%</strong><span class="small">${completedOf(p)} / ${c.roster.length} completed</span></div><div class="track"><span style="width:${percent}%"></span></div><div class="stat-grid"><div class="stat"><strong class="win">${p.wins}</strong><span>Wins</span></div><div class="stat"><strong class="loss">${p.losses}</strong><span>Losses</span></div><div class="stat"><strong>${p.attempts}</strong><span>Attempts</span></div></div><details class="ui-disclosure stat-details"><summary>More statistics</summary><div class="stat-grid qol-stats"><div class="stat"><strong>${skippedOf(p)}</strong><span>Skipped</span></div><div class="stat"><strong>${p.remaining??c.roster.length-p.index}</strong><span>Remaining</span></div><div class="stat"><strong>${percentage(p.wins,p.attempts)}</strong><span>Win rate</span></div><div class="stat"><strong>${timePlayed(p.duration)}</strong><span>Eligible play time</span></div><div class="stat"><strong>${p.attempts+p.ignored}</strong><span>Tracked games</span></div></div></details><div class="small">Riot ID: ${esc(c.account.gameName)}#${esc(c.account.tagLine)} · Patch ${esc(c.patch)}</div><div class="sync">${c.lastSync?'Last sync: '+esc(date(c.lastSync)):'No match sync yet'} ${syncing?'· Fetching match history':''}</div>${c.nextSync&&!p.finished&&status==='active'?'<div class="small">Next automatic check: '+esc(date(c.nextSync))+(c.idleChecks?' · Checks are less frequent while idle':'')+'</div>':''}</article>
  </div>
  ${(syncError||c.syncError)?'<div class="notice error">'+esc(syncError||c.syncError)+'</div>':syncMessage?'<div class="notice">'+esc(syncMessage)+'</div>':''}
  <section class="section"><div class="section-head"><h2>Match activity</h2><div class="row"><span class="small">${p.ignored} ignored matches</span><select id="match-filter" aria-label="Match activity filter">${selectOptions([["all","All matches"],["eligible","Counted"],["ineligible","Not counted"]],matchFilter)}</select></div></div><div class="card tablewrap">${matchActivity.length?'<table class="activity"><thead><tr><th>Champion</th><th>Result</th><th>Role</th><th>K / D / A</th><th>Status</th><th>Played</th></tr></thead><tbody>'+matchActivity.slice(0,matchesExpanded?60:8).map(m=>'<tr><td>'+esc(m.championName||m.championId)+'</td><td class="'+(m.win?'win':'loss')+'">'+(m.win?'Win':'Loss')+'</td><td>'+esc(roleText([m.role]))+'</td><td>'+m.kills+' / '+m.deaths+' / '+m.assists+'</td><td class="'+(m.eligible?'win':'small')+'">'+(m.eligible?'Counted':esc(m.reason))+'</td><td>'+esc(date(m.end))+'</td></tr>').join('')+'</tbody></table>':'<div style="padding:24px" class="muted">No matches for this filter yet. Play your current champion using the selected rules; matches are checked automatically when cloud sync is enabled.</div>'}</div>${matchActivity.length>8?'<button class="ghost section-more" data-act="matches-toggle" aria-expanded="'+matchesExpanded+'">'+(matchesExpanded?'Show fewer matches':'View more matches')+'</button>':''}</section>
  <section class="section"><div class="section-head"><h2>Champion roster</h2><button class="ghost" data-act="roster-toggle" aria-expanded="${rosterExpanded}">${rosterExpanded?'Hide roster':'View '+c.roster.length+' champions'}</button></div>${rosterExpanded?`<div class="section-head"><div class="row"><input class="search" id="roster-search" placeholder="Find champion" aria-label="Find champion" value="${esc(filter)}"><select id="slot-filter" aria-label="Champion progress filter">${selectOptions([["all","All"],["remaining","Remaining"],["done","Completed"],["skipped","Skipped"],["failed","Failed attempts"]],slotFilter)}</select></div></div><div class="row small" style="margin-bottom:13px"><span class="pill gold">Current</span><span class="pill">Locked</span><span class="win">✓ Completed</span><span class="pill">Skipped</span><span class="loss">Lost attempts</span></div><div class="roster">${visible.map(s=>{const state=s.completedAt?'done':s.skippedAt?'skipped':cur?.key===s.key?'current':s.losses?'failed':'locked';return '<div class="champion '+state+'" title="'+esc(s.name)+' · '+s.attempts+' attempts · '+percentage(s.wins,s.attempts)+' win rate"><img loading="lazy" src="'+asset(s,c.patch)+'" alt=""><span class="name">'+esc(s.name)+'</span>'+'<span class="small champion-metrics">'+s.attempts+' games · '+percentage(s.wins,s.attempts)+'</span>'+(s.completedAt?'<span class="badge">✓</span>':s.skippedAt?'<span class="badge">↷</span>':s.losses?'<span class="badge loss">'+s.losses+' L</span>':'')+'</div>'}).join('')}</div>`:'<p class="muted">See completed champions, upcoming picks and skipped champions.</p>'}</section>
  <details class="ui-disclosure management section"><summary>Manage challenge</summary><div class="row disclosure-body">${qolReady?'<button class="ghost" data-act="rename">Rename</button><button class="ghost" data-act="duplicate">Duplicate settings</button><button class="ghost" data-act="restart">Restart</button>'+(!p.finished&&status==='active'?'<button class="ghost" data-act="pause">Pause</button>':status!=='active'?'<button class="ghost" data-act="resume">'+(status==='archived'?'Unarchive':'Resume')+'</button>':'')+(status!=='archived'?'<button class="ghost" data-act="archive">Archive</button>':''):''}<button class="ghost danger" data-act="delete">Delete challenge</button><span class="small">${cloud?'Your progress is saved online.':'Progress is saved in this browser.'}</span></div></details>
`;bind();const sf=$('#slot-filter'),mf=$('#match-filter');if(sf)sf.onchange=()=>{slotFilter=sf.value;renderChallenge(c)};if(mf)mf.onchange=()=>{matchFilter=mf.value;renderChallenge(c)};const input=$('#roster-search');if(input)input.oninput=()=>{filter=input.value;renderChallenge(c);const replacement=$('#roster-search');replacement.focus();replacement.setSelectionRange(filter.length,filter.length)}}
function startWizard(source=null){wizard={step:source?2:0,playerMode:source?'solo':null,multiplayerMode:'race',type:source?(source.type||'az'):null,bingo:source?.type==='bingo'?{...source.bingo}:{...BINGO_DEFAULT},mode:source?.rules.mode||preferences.mode,roles:source?[...source.rules.roles]:preferences.role==='NONE'?[]:preferences.role==='ALL'?ROLES.map(r=>r.id):[preferences.role],condition:source?.rules.condition||'wins',target:source?.rules.target||1,name:source?(titleOf(source).slice(0,75)+' copy'):'A–Z Challenge',pool:source&&source.type!=='bingo'&&!fixedType(source.type)?{fixed:{...source.pool,excluded:roster.filter(x=>!source.roster.some(c=>c.key===x.key)).map(x=>x.key),start:source.roster[0]?.key??null}}:{respectDisabled:true,ownedOnly:false,start:null}};view='wizard';render()}
const steps=['Players','Challenge','Settings','Overview'];
function disclosure(id,summary,content,open=false){return '<details class="ui-disclosure" id="'+id+'" '+(open?'open':'')+'><summary>'+summary+'</summary><div class="disclosure-body">'+content+'</div></details>';}
function bindDisclosure(id,handler){const el=$('#'+id);if(el)el.ontoggle=()=>handler(el.open);}
function option(id,title,desc,active,extra='',disabled=false){
  return '<button type="button" class="option'+(active?' selected':'')+'" aria-pressed="'+active+'" data-choice="'+esc(id)+'" '+(disabled?'disabled':'')+'>'+extra+'<strong>'+esc(title)+'</strong><small>'+esc(desc)+'</small></button>';
}
function compactChoice(id,label,active){
  return '<button type="button" class="setting-choice'+(active?' selected':'')+'" aria-pressed="'+active+'" data-choice="'+esc(id)+'">'+esc(label)+'</button>';
}
function canAdvance(w){
  if(w.step===0)return w.playerMode==='solo'||(w.playerMode==='multi'&&multiUser&&optimizationActive);
  if(w.step===1)return ['az','bingo','yuumi'].includes(w.type)&&!(w.type!=='az'&&w.playerMode==='multi'&&w.multiplayerMode==='coop')&&(w.type!=='yuumi'||specialChallenges);
  if(w.step===2){try{if(w.type==='yuumi')return validateRules(w)&&Boolean(fixedObjective('yuumi',roster));return validateRules(w)&&(w.type==='bingo'?Boolean(validateBingo(w.bingo))&&(poolPreview(w)?.roster.length||0)>=w.bingo.size**2:(!qolReady||Boolean(poolPreview(w))))}catch{return false}}
  return false;
}
function renderWizard(){
  let content='',subtitle='',title='';const w=wizard;
  switch(w.step){
    case 0:
      title='Who are you playing with?';subtitle='Start a personal challenge or create a private lobby for friends.';
      content='<div class="options player-options">'+option('solo','Single player','Start a personal challenge and track your own progress.',w.playerMode==='solo')+option('multi','Multiplayer',multiUser&&optimizationActive?'Create a private lobby and challenge friends.':'Sign in to Rift Odyssea to play with friends.',w.playerMode==='multi','',!multiUser||!optimizationActive)+'</div>'+(w.playerMode==='multi'?'<div class="options">'+option('race','Race','First player to finish the same roster wins.',w.multiplayerMode==='race')+option('coop','Co-op','Work together through a shared A–Z roster.',w.multiplayerMode==='coop')+'</div><button class="ghost" data-act="mp-join">Join an existing lobby</button>':'');
      break;
    case 1:
      title='Choose your challenge';subtitle='Select the challenge you want to attempt.';
      content='<div class="options">'+option('az','A–Z Challenge','Complete every champion in alphabetical order.',w.type==='az','<span class="az-symbol">A → Z</span>')+option('bingo','Champion Bingo',w.playerMode==='multi'&&w.multiplayerMode==='coop'?'Bingo is a race. Go back and choose Race to play it.':'Win with champions on a random board, in any order, to complete a pattern.',w.type==='bingo','<span class="az-symbol bingo-symbol">▦</span>',w.playerMode==='multi'&&w.multiplayerMode==='coop')+'</div>';
      break;
    case 2:
      title='Set your rules';subtitle=w.type==='bingo'?'Choose which matches count and how to win your board.':'Choose which games and roles count. The other rules are already set and can be customized.';
      content='<div class="challenge-settings">'+
        '<fieldset class="setting-group"><legend>Which game mode counts?</legend><div class="setting-choices mode-choices">'+MODES.map(m=>compactChoice('mode:'+m.id,m.label,w.mode===m.id)).join('')+'</div><p class="small">'+esc(MODES.find(m=>m.id===w.mode)?.description||'')+'</p></fieldset>'+
        '<fieldset class="setting-group"><legend>Which roles count?</legend><div class="setting-group-top"><p class="small">Select one or more roles.</p><div class="row"><button type="button" class="ghost small-action" data-act="allroles">Select all</button><button type="button" class="ghost small-action" data-act="clearroles">Clear</button></div></div><div class="setting-choices role-choices">'+ROLES.map(r=>compactChoice('role:'+r.id,r.label,w.roles.includes(r.id))).join('')+'</div>'+(!w.roles.length?'<p class="error-text">Select at least one role to continue.</p>':'')+'</fieldset>'+
        (w.type==='bingo'?bingoWizardSettings(w):disclosure('advanced-rules','Completion: '+esc(ruleText(w)),'<fieldset class="setting-group"><legend>Completion requirement</legend><div class="setting-choices condition-choices">'+CONDITIONS.map(c=>compactChoice('condition:'+c.id,c.label,w.condition===c.id)).join('')+'</div><p class="small">'+esc(CONDITIONS.find(c=>c.id===w.condition)?.description||'')+'</p></fieldset>'+
        '<fieldset class="setting-group"><legend>Required '+(w.condition==='wins'?'wins':'games')+' per champion</legend><div class="setting-choices target-choices">'+[1,2,3,5].map(n=>compactChoice('count:'+n,String(n),w.target===n)).join('')+'</div></fieldset>',Boolean(w.advancedRules)))+'</div>'+(qolReady?wizardSettings(w):'');
      break;
    case 3:
      title='Ready to start?';subtitle='Check your rules. Only matches played after the challenge starts count.';
      content='<div class="rules">'+[['Play type',w.playerMode==='multi'?(w.multiplayerMode==='coop'?'Multiplayer · Co-op':'Multiplayer · Race'):'Single player'],['Challenge',w.name||'A–Z'],['Game mode',modeText(w.mode)],['Allowed roles',roleText(w.roles)],...(w.type==='bingo'?[['Board',bingoLabel(w.bingo)],['Requirement','One win per square'],['Layout',w.playerMode==='multi'?(w.bingo.layout==='shared'?'Shared':'Randomized'):'Random draw'],['Joker',w.bingo.joker?'Enabled · max. 1':'Off'],['Eligible pool',(poolPreview(w)?.roster.length||0)+' champions']]:[['Progression',ruleText(w)],['Champions',poolPreview(w)?.roster.length?poolPreview(w).roster.length+' · Patch '+patch:'Waiting for roster'],['Starting champion',poolPreview(w)?.roster[0]?.name||'—']]),['Riot account',account?account.gameName+'#'+account.tagLine:'Not connected']].map(([k,v])=>'<div class="rule"><span>'+esc(k)+'</span><strong>'+esc(v)+'</strong></div>').join('')+'</div>'+(w.type==='bingo'?'<div class="notice">'+(w.playerMode==='multi'?'All players receive the same randomly drawn champions from the common enabled pool. Each player races to the chosen pattern.':'Your random board is drawn once when you start. Play squares in any order.')+'</div>':w.playerMode==='multi'?'<div class="notice">Your rules and selected roster apply to every player. Invite friends after creating the lobby, then start when everyone is ready. Multiplayer does not allow individual champion skips.</div>':'')+(!account?'<div class="notice">Link your Riot ID before starting. Your selected rules will be kept. <button class="primary" data-act="connect" style="margin-top:8px">Link Riot account</button></div>':'')+(rosterError?'<div class="notice">'+esc(rosterError)+'</div>':'')+(qolReady&&w.type!=='bingo'&&poolPreview(w)?'<details class="pool-preview"><summary>Preview '+poolPreview(w).roster.length+' eligible champions</summary><div class="pool-list">'+poolPreview(w).roster.map(c=>'<span>'+esc(c.name)+'</span>').join('')+'</div></details><button class="ghost" data-act="preset-save">Save rules as preset</button>':'');
      break;
  }
  if(w.step===1&&specialChallenges){
    content=content.replace(/<\/div>$/,option('yuumi',YUUMI_NAME,w.playerMode==='multi'&&w.multiplayerMode==='coop'?'Choose Race to compete in this challenge.':'Win once with Yuumi in every role, in any order.',w.type==='yuumi','<span class="az-symbol">5 roles</span>',w.playerMode==='multi'&&w.multiplayerMode==='coop')+'</div>');
  }
  if(w.type==='yuumi'&&w.step===2){
    title='Choose a game mode';subtitle='The challenge rules are fixed: one victory in each of five roles, in any order.';
    content='<div class="challenge-settings"><fieldset class="setting-group"><legend>Which game mode counts?</legend><div class="setting-choices mode-choices">'+MODES.map(m=>compactChoice('mode:'+m.id,m.label,w.mode===m.id)).join('')+'</div><p class="small">Normal Draft is recommended for unusual champion and role combinations.</p></fieldset>'+roleChecklist(ROLES.map(r=>({role:r.id,completedAt:null})))+'</div>';
  }
  if(w.type==='yuumi'&&w.step===3){
    content='<div class="rules">'+[['Play type',w.playerMode==='multi'?'Multiplayer · Race':'Single player'],['Challenge',YUUMI_NAME],['Game mode',modeText(w.mode)],['Requirement','1 verified win in each of 5 roles'],['Order','Any order'],['Riot account',account?account.gameName+'#'+account.tagLine:'Not connected']].map(([k,v])=>'<div class="rule"><span>'+esc(k)+'</span><strong>'+esc(v)+'</strong></div>').join('')+'</div>'+(!account?'<div class="notice">Link your Riot ID before starting. <button class="primary" data-act="connect">Link Riot account</button></div>':'');
  }
  if(w.step===3&&w.inviteFriend)content+='<div class="notice">A lobby invitation will be sent to '+esc(w.inviteFriend.name||'your friend')+' after creation.</div>';
  const review=w.step===steps.length-1,disabled=review?(!account||!roster.length||syncing||cloudLoading||(w.type==='yuumi'?!roster.some(c=>c.id==='Yuumi'):w.type==='bingo'?(poolPreview(w)?.roster.length||0)<w.bingo.size**2:qolReady&&!poolPreview(w))):!canAdvance(w);
  app.innerHTML=`<div class="wizard"><div class="wizard-top"><button class="ghost" data-act="cancel">← Cancel</button><span class="small">Step ${w.step+1} of ${steps.length} · ${steps[w.step]}</span></div><div class="steps" aria-label="Step ${w.step+1} of ${steps.length}">${steps.map((s,i)=>'<div class="step '+(i<=w.step?'active':'')+'" '+(i===w.step?'aria-current="step"':'')+'><span>'+esc(s)+'</span></div>').join('')}</div><article class="card wizard-card"><h2>${title}</h2><p class="muted">${subtitle}</p>${content}${w.step===2&&disabled&&w.roles.length?'<p class="error-text" role="status">'+(roster.length?'Check the eligible champion count.':'The champion roster is not available yet.')+'</p>'+(!roster.length?'<button class="ghost" data-act="retry-roster">Retry roster</button>':''):''}<div class="wizard-controls"><button class="ghost" data-act="prev" ${w.step===0||syncing?'disabled':''}>← Previous</button><button class="primary" data-act="${review?'launch':'next'}" ${disabled?'disabled':''}>${review?(syncing?'Starting…':w.playerMode==='multi'?'Create lobby':'Start challenge'):[ 'Choose challenge →','Set rules →','Review →'][w.step]}</button></div></article></div>`;bind();if(w.step===2){bindDisclosure('advanced-rules',open=>w.advancedRules=open);if(qolReady&&w.type!=='yuumi')bindWizardSettings(w);}
  app.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{
    if(b.disabled)return;
    const id=b.dataset.choice;
    if(w.step===0&&['solo','multi'].includes(id)){w.playerMode=id;if(id==='multi'&&w.multiplayerMode==='coop'&&['bingo','yuumi'].includes(w.type)){w.type=null;w.name='A–Z Challenge';}}
    if(w.step===0&&['race','coop'].includes(id)){w.multiplayerMode=id;if(id==='coop'&&['bingo','yuumi'].includes(w.type)){w.type=null;w.name='A–Z Challenge';}}
    if(w.step===1&&['az','bingo','yuumi'].includes(id)){if(w.type!==id){w.type=id;w.name=id==='bingo'?BINGO_NAME:id==='yuumi'?YUUMI_NAME:'A–Z Challenge';w.pool={respectDisabled:true,ownedOnly:false,start:null};if(id==='yuumi'){w.mode='draft';w.roles=ROLES.map(r=>r.id);w.condition='wins';w.target=1;}if(id==='bingo'){w.condition='wins';w.target=1;if(w.playerMode==='multi'&&w.multiplayerMode==='coop'){w.multiplayerMode='race';}}}}
    if(w.step===2){
      const [group,value]=id.split(':');
      if(group==='mode'&&MODES.some(m=>m.id===value))w.mode=value;
      if(group==='role'&&ROLES.some(r=>r.id===value))w.roles=w.roles.includes(value)?w.roles.filter(x=>x!==value):[...w.roles,value];
      if(group==='condition'&&CONDITIONS.some(c=>c.id===value))w.condition=value;
      if(group==='count'&&[1,2,3,5].includes(Number(value))&&w.type!=='bingo')w.target=Number(value);
      if(w.type==='bingo'){if(group==='size'&&[3,4,5].includes(Number(value)))w.bingo.size=Number(value);if(group==='pattern'&&BINGO_PATTERNS.some(p=>p.id===value))w.bingo.pattern=value;if(group==='layout'&&['randomized','shared'].includes(value))w.bingo.layout=value;if(group==='joker'&&['on','off'].includes(value))w.bingo.joker=value==='on';}
    }
    renderWizard();
    const replacement=Array.from(app.querySelectorAll('[data-choice]')).find(el=>el.dataset.choice===id);replacement?.focus({preventScroll:true});
  });
}
function bind(){bindPlayerLinks();app.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>{selected=b.dataset.open;view='challenge';filter='';slotFilter='all';matchFilter='all';rosterExpanded=false;matchesExpanded=false;syncError='';syncMessage='';save();render();if(optimizationActive)refreshCloud();else sync()});app.querySelectorAll('[data-act]').forEach(b=>b.onclick=()=>act(b.dataset.act))}
async function act(a){if(accountBusy)return;if(a==='profile-refresh'){await loadPlayerProfile();return;}if(a==='profile-back'){const back=playerProfileBack;resetPlayerProfile();view=back;render();if(back==='friends')loadFriends({quiet:true});if(back==='lobby'&&lobby)loadLobby(lobby.id,{quiet:true});return;}if(['story-objective','story-reread','story-details'].includes(a)){storyPresentationAction(a);return;}if(a==='stories'){view='stories';wizard=null;render();return;}if(a==='friends'){view='friends';wizard=null;render();await loadFriends();return;}if(a==='friend-refresh'){await loadFriends();return;}if(a==='friend-invite-picker'){await inviteFriendsDialog();return;}if(a==='friend-copy'){try{await navigator.clipboard.writeText(friendState.code);toast('Friend code copied.');}catch{toast('Select and copy your friend code.');}return;}if(a.startsWith('mp-')){await multiplayerAction(a);return;}if(syncing&&view==='wizard')return;if(a==='roster-toggle'){rosterExpanded=!rosterExpanded;render();$('[data-act="roster-toggle"]')?.focus?.();return;}if(a==='matches-toggle'){matchesExpanded=!matchesExpanded;render();$('[data-act="matches-toggle"]')?.focus?.();return;}if(a==='retry-preferences'){await loadPreferences();return;}if(a==='retry-roster'){await loadRoster();return;}if(a==='refresh-home'){await refreshCloud();return;}if(['champions','notifications','history','rename','duplicate','restart','pause','resume','archive','skip','preset-save','preferences','report'].includes(a)){await qolAction(a);return;}if(a==='start')startWizard();if(a==='home'||a==='cancel'){view='home';wizard=null;render()}if(a==='connect')accountDialog();if(a==='next'&&wizard&&canAdvance(wizard)){if(wizard.step===2&&qolReady){try{wizard.name=cleanName(wizard.name)}catch(e){toast(e.message);return;}}wizard.step++;render()}if(a==='prev'&&wizard&&wizard.step>0){wizard.step--;render()}if(a==='allroles'){wizard.roles=ROLES.map(r=>r.id);render()}if(a==='clearroles'){wizard.roles=[];render()}if(a==='sync')sync();if(a==='details')refreshCloud();if(a==='admin-refresh'&&adminAllowed)loadAdmin();if(a==='launch'){try{if(!wizard||wizard.step!==steps.length-1||!['solo','multi'].includes(wizard.playerMode)||!['az','bingo','yuumi'].includes(wizard.type))return;validateRules(wizard);if(wizard.type==='bingo'&&(poolPreview(wizard)?.roster.length||0)<wizard.bingo.size**2)throw Error('Not enough enabled champions.');if(syncing||cloudLoading)return;const rules={mode:wizard.mode,roles:wizard.roles,condition:wizard.condition,target:wizard.target};
const extra=wizard.type==='yuumi'?{type:'yuumi',name:wizard.name}:wizard.type==='bingo'?{type:'bingo',bingo:validateBingo(wizard.bingo),name:wizard.name,pool:wizardPool(wizard)}:qolReady?{name:wizard.name,pool:wizardPool(wizard)}:{};const generation=authGeneration;let c;if(wizard.playerMode==='multi'){if(!multiUser||!optimizationActive)return;++lobbyEpoch;syncing=true;render();try{const created=await getAPI('/api/lobbies','POST',{mode:wizard.multiplayerMode,rules,...extra});if(generation!==authGeneration)return;lobby=created;const invite=wizard.inviteFriend;wizard=null;view='lobby';lastLobbyRefresh=Date.now();lobbyError='';if(invite&&friendsEnabled){try{await getAPI('/api/friends/action','POST',{action:'invite',id:invite.id,lobbyId:created.id});if(generation===authGeneration)toast('Lobby invitation sent.');}catch(e){if(generation===authGeneration)toast('Lobby created, but invitation failed: '+e.message);}}}finally{if(generation===authGeneration){syncing=false;render();}}return;}if(cloud){syncing=true;render();try{c=await getAPI('/api/challenges','POST',multiUser?{rules,...extra}:{rules,...extra,account:{name:account.gameName,tag:account.tagLine,region:account.region}})}finally{if(generation===authGeneration)syncing=false;}}else c=createChallenge({rules,roster,account,patch,...extra,preferences});if(generation!==authGeneration)return;challenges=[c,...challenges];selected=c.id;save();view='challenge';wizard=null;filter='';slotFilter='all';matchFilter='all';rosterExpanded=false;matchesExpanded=false;syncError='';syncMessage='';render();sync()}catch(e){toast(e.message);render()}}if(a==='delete'){const c=current();if(c&&confirm('Delete this challenge and all its saved progress?')){if(syncing||cloudLoading)return;const generation=authGeneration;if(cloud){syncing=true;try{await getAPI('/api/challenges/'+encodeURIComponent(c.id),'DELETE')}catch(e){toast(e.message);return}finally{if(generation===authGeneration)syncing=false;}}if(generation!==authGeneration)return;challenges=challenges.filter(x=>x.id!==c.id);selected=null;view=c.type==='story'?'stories':'home';save();render()}}}
const mpLabel=mode=>mode==='coop'?'Co-op':'Race';
const mpStatus=status=>({waiting:'Waiting for players',active:'In progress',finished:'Completed',cancelled:'Closed'})[status]||status;
async function loadLobbies({quiet=false}={}){
  if(!multiUser||!optimizationActive||(quiet&&(lobbyLoading||lobbyRefreshing))||lobbyBusy||accountBusy||friendsBusy||syncing||!account)return;
  const generation=authGeneration,epoch=quiet?lobbyEpoch:++lobbyEpoch,loadSeq=quiet?0:++lobbyLoadSeq,oldError=lobbyError;
  if(quiet)lobbyRefreshing=true;else{lobbyLoading=true;render();}
  lastLobbyRefresh=Date.now();socialDirtyLobby=false;
  let changed=false;
  try{const data=await getAPI('/api/lobbies');if(generation===authGeneration&&epoch===lobbyEpoch&&view==='multiplayer'){changed=JSON.stringify(lobbies)!==JSON.stringify(data.lobbies);lobbies=data.lobbies;lobbyError='';}}
  catch(e){if(generation===authGeneration&&epoch===lobbyEpoch&&view==='multiplayer')lobbyError=e.message;}
  finally{if(generation===authGeneration){if(quiet)lobbyRefreshing=false;else if(loadSeq===lobbyLoadSeq)lobbyLoading=false;if(view==='multiplayer'&&epoch===lobbyEpoch&&(!quiet||changed||oldError!==lobbyError))render();}}
}
async function loadLobby(id=lobby?.id,{quiet=false}={}){
  if(!id||(quiet&&(lobbyLoading||lobbyRefreshing))||lobbyBusy||accountBusy||friendsBusy||syncing||!account)return;
  const generation=authGeneration,epoch=quiet?lobbyEpoch:++lobbyEpoch,loadSeq=quiet?0:++lobbyLoadSeq,oldError=lobbyError;
  if(quiet)lobbyRefreshing=true;else lobbyLoading=true;
  lastLobbyRefresh=Date.now();socialDirtyLobby=false;
  let changed=false;
  const relevant=()=>generation===authGeneration&&epoch===lobbyEpoch&&view==='lobby'&&(!lobby||lobby.id===id);
  try{const data=await getAPI('/api/lobbies/'+encodeURIComponent(id));if(relevant()){changed=JSON.stringify(lobby)!==JSON.stringify(data);lobby=data;lobbyError='';}}
  catch(e){if(relevant())lobbyError=e.message;}
  finally{if(generation===authGeneration){if(quiet)lobbyRefreshing=false;else if(loadSeq===lobbyLoadSeq)lobbyLoading=false;if(relevant()&&(!quiet||changed||oldError!==lobbyError))render();}}
}
const canHideLobby=l=>Boolean(l&&(l.forfeited||['cancelled','finished'].includes(l.status)));
const lobbyStatusLabel=l=>l.forfeited?'Forfeited':mpStatus(l.status);
function lobbyCard(l){
 const removable=canHideLobby(l),kind=l.type==='bingo'?'Bingo':l.type==='yuumi'?'Yuumi: Five Roles':mpLabel(l.mode);
 return '<article class="card lobby-card"><button type="button" class="lobby-card-open" data-lobby="'+esc(l.id)+'"><span class="row"><span class="pill gold">'+esc(kind)+'</span><span class="pill '+(l.forfeited?'lobby-inactive':'')+'">'+esc(lobbyStatusLabel(l))+'</span></span><h3>'+esc(l.name)+'</h3><span class="small">'+l.players+' players · '+esc(date(l.created_at))+'</span><span class="card-link">'+(removable?'View details':'Open lobby')+' →</span></button>'+(removable?'<div class="lobby-card-actions"><button type="button" class="ghost" data-remove-lobby="'+esc(l.id)+'" '+(lobbyBusy||lobbyLoading?'disabled':'')+'>Remove from list</button></div>':'')+'</article>';
}
function renderMultiplayer(){
 const active=lobbies.filter(l=>!canHideLobby(l)),past=lobbies.filter(canHideLobby);
 app.innerHTML=`${challengeTabs('mp-home')}
  <div class="heading-row"><div><h1>Online lobbies</h1><p class="muted">Race your friends or play together in co-op.</p></div>${account?'<div class="row"><button class="ghost" data-act="mp-join">Join with code</button><button class="primary" data-act="mp-create">＋ Create lobby</button></div>':''}</div>
  ${lobbyError?'<div class="notice error" role="alert">'+esc(lobbyError)+'</div>':''}
  ${!account?'<section class="card next-step"><div><h2>Connect your Riot account</h2><p class="muted">Link your Riot ID to create and join online lobbies.</p></div><button class="primary" data-act="connect">Connect account</button></section>':`
  <div class="section-head"><h2>Active lobbies${active.length?' ('+active.length+')':''}</h2><button class="ghost" data-act="mp-refresh" ${lobbyLoading||lobbyBusy?'disabled':''}>↻ Refresh</button></div>
  ${active.length?'<div class="history-grid lobby-grid">'+active.map(lobbyCard).join('')+'</div>':'<div class="card progress-card"><h2>'+(lobbyLoading?'Loading lobbies…':'No active lobbies')+'</h2><p class="muted">Create a lobby or join a friend using their invite code.</p></div>'}
  ${past.length?'<section class="section"><h2>Past lobbies ('+past.length+')</h2><div class="history-grid lobby-grid">'+past.map(lobbyCard).join('')+'</div></section>':''}`}`;
 bind();
 app.querySelectorAll('[data-lobby]').forEach(b=>b.onclick=()=>{if(lobbyBusy)return;++lobbyEpoch;lobby=null;view='lobby';render();loadLobby(b.dataset.lobby)});
 app.querySelectorAll('[data-remove-lobby]').forEach(b=>b.onclick=()=>hideLobbyFromList(b.dataset.removeLobby));
}
async function hideLobbyFromList(id){
 if(!multiUser||!account||lobbyBusy||lobbyLoading||friendsBusy||accountBusy)return;
 const item=lobby?.id===id?lobby:lobbies.find(l=>l.id===id);
 if(!canHideLobby(item))return;
 if(!confirm('Remove this lobby from your list? Other players and saved results will not be affected.'))return;
 const generation=authGeneration;++lobbyEpoch;lobbyBusy=true;lobbyError='';render();
 try{
  const result=await getAPI('/api/lobbies/'+encodeURIComponent(id)+'/hide','POST');
  if(generation!==authGeneration)return;
  lobbies=result.lobbies;lastLobbyRefresh=Date.now();
  if(view==='lobby'&&lobby?.id===id){lobby=null;view='multiplayer';}
  toast('Lobby removed from your list.');
 }catch(e){if(generation===authGeneration){lobbyError=e.message;toast(e.message);}}
 finally{if(generation===authGeneration){lobbyBusy=false;socialDirtyLobby=true;render();}}
}
function renderLobby(){
  if(!lobby){app.innerHTML='<button class="ghost" data-act="mp-home">← Online lobbies</button><div class="notice">'+esc(lobbyError||'Loading lobby…')+'</div>';bind();return;}
  if(lobby.type==='bingo'){renderBingoLobby(lobby);return;}
  const l=lobby, waiting=l.status==='waiting',active=l.status==='active',team=l.team,me=l.players.find(p=>p.you),total=l.roster.length,canStart=l.host&&l.players.length>=2&&l.players.every(p=>p.ready),cur=team?.current;
  const finishers=l.mode==='race'?l.players.filter(p=>!p.forfeited&&p.progress?.finished):[],winner=finishers[0],winners=winner?finishers.filter(p=>p.progress.completedAt===winner.progress.completedAt):[];
  const unavailable=waiting&&qolReady?l.roster.filter(c=>championDisabled(c.key)):[];
  app.innerHTML=`<div class="heading-row"><div><button class="ghost" data-act="mp-home">← Online lobbies</button><h1>${esc(l.name)}</h1><div class="row"><span class="pill gold">${mpLabel(l.mode)}</span><span class="pill">${esc(lobbyStatusLabel(l))}</span><span class="pill">${l.players.length} / 8 players</span></div></div><div class="row"><button class="ghost" data-act="mp-refresh" ${lobbyLoading||lobbyBusy?'disabled':''}>↻ Refresh</button>${active&&!l.forfeited&&!(l.mode==='race'&&me?.progress?.finished)?'<button class="primary" data-act="mp-sync" '+(lobbyBusy?'disabled':'')+'>'+(lobbyBusy?'Checking matches…':'Check my matches')+'</button>':''}</div></div>
  ${lobbyError?'<div class="notice error">'+esc(lobbyError)+'</div>':''}
  ${waiting?'<section class="card mp-invite"><div><h2>Invite friends</h2><p class="muted">Share this private code with players who have linked their Riot account.</p><div class="row mp-code"><input aria-label="Invite code" readonly value="'+esc(l.code)+'"><button class="ghost" data-act="mp-copy">Copy code</button></div>'+(friendsEnabled&&l.host?'<button class="primary" data-act="friend-invite-picker">Invite from friends list</button>':'')+'</div><div><h3>Ready check</h3><p class="small">'+l.players.filter(p=>p.ready).length+' of '+l.players.length+' ready</p><div class="row" style="margin-top:12px"><button class="'+(l.ready?'ghost':'primary')+'" data-act="mp-ready" '+(lobbyBusy?'disabled':'')+'>'+(l.ready?'Not ready':'I’m ready')+'</button>'+(l.host?'<button class="primary" data-act="mp-start" '+(!canStart||lobbyBusy?'disabled':'')+'>Start challenge</button>':'')+'</div><p class="small" style="margin-top:10px">Minimum 2 players. Everyone must be ready. The host starts the challenge.</p></div></section>':''}
  ${waiting&&unavailable.length?'<div class="notice error">'+unavailable.length+' champions in this lobby are disabled in My Champions. Check the roster before marking ready; the host’s roster is shared and individual skips are not allowed.</div>':''}
  ${team?'<div class="dashboard-grid section"><article class="card hero" '+(cur?'style="background-image:url('+splash(cur)+')"':'')+'><div class="hero-content"><span class="eyebrow">Team objective</span><h2>'+esc(cur?.name||'Journey complete!')+'</h2><span class="pill gold">'+(cur?(l.rules.condition==='wins'?cur.wins:cur.attempts)+' / '+l.rules.target+' required':'All champions complete')+'</span></div></article><article class="card progress-card"><h2>Shared progress</h2><div class="progress-title"><strong>'+Math.round(team.completed/total*100)+'%</strong><span>'+team.completed+' / '+total+'</span></div><div class="track"><span style="width:'+100*team.completed/total+'%"></span></div><div class="stat-grid"><div class="stat"><strong>'+team.wins+'</strong><span>Wins</span></div><div class="stat"><strong>'+team.losses+'</strong><span>Losses</span></div><div class="stat"><strong>'+team.attempts+'</strong><span>Games</span></div></div><p class="small">Any active member can complete the current champion. Only verified matches after the start count.</p></article></div>':''}
  ${winner?'<div class="notice"><strong>'+winners.map(p=>esc(p.name)+'#'+esc(p.tag)).join(' &amp; ')+'</strong> '+(l.status==='finished'?(winners.length>1?'tied for first place!':'won the race!'):(winners.length>1?'have':'has')+' the earliest verified finish so far. Results update as others sync.')+'</div>':''}
  <section class="section"><h2>${waiting?'Players':l.mode==='race'?'Standings':'Team members'}</h2><div class="mp-players">${l.players.map((p,i)=>{const prog=p.progress,now=prog?.current;return `<article class="card mp-player"><div class="row"><div class="mp-rank">${!waiting&&l.mode==='race'&&!p.forfeited?i+1:'●'}</div><div class="mp-name"><h3>${esc(p.name)}#${esc(p.tag)} ${p.you?'<span class="pill">You</span>':''} ${p.host?'<span class="pill gold">Host</span>':''} ${!p.you?profileLink(p.name,p.tag,'Profile'):''}</h3><div class="small">${p.forfeited?'Forfeited':waiting?(p.ready?'Ready':'Not ready'):l.mode==='coop'?p.contribution.games+' counted games · '+p.contribution.wins+' wins':prog?.finished?'Finished '+esc(date(prog.completedAt)):l.type==='yuumi'&&prog?prog.completed+' of 5 roles completed':now?'Current: '+esc(now.name):'Waiting for first sync'}</div></div>${waiting?'<span class="pill '+(p.ready?'gold':'')+'">'+(p.ready?'Ready':'Waiting')+'</span>':l.mode==='race'?'<strong>'+ (prog?.completed||0)+' / '+total+'</strong>':''}</div>${l.type==='yuumi'&&prog?.slots?roleChecklist(prog.slots):''}${!waiting&&l.mode==='race'?'<div class="track"><span style="width:'+100*(prog?.completed||0)/total+'%"></span></div>':''}${!waiting&&p.syncError?'<p class="small loss">Match sync will retry</p>':''}</article>`}).join('')}</div></section>
  <section class="section"><h2>Challenge rules</h2><div class="card mp-rules"><div class="rules">${[['Queue',modeText(l.rules.mode)],['Roles',roleText(l.rules.roles)],['Requirement',l.type==='yuumi'?'One win with Yuumi in each role':ruleText(l.rules)],['Roster',l.type==='yuumi'?'Five roles · any order':total+' champions · '+l.roster[0].name+' first']].map(([k,v])=>'<div class="rule"><span>'+esc(k)+'</span><strong>'+esc(v)+'</strong></div>').join('')}</div><details class="pool-preview"><summary>View shared champion roster</summary><div class="roster mp-roster">${l.roster.map((c,i)=>'<div class="champion '+(team&&i<team.completed?'done':team?.current?.key===c.key?'current':'')+'"><img loading="lazy" src="'+asset(c,l.patch)+'" alt=""><span class="name">'+esc(c.name)+'</span></div>').join('')}</div></details><p class="small" style="margin-top:12px">${l.mode==='race'?'Each player advances independently. Rankings use completed champions and verified finish time.':'Everyone advances the same ordered roster; simultaneous duplicate champion games count once.'} Rules cannot change after creation.</p></div></section>
  ${canHideLobby(l)?'<div class="section"><button class="ghost" data-act="mp-hide" '+(lobbyBusy?'disabled':'')+'>Remove from list</button></div>':''}
  ${(waiting||active&&!l.forfeited&&!me?.progress?.finished)?'<div class="section"><button class="ghost danger" data-act="mp-leave" '+(lobbyBusy?'disabled':'')+'>'+(waiting&&l.host?'Close lobby':active?'Forfeit challenge':'Leave lobby')+'</button></div>':''}
  <p class="small section">This lobby updates automatically while open. Your matches are checked automatically.</p>`;bind();
}
async function multiplayerAction(a){
  if(!multiUser||!optimizationActive||accountBusy)return;
  if(a==='mp-home'){if(lobbyBusy)return;++lobbyEpoch;view='multiplayer';lobby=null;wizard=null;lobbyError='';render();await loadLobbies();return;}
  if(!account){accountDialog();return;}
  if(a==='mp-create'){startWizard();wizard.playerMode='multi';render();return;}
  if(a==='mp-join'){
    if(!account){accountDialog();return;}
    openDialog(dialogHeading('Join multiplayer lobby')+'<form class="form" id="mp-join-form"><label>Invite code<input name="code" required maxlength="20" autocomplete="off" placeholder="12-character code"></label><p class="error-text" id="mp-join-error"></p><button class="primary" type="submit">Join lobby</button></form>');
    $('#mp-join-form').onsubmit=async e=>{e.preventDefault();if(lobbyBusy)return;const generation=authGeneration;const form=e.currentTarget,button=form.querySelector('button');button.disabled=true;++lobbyEpoch;lobbyBusy=true;try{const joined=await getAPI('/api/lobbies/join','POST',{code:new FormData(form).get('code')});if(generation!==authGeneration)return;lobby=joined;view='lobby';wizard=null;lobbyError='';lastLobbyRefresh=Date.now();modal.close();render();}catch(e){if(generation===authGeneration)$('#mp-join-error').textContent=e.message;}finally{if(generation===authGeneration){lobbyBusy=false;button.disabled=false;render();}}};return;
  }
  if(a==='mp-refresh'){if(view==='multiplayer')await loadLobbies();else await loadLobby();return;}
  if(!lobby||lobbyBusy||lobbyLoading)return;
  if(a==='mp-hide'){await hideLobbyFromList(lobby.id);return;}
  if(a==='mp-copy'){try{await navigator.clipboard.writeText(lobby.code);toast('Invite code copied.');}catch{toast('Select and copy the invite code manually.');}return;}
  if(a==='mp-leave'&&!confirm(lobby.status==='active'?'Forfeit this multiplayer challenge? Your existing team contribution is retained.':lobby.host?'Close this lobby for everyone?':'Leave this lobby?'))return;
  const action={'mp-ready':'ready','mp-start':'start','mp-leave':'leave','mp-sync':'sync'}[a];if(!action)return;
  const generation=authGeneration,id=lobby.id;++lobbyEpoch;lobbyBusy=true;lobbyError='';render();
  try{const data=await getAPI('/api/lobbies/'+encodeURIComponent(id)+'/'+action,'POST',action==='ready'?{ready:!lobby.ready}:undefined);if(generation!==authGeneration)return;if(data.left){lobby=null;view='multiplayer';lobbyBusy=false;await loadLobbies();}else if(view==='lobby'&&lobby?.id===id){lobby=data;lastLobbyRefresh=Date.now();}}
  catch(e){if(generation===authGeneration)lobbyError=e.message;}
  finally{if(generation===authGeneration){lobbyBusy=false;socialDirtyLobby=true;render();}}
}
function openDialog(html){$('#modal-body').innerHTML=html;if(!modal.open)modal.showModal();$('#close-modal').onclick=()=>modal.close()}
function dialogHeading(title){return '<div class="modal-title"><h2>'+esc(title)+'</h2><button class="icon-btn" id="close-modal" aria-label="Close">✕</button></div>'}
function clearAccountViews(){resetPlayerProfile();playerSearchDraft='';++friendEpoch;++lobbyEpoch;friendDraft='';friendSnapshotKnown=false;socialDirtyFriends=true;socialDirtyLobby=true;storyReader=null;friendState={code:null,friends:[],invites:[]};lastFriendsRefresh=0;rosterExpanded=false;matchesExpanded=false;challenges=[];selected=null;view='home';wizard=null;lobby=null;lobbies=[];notifications=[];showHistory=false;syncError='';syncMessage='';lobbyError='';lastCloudRefresh=0;lastLobbyRefresh=0;}
function accountRequestBusy(){return accountBusy||syncing||cloudLoading||lobbyBusy||lobbyLoading||preferencesBusy||friendsBusy;}
function unlinkDialog(){
  if(!multiUser||!account)return;
  if(accountRequestBusy()){toast('Wait for the current request to finish.');return;}
  openDialog(dialogHeading('Unlink Riot account?')+`<div class="form"><div class="notice error"><strong>Your challenges will disappear from Rift Odyssea.</strong><p>Reconnect ${esc(account.gameName+'#'+account.tagLine)} to restore all saved challenges. Connecting a different Riot account permanently deletes all previous challenges and progress, even if you connect the original account again later.</p><p>Multiplayer participation is suspended while unlinked.</p></div><p class="error-text" id="unlink-error"></p><button class="ghost" id="unlink-cancel">Keep account linked</button><button class="ghost danger" id="unlink-confirm">Unlink Riot account</button></div>`);
  $('#unlink-cancel').onclick=accountDialog;
  $('#unlink-confirm').onclick=async()=>{
    if(accountRequestBusy())return;const generation=authGeneration,button=$('#unlink-confirm');accountBusy=true;button.disabled=true;button.textContent='Unlinking…';
    try{const state=await getAPI('/api/profile','DELETE',{confirm:true});if(generation!==authGeneration)return;account=null;archivedAccount=state.archivedAccount||null;clearAccountViews();modal.close();toast('Riot account unlinked. Challenges saved temporarily.');render();}
    catch(e){if(generation===authGeneration)$('#unlink-error').textContent=e.message;}
    finally{if(generation===authGeneration){accountBusy=false;button.disabled=false;button.textContent='Unlink Riot account';}}
  };
}
function accountDialog(){
  if(multiUser&&accessState!=='approved')return;
  if(accountBusy||setupBusy)return;
  if(multiUser&&account){openDialog(dialogHeading('Linked Riot account')+`<div class="form"><p><strong>${esc(account.gameName+'#'+account.tagLine)}</strong></p><p class="muted">One Riot account can be linked at a time.</p><button class="ghost danger" id="unlink-account">Unlink Riot account</button></div>`);$('#unlink-account').onclick=unlinkDialog;return;}
  const previous=archivedAccount;
  openDialog(dialogHeading(previous?'Reconnect Riot account':'Riot account')+'<p class="muted" style="margin-top:12px">Enter the Riot ID shown in your League profile, including the #tag. We use it to find your matches. No Riot password is needed; this lookup does not verify ownership.</p>'+(previous?'<div class="notice error"><strong>Warning: connecting a different account permanently deletes your saved challenges.</strong><p>Reconnect '+esc(previous.gameName+'#'+previous.tagLine)+' to restore them instead.</p></div>':'')+'<form class="form" id="account-form"><label>Riot ID<input name="riotId" placeholder="GameName#TAG" value="'+esc((account||previous)?(account||previous).gameName+'#'+(account||previous).tagLine:'')+'" required maxlength="45"></label><label>Match region<select name="region">'+[['europe','Europe (EUW / EUNE / TR / RU)'],['americas','Americas'],['asia','Asia'],['sea','Southeast Asia / Oceania']].map(([id,label])=>'<option value="'+id+'" '+(((account||previous)?.region||'europe')===id?'selected':'')+'>'+label+'</option>').join('')+'</select></label>'+(previous?'<label class="account-confirm"><input name="confirmReset" type="checkbox"> <span>I understand that a different Riot account will permanently delete my old challenges.</span></label>':'')+'<p class="error-text" id="form-error"></p><button class="primary" type="submit">'+(previous?'Reconnect account':'Connect account')+'</button></form>'+(multiUser?'':'<button class="ghost" id="connect-settings">Backend settings</button>'));
  if(!multiUser)$('#connect-settings').onclick=settingsDialog;
  $('#account-form').onsubmit=async e=>{
    e.preventDefault();if(accountRequestBusy()){toast('Wait for the current request to finish.');return;}
    const form=e.currentTarget,button=form.querySelector('button'),d=new FormData(form),riotId=d.get('riotId').trim(),i=riotId.lastIndexOf('#');
    if(i<1||i===riotId.length-1){$('#form-error').textContent='Enter your full Riot ID including #TAG.';return;}
    const generation=authGeneration;accountBusy=true;button.disabled=true;button.textContent='Connecting…';if(setupRequired)renderSetup();
    try{const q=new URLSearchParams({name:riotId.slice(0,i),tag:riotId.slice(i+1),region:d.get('region')});const state=multiUser?await getAPI('/api/profile','POST',{...Object.fromEntries(q),confirmReset:d.has('confirmReset')}):{account:await getAPI('/api/account?'+q)};
      if(generation!==authGeneration)return;account=state.account;archivedAccount=null;if(multiUser){const draft=view==='wizard'?wizard:null,wasStory=view==='stories',wasFriends=view==='friends';clearAccountViews();if(draft){wizard=draft;view='wizard';}else if(wasStory)view='stories';else if(wasFriends)view='friends';}save();modal.close();toast(state.outcome==='restored'?'Riot account reconnected. Challenges restored.':state.outcome==='reset'?'New Riot account connected. Previous challenges permanently deleted.':'Riot account connected');render();
    }catch(error){if(generation===authGeneration)$('#form-error').textContent=error.message;}
    finally{if(generation===authGeneration){accountBusy=false;button.disabled=false;button.textContent=previous?'Reconnect account':'Connect account';if(setupRequired)render();if(account&&multiUser){await refreshCloud();if(friendsEnabled)loadFriends({quiet:view!=='friends'});}}}
  };
}
const bingoPattern=id=>BINGO_PATTERNS.find(p=>p.id===id)||BINGO_PATTERNS[0];
const bingoLabel=settings=>`${settings.size}×${settings.size} · ${bingoPattern(settings.pattern).label}`;
function bingoGrid(progress,settings,version,{mini=false,claim=false}={}){
 const winning=new Set(progress.winningCells||[]);
 return `<div class="bingo-grid ${mini?'bingo-mini':''}" style="--board-size:${Number(settings.size)}" aria-label="Champion bingo board">${(progress.slots||[]).map((s,i)=>{
  const done=s.completedAt!=null,canClaim=claim&&!done,tag=canClaim?'button':'div';
  return `<${tag} class="bingo-tile ${done?'bingo-done':''} ${winning.has(i)?'bingo-winning':''} ${canClaim?'bingo-claim':''}" ${canClaim?'type="button" data-bingo-key="'+esc(s.key)+'"':''} title="${esc(s.name+(done?s.joker?' · Joker':' · Completed':canClaim?' · Use joker':' · Win to complete'))}"><img loading="lazy" src="${asset(s,version)}" alt="${mini?esc(s.name):''}">${mini?'':`<span class="bingo-name">${esc(s.name)}</span>`}${done?'<span class="bingo-mark" aria-label="'+(s.joker?'Joker':'Completed')+'">'+(s.joker?'★':'✓')+'</span>':''}</${tag}>`;
 }).join('')}</div>`;
}
function bingoStatus(p){return p.finished?'Bingo!':p.toBingo===1?'1 square away':p.toBingo+' squares to bingo';}
function bingoJoker(p,settings,canClaim){
 if(!settings.joker)return '';
 return `<div class="bingo-joker"><div><strong>★ Joker ${p.jokerUsed?'used':p.jokerAvailable?'ready':`${p.jokerWins||0}/${BINGO_JOKER_WINS}`}</strong><p class="small">${p.jokerUsed?'Your one wildcard has been spent.':p.jokerAvailable&&canClaim?'Tap any unfinished square to spend your joker.':p.jokerAvailable?'Wildcard earned.':'Win with three different champions outside the board to earn one wildcard.'}</p></div></div>`;
}
function bindBingoClaims(isMulti){
 app.querySelectorAll('[data-bingo-key]').forEach(button=>button.onclick=async()=>{
  const key=Number(button.dataset.bingoKey),source=isMulti?lobby?.players.find(p=>p.you)?.progress:current()&&progressOf(current()),slot=source?.slots?.find(s=>s.key===key);
  if(!slot||slot.completedAt!=null||!source.jokerAvailable||syncing||cloudLoading||lobbyBusy||lobbyLoading||accountBusy)return;
  if(!confirm('Use your only joker on '+slot.name+'? This square will be completed.'))return;
  if(!isMulti){try{await manage({action:'joker',key})}catch(e){toast(e.message)}return;}
  const generation=authGeneration,id=lobby.id;++lobbyEpoch;lobbyBusy=true;lobbyError='';render();
  try{const updated=await getAPI('/api/lobbies/'+encodeURIComponent(id)+'/joker','POST',{key});if(generation===authGeneration&&lobby?.id===id){lobby=updated;lastLobbyRefresh=Date.now();}}
  catch(e){if(generation===authGeneration)lobbyError=e.message;}
  finally{if(generation===authGeneration){lobbyBusy=false;socialDirtyLobby=true;render();}}
 });
}
function renderBingoChallenge(c,p){
 const active=stateOf(c)==='active'&&!p.finished,claim=active&&p.jokerAvailable&&!syncing&&!cloudLoading;
 app.innerHTML=`<div class="heading-row"><div><button class="ghost" data-act="home">← My challenges</button><h1>${esc(titleOf(c))}</h1><div class="row"><span class="pill gold">${esc(bingoLabel(c.bingo))}</span><span class="pill">${esc(modeText(c.rules.mode))}</span><span class="pill">${esc(roleText(c.rules.roles))}</span></div></div><div class="row"><button class="primary" data-act="sync" ${!active||syncing?'disabled':''}>${syncing?'Checking matches…':'Check for matches'}</button></div></div>
 ${qolReady&&stateOf(c)!=='active'?'<div class="notice"><strong>'+(stateOf(c)==='paused'?'Challenge paused':'Challenge archived')+'</strong> · Matches are not currently counted. <button class="primary" data-act="resume">'+(stateOf(c)==='paused'?'Resume challenge':'Unarchive')+'</button></div>':''}
 <section class="bingo-layout"><article class="card bingo-board-card"><div class="section-head"><h2>Your board</h2><span class="pill ${p.finished?'gold':''}">${esc(stateLabel(c,p))}</span></div>${bingoGrid(p,c.bingo,c.patch,{claim})}<p class="small bingo-instruction">Win with any unfinished champion in ${esc(modeText(c.rules.mode))} (${esc(roleText(c.rules.roles))}). Complete the required pattern in any order.</p></article><aside class="card bingo-sidebar"><div class="eyebrow">${esc(bingoPattern(c.bingo.pattern).label)}</div><h2 class="bingo-goal ${p.finished?'win':''}">${esc(bingoStatus(p))}</h2><p class="muted">${esc(bingoPattern(c.bingo.pattern).description)}</p><div class="track"><span style="width:${100*p.completed/c.roster.length}%"></span></div><div class="row"><strong>${p.completed} / ${c.roster.length} squares</strong><span class="small right">${p.lineCount} ${p.lineCount===1?'line':'lines'}</span></div><div class="stat-grid"><div class="stat"><strong class="win">${p.wins}</strong><span>Board wins</span></div><div class="stat"><strong class="loss">${p.losses}</strong><span>Losses</span></div><div class="stat"><strong>${p.attempts}</strong><span>Games</span></div></div>${bingoJoker(p,c.bingo,claim)}<p class="small">${c.lastSync?'Last sync: '+esc(date(c.lastSync)):'No match sync yet'}</p></aside></section>
 ${(syncError||c.syncError)?'<div class="notice error">'+esc(syncError||c.syncError)+'</div>':syncMessage?'<div class="notice">'+esc(syncMessage)+'</div>':''}
 <section class="section"><h2>Recent matches</h2><div class="card bingo-matches">${p.activity.length?p.activity.slice(0,20).map(m=>`<div class="rule"><div><strong>${esc(m.championName||c.roster.find(x=>x.key===m.championId)?.name||m.championId)}</strong><p class="small">${esc(date(m.end))} · ${esc(m.reason)}</p></div><strong class="${m.win?'win':'loss'}">${m.win?'Win':'Loss'}</strong></div>`).join(''):'<p class="muted">Play a match to start filling your board.</p>'}</div></section>
 <details class="ui-disclosure management section"><summary>Manage challenge</summary><div class="row disclosure-body">${qolReady?'<button class="ghost" data-act="rename">Rename</button><button class="ghost" data-act="duplicate">Duplicate settings</button><button class="ghost" data-act="restart">Restart same board</button>'+(!p.finished&&stateOf(c)==='active'?'<button class="ghost" data-act="pause">Pause</button>':stateOf(c)!=='active'?'<button class="ghost" data-act="resume">Resume</button>':'')+(stateOf(c)!=='archived'?'<button class="ghost" data-act="archive">Archive</button>':''):''}<button class="ghost danger" data-act="delete">Delete challenge</button></div></details>`;
 bind();bindBingoClaims(false);
}
function renderBingoLobby(l){
 const waiting=l.status==='waiting',active=l.status==='active',me=l.players.find(p=>p.you),p=me?.progress,ready=l.players.filter(p=>p.ready).length,canStart=l.host&&l.players.length>=2&&ready===l.players.length;
 const finishers=l.players.filter(p=>l.status==='finished'?p.winner:!p.forfeited&&!p.disconnected&&p.progress?.finished),winner=finishers[0],winners=l.status==='finished'?finishers:winner?finishers.filter(x=>x.progress.completedAt===winner.progress.completedAt):[];
 const claim=active&&!l.forfeited&&p?.jokerAvailable&&!lobbyBusy&&!lobbyLoading;
 app.innerHTML=`<div class="heading-row"><div><button class="ghost" data-act="mp-home">← Online lobbies</button><h1>${esc(l.name)}</h1><div class="row"><span class="pill gold">${esc(bingoLabel(l.bingo))}</span><span class="pill">${esc(lobbyStatusLabel(l))}</span><span class="pill">${l.players.length} / 8 players</span></div></div><div class="row"><button class="ghost" data-act="mp-refresh" ${lobbyLoading||lobbyBusy?'disabled':''}>↻ Refresh</button>${active&&!l.forfeited&&!p?.finished?'<button class="primary" data-act="mp-sync" '+(lobbyBusy?'disabled':'')+'>'+(lobbyBusy?'Checking matches…':'Check my matches')+'</button>':''}</div></div>
 ${lobbyError?'<div class="notice error">'+esc(lobbyError)+'</div>':''}
 ${waiting?`<section class="card mp-invite"><div><h2>Invite friends</h2><p class="muted">The board is drawn once everyone is ready, using only champions enabled by all players.</p><div class="row mp-code"><input aria-label="Invite code" readonly value="${esc(l.code)}"><button class="ghost" data-act="mp-copy">Copy code</button></div>${friendsEnabled&&l.host?'<button class="primary" data-act="friend-invite-picker">Invite from friends list</button>':''}</div><div><h3>Ready check</h3><p class="small">${ready} of ${l.players.length} ready</p><div class="row" style="margin-top:12px"><button class="${l.ready?'ghost':'primary'}" data-act="mp-ready" ${lobbyBusy?'disabled':''}>${l.ready?'Not ready':'I’m ready'}</button>${l.host?'<button class="primary" data-act="mp-start" '+(!canStart||lobbyBusy?'disabled':'')+'>Draw boards &amp; start</button>':''}</div><p class="small" style="margin-top:10px">Minimum 2 players. Everyone must be ready. The host starts the challenge.</p></div></section>`:''}
 ${l.winnerRemoved?'<div class="notice">A confirmed winner is no longer a member of this lobby.</div>':''}
 ${winner?'<div class="notice bingo-result"><strong>'+winners.map(x=>esc(x.name)+'#'+esc(x.tag)).join(' &amp; ')+'</strong> '+(l.status==='finished'?(winners.length>1?'tied for first place!':'won Champion Bingo!'):'has a verified bingo! Checking the other players’ match history before confirming the winner.')+'</div>':''}
 ${p?`<section class="bingo-layout section"><article class="card bingo-board-card"><div class="section-head"><h2>Your board</h2><span class="pill ${p.finished?'gold':''}">${esc(bingoStatus(p))}</span></div>${bingoGrid(p,l.bingo,l.patch,{claim})}<p class="small bingo-instruction">${l.status==='finished'?'This race is finished.':'Win with any unfinished champion to complete a square.'}</p></article><aside class="card bingo-sidebar"><div class="eyebrow">${esc(bingoPattern(l.bingo.pattern).label)}</div><h2 class="bingo-goal ${p.finished?'win':''}">${esc(bingoStatus(p))}</h2><p class="muted">${esc(bingoPattern(l.bingo.pattern).description)}</p><div class="track"><span style="width:${100*p.completed/(l.bingo.size**2)}%"></span></div><strong>${p.completed} / ${l.bingo.size**2} squares · ${p.lineCount} lines</strong>${bingoJoker(p,l.bingo,claim)}<div class="stat-grid"><div class="stat"><strong class="win">${p.wins}</strong><span>Board wins</span></div><div class="stat"><strong class="loss">${p.losses}</strong><span>Losses</span></div><div class="stat"><strong>${p.attempts}</strong><span>Games</span></div></div><p class="small">${me.lastSync?'Last sync: '+esc(date(me.lastSync)):'No match sync yet'}</p></aside></section>`:''}
 <section class="section"><h2>${waiting?'Players':'Live standings'}</h2><div class="bingo-standings">${l.players.map((player,i)=>{const prog=player.progress;return `<article class="card bingo-player"><div class="row"><span class="mp-rank">${waiting?'●':i+1}</span><div class="mp-name"><h3>${esc(player.name)}#${esc(player.tag)} ${player.you?'<span class="pill">You</span>':''} ${player.host?'<span class="pill gold">Host</span>':''} ${!player.you?profileLink(player.name,player.tag,'Profile'):''}</h3><p class="small">${player.forfeited?'Forfeited':player.disconnected?'Riot account disconnected':waiting?(player.ready?'Ready':'Not ready'):prog?esc(bingoStatus(prog)):'Waiting for match sync'}</p></div>${prog?'<strong>'+prog.completed+'/'+l.bingo.size**2+'</strong>':''}</div>${prog?bingoGrid(prog,l.bingo,l.patch,{mini:true}):''}${player.syncError?'<p class="small loss">Match sync will retry</p>':''}</article>`}).join('')}</div></section>
 <section class="section"><h2>Challenge rules</h2><div class="card mp-rules"><div class="rules">${[['Goal',bingoPattern(l.bingo.pattern).label],['Board',l.bingo.size+'×'+l.bingo.size],['Layout',l.bingo.layout==='shared'?'Identical boards':'Same champions, shuffled layouts'],['Queue',modeText(l.rules.mode)],['Roles',roleText(l.rules.roles)],['Requirement','One win per square'],['Joker',l.bingo.joker?'Enabled · maximum one':'Off']].map(([k,v])=>'<div class="rule"><span>'+esc(k)+'</span><strong>'+esc(v)+'</strong></div>').join('')}</div></div></section>
 ${canHideLobby(l)?'<div class="section"><button class="ghost" data-act="mp-hide" '+(lobbyBusy?'disabled':'')+'>Remove from list</button></div>':''}
 ${(waiting||active&&!l.forfeited&&!p?.finished)?'<div class="section"><button class="ghost danger" data-act="mp-leave" '+(lobbyBusy?'disabled':'')+'>'+(waiting&&l.host?'Close lobby':active?'Forfeit challenge':'Leave lobby')+'</button></div>':''}<p class="small section">Boards update automatically. Winners are ranked by verified completion time, not sync order.</p>`;bind();bindBingoClaims(true);
}

function selectOptions(items,selected){return items.map(([value,label])=>'<option value="'+esc(value)+'" '+(String(selected)===String(value)?'selected':'')+'>'+esc(label)+'</option>').join('')}
function bingoWizardSettings(w){const b=w.bingo;return `<fieldset class="setting-group"><legend>Board size</legend><div class="setting-choices target-choices">${[3,4,5].map(n=>compactChoice('size:'+n,n+'×'+n,b.size===n)).join('')}</div></fieldset><fieldset class="setting-group"><legend>Winning pattern</legend><div class="setting-choices bingo-pattern-choices">${BINGO_PATTERNS.map(p=>compactChoice('pattern:'+p.id,p.label,b.pattern===p.id)).join('')}</div><p class="small">${esc(bingoPattern(b.pattern).description)}</p></fieldset>${w.playerMode==='multi'?`<fieldset class="setting-group"><legend>Board layout</legend><div class="setting-choices condition-choices">${compactChoice('layout:randomized','Randomized',b.layout==='randomized')}${compactChoice('layout:shared','Shared',b.layout==='shared')}</div><p class="small">${b.layout==='randomized'?'Same champions with a different shuffled layout for each player.':'Everyone gets the exact same board.'}</p></fieldset>`:''}<fieldset class="setting-group"><legend>Optional joker</legend><div class="setting-choices condition-choices">${compactChoice('joker:off','Off',!b.joker)}${compactChoice('joker:on','On',b.joker)}</div><p class="small">Win with three different champions outside the board to earn one wildcard.</p></fieldset>`;}
function wizardSettings(w){
 const preview=poolPreview(w), fixed=w.pool?.fixed;
 const name='<label>Challenge name<input id="challenge-name" maxlength="80" value="'+esc(w.name)+'"></label>';
 if(w.type==='bingo')return `<div class="qol-settings"><div class="setting-group"><h3>Champion pool</h3><p class="small">Only enabled champions are used. ${w.playerMode==='multi'?'The board uses champions enabled by every player.':'Your board is drawn once when you start.'}</p><p class="${(preview?.roster.length||0)>=w.bingo.size**2?'small':'error-text'}">${preview?.roster.length||0} eligible champions · ${w.bingo.size**2} needed</p><button class="ghost" data-act="champions">Manage my champions</button></div>${disclosure('advanced-pool','Challenge name',name,Boolean(w.advancedPool))}</div>`;
 const eligible=roster.filter(c=>!(wizardPool(w).excluded||[]).includes(c.key));
 const advanced=name+(preferences.presets.length?'<label>Load saved preset<select id="preset-select">'+selectOptions([['','Choose a preset'],...preferences.presets.map((p,i)=>[i,p.name])],'')+'</select></label>':'')+`<label>Starting champion<select id="starting-champion">${selectOptions([['','First alphabetically'],...eligible.map(c=>[c.key,c.name])],fixed?.start??w.pool.start??'')}</select></label><p class="small">The roster wraps back to A after Z so every eligible champion is included.</p>`;
 return `<div class="qol-settings"><div class="setting-group"><h3>Champion pool</h3>${fixed?'<p class="small">Using the original challenge pool.</p><button class="ghost" id="reset-pool">Use my enabled champions instead</button>':`<label class="inline-check"><input id="exclude-disabled" type="checkbox" ${w.pool.respectDisabled||w.pool.ownedOnly?'checked':''}> Use only my enabled champions</label><p class="small">Uncheck to include every champion, even ones you disabled.</p><button class="ghost" data-act="champions">Manage my champions</button>`}
 <p class="${preview?'small':'error-text'}">${preview?preview.roster.length+' eligible champions · '+preview.pool.excluded.length+' excluded':'Select at least one eligible champion.'}</p>${preview?'<details class="pool-preview"><summary>Preview eligible roster</summary><div class="pool-list">'+preview.roster.map(c=>'<span>'+esc(c.name)+'</span>').join('')+'</div></details>':''}</div>${disclosure('advanced-pool','Optional: name, starting champion and presets',advanced,Boolean(w.advancedPool))}</div>`;
}
function bindWizardSettings(w){
  bindDisclosure('advanced-pool',open=>w.advancedPool=open);
  const name=$('#challenge-name');if(name)name.oninput=()=>{w.name=name.value};
  const presets=$('#preset-select');if(presets)presets.onchange=()=>{if(presets.value==='')return;const p=preferences.presets[Number(presets.value)];if(p){Object.assign(w,p.rules,{roles:[...p.rules.roles],pool:{...p.pool,respectDisabled:Boolean(p.pool.respectDisabled||p.pool.ownedOnly),ownedOnly:false}});if(!poolPreview(w))w.pool.start=null;renderWizard()}};
  const reset=$('#reset-pool');if(reset)reset.onclick=()=>{w.pool={respectDisabled:true,ownedOnly:false,start:null};renderWizard()};
  const exclude=$('#exclude-disabled');if(exclude)exclude.onchange=()=>{w.pool.respectDisabled=exclude.checked;w.pool.ownedOnly=false;if(!poolPreview(w))w.pool.start=null;renderWizard()};
  const start=$('#starting-champion');if(start)start.onchange=()=>{(w.pool.fixed||w.pool).start=start.value?Number(start.value):null;renderWizard()};
}
function championsDialog(){
  if(!roster.length){toast('Wait for the champion roster to load.');return;}
  const generation=authGeneration,disabled=new Set(roster.filter(c=>championDisabled(c.key)).map(c=>c.key));
  let query='',saving=false,visibility='all';
  openDialog(dialogHeading('My champions')+`<div class="champ-picker">
    <p class="muted">Tap a champion to enable or disable it. Disabled champions are excluded by default from new challenges; existing challenges stay unchanged.</p>
    <div class="champ-picker-toolbar"><div class="champ-picker-bulk"><button class="ghost" id="champ-enable-all" type="button">Enable all</button><button class="ghost" id="champ-disable-all" type="button">Disable all</button></div><input id="champ-pref-search" class="search" type="search" placeholder="Search champions" aria-label="Search champions"><select id="champ-pref-filter" aria-label="Show champions"><option value="all">All champions</option><option value="enabled">Enabled only</option><option value="disabled">Disabled only</option></select></div>
    <div class="champ-picker-summary" id="champ-pref-count" aria-live="polite"></div>
    <div class="champ-pref-list" id="champ-pref-list" aria-label="Champion roster"></div>
    <div class="champ-picker-footer"><p class="error-text" id="pref-error" role="alert"></p><button class="primary" id="champ-pref-save" type="button">Save changes</button></div>
  </div>`);
  const grid=$('#champ-pref-list'),enableAll=$('#champ-enable-all'),disableAll=$('#champ-disable-all'),saveButton=$('#champ-pref-save');
  function updateCount(){
    $('#champ-pref-count').innerHTML='<span class="win">'+(roster.length-disabled.size)+' enabled</span><span class="muted">'+disabled.size+' disabled</span>';
    enableAll.disabled=saving||disabled.size===0;disableAll.disabled=saving||disabled.size===roster.length;
  }
  function draw(focusKey=null){
    const list=roster.filter(c=>c.name.toLowerCase().includes(query.toLowerCase())&&(visibility==='all'||(visibility==='disabled')===disabled.has(c.key)));
    const scrollTop=grid.scrollTop;
    grid.innerHTML=list.map(c=>{const enabled=!disabled.has(c.key);return `<button type="button" class="champ-picker-tile ${enabled?'enabled':'excluded'}" data-pref-key="${c.key}" aria-pressed="${enabled}" aria-label="${esc(c.name)}" title="${esc(c.name)} · ${enabled?'Enabled':'Disabled'}"><span class="champ-picker-portrait"><img loading="lazy" src="${asset(c)}" alt=""><span class="champ-picker-mark" aria-hidden="true">${enabled?'✓':'×'}</span></span><span class="champ-picker-name">${esc(c.name)}</span></button>`;}).join('')||'<p class="muted champ-picker-empty">No matching champions.</p>';
    grid.scrollTop=scrollTop;
    grid.querySelectorAll('[data-pref-key]').forEach(tile=>{const key=Number(tile.dataset.prefKey);tile.onclick=()=>{if(saving)return;disabled.has(key)?disabled.delete(key):disabled.add(key);draw(key)};if(key===focusKey)tile.focus({preventScroll:true});});
    updateCount();
  }
  $('#champ-pref-search').oninput=e=>{query=e.target.value;grid.scrollTop=0;draw()};
  $('#champ-pref-filter').onchange=e=>{visibility=e.target.value;grid.scrollTop=0;draw()};
  enableAll.onclick=()=>{if(saving)return;disabled.clear();draw()};
  disableAll.onclick=()=>{if(saving)return;roster.forEach(c=>disabled.add(c.key));draw()};
  saveButton.onclick=async()=>{
    if(generation!==authGeneration||preferencesBusy||saving)return;
    saving=true;saveButton.disabled=true;saveButton.textContent='Saving…';updateCount();
    // Keep the existing API shape for compatibility, but persist only disabled champions.
    const champions=Object.fromEntries([...disabled].map(key=>[key,{ownership:'unknown',disabled:true,roles:[]}]));
    try{await savePreferences({...preferences,champions});if(generation!==authGeneration)return;modal.close();if(wizard&&!poolPreview(wizard)&&!wizard.pool.fixed)wizard.pool.start=null;render()}
    catch(e){if(generation===authGeneration)$('#pref-error').textContent=e.message}
    finally{saving=false;saveButton.disabled=false;saveButton.textContent='Save changes';if(generation===authGeneration&&$('#champ-pref-count'))updateCount()}
  };
  draw();
}
function renderSetup(){
  const blocked=setupBusy||accountBusy;
  app.innerHTML=`<section class="card setup-card"><div class="eyebrow">First-time setup</div><h1>Make Rift Odyssea yours.</h1><p class="muted">Choose your usual role and game mode. They’ll be preselected for new challenges, but you can always change them.</p><div class="form"><h2>Preferred role</h2><div class="setup-options">${PREFERRED_ROLES.map(r=>compactChoice(r.id,r.id==='NONE'?'None · choose each time':r.id==='ALL'?'All roles':r.label,setupRole===r.id)).join('')}</div><p class="small">None = choose roles for each challenge. All roles = every role counts.</p><h2>Preferred game mode</h2><div class="setup-options modes">${MODES.map(m=>compactChoice(m.id,m.label,setupMode===m.id)).join('')}</div><h2>Riot account <span class="small">(optional for now)</span></h2><div class="setup-account">${account?'<div><strong>'+esc(account.gameName+'#'+account.tagLine)+'</strong><p class="small">Riot account linked</p></div><span class="pill gold">✓ Linked</span>':'<div><p class="small">Link your Riot ID to track match history. You can also link it later, before starting a challenge.</p></div><button class="ghost" type="button" id="setup-link" '+(blocked?'disabled':'')+'>'+(archivedAccount?'Reconnect Riot account':'Link Riot account')+'</button>'}</div><p class="error-text">${esc(setupError)}</p><button class="primary" id="finish-setup" ${!setupRole||!setupMode||blocked?'disabled':''}>${setupBusy?'Saving…':account?'Finish setup':'Finish setup · link later'}</button></div></section>`;
  app.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{if(blocked)return;const id=b.dataset.choice;if(PREFERRED_ROLES.some(r=>r.id===id))setupRole=id;else setupMode=id;renderSetup();});
  if(!account)$('#setup-link').onclick=accountDialog;
  $('#finish-setup').onclick=async()=>{if(!setupRole||!setupMode||setupBusy||accountBusy)return;const generation=authGeneration;setupBusy=true;setupError='';renderSetup();try{await savePreferences({...preferences,role:setupRole,mode:setupMode});if(generation!==authGeneration)return;setupRequired=false;view='home';}catch(e){if(generation===authGeneration)setupError=e.message;}finally{if(generation===authGeneration){setupBusy=false;render();}}};
}
function preferencesDialog(){
  const generation=authGeneration;
  openDialog(dialogHeading('Preferences and presets')+`<div class="form"><label>Default game mode<select id="default-mode">${selectOptions(MODES.map(m=>[m.id,m.label]),preferences.mode)}</select></label><label>Default role<select id="default-role">${selectOptions(PREFERRED_ROLES.map(r=>[r.id,r.label]),preferences.role)}</select></label><button class="primary" id="save-defaults">Save defaults</button><h3>Saved presets</h3>${preferences.presets.map((p,i)=>'<div class="rule"><div><strong>'+esc(p.name)+'</strong><p class="small">'+esc(modeText(p.rules.mode)+' · '+roleText(p.rules.roles)+' · '+ruleText(p.rules))+'</p></div><button class="ghost" data-remove-preset="'+i+'">Remove</button></div>').join('')||'<p class="small">Save presets from the challenge overview.</p>'}<p class="error-text" id="pref-error"></p></div>`);
  $('#save-defaults').onclick=async()=>{try{await savePreferences({...preferences,mode:$('#default-mode').value,role:$('#default-role').value});if(generation===authGeneration)preferencesDialog()}catch(e){if(generation===authGeneration)$('#pref-error').textContent=e.message}};
  $('#modal-body').querySelectorAll('[data-remove-preset]').forEach(b=>b.onclick=async()=>{try{await savePreferences({...preferences,presets:preferences.presets.filter((_,i)=>i!==Number(b.dataset.removePreset))});if(generation===authGeneration)preferencesDialog()}catch(e){if(generation===authGeneration)$('#pref-error').textContent=e.message}});
}
function notificationsDialog(){openDialog(dialogHeading('Notifications')+'<p class="small">Updates from this session.</p><div class="notification-list">'+(notifications.length?notifications.map(n=>'<article class="rule"><span>'+esc(n.message)+'</span><span class="small">'+esc(date(n.time))+'</span></article>').join(''):'<p class="muted">You have no notifications.</p>')+'</div><button class="ghost" id="clear-notifications">Clear notifications</button>');$('#clear-notifications').onclick=()=>{notifications=[];notificationsDialog();render()}}
function reportDialog(){
  const generation=authGeneration;
  openDialog(dialogHeading('Report a bug')+'<p class="muted">Tell us what went wrong. Do not include passwords, API keys or personal information.</p><form class="form" id="report-form"><label>What happened?<textarea id="report-message" required maxlength="2000" minlength="5" rows="6" placeholder="Describe the issue and how to reproduce it"></textarea></label><p id="report-error" class="error-text"></p><button class="primary" type="submit">Send report</button></form>');
  $('#report-form').onsubmit=async e=>{e.preventDefault();const button=e.currentTarget.querySelector('button');if(button.disabled)return;button.disabled=true;try{await getAPI('/api/bug-reports','POST',{message:$('#report-message').value});if(generation===authGeneration){modal.close();notifyUser('Bug report sent. Thank you!')}}catch(e){if(generation===authGeneration)$('#report-error').textContent=e.message}finally{button.disabled=false}};
}
function nameDialog(heading,initial,submit){
  const generation=authGeneration;openDialog(dialogHeading(heading)+'<form class="form" id="name-form"><label>Name<input id="name-value" required maxlength="80" value="'+esc(initial)+'"></label><p class="error-text" id="name-error"></p><button class="primary" type="submit">Save</button></form>');
  $('#name-form').onsubmit=async e=>{e.preventDefault();const b=e.currentTarget.querySelector('button');if(b.disabled)return;b.disabled=true;try{await submit(cleanName($('#name-value').value));if(generation===authGeneration)modal.close()}catch(e){if(generation===authGeneration)$('#name-error').textContent=e.message}finally{b.disabled=false}};
}
async function manage(input){
  const c=current();if(!c||!progressOf(c).slots||syncing||cloudLoading)throw Error('Wait for challenge details to load.');
  const generation=authGeneration;syncing=true;render();
  try{const updated=cloud?await getAPI('/api/challenges/'+encodeURIComponent(c.id)+'/manage','POST',input):input.action==='restart'?restartChallenge(c):changeChallenge(c,input);if(generation!==authGeneration)return;
    if(input.action==='restart'){challenges=[updated,...challenges];selected=updated.id;}
    else challenges=challenges.map(x=>x.id===updated.id?updated:x);
    syncError='';syncMessage='';save();notifyUser(({rename:'Challenge renamed',pause:'Challenge paused',resume:'Challenge restored',archive:'Challenge archived',restart:'New run created; original progress retained',skip:'Champion skipped — not counted as completed',joker:'Joker used — square completed'})[input.action]);
  }finally{if(generation===authGeneration){syncing=false;render()}}
}
async function qolAction(a){
  if(!qolReady)return;
  if(a==='champions'){championsDialog();return}if(a==='preferences'){preferencesDialog();return}if(a==='report'){reportDialog();return}if(a==='notifications'){notificationsDialog();return}if(a==='history'){showHistory=!showHistory;render();return}
  if(a==='preset-save'&&wizard){const w=wizard;if(w.pool.fixed){toast('Presets store preference options, not frozen copied rosters. Reset the pool to save a preset.');return}nameDialog('Save rule preset',w.name,async name=>{const preset={name,rules:{mode:w.mode,roles:w.roles,condition:w.condition,target:w.target},pool:{...w.pool}};await savePreferences({...preferences,presets:[...preferences.presets,preset]});render()});return}
  const c=current();if(!c||syncing||cloudLoading||!progressOf(c).slots)return;
  if(a==='rename'){nameDialog('Rename challenge',titleOf(c),name=>manage({action:'rename',name}));return;}
  if(a==='duplicate'){startWizard(c);return;}
  const p=progressOf(c);
  if(a==='restart'&&!confirm('Start a fresh run with the same rules and roster? The original challenge and its progress will remain in your list.'))return;
  if(a==='archive'&&!confirm('Archive this challenge and stop automatic match checks? You can restore it later.'))return;
  if(a==='skip'&&(!p.current||!confirm('Confirm that you do not own '+p.current.name+'. This skips the champion without marking it completed.')))return;
  try{await manage(a==='skip'?{action:'skip',key:p.current.key,reason:'unowned'}:{action:a});}catch(e){toast(e.message)}
}
function settingsDialog(){if(multiUser){profileDialog();return}openDialog(dialogHeading('Connection settings')+'<p class="muted" style="margin-top:12px">Use the secure backend supplied with Rift Odyssey. Your Riot API key belongs on that server, never in the browser or GitHub Pages.</p><form class="form" id="settings-form"><label>Backend URL<input name="url" type="url" placeholder="https://your-backend.example.com" value="'+esc(backend||'')+'"></label><label>Backend access token (if configured)<input name="access" type="password" value="'+esc(accessToken)+'" autocomplete="off"></label><label><input style="width:auto" name="cloud" type="checkbox" '+(cloud?'checked':'')+'> Use Cloudflare / Supabase cloud progress</label><p class="small">Enable for the Cloudflare Worker. Existing local challenges remain in this browser and are not uploaded. The access token is kept only for this browser session.</p><p id="form-error" class="error-text"></p><button class="primary" type="submit">Save connection</button></form>');$('#settings-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,d=new FormData(form),url=String(d.get('url')).trim(),t=String(d.get('access')).trim(),nextCloud=d.has('cloud');if(syncing||cloudLoading){$('#form-error').textContent='Wait for the current sync to finish.';return}if(nextCloud&&(!url||t.length<32)){$('#form-error').textContent='Cloud progress needs the Worker HTTPS URL and personal access token (32+ characters).';return}const oldBackend=backend;if(url){try{const u=new URL(url);if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))throw Error();if(u.pathname!=='/'||u.search||u.hash||u.username||u.password)throw Error();backend=u.origin}catch{$('#form-error').textContent='Use an HTTPS backend origin (or localhost).';return}}else backend=['localhost','127.0.0.1'].includes(location.hostname)?'':null;if(nextCloud!==cloud||nextCloud&&oldBackend!==backend){if(!cloud)localChallenges=challenges;cloud=nextCloud;challenges=cloud?[]:localChallenges;selected=cloud?null:persisted.selected||null;view='home';syncError='';syncMessage='';}accessToken=t;sessionStorage.setItem('odyssey.access',t);save();modal.close();toast('Connection settings saved');render();if(cloud)refreshCloud()}}
async function sync(){const c=current();if(!c||syncing||cloudLoading||stateOf(c)!=='active'||progressOf(c).finished)return;
 if(cloud){const generation=authGeneration;syncing=true;syncError='';syncMessage='';render();try{const updated=await getAPI('/api/challenges/'+encodeURIComponent(c.id)+'/sync','POST');if(generation!==authGeneration)return;challenges=challenges.map(x=>x.id===updated.id?updated:x);syncError=updated.syncError||'';syncMessage=updated.syncPending?'Match history is syncing in batches.':optimizationActive&&updated.lastAttempt===c.lastAttempt&&updated.nextSync?'Matches were checked recently. Next automatic check: '+date(updated.nextSync):'Cloud progress updated.';detectProgress([c],[updated]);save();}catch(e){if(generation===authGeneration)syncError=e.message;}finally{if(generation===authGeneration){syncing=false;render();}}return;}
 if(evaluate(c).finished)return;if(backend===null){syncError='Configure your secure Riot backend in Settings to sync matches.';render();return;}syncing=true;syncError='';syncMessage='';const id=c.id;render();let collected=[],pages=0;try{
 const end=Math.floor(Date.now()/1000), since=Math.floor(c.startedAt/1000);let offset=0;
 while(true){if(++pages>100)throw Error('Match history is too large to sync in one session.');
 const list=await getAPI('/api/match-ids?'+new URLSearchParams({region:c.account.region,puuid:c.account.puuid,since,end,start:offset}));
 for(const matchId of list.ids){if(Object.hasOwn(c.matches,matchId))continue;const match=await getAPI('/api/match?'+new URLSearchParams({region:c.account.region,puuid:c.account.puuid,id:matchId}));if(match)collected.push(match)}
 if(list.ids.length<100)break;offset+=list.ids.length;
 }
 let live=challenges.find(x=>x.id===id);if(!live)return;const before=evaluate(live).index;
 live={...mergeMatches(live,collected),lastSync:Date.now()};challenges=challenges.map(x=>x.id===id?live:x);save();const after=evaluate(live).index;syncMessage=after>before?'Champion completed! '+(after-before)+' new champion'+(after-before===1?'':'s')+' unlocked.':collected.length?'Match history updated.':'Match history is up to date.';if(after>before)notifyUser(syncMessage);
 }catch(e){syncError=e.message;const live=challenges.find(x=>x.id===id);if(live&&collected.length){challenges=challenges.map(x=>x.id===id?mergeMatches(live,collected):x);save()}}
 finally{syncing=false;render()}}
function renderAuth(){
  if(authBooting||authInitError){app.innerHTML='<section class="card auth-card"><h2>'+(authBooting?'Connecting…':'Connection unavailable')+'</h2><p class="muted">'+esc(authInitError||'Loading Rift Odyssey.')+'</p>'+(authInitError?'<button class="primary" id="auth-retry">Retry</button>':'')+'</section>';if(authInitError)$('#auth-retry').onclick=boot;return;}
  const recovery=authRecovery,signup=authScreen==='signup',forgot=authScreen==='forgot';
  const heading=recovery?'Set a new password':signup?'Create your account':forgot?'Reset your password':'Welcome back';
  const description=recovery?'Choose a new password for your Rift Odyssey account.':signup?'Create an account to save your challenges and track progress.':forgot?'Enter your email to receive a password reset link.':'Sign in to continue your challenge.';
  app.innerHTML=(!recovery&&!forgot?'<div class="auth-layout"><section class="auth-intro"><h1>League challenges, made simple.</h1><p class="muted">Challenge yourself to complete the champion roster or compete for Bingo with friends.</p><ol class="how-it-works"><li><strong>Link your Riot ID</strong><span>No Riot password required.</span></li><li><strong>Choose a challenge</strong><span>A–Z or Champion Bingo, solo or with friends.</span></li><li><strong>Play League as usual</strong><span>Eligible matches update your progress automatically.</span></li></ol></section>':'')+'<section class="card auth-card"><h2>'+esc(heading)+'</h2><p class="muted">'+esc(description)+'</p><form class="form" id="auth-form">'+
    (recovery?'':'<label>Email address<input name="email" type="email" autocomplete="email" required value="'+esc(authEmail)+'"></label>')+
    (forgot?'':'<label>'+(recovery?'New password':'Password')+'<input name="password" type="password" autocomplete="'+(signup||recovery?'new-password':'current-password')+'" required '+(signup||recovery?'minlength="8"':'')+'>'+(signup||recovery?'<span class="small">At least 8 characters.</span>':'')+'</label>')+
    (!forgot&&!signup&&!recovery?'<label class="remember-label"><input type="checkbox" name="remember" '+(remember?'checked':'')+'> Remember me</label>':'')+
    (authError?'<p class="error-text" role="alert">'+esc(authError)+'</p>':'')+(authNotice?'<div class="notice" role="status">'+esc(authNotice)+'</div>':'')+
    '<button class="primary" type="submit" '+(authBusy?'disabled':'')+'>'+(authBusy?'Please wait…':recovery?'Update password':signup?'Create account':forgot?'Send reset link':'Sign in')+'</button></form>'+
    (recovery?'':signup||forgot?'<button class="ghost" id="auth-login">Back to sign in</button>':'<div class="auth-links"><button class="ghost auth-create" id="auth-signup">New here? Create account</button><button class="text-action" id="auth-forgot">Forgot password?</button></div>')+'</section>'+(!recovery&&!forgot?'</div>':'');
  function switchTo(screen){if(authBusy)return;authScreen=screen;authError='';authNotice='';render();}
  for(const [id,screen] of [['auth-login','login'],['auth-signup','signup'],['auth-forgot','forgot']]){const button=$('#'+id);if(button)button.onclick=()=>switchTo(screen);}
  $('#auth-form').onsubmit=async event=>{
    event.preventDefault();if(authBusy)return;const form=new FormData(event.currentTarget),password=String(form.get('password')||'');
    if(!recovery)authEmail=String(form.get('email')||'').trim();
    if(!recovery&&!signup&&!forgot){remember=form.has('remember');sessionStorage.setItem('odyssey.remember',remember?'1':'0');}
    authBusy=true;authError='';authNotice='';render();
    const redirectTo=location.origin+location.pathname;
    try{
      if(recovery){const {error}=await authClient.auth.updateUser({password});if(error)throw error;authRecovery=false;authScreen='login';authNotice='Password updated.';await authClient.auth.signOut();}
      else if(forgot){const {error}=await authClient.auth.resetPasswordForEmail(authEmail,{redirectTo});if(error)throw error;authNotice='If an account exists, check your email for a reset link.';}
      else if(signup){const {data,error}=await authClient.auth.signUp({email:authEmail,password,options:{emailRedirectTo:redirectTo}});if(error)throw error;if(!data.session){authScreen='login';authNotice='Check your email (including spam) for the confirmation link, then return and sign in.';}}
      else {const {error}=await authClient.auth.signInWithPassword({email:authEmail,password});if(error)throw error;}
    }catch(error){authError=error.message||'Authentication failed.'}
    finally{authBusy=false;render();}
  };
}
function renderAccess(){
  const pending=accessState==='pending';
  app.innerHTML='<section class="card auth-card"><h2>'+(pending?'Awaiting approval':cloudLoading?'Checking account…':'Account access')+'</h2>'+(pending?'<div class="row access-states"><span class="pill gold">Email verified</span><span class="pill">App approval pending</span></div>':'')+'<p class="muted">'+(pending?'Your email is verified. Your app account is still waiting for administrator approval. Check this page again after approval; you can then link your Riot ID and start challenges.':esc(syncError||'Checking your account access.'))+'</p><div class="form"><button class="primary" id="access-refresh" '+(cloudLoading?'disabled':'')+'>'+(cloudLoading?'Checking…':'Check approval status')+'</button><button class="ghost" id="access-logout">Sign out</button></div></section>';
  $('#access-refresh').onclick=refreshCloud;
  $('#access-logout').onclick=async()=>{try{const {error}=await authClient.auth.signOut({scope:'local'});if(error)throw error;await applySession(null)}catch(e){toast(e.message)}};
}
function profileDialog(){
  openDialog(dialogHeading('Your profile')+'<p class="muted">'+esc(authSession?.user?.email||'')+'</p><div class="form"><button class="primary" id="profile-player">View my player profile</button><h3>Riot account</h3><p class="small">Linked Riot ID: '+esc(account?account.gameName+'#'+account.tagLine:'Not linked')+'</p><button class="ghost" id="profile-link">'+(account?'View Riot account':'Link Riot account')+'</button>'+(account&&!setupRequired?'<button class="ghost danger" id="profile-unlink">Unlink Riot account</button>':'')+(qolReady&&!setupRequired?'<h3>Game preferences</h3><button class="ghost" id="profile-champions">My champions</button><button class="ghost" id="profile-prefs">Preferences and presets</button><button class="ghost" id="profile-report">Report a bug</button><button class="ghost" id="profile-notifications">Notifications</button>':'')+(preferenceError?'<p class="small">Preferences unavailable: '+esc(preferenceError)+'</p>':'')+''+(adminAllowed?'<button class="ghost" id="profile-admin">Admin dashboard</button>':'')+'<button class="ghost" id="profile-logout">Sign out</button></div>');
  $('#profile-player').onclick=()=>openPlayerProfile();$('#profile-link').onclick=accountDialog;if(account&&!setupRequired)$('#profile-unlink').onclick=unlinkDialog;if(qolReady&&!setupRequired){$('#profile-champions').onclick=championsDialog;$('#profile-prefs').onclick=preferencesDialog;$('#profile-report').onclick=reportDialog;$('#profile-notifications').onclick=notificationsDialog;}
  if(adminAllowed)$('#profile-admin').onclick=()=>{modal.close();view='admin';adminData=null;approvals=null;adminError='';render();loadAdmin()};
  $('#profile-logout').onclick=async()=>{if(accountRequestBusy()||setupBusy){toast('Wait for the current request to finish.');return}try{const {error}=await authClient.auth.signOut({scope:'local'});if(error)throw error;modal.close();await applySession(null);}catch(e){toast(e.message)}};
}
async function loadAdmin(){
  if(!adminAllowed||adminLoading)return;
  const generation=authGeneration;adminLoading=true;adminError='';render();
  try{const data=await getAPI('/api/admin');if(generation===authGeneration)adminData=data;
    const queue=await getAPI('/api/admin/approvals');if(generation===authGeneration)approvals=queue;if(qolReady){const reports=await getAPI('/api/admin/bug-reports');if(generation===authGeneration)reportList=reports.reports;}
  }
  catch(e){if(generation===authGeneration)adminError=e.message;}
  finally{if(generation===authGeneration){adminLoading=false;render();}}
}
function renderAdmin(){
  if(!adminAllowed){view='home';renderHome();return;}
  const d=adminData,today=new Date().toISOString().slice(0,10),counts={requests:0,denied:0,upstream_429:0,cache_hits:0};
  for(const row of d?.daily||[])if(row.day===today)for(const key of Object.keys(counts))counts[key]+=Number(row[key]||0);
  const cards=[['Registered users',d?.users],['Linked profiles',d?.profiles],['Active challenges',d?.active],['Due for sync',d?.due],['Stored matches',d?.matches],['Cached matches',d?.cached],['Riot requests today',counts.requests],['Cache hits today',counts.cache_hits],['Budget denials today',counts.denied],['Riot 429s today',counts.upstream_429],['Sync errors',d?.errors]];
  const queue=approvals?.pending||[];
  const approvalPanel=approvals?'<section class="section"><h2>Account approvals'+(queue.length?' ('+queue.length+')':'')+'</h2><p class="muted">'+(approvals.public?'Public access is enabled. Approval is not required.':'Email verification and account approval are separate. Approve verified registrations to give them access.')+'</p><div class="approval-list">'+(queue.length?queue.map(u=>'<article class="card approval-card"><div class="approval-info"><strong class="approval-email">'+esc(u.email)+'</strong><span class="small">Registered '+esc(date(u.created_at))+'</span><span class="pill '+(u.email_confirmed_at?'gold':'')+'">'+(u.email_confirmed_at?'Email verified · Awaiting approval':'Email not verified')+'</span></div><button class="primary approval-action" data-approve="'+esc(u.owner_id)+'" '+(!u.email_confirmed_at||approvalBusy?'disabled':'')+'>'+(u.email_confirmed_at?'Approve account':'Awaiting email verification')+'</button></article>').join(''):'<div class="card approval-card"><p class="muted">No pending accounts.</p></div>')+'</div></section>':'';
  app.innerHTML=`<div class="heading-row"><div><button class="ghost" data-act="home">← My challenges</button><h1>Admin dashboard</h1><p class="muted">Backend health · UTC daily totals</p></div><button class="ghost" data-act="admin-refresh" ${adminLoading?'disabled':''}>${adminLoading?'Refreshing…':'Refresh metrics'}</button></div>
  ${adminError?'<div class="notice error">'+esc(adminError)+'</div>':''}
  ${approvalPanel}
  ${qolReady?'<section class="section"><h2>Bug reports</h2><div class="card tablewrap"><table class="activity"><thead><tr><th>Received</th><th>Report</th></tr></thead><tbody>'+ (reportList.length?reportList.map(r=>'<tr><td>'+esc(date(r.created_at))+'</td><td class="report-text">'+esc(r.message)+'</td></tr>').join(''):'<tr><td colspan="2">No bug reports.</td></tr>')+'</tbody></table></div></section>':''}
  ${!d?'<div class="notice">'+(adminLoading?'Loading dashboard…':'No dashboard data yet.')+'</div>':'<div class="admin-grid">'+cards.map(([label,value])=>'<article class="card admin-stat"><span class="muted">'+esc(label)+'</span><strong>'+esc(Number(value||0).toLocaleString())+'</strong></article>').join('')+'</div>'+
  '<section class="section"><h2>Regional API budget</h2><div class="card tablewrap"><table class="activity"><thead><tr><th>Region</th><th>Requests / 2 min</th><th>Status</th></tr></thead><tbody>'+((d.regions||[]).length?d.regions.map(r=>'<tr><td>'+esc(r.region)+'</td><td>'+esc(r.requests_2m)+' / 90</td><td>'+esc(r.blocked_until?'Blocked until '+date(r.blocked_until):'Available')+'</td></tr>').join(''):'<tr><td colspan="3">No API requests yet.</td></tr>')+'</tbody></table></div></section>'+
  '<section class="section"><h2>API activity · last 7 days</h2><div class="card tablewrap"><table class="activity"><thead><tr><th>UTC date</th><th>Region</th><th>Requests</th><th>Cache hits</th><th>Budget denials</th><th>Riot 429s</th></tr></thead><tbody>'+((d.daily||[]).length?d.daily.map(r=>'<tr>'+[r.day,r.region,r.requests,r.cache_hits,r.denied,r.upstream_429].map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="6">No metrics yet.</td></tr>')+'</tbody></table></div></section>'+
  '<section class="section"><h2>Recent sync errors</h2><div class="card tablewrap"><table class="activity"><thead><tr><th>Challenge</th><th>Error</th><th>Last attempt</th><th>Next retry</th></tr></thead><tbody>'+((d.recent_errors||[]).length?d.recent_errors.map(r=>'<tr><td>'+esc(String(r.id).slice(0,8))+'</td><td>'+esc(r.sync_error)+'</td><td>'+esc(r.last_attempt?date(r.last_attempt):'—')+'</td><td>'+esc(date(r.next_sync))+'</td></tr>').join(''):'<tr><td colspan="4">No sync errors.</td></tr>')+'</tbody></table></div></section>'}`;bind();
  app.querySelectorAll('[data-approve]').forEach(button=>button.onclick=async()=>{
    if(approvalBusy||!adminAllowed)return;
    const generation=authGeneration,id=button.dataset.approve;approvalBusy=true;adminError='';render();
    try{await getAPI('/api/admin/approvals','POST',{id});if(generation===authGeneration){approvals={...approvals,pending:approvals.pending.filter(u=>u.owner_id!==id)};toast('Account approved');}}
    catch(e){if(generation===authGeneration)adminError=e.message;}
    finally{if(generation===authGeneration){approvalBusy=false;render();}}
  });
}
async function applySession(session){
  const previous=authSession?.user?.id;authSession=session;
  if(previous===session?.user?.id){if(authRecovery||!session)render();return;}
  const generation=++authGeneration;resetPlayerProfile();playerSearchDraft='';stopSocialUpdates();friendDraft='';friendSnapshotKnown=false;friendsManualLoading=false;friendReadPromise=null;++friendEpoch;++lobbyEpoch;lobbyRefreshing=false;storyReader=null;if(modal.open)modal.close();
  friendState={code:null,friends:[],invites:[]};friendsLoading=false;friendsBusy=false;friendsError='';lastFriendsRefresh=0;archivedAccount=null;accountBusy=false;setupRequired=false;preferencesLoading=false;setupBusy=false;setupError='';setupRole='';setupMode='';lobby=null;lobbies=[];lobbyLoading=false;lobbyBusy=false;lobbyError='';lastLobbyRefresh=0;challenges=[];account=null;selected=null;view='home';wizard=null;preferences=validatePreferences({});qolReady=false;preferencesBusy=false;notifications=[];reportList=[];showHistory=false;preferenceError='';syncError='';syncMessage='';cloudLoading=false;syncing=false;optimizationActive=false;adminAllowed=false;adminData=null;adminError='';adminLoading=false;lastCloudRefresh=0;accessState='checking';approvals=null;approvalBusy=false;
  render();
  if(!session||authRecovery)return;
  cloudLoading=true;render();
  try{const profile=await getAPI('/api/profile');if(generation!==authGeneration)return;if(profile.access==='pending'){accessState='pending';return;}accessState='approved';account=profile.account;archivedAccount=profile.archivedAccount||null;optimizationActive=Boolean(profile.optimized);adminAllowed=Boolean(profile.admin);const data=await getAPI('/api/challenges');if(generation!==authGeneration)return;challenges=data.challenges;lastCloudRefresh=Date.now();}
  catch(e){if(generation===authGeneration)syncError=e.message;}
  finally{if(generation===authGeneration){cloudLoading=false;render();if(accessState==='approved'){loadRoster();loadPreferences();if(friendsEnabled)loadFriends({quiet:true});}}}
}
async function boot(){
  authInitError='';authBooting=hosted;render();
  if(hosted){
    let stage='Secure API';
    try{
      if(location.protocol==='http:'){
        location.replace('https:'+location.href.slice(location.protocol.length));return;
      }
      const config=await fetchJSON(HOSTED_BACKEND+'/api/config',{cache:'no-store'});
      if(!config?.enabled||!config.url||!config.key)throw Error('Authentication is not configured.');
      if(config.enabled){
        friendsEnabled=config.friends===true;specialChallenges=config.specialChallenges===true;multiUser=true;cloud=true;backend=HOSTED_BACKEND;accessToken='';sessionStorage.removeItem('odyssey.access');
        challenges=[];account=null;selected=null;view='home';
        remember=sessionStorage.getItem('odyssey.remember')!=='0';
        const storage={getItem:key=>sessionStorage.getItem(key)??localStorage.getItem(key),setItem(key,value){if(remember){localStorage.setItem(key,value);sessionStorage.removeItem(key)}else{sessionStorage.setItem(key,value);localStorage.removeItem(key)}},removeItem(key){localStorage.removeItem(key);sessionStorage.removeItem(key)}};
        authRecovery=new URLSearchParams(location.hash.slice(1)).get('type')==='recovery';
        stage='Login library';
        const {createClient}=await import('./vendor/supabase-2.120.1.js');
        stage='Account service';
        authClient=createClient(config.url,config.key,{auth:{storage,storageKey:'odyssey.auth.v1',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,flowType:'implicit'}});
        authClient.auth.onAuthStateChange((event,session)=>{if(event==='PASSWORD_RECOVERY')authRecovery=true;setTimeout(()=>applySession(session),0);});
        const {data,error}=await authClient.auth.getSession();if(error)throw error;
        authBooting=false;await applySession(data.session);render();return;
      }
    }catch(e){authInitError=stage+' unavailable. '+(e.message||'Could not initialize authentication.');authBooting=false;render();return;}
  }
  authBooting=false;render();loadRoster();if(cloud)refreshCloud();else if(current())sync();
}
$('#account-btn').onclick=accountDialog;$('#settings-btn').onclick=settingsDialog;$('.brand').onclick=e=>{e.preventDefault();if(!authBusy&&!accountBusy&&!syncing){view='home';wizard=null;render()}};
function stopSocialUpdates(){
 const previous=socialChannel;socialChannel=null;socialLive=false;socialDirtyFriends=true;socialDirtyLobby=true;
 if(previous&&authClient?.removeChannel)Promise.resolve(authClient.removeChannel(previous)).catch(()=>{});
}
function startSocialUpdates(){
 if(socialChannel||!authClient?.channel||!authSession?.user?.id)return;
 const generation=authGeneration,id=authSession.user.id;
 try{
  const channel=authClient.channel('odyssey-social-'+id);
  socialChannel=channel;
  const signal=()=>{if(generation===authGeneration&&socialChannel===channel){socialDirtyFriends=true;socialDirtyLobby=true;}};
  for(const event of ['INSERT','UPDATE'])channel.on('postgres_changes',{event,schema:'public',table:'odyssey_social_updates',filter:'owner_id=eq.'+id},signal);
  channel.subscribe(status=>{
   if(generation!==authGeneration||socialChannel!==channel)return;
   socialLive=status==='SUBSCRIBED';
   if(socialLive)signal(); // Catch anything that changed while reconnecting.
  });
 }catch{socialLive=false;}
}
function socialTick(force=false){
 if(document.hidden||authBooting||authInitError||authRecovery||!multiUser||!authSession||accessState!=='approved'||accountBusy)return;
 if(friendsEnabled)startSocialUpdates();
 const now=Date.now();
 if(view==='player-profile'&&!playerProfileLoading&&(force||now-playerProfileLastRefresh>=10000))loadPlayerProfile({quiet:true});
 if(friendsEnabled&&!friendsLoading&&!friendsBusy&&(force||socialDirtyFriends||now-lastFriendsRefresh>=(socialLive?60000:view==='friends'?8000:20000)))loadFriends({quiet:true});
 if(!optimizationActive||!account||lobbyBusy||lobbyLoading||lobbyRefreshing||friendsBusy||syncing)return;
 const interval=socialLive?(view==='lobby'&&lobby?.status==='active'?20000:60000):view==='lobby'?5000:15000;
 if(force||socialDirtyLobby||now-lastLobbyRefresh>=interval){
  if(view==='lobby'&&lobby)loadLobby(lobby.id,{quiet:true});
  else if(view==='multiplayer')loadLobbies({quiet:true});
 }
}
boot();setInterval(socialTick,1000);setInterval(()=>{if(document.hidden||syncing||authBooting||authInitError||multiUser&&(!authSession||authRecovery))return;if(cloud){if(!['admin','wizard','lobby','multiplayer'].includes(view)&&(!optimizationActive||Date.now()-lastCloudRefresh>=(view==='challenge'?120000:300000)))refreshCloud();}else if(view==='challenge'&&current()&&(!current().lastSync||Date.now()-current().lastSync>120000))sync()},60000);
document.addEventListener('visibilitychange',()=>{if(document.hidden||syncing||authBooting||authInitError||multiUser&&(!authSession||authRecovery))return;if(cloud){socialTick(true);if(!['lobby','multiplayer','admin','wizard'].includes(view))refreshCloud();}else if(view==='challenge'&&current()&&(!current().lastSync||Date.now()-current().lastSync>120000))sync()});
