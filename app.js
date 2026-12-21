import {ROLES,MODES,CONDITIONS,normalizeRoster,validateRules,createChallenge,mergeMatches,evaluate} from './engine.js';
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
let view=selected?'challenge':'home', wizard=null, syncing=false, syncError='', rosterError='', syncMessage='', filter='';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const save=()=>{
  if(multiUser){
    // Do not store authenticated user data in legacy browser storage.
    persisted={...persisted,roster,patch};localStorage.setItem(storageKey,JSON.stringify(persisted));return;
  }
  if(!cloud)localChallenges=challenges;
  persisted={...persisted,challenges:localChallenges,account,backend,roster,patch,cloud,...(cloud?{cloudSelected:selected}:{selected})};
  localStorage.setItem(storageKey,JSON.stringify(persisted));
};
const roleText=roles=>roles.map(id=>ROLES.find(r=>r.id===id)?.label||id).join(', ');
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
async function refreshCloud(){
  if(!cloud||cloudLoading)return;
  cloudLoading=true;const generation=authGeneration,requested=optimizationActive&&view==='challenge'?selected:null;
  try {
    const wasPending=accessState!=='approved';
    const profile=multiUser&&(!optimizationActive||!account||accessState!=='approved')?await getAPI('/api/profile'):null;
    if(generation!==authGeneration)return;
    if(profile?.access==='pending'){accessState='pending';syncError='';return;}
    if(multiUser)accessState='approved';
    const data=await getAPI('/api/challenges'+(requested?'?detail='+encodeURIComponent(requested):''));
    if(!cloud||generation!==authGeneration)return;
    challenges=data.challenges;if(profile){account=profile.account;optimizationActive=Boolean(profile.optimized);adminAllowed=Boolean(profile.admin);}lastCloudRefresh=Date.now();
    if(!challenges.some(c=>c.id===selected)){selected=challenges[0]?.id||null;if(view==='challenge'&&!selected)view='home';}
    syncError='';save();if(multiUser&&wasPending)loadRoster();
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
function renderHeader(){const accountButton=$('#account-btn'),settings=$('#settings-btn');accountButton.textContent=account?account.gameName+'#'+account.tagLine:'Connect Riot account';accountButton.hidden=multiUser&&accessState!=='approved'||authBooting||Boolean(authInitError)||multiUser&&(!authSession||authRecovery);settings.hidden=multiUser&&accessState!=='approved'||authBooting||Boolean(authInitError)||multiUser&&(!authSession||authRecovery);if(multiUser){settings.textContent='Profile';settings.setAttribute?.('aria-label','Profile');settings.title='Your profile';}}
function render(){renderHeader();if(authBooting||authInitError||multiUser&&(!authSession||authRecovery)){renderAuth();return}if(multiUser&&accessState!=='approved'){renderAccess();return}if(view==='admin'&&adminAllowed)renderAdmin();else if(view==='wizard')renderWizard();else if(view==='challenge'&&current())renderChallenge(current());else renderHome()}
function challengeCard(c){let p=progressOf(c),total=c.rosterCount||c.roster?.length||1;return '<button class="card history-card" data-open="'+esc(c.id)+'"><span class="pill '+(p.finished?'gold':'')+'">'+(p.finished?'Completed':'In progress')+'</span><h3 style="margin-top:12px">A–Z Challenge</h3><div class="small">'+esc(modeText(c.rules.mode))+' · '+esc(roleText(c.rules.roles))+'</div><div class="track"><span style="width:'+100*p.index/total+'%"></span></div><div class="row"><strong>'+p.index+' / '+total+'</strong><span class="small right">'+(p.current?esc(p.current.name):'Finished')+'</span></div></button>'}
function renderHome(){app.innerHTML=`
  <div class="heading-row"><div><div class="eyebrow">Solo challenges</div><h1>Your journey awaits.</h1><p class="muted">Master the Rift, one champion at a time.</p></div><button class="primary" data-act="start">＋ Start challenge</button></div>
  ${challenges.length?'':'<section class="card empty-hero"><div><span class="eyebrow">A–Z CHALLENGE</span><h2>Every champion.<br>One epic journey.</h2><p class="muted">Choose your rules, track your League matches and work through the entire roster in alphabetical order.</p><button class="primary" data-act="start">Start challenge →</button></div></section>'}
  ${!account?'<div class="notice">Connect your Riot account to automatically read match history. Your account is linked by public Riot ID; no Riot password is required. <button class="ghost" style="margin-top:8px" data-act="connect">Connect account</button></div>':''}
  ${cloud?'<div class="notice">'+esc(syncError|| (cloudLoading?'Loading saved challenges…':'Cloud progress is enabled. Matches sync even when this app is closed.'))+'</div>':''}
  ${rosterError?'<div class="notice">'+esc(rosterError)+'</div>':''}
  ${challenges.length?'<section class="section"><h2>My challenges</h2><div class="history-grid">'+challenges.map(challengeCard).join('')+'</div></section>':''}
`;bind()}
function renderChallenge(c){const p=progressOf(c);
if(!p.slots){app.innerHTML='<div class="heading-row"><button class="ghost" data-act="home">← My challenges</button></div><section class="card progress-card"><h2>A–Z Challenge</h2><p class="muted">'+esc(syncError||'Loading challenge details…')+'</p>'+(syncError?'<button class="ghost" data-act="details">Retry</button>':'')+'</section>';bind();return;}
const cur=p.current, percent=Math.round(p.index/c.roster.length*1000)/10, active=cur?(c.rules.condition==='wins'?cur.wins:cur.attempts):c.rules.target;
const visible=p.slots.filter(s=>s.name.toLowerCase().includes(filter.toLowerCase()));
app.innerHTML=`
  <div class="heading-row"><div><button class="ghost" data-act="home">← My challenges</button><h1>A–Z Challenge</h1><div class="row"><span class="pill gold">${esc(modeText(c.rules.mode))}</span><span class="pill">${esc(roleText(c.rules.roles))}</span><span class="pill">${esc(ruleText(c.rules))}</span></div></div><div class="row"><button class="ghost" data-act="sync" ${syncing?'disabled':''}>${syncing?'Syncing…':'↻ Sync matches'}</button><button class="primary" data-act="start">＋ Start challenge</button></div></div>
  <div class="dashboard-grid">
    <article class="card hero" ${cur?'style="background-image:url('+splash(cur)+')"':''}><div class="hero-content"><span class="eyebrow">${cur?'Current champion · '+(p.index+1)+' of '+c.roster.length:'Challenge complete'}</span><h2>${cur?esc(cur.name):'Victory!'}</h2><div class="row"><span class="pill gold">${cur?active+' / '+c.rules.target+' '+(c.rules.condition==='wins'?'wins':'games'):'All champions completed'}</span>${cur?'<span class="small">'+cur.attempts+' attempts</span>':''}</div></div></article>
    <article class="card progress-card"><div class="eyebrow">Campaign progress</div><div class="progress-title"><strong>${percent}%</strong><span class="small">${p.index} / ${c.roster.length} champions</span></div><div class="track"><span style="width:${percent}%"></span></div><div class="stat-grid"><div class="stat"><strong class="win">${p.wins}</strong><span>Wins</span></div><div class="stat"><strong class="loss">${p.losses}</strong><span>Losses</span></div><div class="stat"><strong>${p.attempts}</strong><span>Attempts</span></div></div><div class="small">Riot ID: ${esc(c.account.gameName)}#${esc(c.account.tagLine)} · Patch ${esc(c.patch)}</div><div class="sync">${c.lastSync?'Last sync: '+esc(date(c.lastSync)):'No match sync yet'} ${syncing?'· Fetching match history':''}</div>${c.nextSync&&!p.finished?'<div class="small">Next automatic check: '+esc(date(c.nextSync))+(c.idleChecks?' · Idle backoff':'')+'</div>':''}</article>
  </div>
  ${(syncError||c.syncError)?'<div class="notice error">'+esc(syncError||c.syncError)+'</div>':syncMessage?'<div class="notice">'+esc(syncMessage)+'</div>':''}
  <section class="section"><div class="section-head"><h2>Champion roster</h2><input class="search" id="roster-search" placeholder="Find champion" aria-label="Find champion" value="${esc(filter)}"></div><div class="row small" style="margin-bottom:13px"><span class="pill gold">Current</span><span class="pill">Locked</span><span class="win">✓ Completed</span></div><div class="roster">${visible.map(s=>{const state=s.completedAt?'done':cur?.key===s.key?'current':'locked';return '<div class="champion '+state+'" title="'+esc(s.name)+' · '+s.attempts+' attempts"><img loading="lazy" src="'+asset(s,c.patch)+'" alt=""><span class="name">'+esc(s.name)+'</span>'+(s.completedAt?'<span class="badge">✓</span>':'')+'</div>'}).join('')}</div></section>
  <section class="section"><div class="section-head"><h2>Match activity</h2><span class="small">${p.ignored} ignored matches</span></div><div class="card tablewrap">${p.activity.length?'<table class="activity"><thead><tr><th>Champion</th><th>Result</th><th>Role</th><th>K / D / A</th><th>Status</th><th>Played</th></tr></thead><tbody>'+p.activity.slice(0,60).map(m=>'<tr><td>'+esc(m.championName||m.championId)+'</td><td class="'+(m.win?'win':'loss')+'">'+(m.win?'Win':'Loss')+'</td><td>'+esc(roleText([m.role]))+'</td><td>'+m.kills+' / '+m.deaths+' / '+m.assists+'</td><td class="'+(m.eligible?'win':'small')+'">'+(m.eligible?'Counted':esc(m.reason))+'</td><td>'+esc(date(m.end))+'</td></tr>').join('')+'</tbody></table>':'<div style="padding:24px" class="muted">No matches recorded yet. Play your current champion and sync after the match.</div>'}</div></section>
  <div class="section row"><button class="ghost" data-act="delete">Delete challenge</button><span class="small">${cloud?'Progress is saved in your cloud database.':'Progress is saved in this browser.'}</span></div>
`;bind();const input=$('#roster-search');if(input)input.oninput=()=>{filter=input.value;renderChallenge(c);const replacement=$('#roster-search');replacement.focus();replacement.setSelectionRange(filter.length,filter.length)}}
function startWizard(){wizard={step:0,playerMode:null,type:null,mode:'ranked',roles:['JUNGLE'],condition:'wins',target:1};view='wizard';render()}
const steps=['Players','Challenge','Settings','Overview'];
function option(id,title,desc,active,extra='',disabled=false){
  return '<button type="button" class="option'+(active?' selected':'')+'" aria-pressed="'+active+'" data-choice="'+esc(id)+'" '+(disabled?'disabled':'')+'>'+extra+'<strong>'+esc(title)+'</strong><small>'+esc(desc)+'</small></button>';
}
function compactChoice(id,label,active){
  return '<button type="button" class="setting-choice'+(active?' selected':'')+'" aria-pressed="'+active+'" data-choice="'+esc(id)+'">'+esc(label)+'</button>';
}
function canAdvance(w){
  if(w.step===0)return w.playerMode==='solo';
  if(w.step===1)return w.type==='az';
  if(w.step===2){try{return validateRules(w)}catch{return false}}
  return false;
}
function renderWizard(){
  let content='',subtitle='',title='';const w=wizard;
  switch(w.step){
    case 0:
      title='Choose how to play';subtitle='Choose whether to take on a challenge alone or with other players.';
      content='<div class="options player-options">'+option('solo','Single player','Start a personal challenge and track your own progress.',w.playerMode==='solo')+option('multi','Multiplayer','Play challenges with friends. Coming soon.',false,'',true)+'</div>';
      break;
    case 1:
      title='Choose your challenge';subtitle='Select the challenge you want to attempt.';
      content='<div class="options">'+option('az','A–Z Challenge','Complete every champion in alphabetical order.',w.type==='az','<span class="az-symbol">A → Z</span>')+'</div>';
      break;
    case 2:
      title='Challenge settings';subtitle='Configure all the rules for your A–Z challenge.';
      content='<div class="challenge-settings">'+
        '<fieldset class="setting-group"><legend>Game mode</legend><p class="small">Only matches from the selected queues count.</p><div class="setting-choices mode-choices">'+MODES.map(m=>compactChoice('mode:'+m.id,m.label,w.mode===m.id)).join('')+'</div><p class="small">'+esc(MODES.find(m=>m.id===w.mode)?.description||'')+'</p></fieldset>'+
        '<fieldset class="setting-group"><legend>Allowed roles</legend><div class="setting-group-top"><p class="small">Select one or more roles.</p><div class="row"><button type="button" class="ghost small-action" data-act="allroles">Select all</button><button type="button" class="ghost small-action" data-act="clearroles">Clear</button></div></div><div class="setting-choices role-choices">'+ROLES.map(r=>compactChoice('role:'+r.id,r.label,w.roles.includes(r.id))).join('')+'</div>'+(!w.roles.length?'<p class="error-text">Select at least one role to continue.</p>':'')+'</fieldset>'+
        '<fieldset class="setting-group"><legend>Completion requirement</legend><div class="setting-choices condition-choices">'+CONDITIONS.map(c=>compactChoice('condition:'+c.id,c.label,w.condition===c.id)).join('')+'</div><p class="small">'+esc(CONDITIONS.find(c=>c.id===w.condition)?.description||'')+'</p></fieldset>'+
        '<fieldset class="setting-group"><legend>Required '+(w.condition==='wins'?'wins':'games')+' per champion</legend><div class="setting-choices target-choices">'+[1,2,3,5].map(n=>compactChoice('count:'+n,String(n),w.target===n)).join('')+'</div></fieldset></div>';
      break;
    case 3:
      title='Challenge overview';subtitle='Review your selections. Your champion roster and rules are locked once the challenge starts.';
      content='<div class="rules">'+[['Play type','Single player'],['Challenge','A–Z'],['Game mode',modeText(w.mode)],['Allowed roles',roleText(w.roles)],['Progression',ruleText(w)],['Champions',roster.length?roster.length+' · Patch '+patch:'Waiting for roster'],['Riot account',account?account.gameName+'#'+account.tagLine:'Not connected']].map(([k,v])=>'<div class="rule"><span>'+esc(k)+'</span><strong>'+esc(v)+'</strong></div>').join('')+'</div>'+(!account?'<div class="notice">Connect your Riot ID before starting. <button class="ghost" data-act="connect" style="margin-top:8px">Connect Riot account</button></div>':'')+(rosterError?'<div class="notice">'+esc(rosterError)+'</div>':'');
      break;
  }
  const review=w.step===steps.length-1,disabled=review?(!account||!roster.length||syncing||cloudLoading):!canAdvance(w);
  app.innerHTML=`<div class="wizard"><div class="wizard-top"><button class="ghost" data-act="cancel">← Cancel</button><span class="small">Step ${w.step+1} of ${steps.length} · ${steps[w.step]}</span></div><div class="steps" aria-label="Step ${w.step+1} of ${steps.length}">${steps.map((s,i)=>'<div class="step '+(i<=w.step?'active':'')+'" title="'+esc(s)+'"></div>').join('')}</div><article class="card wizard-card"><div class="eyebrow">New challenge</div><h2>${title}</h2><p class="muted">${subtitle}</p>${content}<div class="wizard-controls"><button class="ghost" data-act="prev" ${w.step===0||syncing?'disabled':''}>← Previous</button><button class="primary" data-act="${review?'launch':'next'}" ${disabled?'disabled':''}>${review?(syncing?'Starting…':'Start challenge'):'Next →'}</button></div></article></div>`;bind();
  app.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{
    if(b.disabled)return;
    const id=b.dataset.choice;
    if(w.step===0&&id==='solo')w.playerMode='solo';
    if(w.step===1&&id==='az')w.type='az';
    if(w.step===2){
      const [group,value]=id.split(':');
      if(group==='mode'&&MODES.some(m=>m.id===value))w.mode=value;
      if(group==='role'&&ROLES.some(r=>r.id===value))w.roles=w.roles.includes(value)?w.roles.filter(x=>x!==value):[...w.roles,value];
      if(group==='condition'&&CONDITIONS.some(c=>c.id===value))w.condition=value;
      if(group==='count'&&[1,2,3,5].includes(Number(value)))w.target=Number(value);
    }
    renderWizard();
    const replacement=Array.from(app.querySelectorAll('[data-choice]')).find(el=>el.dataset.choice===id);replacement?.focus({preventScroll:true});
  });
}
function bind(){app.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>{selected=b.dataset.open;view='challenge';filter='';syncError='';syncMessage='';save();render();if(optimizationActive)refreshCloud();else sync()});app.querySelectorAll('[data-act]').forEach(b=>b.onclick=()=>act(b.dataset.act))}
async function act(a){if(syncing&&view==='wizard')return;if(a==='start')startWizard();if(a==='home'||a==='cancel'){view='home';wizard=null;render()}if(a==='connect')accountDialog();if(a==='next'&&wizard&&canAdvance(wizard)){wizard.step++;render()}if(a==='prev'&&wizard&&wizard.step>0){wizard.step--;render()}if(a==='allroles'){wizard.roles=ROLES.map(r=>r.id);render()}if(a==='clearroles'){wizard.roles=[];render()}if(a==='sync')sync();if(a==='details')refreshCloud();if(a==='admin-refresh'&&adminAllowed)loadAdmin();if(a==='launch'){try{if(!wizard||wizard.step!==steps.length-1||wizard.playerMode!=='solo'||wizard.type!=='az')return;validateRules(wizard);if(syncing||cloudLoading)return;const rules={mode:wizard.mode,roles:wizard.roles,condition:wizard.condition,target:wizard.target};
const generation=authGeneration;let c;if(cloud){syncing=true;render();try{c=await getAPI('/api/challenges','POST',multiUser?{rules}:{rules,account:{name:account.gameName,tag:account.tagLine,region:account.region}})}finally{if(generation===authGeneration)syncing=false;}}else c=createChallenge({rules,roster,account,patch});if(generation!==authGeneration)return;challenges=[c,...challenges];selected=c.id;save();view='challenge';wizard=null;filter='';syncError='';syncMessage='';render();sync()}catch(e){toast(e.message);render()}}if(a==='delete'){const c=current();if(c&&confirm('Delete this challenge and all its saved progress?')){if(syncing||cloudLoading)return;const generation=authGeneration;if(cloud){syncing=true;try{await getAPI('/api/challenges/'+encodeURIComponent(c.id),'DELETE')}catch(e){toast(e.message);return}finally{if(generation===authGeneration)syncing=false;}}if(generation!==authGeneration)return;challenges=challenges.filter(x=>x.id!==c.id);selected=null;view='home';save();render()}}}
function openDialog(html){$('#modal-body').innerHTML=html;if(!modal.open)modal.showModal();$('#close-modal').onclick=()=>modal.close()}
function dialogHeading(title){return '<div class="modal-title"><h2>'+esc(title)+'</h2><button class="icon-btn" id="close-modal" aria-label="Close">✕</button></div>'}
function accountDialog(){if(multiUser&&accessState!=='approved')return;openDialog(dialogHeading('Riot account')+'<p class="muted" style="margin-top:12px">Link the Riot ID whose League matches will be checked. This public lookup does not verify account ownership.</p><form class="form" id="account-form"><label>Riot ID<input name="riotId" placeholder="GameName#TAG" value="'+esc(account?account.gameName+'#'+account.tagLine:'')+'" required maxlength="45"></label><label>Match region<select name="region">'+[['europe','Europe (EUW / EUNE / TR / RU)'],['americas','Americas'],['asia','Asia'],['sea','Southeast Asia / Oceania']].map(([id,label])=>'<option value="'+id+'" '+((account?.region||'europe')===id?'selected':'')+'>'+label+'</option>').join('')+'</select></label><p class="error-text" id="form-error"></p><button class="primary" type="submit">Connect account</button></form>'+(multiUser?'':'<button class="ghost" id="connect-settings">Backend settings</button>'));if(!multiUser)$('#connect-settings').onclick=settingsDialog;$('#account-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,button=form.querySelector('button');const d=new FormData(form);const riotId=d.get('riotId').trim(),i=riotId.lastIndexOf('#');if(i<1||i===riotId.length-1){$('#form-error').textContent='Enter your full Riot ID including #TAG.';return}button.disabled=true;button.textContent='Connecting…';try{const generation=authGeneration;const q=new URLSearchParams({name:riotId.slice(0,i),tag:riotId.slice(i+1),region:d.get('region')});const linked=multiUser?(await getAPI('/api/profile','POST',Object.fromEntries(q))).account:await getAPI('/api/account?'+q);if(generation!==authGeneration)return;account=linked;save();modal.close();toast('Riot account connected');render()}catch(error){$('#form-error').textContent=error.message}finally{button.disabled=false;button.textContent='Connect account'}}}
function settingsDialog(){if(multiUser){profileDialog();return}openDialog(dialogHeading('Connection settings')+'<p class="muted" style="margin-top:12px">Use the secure backend supplied with Rift Odyssey. Your Riot API key belongs on that server, never in the browser or GitHub Pages.</p><form class="form" id="settings-form"><label>Backend URL<input name="url" type="url" placeholder="https://your-backend.example.com" value="'+esc(backend||'')+'"></label><label>Backend access token (if configured)<input name="access" type="password" value="'+esc(accessToken)+'" autocomplete="off"></label><label><input style="width:auto" name="cloud" type="checkbox" '+(cloud?'checked':'')+'> Use Cloudflare / Supabase cloud progress</label><p class="small">Enable for the Cloudflare Worker. Existing local challenges remain in this browser and are not uploaded. The access token is kept only for this browser session.</p><p id="form-error" class="error-text"></p><button class="primary" type="submit">Save connection</button></form>');$('#settings-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,d=new FormData(form),url=String(d.get('url')).trim(),t=String(d.get('access')).trim(),nextCloud=d.has('cloud');if(syncing||cloudLoading){$('#form-error').textContent='Wait for the current sync to finish.';return}if(nextCloud&&(!url||t.length<32)){$('#form-error').textContent='Cloud progress needs the Worker HTTPS URL and personal access token (32+ characters).';return}const oldBackend=backend;if(url){try{const u=new URL(url);if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))throw Error();if(u.pathname!=='/'||u.search||u.hash||u.username||u.password)throw Error();backend=u.origin}catch{$('#form-error').textContent='Use an HTTPS backend origin (or localhost).';return}}else backend=['localhost','127.0.0.1'].includes(location.hostname)?'':null;if(nextCloud!==cloud||nextCloud&&oldBackend!==backend){if(!cloud)localChallenges=challenges;cloud=nextCloud;challenges=cloud?[]:localChallenges;selected=cloud?null:persisted.selected||null;view='home';syncError='';syncMessage='';}accessToken=t;sessionStorage.setItem('odyssey.access',t);save();modal.close();toast('Connection settings saved');render();if(cloud)refreshCloud()}}
async function sync(){const c=current();if(!c||syncing||cloudLoading)return;
 if(cloud){const generation=authGeneration;syncing=true;syncError='';syncMessage='';render();try{const updated=await getAPI('/api/challenges/'+encodeURIComponent(c.id)+'/sync','POST');if(generation!==authGeneration)return;challenges=challenges.map(x=>x.id===updated.id?updated:x);syncError=updated.syncError||'';syncMessage=updated.syncPending?'Match history is syncing in batches.':optimizationActive&&updated.lastAttempt===c.lastAttempt?'Sync cooldown is active. Next automatic check: '+date(updated.nextSync):'Cloud progress updated.';if(progressOf(updated).index>progressOf(c).index)toast('Champion completed!');save();}catch(e){if(generation===authGeneration)syncError=e.message;}finally{if(generation===authGeneration){syncing=false;render();}}return;}
 if(evaluate(c).finished)return;if(backend===null){syncError='Configure your secure Riot backend in Settings to sync matches.';render();return;}syncing=true;syncError='';syncMessage='';const id=c.id;render();let collected=[],pages=0;try{
 const end=Math.floor(Date.now()/1000), since=Math.floor(c.startedAt/1000);let offset=0;
 while(true){if(++pages>100)throw Error('Match history is too large to sync in one session.');
 const list=await getAPI('/api/match-ids?'+new URLSearchParams({region:c.account.region,puuid:c.account.puuid,since,end,start:offset}));
 for(const matchId of list.ids){if(Object.hasOwn(c.matches,matchId))continue;const match=await getAPI('/api/match?'+new URLSearchParams({region:c.account.region,puuid:c.account.puuid,id:matchId}));if(match)collected.push(match)}
 if(list.ids.length<100)break;offset+=list.ids.length;
 }
 let live=challenges.find(x=>x.id===id);if(!live)return;const before=evaluate(live).index;
 live={...mergeMatches(live,collected),lastSync:Date.now()};challenges=challenges.map(x=>x.id===id?live:x);save();const after=evaluate(live).index;syncMessage=after>before?'Champion completed! '+(after-before)+' new champion'+(after-before===1?'':'s')+' unlocked.':collected.length?'Match history updated.':'Match history is up to date.';if(after>before)toast(syncMessage);
 }catch(e){syncError=e.message;const live=challenges.find(x=>x.id===id);if(live&&collected.length){challenges=challenges.map(x=>x.id===id?mergeMatches(live,collected):x);save()}}
 finally{syncing=false;render()}}
function renderAuth(){
  if(authBooting||authInitError){app.innerHTML='<section class="card auth-card"><h2>'+(authBooting?'Connecting…':'Connection unavailable')+'</h2><p class="muted">'+esc(authInitError||'Loading Rift Odyssey.')+'</p>'+(authInitError?'<button class="primary" id="auth-retry">Retry</button>':'')+'</section>';if(authInitError)$('#auth-retry').onclick=boot;return;}
  const recovery=authRecovery,signup=authScreen==='signup',forgot=authScreen==='forgot';
  const heading=recovery?'Set a new password':signup?'Create your account':forgot?'Reset your password':'Welcome back';
  const description=recovery?'Choose a new password for your Rift Odyssey account.':signup?'Create an account to save your challenges.':forgot?'Enter your email to receive a password reset link.':'Sign in to continue your challenge.';
  app.innerHTML='<section class="card auth-card"><h2>'+esc(heading)+'</h2><p class="muted">'+esc(description)+'</p><form class="form" id="auth-form">'+
    (recovery?'':'<label>Email address<input name="email" type="email" autocomplete="email" required value="'+esc(authEmail)+'"></label>')+
    (forgot?'':'<label>'+(recovery?'New password':'Password')+'<input name="password" type="password" autocomplete="'+(signup||recovery?'new-password':'current-password')+'" required '+(signup||recovery?'minlength="8"':'')+'></label>')+
    (!forgot&&!signup&&!recovery?'<label class="remember-label"><input type="checkbox" name="remember" '+(remember?'checked':'')+'> Remember me</label>':'')+
    (authError?'<p class="error-text" role="alert">'+esc(authError)+'</p>':'')+(authNotice?'<div class="notice" role="status">'+esc(authNotice)+'</div>':'')+
    '<button class="primary" type="submit" '+(authBusy?'disabled':'')+'>'+(authBusy?'Please wait…':recovery?'Update password':signup?'Create account':forgot?'Send reset link':'Sign in')+'</button></form>'+
    (recovery?'':signup||forgot?'<button class="ghost" id="auth-login">Back to sign in</button>':'<div class="auth-links"><button class="ghost" id="auth-signup">Create account</button><button class="ghost" id="auth-forgot">Forgot password?</button></div>')+'</section>';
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
      else if(signup){const {data,error}=await authClient.auth.signUp({email:authEmail,password,options:{emailRedirectTo:redirectTo}});if(error)throw error;if(!data.session){authScreen='login';authNotice='Check your email to confirm your account, then sign in.';}}
      else {const {error}=await authClient.auth.signInWithPassword({email:authEmail,password});if(error)throw error;}
    }catch(error){authError=error.message||'Authentication failed.'}
    finally{authBusy=false;render();}
  };
}
function renderAccess(){
  const pending=accessState==='pending';
  app.innerHTML='<section class="card auth-card"><h2>'+(pending?'Awaiting approval':cloudLoading?'Checking account…':'Account access')+'</h2><p class="muted">'+(pending?'Your email is verified. An administrator needs to approve your Rift Odyssea account before you can connect a Riot ID or start a challenge.':esc(syncError||'Checking your account access.'))+'</p><div class="form"><button class="primary" id="access-refresh" '+(cloudLoading?'disabled':'')+'>'+(cloudLoading?'Checking…':'Check approval status')+'</button><button class="ghost" id="access-logout">Sign out</button></div></section>';
  $('#access-refresh').onclick=refreshCloud;
  $('#access-logout').onclick=async()=>{try{const {error}=await authClient.auth.signOut({scope:'local'});if(error)throw error;await applySession(null)}catch(e){toast(e.message)}};
}
function profileDialog(){
  openDialog(dialogHeading('Your profile')+'<p class="muted">'+esc(authSession?.user?.email||'')+'</p><div class="form"><p class="small">Linked Riot ID: '+esc(account?account.gameName+'#'+account.tagLine:'Not linked')+'</p><button class="ghost" id="profile-link">Link / change Riot account</button>'+(adminAllowed?'<button class="ghost" id="profile-admin">Admin dashboard</button>':'')+'<button class="primary" id="profile-logout">Sign out</button></div>');
  $('#profile-link').onclick=accountDialog;
  if(adminAllowed)$('#profile-admin').onclick=()=>{modal.close();view='admin';adminData=null;approvals=null;adminError='';render();loadAdmin()};
  $('#profile-logout').onclick=async()=>{if(syncing||cloudLoading){toast('Wait for the current request to finish.');return}try{const {error}=await authClient.auth.signOut({scope:'local'});if(error)throw error;modal.close();await applySession(null);}catch(e){toast(e.message)}};
}
async function loadAdmin(){
  if(!adminAllowed||adminLoading)return;
  const generation=authGeneration;adminLoading=true;adminError='';render();
  try{const data=await getAPI('/api/admin');if(generation===authGeneration)adminData=data;
    const queue=await getAPI('/api/admin/approvals');if(generation===authGeneration)approvals=queue;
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
  const approvalPanel=approvals?'<section class="section"><h2>Account approvals</h2><p class="muted">'+(approvals.public?'Public access is enabled. Approval is not required.':'New accounts require your approval before using Riot features.')+'</p><div class="card tablewrap"><table class="activity"><thead><tr><th>Email</th><th>Registered</th><th>Status</th><th>Action</th></tr></thead><tbody>'+(queue.length?queue.map(u=>'<tr><td>'+esc(u.email)+'</td><td>'+esc(date(u.created_at))+'</td><td>'+(u.email_confirmed_at?'Verified':'Email not verified')+'</td><td><button class="ghost" data-approve="'+esc(u.owner_id)+'" '+(!u.email_confirmed_at||approvalBusy?'disabled':'')+'>Approve</button></td></tr>').join(''):'<tr><td colspan="4">No pending accounts.</td></tr>')+'</tbody></table></div></section>':'';
  app.innerHTML=`<div class="heading-row"><div><button class="ghost" data-act="home">← My challenges</button><h1>Admin dashboard</h1><p class="muted">Backend health · UTC daily totals</p></div><button class="ghost" data-act="admin-refresh" ${adminLoading?'disabled':''}>${adminLoading?'Refreshing…':'Refresh metrics'}</button></div>
  ${adminError?'<div class="notice error">'+esc(adminError)+'</div>':''}
  ${approvalPanel}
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
  const generation=++authGeneration;if(modal.open)modal.close();
  challenges=[];account=null;selected=null;view='home';wizard=null;syncError='';syncMessage='';cloudLoading=false;syncing=false;optimizationActive=false;adminAllowed=false;adminData=null;adminError='';adminLoading=false;lastCloudRefresh=0;accessState='checking';approvals=null;approvalBusy=false;
  render();
  if(!session||authRecovery)return;
  cloudLoading=true;render();
  try{const profile=await getAPI('/api/profile');if(generation!==authGeneration)return;if(profile.access==='pending'){accessState='pending';return;}accessState='approved';account=profile.account;optimizationActive=Boolean(profile.optimized);adminAllowed=Boolean(profile.admin);const data=await getAPI('/api/challenges');if(generation!==authGeneration)return;challenges=data.challenges;lastCloudRefresh=Date.now();}
  catch(e){if(generation===authGeneration)syncError=e.message;}
  finally{if(generation===authGeneration){cloudLoading=false;render();if(accessState==='approved')loadRoster();}}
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
        multiUser=true;cloud=true;backend=HOSTED_BACKEND;accessToken='';sessionStorage.removeItem('odyssey.access');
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
$('#account-btn').onclick=accountDialog;$('#settings-btn').onclick=settingsDialog;$('.brand').onclick=e=>{e.preventDefault();if(!authBusy){view='home';render()}};
boot();setInterval(()=>{if(document.hidden||syncing||authBooting||authInitError||multiUser&&(!authSession||authRecovery))return;if(cloud){if(view!=='admin'&&view!=='wizard'&&(!optimizationActive||Date.now()-lastCloudRefresh>=(view==='challenge'?120000:300000)))refreshCloud();}else if(view==='challenge'&&current()&&(!current().lastSync||Date.now()-current().lastSync>120000))sync()},60000);
document.addEventListener('visibilitychange',()=>{if(document.hidden||syncing||authBooting||authInitError||multiUser&&(!authSession||authRecovery))return;if(cloud){if(view!=='admin'&&view!=='wizard')refreshCloud();}else if(view==='challenge'&&current()&&(!current().lastSync||Date.now()-current().lastSync>120000))sync()});





