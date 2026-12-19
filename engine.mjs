export const ROLES = [
  { id: 'TOP', label: 'Top' }, { id: 'JUNGLE', label: 'Jungle' },
  { id: 'MIDDLE', label: 'Mid' }, { id: 'BOTTOM', label: 'ADC' },
  { id: 'UTILITY', label: 'Support' }
];
export const MODES = [
  { id: 'ranked', label: 'Ranked', description: 'Solo/Duo and Flex', queues: [420,440] },
  { id: 'draft', label: 'Draft Pick', description: 'Normal draft games', queues: [400] },
  { id: 'both', label: 'Ranked + Draft', description: 'Any of the above', queues: [420,440,400] }
];
export const CONDITIONS = [
  { id: 'wins', label: 'Wins', description: 'Win the required number of matches with each champion.' },
  { id: 'games', label: 'Completed games', description: 'Play the required number of eligible matches, regardless of result.' }
];
export function sortRoster(champions) {
  return [...champions].sort((a,b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}
export function normalizeRoster(data) {
  return sortRoster(Object.values(data).map(c => ({ id: String(c.id), name: c.name, key: Number(c.key) })));
}
export function validateRules(rules) {
  if (!MODES.some(x => x.id === rules.mode)) throw Error('Select a game mode.');
  if (!Array.isArray(rules.roles) || !rules.roles.length || rules.roles.some(x=>!ROLES.some(r=>r.id===x)) || new Set(rules.roles).size!==rules.roles.length) throw Error('Select at least one valid role.');
  if (!CONDITIONS.some(c=>c.id===rules.condition) || ![1,2,3,5].includes(rules.target)) throw Error('Select a valid completion condition.');
  return true;
}
export function createChallenge({rules, roster, account, patch, now=Date.now(), id=globalThis.crypto.randomUUID()}) {
  validateRules(rules);
  if (!account?.puuid || !account?.region) throw Error('Connect a Riot account first.');
  if (!roster?.length) throw Error('The champion roster is unavailable.');
  return { id, type:'az', account:{...account}, patch, startedAt:now, rules:{...rules,roles:[...rules.roles]}, roster:sortRoster(roster), matches:{}, lastSync: null };
}
export function validMatch(m, challenge) {
  return m && typeof m.id === 'string' && m.id && Number.isFinite(m.start) && Number.isFinite(m.end) &&
    m.start >= challenge.startedAt && m.end >= m.start && m.duration >= 300 && m.remake !== true &&
    MODES.find(x=>x.id===challenge.rules.mode).queues.includes(m.queue) &&
    challenge.rules.roles.includes(m.role) && typeof m.win === 'boolean' &&
    Number.isInteger(m.championId);
}
export function mergeMatches(challenge, entries) {
  const matches = {...challenge.matches};
  for (const m of entries) if (m && typeof m.id === 'string' && m.id && Number.isFinite(m.start) && Number.isFinite(m.end)) matches[m.id]=m;
  return {...challenge, matches};
}
export function evaluate(challenge) {
  const slots = challenge.roster.map(c => ({...c, wins:0, losses:0, attempts:0, completedAt:null, matches:[]}));
  let index=0, ignored=0, lastCompletion=challenge.startedAt;
  // Recalculate from history so duplicates and late arrivals cannot cause extra progression.
  const sorted = Object.values(challenge.matches || {}).sort((a,b) => a.end-b.end || a.start-b.start || a.id.localeCompare(b.id));
  const activity=[];
  for (const m of sorted) {
    if (!slots[index]) break;
    const slot = slots[index];
    let reason = null;
    if (!validMatch(m,challenge)) reason = 'Ineligible mode, role, time or remake';
    else if (m.start < lastCompletion) reason = 'Started before previous champion was completed';
    else if (m.championId !== slot.key) reason = 'Different champion';
    if (reason) { ignored++; activity.push({...m,eligible:false,reason}); continue; }
    slot.attempts++;
    slot.wins+=Number(m.win);
    slot.losses+=Number(!m.win);
    slot.matches.push(m.id);
    activity.push({...m,eligible:true,reason:m.win?'Win':'Loss'});
    const progress=challenge.rules.condition==='wins'?slot.wins:slot.attempts;
    if (progress>=challenge.rules.target) { slot.completedAt=m.end; lastCompletion=m.end; index++; }
  }
  return { slots, index, current:slots[index] || null, finished:index===slots.length, ignored,
    wins:slots.reduce((a,s)=>a+s.wins,0), losses:slots.reduce((a,s)=>a+s.losses,0),
    attempts:slots.reduce((a,s)=>a+s.attempts,0), activity:activity.reverse() };
}
export function normalizeMatch(raw, puuid) {
  const p = raw?.info?.participants?.find(p=>p.puuid===puuid);
  const info=raw?.info;
  if (!p || !raw?.metadata?.matchId || !info) return null;
  const start = Number(info.gameStartTimestamp || info.gameCreation);
  const duration = Number(info.gameDuration || 0);
  const end = Number(info.gameEndTimestamp || (start+duration*1000));
  return { id:raw.metadata.matchId, start, end, duration, queue:Number(info.queueId),
    championId:Number(p.championId), championName:p.championName||'', role:p.teamPosition||'',
    win:p.win, remake:Boolean(p.gameEndedInEarlySurrender || duration<300),
    kills:Number(p.kills||0), deaths:Number(p.deaths||0), assists:Number(p.assists||0) };
}
