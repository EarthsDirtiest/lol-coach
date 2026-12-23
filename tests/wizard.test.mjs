import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import * as engine from '../engine.js';

// Exercise frontend event handlers in a minimal DOM harness without changing
// production module boundaries or adding browser dependencies.
function appHarness(source){
  const roster=[{id:'Aatrox',key:266,name:'Aatrox'},{id:'Ahri',key:103,name:'Ahri'}];
  const initial={account:{gameName:'Test',tagLine:'EUW',region:'europe',puuid:'p'.repeat(78)},roster,patch:'test'};
  const data=new Map([['rift-odyssey.v1',JSON.stringify(initial)]]);
  const storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)};
  const elements=new Map();
  let html='',buttons=[];
  const root={
    get innerHTML(){return html},
    set innerHTML(markup){
      html=markup;buttons=Array.from(markup.matchAll(/<button\b([^>]*)>/g),([_,attrs])=>{
        const dataset={};for(const [__,name,value] of attrs.matchAll(/data-(act|choice|open)="([^"]*)"/g))dataset[name]=value;
        return {dataset,disabled:/\bdisabled\b/.test(attrs),attrs,focus(){},async click(){if(!this.disabled)await this.onclick?.()}};
      });
    },
    querySelectorAll(selector){const key=selector.match(/data-(act|choice|open)/)?.[1];return buttons.filter(b=>key&&Object.hasOwn(b.dataset,key))}
  };
  const doc={hidden:false,querySelector(selector){if(selector==='#app')return root;if(selector==='#roster-search')return null;if(!elements.has(selector))elements.set(selector,{});return elements.get(selector)},addEventListener(){}};
  const context={...engine,document:doc,location:{hostname:'localhost',origin:'http://localhost'},localStorage:storage,sessionStorage:{getItem:()=>null,setItem(){}},crypto:globalThis.crypto,URLSearchParams,URL,AbortSignal,fetch:async url=>Response.json(String(url).includes('versions.json')?['test']:{ids:[]}),setInterval(){},setTimeout(){},clearTimeout(){},confirm:()=>true,console};
  vm.runInNewContext(source.replace(/^import .*?from '\.\/engine\.js(?:\?[^']*)?';\s*/,''),context);
  function button(key,value){const b=buttons.find(b=>b.dataset[key]===value);assert.ok(b,'Missing '+key+': '+value);return b}
  return {root,element:selector=>doc.querySelector(selector),button,act:value=>button('act',value).click(),choose:value=>button('choice',value).click(),saved:()=>JSON.parse(data.get('rift-odyssey.v1'))};
}
test('four-step wizard retains settings, blocks invalid selections and launches with original rules',async()=>{
  const source=await readFile(new URL('../app.js',import.meta.url),'utf8'), h=appHarness(source);
  await h.act('start');assert.match(h.root.innerHTML,/Step 1 of 4 · Players/);
  assert.equal(h.button('choice','multi').disabled,true);assert.equal(h.button('act','next').disabled,true);
  await h.choose('solo');await h.act('next');assert.match(h.root.innerHTML,/Step 2 of 4 · Challenge/);
  assert.equal(h.button('act','next').disabled,true);await h.choose('az');await h.act('next');
  assert.match(h.root.innerHTML,/Step 3 of 4 · Settings/);assert.equal((h.root.innerHTML.match(/<fieldset class="setting-group">/g)||[]).length,4);
  await h.choose('mode:draft');await h.act('clearroles');assert.equal(h.button('act','next').disabled,true);
  await h.choose('role:TOP');await h.choose('role:UTILITY');await h.choose('condition:games');await h.choose('count:3');await h.act('next');
  assert.match(h.root.innerHTML,/Step 4 of 4 · Overview/);
  for(const label of ['Single player','Draft Pick','Top, Support','3 completed games per champion'])assert.ok(h.root.innerHTML.includes(label),label);
  await h.act('prev');assert.match(h.button('choice','count:3').attrs,/aria-pressed="true"/);assert.match(h.button('choice','role:UTILITY').attrs,/aria-pressed="true"/);
  await h.act('next');await h.act('launch');
  assert.deepEqual(h.saved().challenges[0].rules,{mode:'draft',roles:['TOP','UTILITY'],condition:'games',target:3});
});

test('quality-of-life wizard previews a rotated roster with a custom challenge name',async()=>{
 const h=appHarness(await readFile(new URL('../app.js',import.meta.url),'utf8'));
 await h.act('start');await h.choose('solo');await h.act('next');await h.choose('az');await h.act('next');
 const name=h.element('#challenge-name');name.value='My rotated run';name.oninput();
 const start=h.element('#starting-champion');start.value='103';start.onchange();
 await h.act('next');assert.match(h.root.innerHTML,/My rotated run/);assert.match(h.root.innerHTML,/Starting champion<\/span><strong>Ahri/);
 await h.act('launch');const c=h.saved().challenges[0];assert.equal(c.name,'My rotated run');assert.deepEqual(c.roster.map(x=>x.key),[103,266]);
});
