const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
class El{
  constructor(){this.textContent='';this.value='';this.innerHTML='';this.disabled=false;this.children=[];this.style={};this.classList={toggle(){},add(){},remove(){},contains(){return true;}}}
  append(el){this.children.push(el)}
  querySelector(){return new El()}
  scrollIntoView(){} focus(){} blur(){} click(){}
}
const els=new Map(),get=id=>{if(!els.has(id))els.set(id,new El());return els.get(id)};
const store=new Map(),events=new Map();
let fail=false;
const sandbox={
 console, structuredClone, Date, Math, Map, Set, JSON, Number, String, RegExp, Promise, Error, URL, Blob,
 navigator:{locks:{request:(_,opts,cb)=>cb({})}},
 localStorage:{getItem:key=>store.get(key)??null,setItem:(k,v)=>{if(fail)throw Error('quota');store.set(k,v)}},
 window:{addEventListener:(n,cb)=>events.set(n,cb)},document:{getElementById:get,createElement:()=>new El(),querySelectorAll:()=>[],addEventListener:()=>{},visibilityState:'visible',body:{style:{}}},
 confirm:()=>true,setTimeout:()=>{},clearTimeout:()=>{},setInterval:()=>{},
};
vm.createContext(sandbox);vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../app.js'),'utf8'),sandbox);
const run=js=>vm.runInContext(js,sandbox), json=js=>JSON.parse(run('JSON.stringify('+js+')'));
assert(run('canWrite()'),'writer lock');
assert.equal(run('state.plans.length'),0);
assert.equal(run("parsePlans('container,sku,qty,ref\\nFICTION-A,0007,30,TEST')[0].items[0][0]"),'0007');
assert.throws(()=>run("parsePlans('A,SKU-1,2,X\\nA,sku1,3,X')"),/重複/);
assert.throws(()=>run("parsePlans('A,001,0,X')"),/正の整数/);
assert.throws(()=>run("parsePlans('A,001,1.5,X')"),/整数/);
assert.equal(run("csvField('=1+1')"), "\"'=1+1\"");
assert.equal(run("esc('<img src=x>')"),'&lt;img src=x&gt;');
run("tx(()=>{state.plans=parsePlans('A,0007,30,TEST\\nA,0070,48,TEST\\nB,X07,15,TEST');state.containers=state.plans.map(newContainer)});render()");
run("commit(12);commit(16)");assert.equal(run('sum(skuRows())'),28);assert.equal(run('active().length'),2);
run("selected=1;$('checkBtn').onclick()");assert(run('d().p[0].checked'));
const at=run('d().p[0].at');
run("selected=1;commit(15)");assert.equal(run('sum(skuRows())'),31);assert.equal(run('d().p[0].at'),at);assert(!run('d().p[0].checked'));
assert(run('selectSku(1)'));run("commit(15)");assert.equal(run('sum(skuRows())'),15);
run("$('container').onchange({target:{value:'1'}});commit(15)");assert.equal(run('sum(skuRows())'),15);assert.equal(run('state.containers[0].running'),false);
const saved=run('rawSaved');
run("readSaved()");assert.equal(run('sum(skuRows())'),15);
assert.equal(run('rawSaved'),saved);
run("tx(()=>{d().anchor=Date.now()-325000;d().uncertain=true;d().fromStart=false});tick()");
assert(run('d().gaps.length===1&&d().gaps[0].reason.includes("不確実")'));
run("commit(12)");assert.equal(run('d().samples.length'),0);assert.equal(run('d().gaps[0].end!==null'),true);
run("pause()");assert(!run('d().running'));
const beforeDemo=run('rawSaved');run("$('demoBtn').onclick();commit(16);$('leaveDemo').onclick()");assert.equal(run('rawSaved'),beforeDemo);
const before=run('rawSaved'),qty=run('sum(skuRows())');fail=true;run("commit(12)");assert.equal(run('rawSaved'),before);assert.equal(run('sum(skuRows())'),qty);assert(run('saveBlocked'));
fail=false;run("readSaved()");assert(run('canWrite()'));assert.equal(run('sum(skuRows())'),qty);
const validated=run("validateState(JSON.parse(rawSaved).state).plans.length");assert.equal(validated,2);
assert.throws(()=>run("validateState({...real,plans:[]})"),/保存形式/);
console.log('PASS: CSV validation, leading zeros, duplicate refusal, escaping, commit/edit/recheck, original time, SKU/container separation, persisted reload, uncertain gap, demo isolation, quota rollback, strict restore schema (mock storage/DOM)');
