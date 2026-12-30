(function(){
'use strict';
const KEY='personal-web-tools:pallet-counter:state:v1',FORMAT='personal-web-tools/pallet-counter',LOCK=KEY+':write',LIMIT=999999,MAX_ROWS=9999,GAP_MS=180000;
function parseQty(v){const s=String(v);if(!/^[0-9]{1,6}$/.test(s))return null;const n=Number(s);return n>0&&n<=LIMIT?n:null;}
const validTime=v=>v===null||Number.isSafeInteger(v)&&v>=0&&v<=8640000000000000;
const validGap=v=>v===null||Number.isSafeInteger(v)&&v>GAP_MS&&v<=8640000000000000;
const validRow=r=>r&&Number.isInteger(r.qty)&&r.qty>0&&r.qty<=LIMIT&&typeof r.checked==='boolean'&&validTime(r.registeredAt)&&validGap(r.gapMs)&&typeof r.gapAcknowledged==='boolean'&&(r.gapMs===null?!r.gapAcknowledged:r.registeredAt!==null);
function decode(raw,legacy=false){const obj=JSON.parse(raw);let a;if(legacy&&Array.isArray(obj)){a=obj.map(r=>({qty:r?.qty,checked:r?.checked,registeredAt:null,gapMs:null,gapAcknowledged:false}));}else{if(!obj||obj.format!==FORMAT||obj.version!==1||typeof obj.revision!=='string'||!obj.revision)throw Error('Invalid data');a=obj.rows;}if(!Array.isArray(a)||a.length>MAX_ROWS||!a.every(validRow))throw Error('Invalid data');return a.map(r=>({qty:r.qty,checked:r.checked,registeredAt:r.registeredAt,gapMs:r.gapMs,gapAcknowledged:r.gapAcknowledged}));}
function encode(rows){return JSON.stringify({format:FORMAT,version:1,revision:globalThis.crypto.randomUUID(),rows});}
function totals(rows){let sum=0,checked=0,checkedQty=0;for(const r of rows){sum+=r.qty;if(r.checked){checked++;checkedQty+=r.qty;}}return {pallets:rows.length,sum,checked,checkedQty};}
function add(rows,q,now=Date.now()){const last=rows.at(-1)?.registeredAt;const elapsed=last==null?null:now-last;return Number.isInteger(q)&&q>0&&q<=LIMIT&&rows.length<MAX_ROWS?[...rows,{qty:q,checked:false,registeredAt:now,gapMs:elapsed>GAP_MS?elapsed:null,gapAcknowledged:false}]:rows;}
function toggle(rows,i){return rows[i]?rows.map((r,j)=>j===i?{...r,checked:!r.checked}:r):rows;}
function revise(rows,i,q){return rows[i]&&Number.isInteger(q)&&q>0&&q<=LIMIT?rows.map((r,j)=>j===i?{...r,qty:q,checked:r.qty===q?r.checked:false}:r):rows;}
function remove(rows,i){return rows[i]?rows.filter((_,j)=>i!==j):rows;}
function appendDigit(draft,d,replace=false){if(!/^[0-9]$/.test(d))return draft;let s=replace?'':draft;s=s==='0'?d:s+d;return s.length<=6?s:draft;}
if(typeof module!=='undefined')module.exports={parseQty,decode,encode,totals,add,toggle,revise,remove,appendDigit};
if(typeof document==='undefined')return;
const $=id=>document.getElementById(id),fmt=n=>n.toLocaleString('ja-JP');
let rows=[],mode='add',addDraft='',editDraft='',editIndex=-1,replace=false,storageOk=true,corrupt=false,storedRaw=null,busy=false;
function readStored(){let raw;try{raw=localStorage.getItem(KEY);}catch{storageOk=false;throw Error('保存領域を読めません');}try{const decoded=raw===null?[]:decode(raw);return {raw,decoded};}catch{corrupt=true;storageOk=false;throw Error('保存データを読めません');}}
try{const v=readStored();storedRaw=v.raw;rows=v.decoded;}catch{}
if(!navigator.locks)storageOk=false;
function status(){const el=$('saveStatus');el.textContent=busy?'保存中（お待ちください）':corrupt?'保存読込エラー':!storageOk?'保存不可':'端末内保存済み';el.style.color=storageOk&&!corrupt?'':'#ffb0aa';document.querySelectorAll('#keys button,#correctionActions button,#reviewPanel button,#grid button,#inputMode,#reviewMode,#settings,#dataDialog button').forEach(b=>{if(busy){if(!b.disabled)b.dataset.busyDisabled='true';b.disabled=true;}else if(b.dataset.busyDisabled==='true'){b.disabled=false;delete b.dataset.busyDisabled;}});if(!busy){updateMode();renderGaps();}}
function notifyError(msg){if($('dataDialog').open)$('dataNotice').textContent=msg;else if(isInput())entryNotice(msg,true);else reviewNotice(msg);}
function resync(){try{const v=readStored();if(v.raw===storedRaw&&!corrupt)return;rows=v.decoded;storedRaw=v.raw;corrupt=false;storageOk=!!navigator.locks;addDraft='';editDraft='';replace=false;editIndex=-1;mode='review';redraw();updateMode();renderGaps();status();notifyError('別の画面の保存内容を読み込みました。入力・訂正を中止しました。再確認してください。');}catch(e){status();notifyError('保存を読み込めません。記録を変更しません。');}}
async function mutate(next,done){if(busy)return;if(corrupt||!navigator.locks){notifyError('保存領域を安全に更新できません。この端末では登録を停止します。');return;}busy=true;status();const expected=storedRaw;
 try{await navigator.locks.request(LOCK,async()=>{const current=readStored();if(current.raw!==expected){resync();return;}
 const candidate=next(rows);if(candidate===rows)return;const raw=encode(candidate);decode(raw);
 localStorage.setItem(KEY,raw);rows=candidate;storedRaw=raw;storageOk=true;done();renderGaps();
 });}catch(e){storageOk=false;notifyError('保存に失敗しました。確定していません。入力内容を確認し、再試行してください。');}
 finally{busy=false;status();}}

const isInput=()=>mode==='add'||mode==='edit';
const draft=()=>mode==='edit'?editDraft:addDraft;
function setDraft(val){if(mode==='edit')editDraft=val;else addDraft=val;}
function entryNotice(msg,error=false){$('entryNote').textContent=msg;$('entryNote').classList.toggle('error',error);}
function reviewNotice(msg){$('reviewNote').textContent=msg;}
function summary(){const t=totals(rows);$('pallets').textContent=fmt(t.pallets);$('packages').textContent=fmt(t.sum);$('checkedCount').textContent='確認 '+fmt(t.checked)+' / '+fmt(t.pallets)+'枚';$('checkedCount').title='確認済み個口数：'+fmt(t.checkedQty);$('empty').hidden=!!rows.length;
$('editMode').disabled=!rows.length;$('undoLast').disabled=!rows.length;$('clearChecks').disabled=!t.checked;$('reset').disabled=!rows.length&&!corrupt;}
function renderTile(b,r,i){b.className='tile'+(r.checked?' checked':'')+(r.gapMs&&!r.gapAcknowledged?' gap':'')+(mode==='edit'&&i===editIndex?' selected':'');b.disabled=mode==='add'||mode==='edit';b.setAttribute('aria-pressed',String(r.checked));b.setAttribute('aria-label','パレット'+(i+1)+'、'+r.qty+'個口、'+(r.checked?'確認済み':'未確認'));b.children[0].textContent='No. '+(i+1);b.children[1].textContent=fmt(r.qty);b.children[2].textContent=r.checked?'✓ 確認済':'未確認';b.children[3].textContent=r.registeredAt===null?'時刻なし':new Date(r.registeredAt).toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'});b.children[4].hidden=!r.gapMs||r.gapAcknowledged;b.children[4].textContent='間隔確認';}
function makeTile(r,i){const b=document.createElement('button');b.type='button';b.dataset.index=String(i);for(const c of ['tile-num','tile-value','tile-state','tile-time','tile-gap']){const el=document.createElement('span');el.className=c;b.append(el);}renderTile(b,r,i);return b;}
function redraw(){const frag=document.createDocumentFragment();rows.forEach((r,i)=>frag.append(makeTile(r,i)));$('grid').replaceChildren(frag);summary();}
function renderDraft(){const d=draft();$('draft').textContent=d===''?'—':fmt(Number(d));$('draft').classList.toggle('placeholder',d==='');$('draft').classList.toggle('replace',mode==='edit'&&replace);$('entryLabel').textContent=mode==='edit'?'No. '+(editIndex+1)+' を訂正（'+rows[editIndex].qty+'個口）':fmt(rows.length+1)+'枚目の個口数';$('enterLabel').textContent=mode==='edit'?'訂正保存':'登録';for(const n of [12,16]){$('quick'+n).setAttribute('aria-label',n+'個口'+(mode==='edit'?'に即時訂正':'を即時登録'));$('quick'+n).querySelector('span').textContent=mode==='edit'?'即訂正':'即登録';}$('enter').disabled=parseQty(d)===null;}
function updateMode(){
 $('inputMode').setAttribute('aria-pressed',String(mode==='add'));$('reviewMode').setAttribute('aria-pressed',String(mode!=='add'));$('inputMode').disabled=mode==='edit';$('reviewMode').disabled=mode==='edit';
 $('keyPanel').hidden=!isInput();$('reviewPanel').hidden=isInput();$('correctionActions').hidden=mode!=='edit';$('editMode').classList.toggle('active',mode==='pick');$('editMode').textContent=mode==='pick'?'訂正を終了':'個口を訂正';
 $('boardHint').textContent=mode==='add'?'入力した順番に並びます':mode==='pick'?'訂正したいパレットをタップ':mode==='edit'?'選択したパレットを訂正中':'タップして確認済み（緑）に切り替え';
 $('boardHint').classList.toggle('warn',mode==='pick'||mode==='edit');$('empty').textContent=mode==='add'?'テンキーで個口を入力し、Enterで登録してください。':'入力されたパレットはありません。';
 for(const b of $('grid').children)renderTile(b,rows[Number(b.dataset.index)],Number(b.dataset.index));summary();if(isInput())renderDraft();
}
function selectMode(next){if(mode==='edit'||busy)return;mode=next;updateMode();if(next==='add'){entryNotice('12・16は即登録。ほかは数字入力＋Enter。');$('board').scrollTop=$('board').scrollHeight;}else{reviewNotice('確認したパレットをタップすると緑色に切り替わります。');$('board').scrollTop=0;}}
function digit(d){if(!isInput()||busy)return;setDraft(appendDigit(draft(),d,mode==='edit'&&replace));replace=false;renderDraft();}
function back(){if(!isInput()||busy)return;setDraft(draft().slice(0,-1));replace=false;renderDraft();}
function clear(){if(!isInput()||busy)return;setDraft('');replace=false;renderDraft();}
function quickCommit(q){if(!isInput()||busy)return;setDraft(String(q));replace=false;renderDraft();commit();}
function finishEdit(msg){editIndex=-1;editDraft='';replace=false;mode='review';redraw();updateMode();reviewNotice(msg);}
function commit(){if(!isInput()||busy)return;const q=parseQty(draft());if(q===null){entryNotice('1～999999の整数を入力してください',true);return;}
 if(mode==='add'){if(rows.length>=MAX_ROWS){entryNotice('登録上限です。照合後にリセットしてください。',true);return;}const now=Date.now();mutate(r=>add(r,q,now),()=>{addDraft='';$('grid').append(makeTile(rows.at(-1),rows.length-1));summary();renderDraft();entryNotice('No. '+rows.length+'：'+fmt(q)+'個口を登録'+(rows.at(-1).gapMs?'。登録間隔を確認してください。':''));$('board').scrollTop=$('board').scrollHeight;});return;}
 const i=editIndex;const changed=rows[i].qty!==q;mutate(r=>revise(r,i,q),()=>finishEdit(changed?'No. '+(i+1)+' を訂正しました。再確認してください。':'No. '+(i+1)+' の数量に変更なし。'));
}
$('keys').addEventListener('click',e=>{const b=e.target.closest('button[data-digit]');if(b)digit(b.dataset.digit);});
$('quick12').addEventListener('click',()=>quickCommit(12));$('quick16').addEventListener('click',()=>quickCommit(16));
$('back').addEventListener('click',back);$('clear').addEventListener('click',clear);$('enter').addEventListener('click',commit);
$('inputMode').addEventListener('click',()=>selectMode('add'));$('reviewMode').addEventListener('click',()=>selectMode('review'));
$('grid').addEventListener('click',e=>{const b=e.target.closest('button[data-index]');if(busy||!b||!$('grid').contains(b))return;const i=Number(b.dataset.index);if(!rows[i])return;
 if(mode==='review'){mutate(r=>toggle(r,i),()=>{renderTile(b,rows[i],i);summary();reviewNotice('No. '+(i+1)+(rows[i].checked?' を確認済みにしました':' のチェックを解除しました'));});}
 else if(mode==='pick'){editIndex=i;editDraft=String(rows[i].qty);replace=true;mode='edit';updateMode();entryNotice('数字で上書き＋Enter。または12・16で即訂正。');$('grid').children[i].scrollIntoView({block:'nearest'});}
});
$('editMode').addEventListener('click',()=>{if(busy)return;mode=mode==='pick'?'review':'pick';updateMode();reviewNotice(mode==='pick'?'対象のパレットを選んでください。':'タップして確認済みにする');});
$('cancelEdit').addEventListener('click',()=>{if(!busy)finishEdit('訂正を取り消しました。');});
$('removeEntry').addEventListener('click',()=>{if(busy||!rows[editIndex]||!confirm('No. '+(editIndex+1)+' のパレットを削除しますか？'))return;const i=editIndex;mutate(r=>remove(r,i),()=>finishEdit('パレットを1枚削除しました。'));});
$('undoLast').addEventListener('click',()=>{if(busy||!rows.length||!confirm('最後のパレット（'+fmt(rows.at(-1).qty)+'個口）を取り消しますか？'))return;mutate(r=>r.slice(0,-1),()=>{redraw();updateMode();reviewNotice('最後の入力を取り消しました。');});});
$('clearChecks').addEventListener('click',()=>{if(busy||!confirm('個口数は残し、すべてのチェックを解除しますか？'))return;mutate(r=>r.map(x=>({...x,checked:false})),()=>{redraw();reviewNotice('チェックを全解除しました。');});});
$('reset').addEventListener('click',()=>{const t=totals(rows);if(busy||!confirm(fmt(t.pallets)+'枚・'+fmt(t.sum)+'個口をすべて消去しますか？'))return;mutate(()=>[],()=>{addDraft='';mode='add';redraw();updateMode();entryNotice('新しい集計を開始。');});});
document.addEventListener('keydown',e=>{if(busy||$('dataDialog').open||e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return;if(e.key==='Escape'&&mode==='edit'){e.preventDefault();finishEdit('訂正を取り消しました。');return;}if(!isInput()||busy)return;if(/^[0-9]$/.test(e.key)){e.preventDefault();digit(e.key);}else if(e.key==='Backspace'){e.preventDefault();back();}else if(e.key==='Delete'){e.preventDefault();clear();}else if(e.key==='Enter'){if(e.target instanceof HTMLButtonElement&&['cancelEdit','removeEntry'].includes(e.target.id))return;if(parseQty(draft())===null&&e.target instanceof HTMLButtonElement&&['inputMode','reviewMode'].includes(e.target.id))return;e.preventDefault();if(!e.repeat)commit();}});
window.addEventListener('storage',e=>{if((e.key===KEY||e.key===null)&&!busy)resync();});
window.addEventListener('focus',()=>{if(!busy)resync();});
function renderGaps(){const list=$('gapList');list.replaceChildren();rows.forEach((r,i)=>{if(!r.gapMs)return;const b=document.createElement('button');b.type='button';b.textContent='No. '+(i+1)+' 登録間隔 '+Math.floor(r.gapMs/60000)+'分'+Math.floor(r.gapMs/1000%60)+'秒 '+(r.gapAcknowledged?'（確認済）':'（確認する）');b.disabled=r.gapAcknowledged;b.onclick=()=>mutate(a=>a.map((x,j)=>i===j?{...x,gapAcknowledged:true}:x),()=>{redraw();updateMode();});list.append(b);});if(!list.children.length)list.textContent='確認候補なし';}
$('settings').addEventListener('click',()=>{if(busy)return;syncSW();renderGaps();$('dataNotice').textContent='';$('dataDialog').showModal();});
$('closeSettings').addEventListener('click',()=>$('dataDialog').close());
$('exportJson').addEventListener('click',()=>{if(busy)return;let file;try{const raw=localStorage.getItem(KEY);if(raw!==null){file=raw;}else file=encode([]);}catch{$('dataNotice').textContent='保存データを読み込めません。退避できませんでした。';return;}const url=URL.createObjectURL(new Blob([file],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='pallet-counter-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);$('dataNotice').textContent='退避ファイルのダウンロードを開始しました。保存先を確認してください。';});
$('importJson').addEventListener('click',()=>{if(busy)return;if(rows.length||corrupt){$('dataNotice').textContent='既存データを上書きしません。正常な空の集計を用意してください。';return;}$('importFile').click();});
$('importFile').addEventListener('change',async e=>{const f=e.target.files[0];e.target.value='';if(!f||busy)return;if(f.size>3000000){$('dataNotice').textContent='ファイルが大きすぎます。';return;}let imported;try{imported=decode(await f.text(),true);}catch{$('dataNotice').textContent='形式が正しくありません。記録は変更していません。';return;}if(rows.length||busy||corrupt){$('dataNotice').textContent='現在の記録は上書きしません。';return;}const t=totals(imported);if(!confirm(t.pallets+'枚・'+t.sum+'個口を復元しますか？'))return;mutate(r=>{if(r.length)throw Error('not empty');return imported;},()=>{addDraft='';editDraft='';editIndex=-1;mode='review';redraw();updateMode();$('dataNotice').textContent='復元しました。内容を照合してください。';});});
let swReg=null,applyRequested=false;
function offlineStatus(msg){$('offlineStatus').textContent=msg;}
let readinessCheck=0;
function syncSW(){if(!swReg)return;$('applyUpdate').hidden=!swReg.waiting;const worker=navigator.serviceWorker.controller;const seq=++readinessCheck;if(!worker){offlineStatus('オフライン準備中…');return;}offlineStatus('保存済みのオフライン資材を確認中…');const ch=new MessageChannel();const t=setTimeout(()=>{ch.port1.close();if(seq===readinessCheck)offlineStatus('オフライン準備を確認できません。');},5000);ch.port1.onmessage=e=>{clearTimeout(t);ch.port1.close();if(seq!==readinessCheck)return;offlineStatus(e.data?.ready?(swReg.waiting?'オフライン準備完了（更新待ち）':'オフライン準備完了'):'オフライン資材不足。再接続して更新を確認してください。');};worker.postMessage({type:'CHECK_READY'},[ch.port2]);}
if('serviceWorker' in navigator&&window.isSecureContext){
 navigator.serviceWorker.addEventListener('controllerchange',()=>{syncSW();if(applyRequested)location.reload();});
 navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).then(reg=>{swReg=reg;syncSW();reg.addEventListener('updatefound',()=>{const w=reg.installing;w?.addEventListener('statechange',()=>{syncSW();if(w.state==='redundant'&&!navigator.serviceWorker.controller)offlineStatus('オフライン準備失敗。再接続して更新確認してください。');});});navigator.serviceWorker.ready.then(syncSW);}).catch(()=>offlineStatus('オフライン準備失敗。再接続して更新確認してください。'));
}else offlineStatus('この配信方法ではオフライン化できません。');
$('refreshApp').addEventListener('click',async()=>{if(!swReg){offlineStatus('更新確認できません。接続を確認してください。');return;}try{await swReg.update();syncSW();}catch{offlineStatus('オフライン中、または更新確認に失敗しました。');}});
$('applyUpdate').addEventListener('click',()=>{if(busy||mode==='edit'||mode==='pick'||addDraft||editDraft){$('dataNotice').textContent='登録・訂正を完了してから更新してください。';return;}if(!swReg?.waiting)return;if(!confirm('作業を中断して更新しますか？登録済み記録は保持されます。'))return;applyRequested=true;swReg.waiting.postMessage({type:'APPLY_UPDATE'});});
redraw();updateMode();status();renderGaps();if(corrupt)entryNotice('保存データを読み込めません。記録の更新を停止しました。',true);else if(!storageOk)entryNotice('端末内保存を利用できません。入力の確定を停止しました。',true);
})();
