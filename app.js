import {ROLES,MODES,CONDITIONS,normalizeRoster,validateRules,createChallenge,mergeMatches,evaluate} from './engine.js';
const $=s=>document.querySelector(s), app=$('#app'), modal=$('#modal');
const storageKey='rift-odyssey.v1';
function load(){try{return JSON.parse(localStorage.getItem(storageKey))||{}}catch{return {}}}
let persisted=load(), cloud=Boolean(persisted.cloud), localChallenges=Array.isArray(persisted.challenges)?persisted.challenges:[], challenges=cloud?[]:localChallenges, account=persisted.account||null;
let cloudLoading=false;
let backend=Object.hasOwn(persisted,'backend')?persisted.backend:((location.hostname==='localhost'||location.hostname==='127.0.0.1')?'':(location.hostname.endsWith('.github.io')?null:location.origin));
let accessToken=sessionStorage.getItem('odyssey.access')||'';
let roster=Array.isArray(persisted.roster)?persisted.roster:[], patch=persisted.patch||'';
let selected=cloud?persisted.cloudSelected||null:challenges.find(c=>c.id===persisted.selected)?.id||challenges[0]?.id||null;
let view=selected?'challenge':'home', wizard=null, syncing=false, syncError='', rosterError='', syncMessage='', filter='';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const save=()=>{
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
async function fetchJSON(url,options={}){const response=await fetch(url,{...options,signal:options.signal||AbortSignal.timeout(25000)});if(!response.ok){let msg='Request failed ('+response.status+').';try{msg=(await response.json()).error||msg}catch{}throw Error(msg)}return response.json()}
async function getAPI(path,method='GET',body){if(backend===null)throw Error('Configure your secure Riot backend in Settings first.');return fetchJSON(backend.replace(/\/$/,'')+path,{method,signal:AbortSignal.timeout(method==='POST'?150000:25000),headers:{...(accessToken?{'Authorization':'Bearer '+accessToken}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})})}
const progressOf=c=>cloud&&c.progress?c.progress:evaluate(c);
async function refreshCloud(){
  if(!cloud||cloudLoading)return;
  cloudLoading=true;
  try {
    const data=await getAPI('/api/challenges');
    if(!cloud)return;
    challenges=data.challenges;
    if(!challenges.some(c=>c.id===selected)){selected=challenges[0]?.id||null;if(view==='challenge'&&!selected)view='home';}
    syncError='';save();
  }catch(e){syncError=e.message;}
  finally{cloudLoading=false;render();}
}
async function loadRoster(){
  try{const versions=await fetchJSON('https://ddragon.leagueoflegends.com/api/versions.json');const latest=versions[0];
    if(!latest)throw Error('No current patch returned.');
    if(latest!==patch||!roster.length){const payload=await fetchJSON('https://ddragon.leagueoflegends.com/cdn/'+encodeURIComponent(latest)+'/data/en_US/champion.json');const list=normalizeRoster(payload.data);if(list.length<100)throw Error('Champion roster is incomplete.');roster=list;patch=latest;save()}
    rosterError='';
  }catch(e){rosterError=roster.length?'Using cached roster; could not check for a new patch.':'Unable to load champion roster. Check your connection.'}
  render();
}
function renderHeader(){$('#account-btn').textContent=account?account.gameName+'#'+account.tagLine:'Connect Riot account'}
function render(){renderHeader();if(view==='wizard')renderWizard();else if(view==='challenge'&&current())renderChallenge(current());else renderHome()}
function challengeCard(c){let p=progressOf(c);return '<button class="card history-card" data-open="'+esc(c.id)+'"><span class="pill '+(p.finished?'gold':'')+'">'+(p.finished?'Completed':'In progress')+'</span><h3 style="margin-top:12px">A–Z Challenge</h3><div class="small">'+esc(modeText(c.rules.mode))+' · '+esc(roleText(c.rules.roles))+'</div><div class="track"><span style="width:'+100*p.index/c.roster.length+'%"></span></div><div class="row"><strong>'+p.index+' / '+c.roster.length+'</strong><span class="small right">'+(p.current?esc(p.current.name):'Finished')+'</span></div></button>'}
function renderHome(){app.innerHTML=`
  <div class="heading-row"><div><div class="eyebrow">Solo challenges</div><h1>Your journey awaits.</h1><p class="muted">Master the Rift, one champion at a time.</p></div><button class="primary" data-act="start">＋ Start challenge</button></div>
  ${challenges.length?'':'<section class="card empty-hero"><div><span class="eyebrow">A–Z CHALLENGE</span><h2>Every champion.<br>One epic journey.</h2><p class="muted">Choose your rules, track your League matches and work through the entire roster in alphabetical order.</p><button class="primary" data-act="start">Start challenge →</button></div></section>'}
  ${!account?'<div class="notice">Connect your Riot account to automatically read match history. Your account is linked by public Riot ID; no Riot password is required. <button class="ghost" style="margin-top:8px" data-act="connect">Connect account</button></div>':''}
  ${cloud?'<div class="notice">'+esc(syncError|| (cloudLoading?'Loading saved challenges…':'Cloud progress is enabled. Matches sync even when this app is closed.'))+'</div>':''}
  ${rosterError?'<div class="notice">'+esc(rosterError)+'</div>':''}
  ${challenges.length?'<section class="section"><h2>My challenges</h2><div class="history-grid">'+challenges.map(challengeCard).join('')+'</div></section>':''}
`;bind()}
function renderChallenge(c){const p=progressOf(c), cur=p.current, percent=Math.round(p.index/c.roster.length*1000)/10, active=cur?(c.rules.condition==='wins'?cur.wins:cur.attempts):c.rules.target;
const visible=p.slots.filter(s=>s.name.toLowerCase().includes(filter.toLowerCase()));
app.innerHTML=`
  <div class="heading-row"><div><button class="ghost" data-act="home">← My challenges</button><h1>A–Z Challenge</h1><div class="row"><span class="pill gold">${esc(modeText(c.rules.mode))}</span><span class="pill">${esc(roleText(c.rules.roles))}</span><span class="pill">${esc(ruleText(c.rules))}</span></div></div><div class="row"><button class="ghost" data-act="sync" ${syncing?'disabled':''}>${syncing?'Syncing…':'↻ Sync matches'}</button><button class="primary" data-act="start">＋ Start challenge</button></div></div>
  <div class="dashboard-grid">
    <article class="card hero" ${cur?'style="background-image:url('+splash(cur)+')"':''}><div class="hero-content"><span class="eyebrow">${cur?'Current champion · '+(p.index+1)+' of '+c.roster.length:'Challenge complete'}</span><h2>${cur?esc(cur.name):'Victory!'}</h2><div class="row"><span class="pill gold">${cur?active+' / '+c.rules.target+' '+(c.rules.condition==='wins'?'wins':'games'):'All champions completed'}</span>${cur?'<span class="small">'+cur.attempts+' attempts</span>':''}</div></div></article>
    <article class="card progress-card"><div class="eyebrow">Campaign progress</div><div class="progress-title"><strong>${percent}%</strong><span class="small">${p.index} / ${c.roster.length} champions</span></div><div class="track"><span style="width:${percent}%"></span></div><div class="stat-grid"><div class="stat"><strong class="win">${p.wins}</strong><span>Wins</span></div><div class="stat"><strong class="loss">${p.losses}</strong><span>Losses</span></div><div class="stat"><strong>${p.attempts}</strong><span>Attempts</span></div></div><div class="small">Riot ID: ${esc(c.account.gameName)}#${esc(c.account.tagLine)} · Patch ${esc(c.patch)}</div><div class="sync">${c.lastSync?'Last sync: '+esc(date(c.lastSync)):'No match sync yet'} ${syncing?'· Fetching match history':''}</div></article>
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
function bind(){app.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>{selected=b.dataset.open;view='challenge';filter='';syncError='';syncMessage='';save();render();sync()});app.querySelectorAll('[data-act]').forEach(b=>b.onclick=()=>act(b.dataset.act))}
async function act(a){if(syncing&&view==='wizard')return;if(a==='start')startWizard();if(a==='home'||a==='cancel'){view='home';wizard=null;render()}if(a==='connect')accountDialog();if(a==='next'&&wizard&&canAdvance(wizard)){wizard.step++;render()}if(a==='prev'&&wizard&&wizard.step>0){wizard.step--;render()}if(a==='allroles'){wizard.roles=ROLES.map(r=>r.id);render()}if(a==='clearroles'){wizard.roles=[];render()}if(a==='sync')sync();if(a==='launch'){try{if(!wizard||wizard.step!==steps.length-1||wizard.playerMode!=='solo'||wizard.type!=='az')return;validateRules(wizard);if(syncing||cloudLoading)return;const rules={mode:wizard.mode,roles:wizard.roles,condition:wizard.condition,target:wizard.target};
let c;if(cloud){syncing=true;render();try{c=await getAPI('/api/challenges','POST',{rules,account:{name:account.gameName,tag:account.tagLine,region:account.region}})}finally{syncing=false;}}else c=createChallenge({rules,roster,account,patch});challenges=[c,...challenges];selected=c.id;save();view='challenge';wizard=null;filter='';syncError='';syncMessage='';render();sync()}catch(e){toast(e.message);render()}}if(a==='delete'){const c=current();if(c&&confirm('Delete this challenge and all its saved progress?')){if(syncing||cloudLoading)return;if(cloud){syncing=true;try{await getAPI('/api/challenges/'+encodeURIComponent(c.id),'DELETE')}catch(e){toast(e.message);return}finally{syncing=false;}}challenges=challenges.filter(x=>x.id!==c.id);selected=null;view='home';save();render()}}}
function openDialog(html){$('#modal-body').innerHTML=html;if(!modal.open)modal.showModal();$('#close-modal').onclick=()=>modal.close()}
function dialogHeading(title){return '<div class="modal-title"><h2>'+esc(title)+'</h2><button class="icon-btn" id="close-modal" aria-label="Close">✕</button></div>'}
function accountDialog(){openDialog(dialogHeading('Riot account')+'<p class="muted" style="margin-top:12px">Link the Riot ID whose League matches will be checked. This public lookup does not verify account ownership.</p><form class="form" id="account-form"><label>Riot ID<input name="riotId" placeholder="GameName#TAG" value="'+esc(account?account.gameName+'#'+account.tagLine:'')+'" required maxlength="45"></label><label>Match region<select name="region">'+[['europe','Europe (EUW / EUNE / TR / RU)'],['americas','Americas'],['asia','Asia'],['sea','Southeast Asia / Oceania']].map(([id,label])=>'<option value="'+id+'" '+((account?.region||'europe')===id?'selected':'')+'>'+label+'</option>').join('')+'</select></label><p class="error-text" id="form-error"></p><button class="primary" type="submit">Connect account</button></form><button class="ghost" id="connect-settings">Backend settings</button>');$('#connect-settings').onclick=settingsDialog;$('#account-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,button=form.querySelector('button');const d=new FormData(form);const riotId=d.get('riotId').trim(),i=riotId.lastIndexOf('#');if(i<1||i===riotId.length-1){$('#form-error').textContent='Enter your full Riot ID including #TAG.';return}button.disabled=true;button.textContent='Connecting…';try{const q=new URLSearchParams({name:riotId.slice(0,i),tag:riotId.slice(i+1),region:d.get('region')});account=await getAPI('/api/account?'+q);save();modal.close();toast('Riot account connected');render()}catch(error){$('#form-error').textContent=error.message}finally{button.disabled=false;button.textContent='Connect account'}}}
function settingsDialog(){openDialog(dialogHeading('Connection settings')+'<p class="muted" style="margin-top:12px">Use the secure backend supplied with Rift Odyssey. Your Riot API key belongs on that server, never in the browser or GitHub Pages.</p><form class="form" id="settings-form"><label>Backend URL<input name="url" type="url" placeholder="https://your-backend.example.com" value="'+esc(backend||'')+'"></label><label>Backend access token (if configured)<input name="access" type="password" value="'+esc(accessToken)+'" autocomplete="off"></label><label><input style="width:auto" name="cloud" type="checkbox" '+(cloud?'checked':'')+'> Use Cloudflare / Supabase cloud progress</label><p class="small">Enable for the Cloudflare Worker. Existing local challenges remain in this browser and are not uploaded. The access token is kept only for this browser session.</p><p id="form-error" class="error-text"></p><button class="primary" type="submit">Save connection</button></form>');$('#settings-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,d=new FormData(form),url=String(d.get('url')).trim(),t=String(d.get('access')).trim(),nextCloud=d.has('cloud');if(syncing||cloudLoading){$('#form-error').textContent='Wait for the current sync to finish.';return}if(nextCloud&&(!url||t.length<32)){$('#form-error').textContent='Cloud progress needs the Worker HTTPS URL and personal access token (32+ characters).';return}const oldBackend=backend;if(url){try{const u=new URL(url);if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))throw Error();if(u.pathname!=='/'||u.search||u.hash||u.username||u.password)throw Error();backend=u.origin}catch{$('#form-error').textContent='Use an HTTPS backend origin (or localhost).';return}}else backend=['localhost','127.0.0.1'].includes(location.hostname)?'':null;if(nextCloud!==cloud||nextCloud&&oldBackend!==backend){if(!cloud)localChallenges=challenges;cloud=nextCloud;challenges=cloud?[]:localChallenges;selected=cloud?null:persisted.selected||null;view='home';syncError='';syncMessage='';}accessToken=t;sessionStorage.setItem('odyssey.access',t);save();modal.close();toast('Connection settings saved');render();if(cloud)refreshCloud()}}
async function sync(){const c=current();if(!c||syncing||cloudLoading)return;
 if(cloud){syncing=true;syncError='';syncMessage='';render();try{const updated=await getAPI('/api/challenges/'+encodeURIComponent(c.id)+'/sync','POST');challenges=challenges.map(x=>x.id===updated.id?updated:x);syncError=updated.syncError||'';syncMessage=updated.syncPending?'Match history is syncing in batches.':'Cloud progress updated.';if(progressOf(updated).index>progressOf(c).index)toast('Champion completed!');save();}catch(e){syncError=e.message;}finally{syncing=false;render();}return;}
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
$('#account-btn').onclick=accountDialog;$('#settings-btn').onclick=settingsDialog;$('.brand').onclick=e=>{e.preventDefault();view='home';render()};
render();loadRoster();if(cloud)refreshCloud();else if(current())sync();setInterval(()=>{if(document.hidden||syncing)return;if(cloud)refreshCloud();else if(view==='challenge'&&current()&&(!current().lastSync||Date.now()-current().lastSync>120000))sync()},60000);
document.addEventListener('visibilitychange',()=>{if(document.hidden||syncing)return;if(cloud)refreshCloud();else if(view==='challenge'&&current()&&(!current().lastSync||Date.now()-current().lastSync>120000))sync()});




