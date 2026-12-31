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
 console, crypto, TextDecoder, TextEncoder, structuredClone, Date, Math, Map, Set, JSON, Number, String, RegExp, Promise, Error, URL, Blob,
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
run("tx(()=>{state.plans=parsePlans('A,0007,30,TEST\\nA,0070,48,TEST\\nB,X07,15,TEST').map(p=>storedPlan(p,1));state.containers=state.plans.map(newContainer)});render()");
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

const parse=text=>run('parsePlans('+JSON.stringify(text)+')');
assert.equal(parse('\ufeff container , sku , qty \r\nX,"00,1""A",4')[0].items[0][0],'00,1"A');
for(const csv of ['container,sku,qty,unit\nX,S,1,PCS','container,sku,qty,unit\nX,S,1,CTN',
  'id,sku,qty\nX,S,1','container,sku,qty\nX,S,1,R','X,S,1\nX,Z,2,R','X,"S,2','X,S",2',
  'X,S,10000000','X,S,','X,S,1\n,,','X,�,1','[{"id":"X","items":[[1,1]]}]',
  '[{"id":"X","items":[["S",1]],"unit":"PCS"}]'])assert.throws(()=>parse(csv),csv);
assert.throws(()=>run('decodePlan(new Uint8Array([0x81]))'),/復号/);
assert.throws(()=>run("decodePlan(new TextEncoder().encode('�'))"),/置換/);
assert.throws(()=>run('decodePlan(new Uint8Array([0xc2,0xa2]))'),/曖昧/);
assert.equal(run("decodePlan(new Uint8Array([0xc2,0xa2]),'utf-8')"),'¢');
assert.equal(run("decodePlan(new Uint8Array([0x93,0xfa,0x96,0x7b]),'shift_jis')"),'日本');
assert.equal(run("decodePlan(new Uint8Array([239,187,191,0xc2,0xa2]))"),'¢');
assert.match(run("refWarning(parsePlans('Z,S,1,A\\nZ,S,1,B'))"),/別ref/);
assert.match(run("refWarning(parsePlans('A,S,1'))"),/別ref/);
const truePlan=parse('Z,A,2\nZ,B,3')[0], swapped=parse('Z,A,3\nZ,B,2')[0];
const total=p=>p.items.reduce((s,r)=>s+r[1],0);
assert.equal(total(truePlan),total(swapped)); // Syntax and total cannot detect a swapped allocation.
assert.notDeepEqual(truePlan.items,swapped.items);

run("entry='1';$('correctPlan').onclick()");
assert.equal(run('correcting'),null);
run("entry='';pause();$('correctPlan').onclick()");
assert.equal(run('correcting'),null);
run("pause();$('correctPlan').onclick();$('source').value='v2';$('reason').value='訂正';$('planText').value='B,X07,30,TEST\\nB,NEW,3,TEST';$('previewPlan').onclick()");
assert.match(get('planPreview').textContent,/15 → 30/);
const unchanged=run('rawSaved');
run("$('planText').value='B,X07,300,TEST';$('importPlan').onclick()");
assert.equal(run('rawSaved'),unchanged);
run("$('previewPlan').onclick()");
sandbox.confirm=()=>false;
run("$('importPlan').onclick()");
assert.equal(run('rawSaved'),unchanged);
sandbox.confirm=()=>true;
run("$('importPlan').onclick()");
assert.equal(run('c().items[0][1]'),300);
assert.equal(run('c().changes[0].before.items[0][1]'),15);
assert.throws(()=>run('const damaged=cp(state);damaged.plans[1].changes[0].after.id="changed";validateState(damaged)'),/訂正履歴/);
assert.throws(()=>run('const duplicate=cp(state);duplicate.plans[1].uid=duplicate.plans[0].uid;validateState(duplicate)'),/重複/);
assert.throws(()=>run('readBackup(JSON.stringify({app:APP,version:1,state:state}))'),/退避形式/);
assert.throws(()=>run('const oversized=cp(state);oversized.containers[0].events.push(...Array(5300).fill({type:"X",at:1,detail:"X".repeat(1000)}));recordFor(oversized,1)'),/上限/);
const key=run('KEY');
store.set(key,'invalid');
run('readSaved();commit(12)');
assert(!run('canWrite()'));assert.equal(store.get(key),'invalid');
console.log('PASS: strict CSV, bytes, ambiguous encoding, unit, equal totals, refs, interruption, preview changes, audit, duplicate IDs, capacity and unreadable storage');

// Legacy data must survive independently of the stricter plan import path.
const legacy=json('({...fresh(),schema:1,plans:[{id:"C",ref:"R",items:[["A",1]]}],containers:[newContainer()]})');
legacy.plans[0].items[0][0]='A\ufeffB';
legacy.containers[0].events.push({type:'登録確認',at:1,detail:'原文�\ufeff'});
sandbox.legacy=legacy;
assert.throws(()=>parse('C,A\ufeffB,1,R'));
assert.throws(()=>parse('C,A,1,R\ufeff'));
assert(run('needsReview(validateState(legacy).plans[0])'));
assert.deepEqual(json('readBackup(backupText(validateState(legacy))).containers'),legacy.containers);
assert.deepEqual(json('readBackup(backupText(validateState(legacy))).plans[0].items'),legacy.plans[0].items);
store.delete(key);
run("readSaved();$('planText').value='C,X,1,R';$('previewPlan').onclick();$('importPlan').onclick()");
function correct(sku){
  get('correctPlan').onclick();
  get('source').value='rev';get('reason').value='照合';get('planText').value='C,'+sku+',1,R';
  get('previewPlan').onclick();get('importPlan').onclick();
  assert.equal(get('planError').textContent,'');
}
correct('Y');correct('X'); // no earlier pallet for X
run('commit(1);pause()');
assert.equal(run('d().p[0].origin.version'),3);
correct('Z');correct('W'); // legitimate later changes with retired X
assert.equal(run('readBackup(backupText(state)).containers[0].p[0].origin.version'),3);
assert.throws(()=>run('const ended=cp(state);ended.containers[0].finished=true;validateState(ended)'),/終了/);
assert.throws(()=>run('const conflict=cp(state);conflict.containers[0].p[0].origin.ref="Q";validateState(conflict)'),/登録時計画/);
assert.throws(()=>run('const moved=cp(state);moved.containers[0].p[0].sku="W";validateState(moved)'),/登録履歴/);
assert.throws(()=>run('const lost=cp(state);lost.containers[0].events.pop();validateState(lost)'),/変更履歴/);
console.log('PASS: BOM and legacy event text, safe reintroduction before first registration, subsequent corrections, incompatible snapshots');

// Replay also applies to older schema 2 data without structured event IDs.
const history=json('state');
const validateHistory=mutate=>{
  sandbox.copy=structuredClone(history);
  mutate(sandbox.copy.containers[0]);
  return run('validateState(copy)');
};
assert.doesNotThrow(()=>validateHistory(x=>x.events.forEach(e=>delete e.palletId)));
assert.throws(()=>validateHistory(x=>x.p.pop()),/パレット/);
for(const field of ['checked','deleted','edited']){
  assert.throws(()=>validateHistory(x=>x.p[0][field]=!x.p[0][field]),/変更履歴/);
}
assert.throws(()=>validateHistory(x=>x.p[0].qty=99),/変更履歴/);
assert.throws(()=>validateHistory(x=>x.events=x.events.filter(e=>e.type!=='登録')),/件数/);
assert.throws(()=>validateHistory(x=>x.events.find(e=>e.type==='登録').palletId=2),/履歴/);
assert.throws(()=>validateHistory(x=>x.events.push({type:'旧SKU照合取消',detail:'P1 X × 1 ／ ',at:1})),/理由/);
assert.throws(()=>validateHistory(x=>{
  x.p[0].deleted=true;
  x.events.push({type:'取消',detail:'P01 X × 1',at:1});
}),/理由/);
assert.doesNotThrow(()=>validateHistory(x=>{
  x.p[0].deleted=true;
  x.events.push({type:'旧SKU照合取消',detail:'P1 X × 1 ／ 照合済み',at:1});
}));
assert.throws(()=>validateHistory(x=>{
  x.p[0].deleted=true;
  x.events.push({type:'旧SKU照合取消',detail:'P1 X × 1 ／ 照合済み',at:1},
    {type:'再確認',detail:'P01 確認済み',at:1});
}),/取消後/);
console.log('PASS: bidirectional pallet history, edit/check/cancel flags, old schema 2, missing rows and retired reasons');
