'use strict';
/* UI は提供された SKU一覧版を維持。元資料のデータは含めない。 */
const $=id=>document.getElementById(id), KEY='personal-web-tools:container-inspection:v1', LOCK=KEY+':writer', APP='container-inspection';
const newContainer=()=>({p:[],events:[],gaps:[],samples:[],running:false,anchor:null,acked:false,activeGap:null,next:1,sku:0,finished:false,fromStart:true,uncertain:false});
const fresh=()=>({schema:2,ci:0,base:180,mult:2.2,plans:[],containers:[]});
const DEMO_PLANS=[{id:'FICTIONAL-DEMO-A',ref:'SYNTHETIC',items:[['EXAMPLE-X07',30],['EXAMPLE-X70',48],['EXAMPLE-Y01',19]]},{id:'FICTIONAL-DEMO-B',ref:'SYNTHETIC',items:[['EXAMPLE-X07',24],['EXAMPLE-X70',32],['EXAMPLE-Z01',14]]}];
const cp=v=>structuredClone(v), esc=v=>String(v??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
const isInt=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const ts=n=>isInt(n,0,8640000000000000), storedString=(v,min,max)=>typeof v==='string'&&v.length>=min&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const suspect=v=>/[\ufffd\ufeff]/.test(v);
const str=(v,min,max)=>storedString(v,min,max)&&!suspect(v);
const needsReview=p=>!!p&&(p.historyReview||suspect(p.id)||suspect(p.ref)||p.items.some(([sku])=>suspect(sku)));
const planKey=p=>JSON.stringify([p.id,p.ref]);
const normSKU=v=>String(v).normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu,'');
function normalizePlan(v,check=str) {
  if(!v||!check(v.id,1,100)||!check(v.ref===undefined?'':v.ref,0,100)||!Array.isArray(v.items)||!v.items.length||v.items.length>1000)throw Error('コンテナ・SKU・数量の形式をご確認ください。');
  const id=v.id.trim(),ref=(v.ref??'').trim(), seen=new Set(),items=[];
  if(!id)throw Error('コンテナ番号が空です。');
  for(const row of v.items){
    if(!Array.isArray(row)||row.length!==2||!check(row[0],1,120)||!isInt(row[1],1,9999999))throw Error('SKUと予定数を確認してください（正の整数）');
    const sku=row[0].trim(), n=normSKU(sku);
    if(!sku||!n||seen.has(n))throw Error('同じコンテナ内に重複したSKUがあります。');
    seen.add(n);items.push([sku,row[1]]);
  }
  return {id,ref,items};
}
// The public plan format never supplies identity or audit metadata.
function savedSnapshot(p){
  const current=normalizePlan(p,storedString);
  if(p.id!==current.id||p.ref!==current.ref||p.items.some(([name],i)=>name!==current.items[i][0]))
    throw Error('保存済みの計画に正規形式でない値があります。');
  return current;
}
function storedPlan(p, schema) {
  const current=savedSnapshot(p);
  if (schema === 1) {
    if ('uid' in p || 'changes' in p) throw Error('旧形式に訂正情報が混在しています。');
    return {...current, uid:'legacy:'+planKey(current), changes:[]};
  }
  if (!storedString(p.uid,1,500) || !Array.isArray(p.changes)) throw Error('内部計画ID・訂正履歴が不正です。');
  const changes = p.changes.map(r => {
    if (!r || !ts(r.at) || !str(r.source,1,100) || !r.source.trim() ||
        !str(r.reason,1,300) || !r.reason.trim() || r.confirmed !== true || typeof r.wasFinished !== 'boolean') {
      throw Error('訂正履歴が不正です。');
    }
    return {before:savedSnapshot(r.before), after:savedSnapshot(r.after), source:r.source,
      reason:r.reason, at:r.at, confirmed:true, wasFinished:r.wasFinished};
  });
  changes.forEach((r,i) => {
    if (JSON.stringify(r.after) !== JSON.stringify(changes[i+1]?.before ?? current))
      throw Error('訂正履歴と予定が一致しません。');
  });
  return {...current, uid:p.uid, changes};
}

const BACKUP_LIMIT = 32000000;
const STORAGE_LIMIT = 5242880;
function recordFor(value, rev) {
  const valid = validateState(value);
  const record = JSON.stringify({app:APP,revision:rev,state:valid});
  if (record.length + KEY.length > STORAGE_LIMIT)
    throw Error('端末保存の上限を超えます。退避ファイルを保管し、空の別環境を使用してください。');
  return {valid, record};
}

let failure = '';
function saveFailure(count, message) {
  failure = '未保存 '+count+'件。'+message+' 元の記録を保持。保存できない場合は手書きで記録してください。';
  status();
  return failure;
}
// Replay in append order: device time may repeat or move backwards. Read the
// pallet number first, then match the literal SKU (which may contain delimiters).
const palletEvents=new Set(['登録','数量修正','再確認','取消','旧SKU照合取消']);
// The original retired-pallet action uses unpadded IDs, unlike regular edits.
const retiredPrefix=(id,sku,qty)=>'P'+id+' '+sku+' × '+qty+' ／ ';
function eventQty(detail,prefix){
  const suffix=detail.slice(prefix.length);
  if(!detail.startsWith(prefix)||!/^[1-9]\d{0,3}$/.test(suffix))
    throw Error('登録履歴のSKUまたは数量が一致しません。');
  return Number(suffix);
}
function replayPallets(plan,x){
  const versions=[...plan.changes.map(r=>r.before),plan];
  const names=versions.map(v=>new Set(v.items.map(([sku])=>sku)));
  const pallets=new Map(x.p.map(p=>[p.id,p]));
  const replay=new Map();
  const lastStart=new Map();
  names.forEach((set,i)=>{
    for(const sku of set)if(!names[i-1]?.has(sku))lastStart.set(sku,i+1);
  });
  let version=1;
  for(const e of x.events){
    if(e.type==='計画訂正'){
      const change=plan.changes[version-1];
      if(!change||change.at!==e.at||e.detail!==change.source+' ／ '+change.reason)
        throw Error('計画訂正と変更履歴が一致しません。');
      version++;
      continue;
    }
    if(!palletEvents.has(e.type))continue;
    const id=Number(/^P(\d+) /.exec(e.detail)?.[1]);
    const p=pallets.get(id);
    if(!p)throw Error('登録履歴に対応するパレットがありません。');
    if(e.palletId!==undefined&&(e.palletId!==id||!p.origin))
      throw Error('登録履歴のパレット番号・登録時計画が一致しません。');
    const tag='P'+pad(id)+' ';
    const item=tag+p.sku;
    const current=names[version-1].has(p.sku);
    const row=replay.get(id);
    if(e.type==='登録'){
      if(row||id!==replay.size+1||e.at!==p.at||!current||version<lastStart.get(p.sku))
        throw Error('登録履歴とSKUが不一致、重複、または旧SKU実績の再使用です。');
      const snapshot=versions[version-1],o=p.origin;
      if(o!==undefined&&(!o||o.uid!==plan.uid||o.version!==version||o.id!==snapshot.id||
          o.ref!==snapshot.ref||o.sku!==p.sku))
        throw Error('パレットの登録時計画・版が一致しません。');
      replay.set(id,{qty:eventQty(e.detail,item+' × '),checked:false,edited:false,deleted:false});
      continue;
    }
    if(!row||row.deleted)throw Error('登録前または取消後の変更履歴があります。');
    if(e.type==='旧SKU照合取消'){
      const prefix=retiredPrefix(id,p.sku,row.qty);
      const reason=e.detail.slice(prefix.length);
      if(current||!e.detail.startsWith(prefix)||!str(reason,1,300)||!reason.trim())
        throw Error('旧SKUの照合取消に対象・数量・理由が必要です。');
      row.deleted=true;
      continue;
    }
    if(!current)throw Error('旧SKUには理由付きの照合取消が必要です。');
    if(e.type==='数量修正'){
      const qty=eventQty(e.detail,item+' '+row.qty+' → ');
      if(qty===row.qty)throw Error('数量修正の前後が同じです。');
      row.qty=qty;
      row.edited=true;
      row.checked=false;
    }else if(e.type==='再確認'){
      if(e.detail!==tag+(row.checked?'確認解除':'確認済み'))
        throw Error('再確認履歴が一致しません。');
      row.checked=!row.checked;
    }else if(e.type==='取消'){
      if(e.detail!==item+' × '+row.qty)throw Error('取消履歴のSKUまたは数量が一致しません。');
      row.deleted=true;
    }
  }
  if(version!==versions.length)throw Error('計画訂正の変更履歴が不足しています。');
  if(replay.size!==pallets.size||x.next!==replay.size+1)
    throw Error('パレットと登録履歴の件数・連番が一致しません。');
  for(const p of x.p){
    if(x.finished&&!p.deleted&&!names.at(-1).has(p.sku))
      throw Error('旧SKUの有効実績が残る計画は終了できません。');
    const row=replay.get(p.id);
    if(row.qty!==p.qty||row.checked!==p.checked||row.edited!==p.edited||row.deleted!==(p.deleted===true))
      throw Error('P'+pad(p.id)+' の数量・再確認・修正・取消が変更履歴と一致しません。');
  }
}

function validateRegistrations(plan,x){
  // Only uncorrected v1 data with no modern registrations can be quarantined.
  // Derive this again on every read. Never trust a review flag in a backup.
  try{replayPallets(plan,x);}
  catch(error){
    if(plan.uid!=='legacy:'+planKey(plan)||plan.changes.length||x.p.some(p=>p.origin!==undefined)||
       x.events.some(e=>e.palletId!==undefined||e.type==='計画訂正'||e.type==='旧SKU照合取消'))throw error;
    plan.historyReview=true;
  }
}

function validateState(v){
  if(!v||![1,2].includes(v.schema)||!Array.isArray(v.plans)||v.plans.length>500||!Array.isArray(v.containers)||v.plans.length!==v.containers.length||!isInt(v.ci,0,Math.max(0,v.plans.length-1))||!isInt(v.base,30,1800)||typeof v.mult!=='number'||!Number.isFinite(v.mult)||v.mult<1.5||v.mult>5)throw Error('保存形式が不正です。');
  const plans=v.plans.map(p=>storedPlan(p,v.schema)), keys=plans.map(planKey);
  if(new Set(plans.map(p=>p.uid)).size!==plans.length)throw Error('重複する内部計画IDです。');
  if(new Set(keys).size!==keys.length)throw Error('重複コンテナがあります。');
  const containers=v.containers.map((x,i)=>{
    if(!x||!Array.isArray(x.p)||!Array.isArray(x.events)||!Array.isArray(x.gaps)||!Array.isArray(x.samples)||!isInt(x.sku,0,plans[i].items.length-1)||!isInt(x.next,1,999999999)||typeof x.running!=='boolean'||typeof x.finished!=='boolean'||(x.anchor!==null&&!ts(x.anchor))||(x.running&&x.anchor===null)||x.running&&x.finished||typeof x.acked!=='boolean'||typeof x.fromStart!=='boolean'||typeof x.uncertain!=='boolean'||!x.samples.every(n=>isInt(n,0,86400000)))throw Error('記録の形式が不正です。');
    const skus=new Set(plans[i].items.map(z=>z[0])),ids=new Set();
    for(const r of plans[i].changes)for(const [name] of r.before.items)skus.add(name);
    for(const p of x.p){
      if(!p||!isInt(p.id,1,x.next-1)||ids.has(p.id)||!skus.has(p.sku)||!isInt(p.qty,1,9999)||!ts(p.at)||!isInt(p.interval,0,86400000)||typeof p.gap!=='boolean'||typeof p.checked!=='boolean'||typeof p.edited!=='boolean'||(p.deleted!==undefined&&typeof p.deleted!=='boolean'))throw Error('パレット記録の形式が不正です。');
      ids.add(p.id);
    }
    if(!x.events.every(e=>e&&storedString(e.type,1,50)&&storedString(e.detail,0,1000)&&ts(e.at)&&
        (e.palletId===undefined||e.type==='登録'&&isInt(e.palletId,1,x.next-1))))throw Error('変更履歴の形式が不正です。');
    validateRegistrations(plans[i],x);
    const gIds=new Set();
    for(const g of x.gaps){
      if(!g||!storedString(g.id,1,100)||gIds.has(g.id)||!ts(g.start)||!ts(g.detected)||(g.end!==null&&!ts(g.end))||!isInt(g.limit,0,86400000)||!isInt(g.after,0,x.next-1)||(g.reason!==null&&!storedString(g.reason,0,300)))throw Error('登録間隔の履歴が不正です。');
      gIds.add(g.id);
    }
    if(x.activeGap!==null&&(!gIds.has(x.activeGap)||!x.running||x.gaps.find(g=>g.id===x.activeGap).end!==null))throw Error('登録間隔の状態が不正です。');
    if(x.gaps.some(g=>g.end===null&&g.id!==x.activeGap))throw Error('未終了の登録間隔が不正です。');
    return {p:x.p.map(p=>({...(p.origin===undefined?{}:{origin:{uid:p.origin.uid,version:p.origin.version,id:p.origin.id,ref:p.origin.ref,sku:p.origin.sku}}),id:p.id,sku:p.sku,qty:p.qty,at:p.at,interval:p.interval,gap:p.gap,checked:p.checked,edited:p.edited,deleted:p.deleted===true})),events:x.events.map(e=>({type:e.type,detail:e.detail,at:e.at,...(e.palletId===undefined?{}:{palletId:e.palletId})})),gaps:x.gaps.map(g=>({id:g.id,start:g.start,detected:g.detected,end:g.end,limit:g.limit,after:g.after,reason:g.reason})),samples:x.samples.slice(-8),running:x.running,anchor:x.anchor,acked:x.acked,activeGap:x.activeGap,next:x.next,sku:x.sku,finished:x.finished,fromStart:x.fromStart,uncertain:x.uncertain};
  });
  return {schema:2,ci:v.ci,base:v.base,mult:v.mult,plans,containers};
}
let real=fresh(),revision=0,rawSaved=null,locked=false,releaseLock=null,saveBlocked=false,readError='',demo=false,state=real,tab='count',selected=null,entry='',toastTimer,pickerFilter='all',candidate=null,clockLast=Date.now(),swWaiting=null,updating=false,versionStale=false;
const empty=newContainer(),d=()=>state.containers[state.ci]||empty,c=()=>state.plans[state.ci]||null,sku=()=>c()?.items[d().sku]?.[0]||'',active=()=>{const names=new Set(c()?.items.map(row=>row[0]));return d().p.filter(p=>!p.deleted&&names.has(p.sku))},skuRows=()=>active().filter(p=>p.sku===sku()),sum=a=>a.reduce((s,p)=>s+p.qty,0),pad=n=>String(n).padStart(2,'0'),fmt=t=>new Date(t).toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit',second:'2-digit'}), duration=s=>pad(Math.floor(s/60))+':'+pad(s%60);
function readSaved(){
  try {
    const raw=localStorage.getItem(KEY);
    if(raw===null){real=fresh();revision=0;}
    else{const v=JSON.parse(raw);if(v.app!==APP||!isInt(v.revision,1,Number.MAX_SAFE_INTEGER-1))throw Error('保存形式が不正です');real=validateState(v.state);revision=v.revision;}
    rawSaved=raw;failure='';readError='';saveBlocked=false;if(!demo)state=real;
  }catch(e){readError='保存データを読み込めません。上書きせず、設定の「保存原文を救出」で保管してください。';saveBlocked=true;}
}
function canWrite(){return locked&&!saveBlocked&&!readError&&!updating&&!versionStale}
function status(){
  const label=demo?'デモ専用データ（保存しない）':versionStale?'表示が古い可能性があります。全タブを閉じて再起動してください':readError||saveBlocked?'保存エラー・編集停止':locked?'端末内保存（このブラウザー）':'閲覧のみ：他画面の編集中または編集権未取得';
  $('storageStatus').textContent=label;$('writeStatus').textContent=demo?label:[readError||label,failure].filter(Boolean).join(' ／ ');
  $('writeStatus').classList.toggle('bad',!demo&&(!canWrite()||!!failure));$('retryWrite').classList.toggle('hidden',canWrite()||demo);
}
function toast(msg){$('toast').textContent=msg;$('toast').classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.add('hidden'),2400)}
function tx(fn, batch=0){
  if(!demo&&!canWrite()){toast(readError||'編集できません。他の画面を閉じて再読込してください。');return false;}
  const before=state,next=cp(state);state=next;
  try{
    fn();if(demo){render();return true;}
    const {valid,record}=recordFor(next,revision+1);
    if(localStorage.getItem(KEY)!==rawSaved){saveBlocked=true;readError='他の画面で記録が変更されました。';throw Error(readError);}

    localStorage.setItem(KEY,record);
    failure='';rawSaved=record;revision++;real=valid;state=real;return true;
  }catch(e){
    state=before;
    if(!demo){
      if(!batch)saveBlocked=true;
      saveFailure(batch||1,e.name==='QuotaExceededError'?'端末容量不足。':String(e.message).slice(0,180));
    }
    toast(failure||e.message);render();return false;
  }
}
async function acquire(){
  if(locked)return;
  if(!navigator.locks){readError='このブラウザーでは同時編集防止機能が使えません。Chromeをご使用ください。';render();return;}
  try {
    await navigator.locks.request(LOCK,{ifAvailable:true},async lock=>{
      if(!lock){readSaved();render();return;}
      locked=true;readSaved();
      if(!saveBlocked&&real.containers.some(x=>x.running)){
        const ok=tx(()=>{for(const x of state.containers)if(x.running)x.uncertain=true;});
        if(ok)toast('前回の作業から経過した時間を再確認してください。');
      }
      render();
      await new Promise(resolve=>releaseLock=resolve);
      releaseLock=null;locked=false;
    });
  }catch(e){readError='編集権を取得できません。閲覧のみです。';render();}
}
$('retryWrite').onclick=()=>{if(versionStale){location.reload();return;}if(demo)return;
  if((entry||selected!==null)&&!confirm('未保存の入力を手書きで控えましたか？入力を破棄して再読込します。'))return;
  entry='';selected=null;clearCandidate();
  if(locked){readSaved();render();}else acquire();};
window.addEventListener('storage',e=>{
  if(e.key===KEY||e.key===null) {
    if(demo)return;
    if(locked){saveBlocked=true;readError='別の画面から保存が変更されました。再読込が必要です。';}
    else readSaved();
    render();
  }
});
window.addEventListener('pagehide',()=>{if(releaseLock)releaseLock()});
window.addEventListener('pageshow',e=>{if(e.persisted){locked=false;readSaved();acquire();}});
function event(type,detail,at=Date.now()){d().events.push({type,detail,at})}
function threshold(){const a=d().samples.slice(-8).sort((a,b)=>a-b);if(a.length<3)return state.base;const m=a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2;return Math.max(60,Math.round(m*state.mult))}
function begin(){const x=d();x.running=true;x.finished=false;x.anchor=Date.now();x.acked=false;x.activeGap=null;x.fromStart=true;x.uncertain=false;event('開始','作業を開始・再開');}
function closeGap(end,reason){const x=d();if(x.activeGap!==null){const g=x.gaps.find(g=>g.id===x.activeGap);if(g){g.end=Math.max(g.start,end);g.reason=g.reason||reason;}x.activeGap=null}}
function pauseMutation(){const x=d();closeGap(Date.now(),'中断');x.running=false;x.anchor=null;x.acked=false;x.uncertain=false;event('中断','作業を中断');}
function pause(){if(!c()||needsReview(c())&&!d().running)return;if(tx(()=>{if(d().running)pauseMutation();else begin()}))render()}
function addGap(now,reason=null){const x=d(),id=now+'-'+x.next+'-'+x.gaps.length;x.gaps.push({id,start:x.anchor,detected:now,end:null,limit:threshold(),after:x.next-1,reason});x.activeGap=id;}
function tick(){
  const now=Date.now(),x=d(),sec=x.running&&x.anchor!==null?Math.max(0,Math.floor((now-x.anchor)/1000)):0,lim=threshold();
  const wasDelayed=now-clockLast>10000||now<clockLast;clockLast=now;
  if(c()&&x.running&&(demo||canWrite())&&(wasDelayed&&!x.uncertain||document.visibilityState==='visible'&&sec>=lim&&!x.acked&&x.activeGap===null)){
    if(tx(()=>{if(wasDelayed)d().uncertain=true;if(document.visibilityState==='visible'&&sec>=lim&&!d().acked&&d().activeGap===null)addGap(now,d().uncertain?'画面中断・復帰を含む不確実な空白':null);})&&tab==='history')renderHistory();
  }
  const warning=d().running&&d().activeGap!==null&&!d().acked;
  $('monitor').className='monitor'+(warning?' alert':!d().running?' paused':'');
  $('monitorTitle').textContent=warning?'登録間隔・再確認候補':d().running?'間隔を監視中':d().finished?'検品終了':d().events.length?'作業中断':'停止・未開始';
  $('monitorSub').textContent=d().running?'警告基準 '+duration(lim)+(d().acked?' / 確認済み':'')+(d().uncertain?' / 中断を含む':''):'開始ボタンまたは初回登録で開始';
  $('elapsed').textContent=d().running?duration(sec):'--:--';$('pauseBtn').textContent=d().running?'中断':'開始';
  $('alertDetail').classList.toggle('hidden',!warning);
  $('alertText').textContent='前回基準時点から '+duration(sec)+' 経過。搬送・整理・画面休止でも生じます。安全に停止して確認してください。'+(demo?'（架空の空白。センサー実測ではありません）':'');
}
document.addEventListener('visibilitychange',()=>{if(document.hidden&&d().running&&(demo||canWrite())){tx(()=>{d().uncertain=true;});}else if(!document.hidden){tick();render();}});
function selectSku(i){if(!c()||i<0||i>=c().items.length)return false;if(i===d().sku)return true;if(entry&&!confirm('入力途中の数量を破棄してSKUを切り替えますか？'))return false;if(!demo&&!canWrite()){toast('閲覧モードではSKUを変更できません。');return false;}if(!tx(()=>{d().sku=i;}))return false;entry='';selected=null;render();return true;}
function setTab(t){tab=t;render()}
function commit(value){
  if(!c()||needsReview(c()))return;const n=Number(value);
  if(!Number.isInteger(n)||n<1||n>9999){$('message').textContent='1〜9999のケース数を入力してください。';return}
  const now=Date.now(),id=selected;let msg='';
  if(d().finished&&!confirm('終了済みです。作業を再開して記録しますか？'))return;
  if(!tx(()=>{
    const x=d();
    if(x.finished){x.finished=false;event('再開','終了済みの記録を再編集');}
    if(id!==null){const p=x.p.find(r=>r.id===id&&!r.deleted);if(!p)throw Error('対象記録が見つかりません。');const old=p.qty;p.qty=n;if(old!==n){p.edited=true;p.checked=false;event('数量修正','P'+pad(p.id)+' '+p.sku+' '+old+' → '+n);}msg='P'+pad(p.id)+' を修正';}
    else{
      if(!x.running)begin();
      const delta=x.anchor===null?0:Math.min(86400000,Math.max(0,Math.round((now-x.anchor)/1000)));
      const gap=x.activeGap!==null||delta>=threshold();
      if(!x.fromStart&&!gap&&!x.uncertain&&delta>=10)x.samples.push(delta);
      if(gap&&x.activeGap===null)addGap(Math.max(now,x.anchor),x.uncertain?'中断・復帰を含む空白':'登録時検知');
      closeGap(now,'次パレット登録');
      const origin={uid:c().uid,version:(c().changes?.length??0)+1,id:c().id,ref:c().ref,sku:sku()};
      const p={origin,id:x.next++,sku:sku(),qty:n,at:now,interval:delta,gap,checked:false,edited:false,deleted:false};x.p.push(p);
      // Keep an independent ID even if a migrated plan loses its only modern row.
      x.events.push({type:'登録',detail:'P'+pad(p.id)+' '+p.sku+' × '+n,at:now,palletId:p.id});
      x.anchor=now;x.acked=false;x.fromStart=false;x.uncertain=false;msg='P'+pad(p.id)+' '+n+'ケース 登録';
    }
  }))return;
  entry='';selected=null;$('message').textContent='';render();toast(msg);
}
function keypress(k){if(needsReview(c())||!c()||!demo&&!canWrite())return;$('message').textContent='';if(k==='C')entry='';else if(k==='⌫')entry=entry.slice(0,-1);else if(k==='確定'){commit(entry);return}else if(['12','15','16'].includes(k)){commit(k);return}else entry=(entry+k).replace(/^0+(?=\d)/,'').slice(0,4);$('entry').textContent=entry||'0'}
function pick(p){if(needsReview(c()))return;if(!demo&&!canWrite())return;selected=p.id;entry=String(p.qty);render()}
function renderHistory(){const x=d();$('historyHelp').textContent='現在の警告基準 '+duration(threshold())+' ／学習対象 '+x.samples.length+'件。登録漏れは推定です。';
const lines=[...x.gaps.map(g=>({t:g.detected,html:'<div class="logrow" style="border-color:#e8ba72"><strong class="warn">登録空白 '+(g.end!==null?duration(Math.max(0,Math.floor((g.end-g.start)/1000))):'継続中')+'</strong><small>'+fmt(g.start)+' ～ '+(g.end!==null?fmt(g.end):'現在')+' ｜ P'+pad(g.after)+' の後<br>'+esc(g.reason||'未確認')+'</small></div>'})),...x.events.map(e=>({t:e.at,html:'<div class="logrow"><strong>'+esc(e.type)+'　'+esc(e.detail)+'</strong><small>'+fmt(e.at)+'</small></div>'}))].sort((a,b)=>b.t-a.t);$('logList').innerHTML=lines.length?lines.map(l=>l.html).join(''):'<div class="empty">履歴はまだありません</div>'}
function render(){
  const x=d(),items=c()?.items||[],rows=skuRows(),a=sum(rows),t=items[x.sku]?.[1]||0,total=sum(active()),target=items.reduce((s,v)=>s+v[1],0),writable=(demo||canWrite())&&!needsReview(c());
  $('demoBanner').classList.toggle('hidden',!demo);$('leaveDemo').classList.toggle('hidden',!demo);
  const opts=state.plans.map((v,i)=>'<option value="'+i+'">'+(needsReview(v)?'【要確認】':'')+esc(v.id)+'　｜　'+esc(v.ref||'参照なし')+'</option>');$('container').innerHTML=opts.join('')||'<option value="">計画を追加してください</option>';$('container').value=c()?String(state.ci):'';
  $('overall').textContent=total+' / '+target+' ケース';$('progress').style.width=(target?Math.min(100,total/target*100):0)+'%';$('progress').style.background=total>target?'#b92035':'#007c70';
  document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));['count','summary','history'].forEach(v=>$(v+'Panel').classList.toggle('hidden',tab!==v));$('palletPanel').classList.toggle('hidden',tab!=='count');
  $('activeSkuText').textContent=sku()||'計画なし';renderRecent();$('prevSku').disabled=!writable||!c()||x.sku===0;$('nextSku').disabled=!writable||!c()||x.sku>=items.length-1;$('planned').textContent=t;$('actual').textContent=a;$('remaining').textContent=Math.abs(t-a);$('remainLabel').textContent=a>t?'超過':'残数';$('remaining').className='metric '+(a>t?'bad':a===t?'good':'');
  $('entry').textContent=entry||'0';$('entryLabel').textContent=selected===null?'新規パレット':'P'+pad(selected)+' の数量を修正';$('cancelEdit').classList.toggle('hidden',selected===null);$('editActions').classList.toggle('hidden',selected===null);const sel=rows.find(p=>p.id===selected);$('checkBtn').textContent=sel?.checked?'再確認印を解除':'再確認済みにする';
  $('palletCount').textContent=rows.length+'枚 ／ 合計 '+a;$('palletList').innerHTML='';if(!rows.length)$('palletList').innerHTML='<div class="empty" style="grid-column:1/-1">未登録</div>';rows.forEach(p=>{const b=document.createElement('button');b.className='pallet'+(p.id===selected?' selected':'')+(p.checked?' checked':'')+(p.edited?' edited':'');b.innerHTML='<span>P'+pad(p.id)+(p.checked?' ✓':'')+'</span><strong>'+p.qty+'</strong><span class="'+(p.gap?'gapflag':'')+'">'+(p.gap?'! ':'')+fmt(p.at).slice(0,5)+'</span>';b.disabled=!writable;b.onclick=()=>pick(p);$('palletList').append(b)});
  renderAudit();const currentRows=active();let matches=0;$('summaryList').innerHTML='';items.forEach((v,i)=>{const pr=currentRows.filter(p=>p.sku===v[0]),q=sum(pr),diff=v[1]-q;if(!diff)matches++;const div=document.createElement('div');div.className='skurow';div.innerHTML='<div><button>'+esc(v[0])+'</button><small>'+pr.length+'枚　'+q+' / '+v[1]+' ケース</small><div class="bar"><span style="width:'+Math.min(100,q/v[1]*100)+'%;background:'+(q>v[1]?'#b92035':'#007c70')+'"></span></div></div><span class="tag '+(diff===0?'good':diff<0?'bad':'warn')+'">'+(diff===0?'一致':diff<0?'超過 '+(-diff):'残 '+diff)+'</span>';div.querySelector('button').disabled=!writable;div.querySelector('button').onclick=()=>{if(selectSku(i))setTab('count')};$('summaryList').append(div)});$('completed').textContent=matches+' / '+items.length+' SKU 一致';$('finishBtn').textContent=x.finished?'終了済み':'検品を終了する';$('finishBtn').disabled=!c()||x.finished||!writable;
  $('baseThreshold').value=state.base;$('multiplier').value=state.mult;
  ['pauseBtn','skuPickerBtn','checkBtn','deleteBtn','resetBtn','container','ackBtn'].forEach(id=>$(id).disabled=!c()||!writable);
  $('reviewWarning').classList.toggle('hidden',!needsReview(c())||!!c()?.historyReview);
  $('historyWarning').classList.toggle('hidden',!c()?.historyReview);
  $('container').disabled=!c()||!demo&&!canWrite();
  if(x.running)$('pauseBtn').disabled=!demo&&!canWrite();
  document.querySelectorAll('#keyboard button').forEach(b=>b.disabled=!c()||!writable);
  ['baseThreshold','multiplier'].forEach(id=>$(id).disabled=!writable);
  $('openPlan').disabled=demo||!canWrite();$('backupOne').disabled=$('backupBtn').disabled=demo||!!readError||!c();$('restoreBtn').disabled=demo||!canWrite();$('applyUpdate').disabled=demo||!canWrite()||state.containers.some(z=>z.running)||!!entry||selected!==null;
  $('planHelp').textContent=state.plans.length?state.plans.length+'件の計画（現在の記録は端末保存）':'初めて使う場合は検品計画を追加してください。';
  $('rescueRaw').disabled=demo;
  $('csvBtn').disabled=!c()||!!readError||versionStale;renderHistory();status();
}
$('container').onchange=e=>{const n=Number(e.target.value);if(!isInt(n,0,state.plans.length-1))return;if(entry&&!confirm('入力途中の数量を破棄しますか？')){render();return;}if(tx(()=>{if(d().running)pauseMutation();state.ci=n;})){entry='';selected=null;}render();};
$('prevSku').onclick=()=>selectSku(d().sku-1);$('nextSku').onclick=()=>selectSku(d().sku+1);
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>setTab(b.dataset.tab));$('pauseBtn').onclick=pause;
$('ackBtn').onclick=()=>{if(tx(()=>{const x=d(),g=x.gaps.find(g=>g.id===x.activeGap);if(g)g.reason=(g.reason||'登録間隔')+'／確認済み';x.acked=true;event('警告確認','作業継続（漏れなしとは断定しない）');}))render()};$('gapHistoryBtn').onclick=()=>setTab('history');
['7','8','9','12','4','5','6','15','1','2','3','16','C','0','⌫','確定'].forEach(k=>{const b=document.createElement('button');const quick=['12','15','16'].includes(k);b.className=quick?'quick':k==='確定'?'primary':'';b.innerHTML=k+(quick?'<span class="sub">即登録</span>':'');b.onclick=()=>keypress(k);$('keyboard').append(b)});
$('cancelEdit').onclick=()=>{selected=null;entry='';render()};
$('checkBtn').onclick=()=>{if(tx(()=>{const p=d().p.find(p=>p.id===selected&&!p.deleted);if(!p)throw Error('記録なし');p.checked=!p.checked;event('再確認','P'+pad(p.id)+' '+(p.checked?'確認済み':'確認解除'));})){entry='';selected=null;render();}};
$('deleteBtn').onclick=()=>{const p=d().p.find(p=>p.id===selected&&!p.deleted);if(p&&confirm('P'+pad(p.id)+' の記録を取り消しますか？')&&tx(()=>{const q=d().p.find(p=>p.id===selected&&!p.deleted);q.deleted=true;if(d().finished){d().finished=false;event('再開','終了後の取消')}event('取消','P'+pad(q.id)+' '+q.sku+' × '+q.qty);})){entry='';selected=null;render();}};
$('finishBtn').onclick=()=>{if(needsReview(c()))return;if(entry||selected!==null){toast('入力・修正を確定または取消してください。');return;}const rows=active(),mismatch=c().items.filter(v=>sum(rows.filter(p=>p.sku===v[0]))!==v[1]).length;
  if(retired().some(p=>!p.deleted)){toast('旧SKU実績が残っています。原票と照合し、終了は保留してください。');return;}if(!confirm(mismatch?mismatch+' SKUに数量差があります。終了しますか？':'登録上の数量一致を確認して終了しますか？'))return;if(tx(()=>{const x=d();closeGap(Date.now(),'検品終了');x.running=false;x.anchor=null;x.finished=true;x.uncertain=false;event('終了',mismatch?'数量不一致あり':'登録上の数量一致');})){render();toast('検品を終了しました');}};
$('settingsBtn').onclick=()=>{$('settingsPanel').classList.toggle('hidden');if(!$('settingsPanel').classList.contains('hidden'))$('settingsPanel').scrollIntoView({behavior:'smooth',block:'nearest'})};$('closeSettings').onclick=()=>$('settingsPanel').classList.add('hidden');
$('baseThreshold').onchange=e=>{tx(()=>{state.base=Math.max(30,Math.min(1800,Math.round(Number(e.target.value)||180)))});render()};$('multiplier').onchange=e=>{tx(()=>{state.mult=Math.max(1.5,Math.min(5,Number(e.target.value)||2.2))});render()};
$('demoBtn').onclick=()=>{if(entry||selected!==null){toast('入力・修正を確定または取消してください。');return;}if(real.containers.some(x=>x.running)){toast('実作業を中断してからデモを開始してください。');return;}demo=true;state=fresh();state.plans=cp(DEMO_PLANS);state.containers=state.plans.map(newContainer);const x=d(),now=Date.now();x.samples=[75,82,90,78];x.p.push({id:1,sku:sku(),qty:15,at:now-400000,interval:0,checked:false,edited:false,gap:false,deleted:false});x.p.push({id:2,sku:sku(),qty:12,at:now-325000,interval:75,checked:false,edited:false,gap:false,deleted:false});x.next=3;x.running=true;x.anchor=now-325000;x.fromStart=false;entry='';selected=null;tab='count';$('settingsPanel').classList.add('hidden');render();tick();toast('架空デモ：5分25秒の空白')};
$('leaveDemo').onclick=()=>{demo=false;readSaved();state=real;entry='';selected=null;tab='count';render()};
$('resetBtn').onclick=()=>{if(needsReview(c())||!c()||!confirm('現行予定の有効記録をすべて取消します。元の時刻・数量・取消履歴は残ります。続けますか？'))return;if(tx(()=>{for(const p of active()){p.deleted=true;event('取消','P'+pad(p.id)+' '+p.sku+' × '+p.qty)}if(d().running)pauseMutation();d().finished=false;d().samples=[];})){selected=null;entry='';render()}};
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);}
function safeFilename(s){return String(s).replace(/[^\p{L}\p{N}_.-]/gu,'_').slice(0,100)||'inspection'}
function csvField(v){let s=String(v??'');if(/^[\s]*[=+\-@]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
$('csvBtn').onclick=()=>{
  const plan=c();
  if(!plan)return;
  const current=new Set(plan.items.map(([sku])=>sku));
  const iso=at=>new Date(at).toISOString();
  const uid=plan.uid??'デモ';
  const rows=[
    ['内部計画ID','登録時の版','登録時コンテナ','登録時ref','SKU','パレット番号','ケース数','登録時刻',
      '間隔秒','警告','再確認','取消','SKU区分','現行集計','現在の版','現在のコンテナ','現在のref','計画状態'],
    ...d().p.map(p=>[uid,p.origin?.version??'不明',p.origin?.id??'不明',p.origin?.ref??'不明',
      p.sku,p.id,p.qty,iso(p.at),p.interval,p.gap?'あり':'',p.checked?'済':'',p.deleted?'取消':'有効',
      current.has(p.sku)?'現行SKU':'旧SKU',current.has(p.sku)&&!p.deleted?'対象':'集計外',
      (plan.changes?.length??0)+1,plan.id,plan.ref,needsReview(plan)?'要確認':'']),
    [],['内部計画ID','訂正後の版','訂正時刻','原票版','訂正理由','変更前コンテナ','変更前ref','変更後コンテナ','変更後ref'],
    ...(plan.changes||[]).map((r,i)=>[uid,i+2,iso(r.at),r.source,r.reason,r.before.id,r.before.ref,r.after.id,r.after.ref]),
    [],['内部計画ID','全版の履歴・種別','時刻','詳細'],
    ...d().events.map(e=>[uid,e.type,iso(e.at),e.detail]),
    [],['内部計画ID','警告開始','終了','警告基準秒','直前パレット','確認状況'],
    ...d().gaps.map(g=>[uid,iso(g.start),g.end!==null?iso(g.end):'',g.limit,g.after,g.reason||'未確認'])
  ];
  download((demo?'demo_':'')+safeFilename(plan.id)+'_inspection.csv',
    '\ufeff'+rows.map(r=>r.map(csvField).join(',')).join('\r\n'),'text/csv;charset=utf-8');
};
document.addEventListener('keydown',e=>{if(tab!=='count'||!$('skuOverlay').classList.contains('hidden')||!$('planPanel').classList.contains('hidden')||!$('settingsPanel').classList.contains('hidden')||['INPUT','SELECT','TEXTAREA','BUTTON'].includes(document.activeElement.tagName))return;if(/^\d$/.test(e.key)){e.preventDefault();keypress(e.key)}else if(e.key==='Enter'){e.preventDefault();keypress('確定')}else if(e.key==='Backspace'){e.preventDefault();keypress('⌫')}});
function renderRecent(){const box=$('recentSKUs'),latest=[...new Set(active().slice().reverse().map(p=>p.sku))].filter(v=>v!==sku()).slice(0,3);box.innerHTML='';box.classList.toggle('hidden',latest.length===0);if(!latest.length)return;const label=document.createElement('span');label.className='caption';label.textContent='直近';box.append(label);for(const v of latest){let b=document.createElement('button');b.textContent=v;b.title=v;b.disabled=needsReview(c())||!demo&&!canWrite();b.onclick=()=>selectSku(c().items.findIndex(item=>item[0]===v));box.append(b)}}
function renderPicker(){
  if(!c())return;const query=normSKU($('skuSearch').value),items=c().items;
  const currentRows=active(),mapped=items.map((v,i)=>{const ps=currentRows.filter(p=>p.sku===v[0]),q=sum(ps);return {id:v[0],i,planned:v[1],qty:q,diff:v[1]-q,pallets:ps.length}});
  const found=mapped.filter(v=>{if(query&&!normSKU(v.id).includes(query))return false;return pickerFilter==='all'||(pickerFilter==='done'?v.diff===0:v.diff!==0)});
  document.querySelectorAll('[data-filter]').forEach(b=>{b.classList.toggle('active',b.dataset.filter===pickerFilter);const count=mapped.filter(v=>b.dataset.filter==='all'||(b.dataset.filter==='done'?v.diff===0:v.diff!==0)).length;b.textContent=({all:'すべて',remaining:'未完了',done:'一致'})[b.dataset.filter]+' '+count});
  const list=$('skuChoices');list.innerHTML='';const groups=new Map();
  for(const v of found){const parts=v.id.split('-'),prefix=parts.length>1?parts.slice(0,-1).join('-'):v.id.slice(0,Math.max(0,v.id.length-3)),suffix=parts.length>1?parts.at(-1):v.id.slice(-3);if(!groups.has(prefix))groups.set(prefix,[]);groups.get(prefix).push({v,suffix,sep:parts.length>1?'-':''});}
  for(const [prefix,group] of groups){const h=document.createElement('div');h.className='sku-group-label';h.textContent=prefix||'SKU';list.append(h);
    for(const {v,suffix,sep} of group){const b=document.createElement('button');b.className='sku-option'+(v.i===d().sku?' current':'');b.innerHTML='<div><div class="sku-id">'+esc(prefix+sep)+'<em>'+esc(suffix)+'</em></div><small>'+v.pallets+'枚 ｜ '+v.qty+' / '+v.planned+'ケース'+(v.i===d().sku?' ｜ 選択中':'')+'</small></div><div class="right"><span class="tag '+(v.diff===0?'good':v.diff<0?'bad':'warn')+'">'+(v.diff===0?'一致':v.diff<0?'超過 '+(-v.diff):'残 '+v.diff)+'</span></div>';b.onclick=()=>{if(selectSku(v.i))closePicker()};list.append(b)}
  }
  if(!found.length){const msg=document.createElement('div');msg.className='empty';msg.textContent='該当するSKUはありません';list.append(msg)}$('pickerCount').textContent=found.length+' / '+items.length+' SKU　―　タップして数量入力へ';
}
function openPicker(){if(!c())return;pickerFilter='all';$('skuSearch').value='';$('pickerContainer').textContent=c().id;$('skuOverlay').classList.remove('hidden');document.body.style.overflow='hidden';renderPicker();$('skuChoices').scrollTop=0}
function closePicker(){$('skuSearch').blur();$('skuOverlay').classList.add('hidden');document.body.style.overflow='';$('skuPickerBtn').focus()}
$('skuPickerBtn').onclick=openPicker;$('closeSkuPicker').onclick=closePicker;$('skuSearch').oninput=renderPicker;$('clearSkuSearch').onclick=()=>{$('skuSearch').value='';renderPicker()};document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{pickerFilter=b.dataset.filter;renderPicker();$('skuChoices').scrollTop=0});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('skuOverlay').classList.contains('hidden'))closePicker()});
function parseCsv(text){
  const rows=[];let row=[],field='',quoted=false,closed=false;
  const push=()=>{row.push(field);field='';closed=false;}, line=()=>{push();if(row.length>1||row.some(v=>v.trim()))rows.push(row);row=[];};
  for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;}
    else if(c===',' ){push();}else if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;line();}else if(c==='"'&&!field&&!closed){quoted=true;}else if(closed||c==='"')throw Error('CSVの引用符が不正です。');else field+=c;}
  if(quoted)throw Error('CSVの引用符が閉じられていません。');line();return rows;
}
function parsePlans(text) {
  text=text.replace(/^\ufeff/,'');
  if(!text || text.length>500000 || /\ufffd|\ufeff/.test(text)) throw Error('計画が空、50万文字超、または文字化けがあります。');
  text=text.trim();
  let plans;
  if(text.startsWith('{') || text.startsWith('[')){
    const v=JSON.parse(text);
    plans=Array.isArray(v)?v:v?.containers;
    if(!Array.isArray(v)&&v&&Object.keys(v).some(k=>k!=='containers'))throw Error('JSONの最上位はcontainersのみです。');
    if(Array.isArray(plans) && plans.some(p=>!p || Object.keys(p).some(k=>!['id','ref','items'].includes(k))))
      throw Error('JSON計画はid、ref（任意）、itemsのみ指定できます。単位を確認してください。');
  }else{
    const rows=parseCsv(text), map=new Map();
    const first=rows[0]?.map(v=>v.trim())||[];
    const width=first.length;
    const header=['container','sku','qty','ref'];
    const named=first.every((v,i)=>v===header[i]);
    if(![3,4].includes(width) || (!named && !/^\d+$/.test(first[2])))
      throw Error('ヘッダーは container,sku,qty または container,sku,qty,ref のみ。unit列不可。予定は正の整数（個口）です。');
    rows.forEach((row,i)=>{
      if(!i && named)return;
      if(row.length!==width)throw Error((i+1)+'行目は'+width+'列必要です。');
      const [id,sku,qty,ref='']=row.map(v=>v.trim());
      if(!/^\d+$/.test(qty)||!isInt(Number(qty),1,9999999))
        throw Error((i+1)+'行目の予定個口数は1〜9999999の正の整数です。');
      const k=planKey({id,ref});
      if(!map.has(k))map.set(k,{id,ref,items:[]});
      map.get(k).items.push([sku,Number(qty)]);
    });
    plans=[...map.values()];
  }
  if(!Array.isArray(plans)||!plans.length||plans.length>500)throw Error('計画は1〜500件です。');
  plans=plans.map(p=>normalizePlan(p));
  if(new Set(plans.map(planKey)).size!==plans.length)throw Error('コンテナと参照番号の重複があります。');
  return plans;
}

function decodePlan(bytes, choice='') {
  const bom=bytes[0]===239&&bytes[1]===187&&bytes[2]===191;
  if(bom && choice==='shift_jis')throw Error('UTF-8 BOMがあります。文字コードを確認してください。');
  const options=choice?[choice]:bom?['utf-8']:['utf-8','shift_jis'];
  const results=new Set();
  for(const encoding of options){
    let value;
    try{value=new TextDecoder(encoding,{fatal:true}).decode(bytes);}
    catch{continue;}
    if(value.includes('\ufffd')||value.includes('\0'))throw Error('置換文字または不正な文字があります。');
    results.add(value);
  }
  if(!results.size)throw Error('復号できません。文字コードと原票を確認してください。');
  if(results.size>1)throw Error('判定が曖昧です。UTF-8 または CP932 を選択してください。');
  return [...results][0];
}

function retired(){
  const names=new Set(c()?.items.map(row=>row[0]));
  return d().p.filter(p=>!names.has(p.sku));
}
function diff(before,after){
  const lines=[planKey(before)+' → '+planKey(after)];
  const a=new Map(before.items), b=new Map(after.items);
  for(const name of new Set([...a.keys(),...b.keys()])){
    if(a.get(name)!==b.get(name))
      lines.push(name+'：'+(a.get(name)??'追加')+' → '+(b.get(name)??'削除'));
  }
  return lines.join('\n');
}
function renderAudit(){
  const old=retired();
  $('retired').classList.toggle('hidden',!old.length);
  $('retiredTitle').textContent='旧SKU実績 '+sum(old.filter(p=>!p.deleted))+' ケース（現行集計外・取消含む明細）';
  $('retiredRows').textContent=old.map(p=>'P'+p.id+' '+p.sku+' × '+p.qty+' '+new Date(p.at).toISOString()+
    (p.checked?' 確認済':'')+(p.edited?' 修正済':'')+(p.deleted?' 取消':'')).join('\n');
  $('audit').textContent=(d().events.some(e=>suspect(e.detail))?'過去の履歴に文字化けの疑いがあります。原文を保持しています。\n':'')+(c()?.changes||[]).map(r=>new Date(r.at).toLocaleString('ja-JP')+
    ' 原票 '+r.source+' ／ '+r.reason+'（確認済'+(r.wasFinished?'・終了解除':'')+'）\n'+diff(r.before,r.after)).join('\n\n');
  const actions=$('retiredActions');
  actions.innerHTML='';
  for(const row of old.filter(p=>!p.deleted)){
    const button=document.createElement('button');
    button.textContent='P'+row.id+' の旧実績を照合して取消';
    button.disabled=!canWrite()||demo||needsReview(c());
    button.onclick=()=>{
      try{
        requireIdle();
        const reason=prompt('原票と現物を照合してください。誤登録の場合のみ取消理由を入力（300文字以内）');
        if(reason===null)return;
        if(!str(reason.trim(),1,300))throw Error('取消理由を確認してください。');
        const detail=retiredPrefix(row.id,row.sku,row.qty)+reason.trim();
        if(!confirm(detail+'\n旧実績を取消しますか？ 他SKUへの移動は行いません。'))return;
        if(tx(()=>{
          const target=retired().find(p=>p.id===row.id&&!p.deleted);
          if(!target)throw Error('照合対象が変更されました。');
          target.deleted=true;
          event('旧SKU照合取消',detail);
        },1))render();
      }catch(e){toast(e.message);}
    };
    actions.append(button);
  }
  $('correctPlan').disabled=!c()||!!c()?.historyReview||demo||!canWrite();
}

function requireIdle(){
  if(demo||!canWrite()||state.containers.some(x=>x.running)||entry||selected!==null)
    throw Error('編集権を確認し、作業を中断して入力・修正を確定または取消してください。');
}
function checkCount(n){
  if(state.plans.length+n>500)throw Error('既存'+state.plans.length+'件＋追加'+n+'件で上限500計画を超えます。');
}
function refWarning(plans,exclude){
  const groups=new Map();
  for(const p of [...state.plans.filter(p=>p.uid!==exclude),...plans]){
    if(!groups.has(p.id))groups.set(p.id,new Set());
    groups.get(p.id).add(p.ref);
  }
  const ids=new Set(plans.map(p=>p.id));
  return [...groups].filter(([id,refs])=>ids.has(id)&&refs.size>1)
    .map(([id,refs])=>'同一コンテナに別ref：'+id+' '+JSON.stringify([...refs])).join('\n');
}
let correcting=null, fileBytes=null, fileSequence=0;
function clearCandidate(){
  candidate=null;
  $('importPlan').classList.add('hidden');
  $('planPreview').classList.add('hidden');
  $('planError').textContent='';
}
function resetForm(){
  clearCandidate();
  fileBytes=null;fileSequence++;correcting=null;
  $('correction').classList.add('hidden');
  $('planText').value=$('reason').value=$('source').value=$('encoding').value='';
  $('importPlan').textContent='確認した計画を追加';
}
$('openPlan').onclick=()=>$('planPanel').classList.toggle('hidden');
$('closePlan').onclick=()=>{
  if($('planText').value&&!confirm('入力した計画を破棄しますか？'))return;
  resetForm();$('planPanel').classList.add('hidden');
};
$('correctPlan').onclick=()=>{
  try{
    requireIdle();
    if($('planText').value&&!confirm('入力内容を現在の計画で置き換えますか？'))return;
    resetForm();
    correcting=c().uid;
    $('correction').classList.remove('hidden');
    $('original').textContent='訂正対象 '+planKey(c());
    $('importPlan').textContent='差分を確認して訂正';
    $('planText').value=JSON.stringify([savedSnapshot(c())],null,2);
  }catch(e){$('planError').textContent=e.message;}
};
$('reason').oninput=$('source').oninput=clearCandidate;
$('planText').oninput=()=>{fileSequence++;fileBytes=null;clearCandidate();};
$('loadPlanFile').onclick=()=>$('planFile').click();
$('encoding').onchange=()=>{
  clearCandidate();
  if(!fileBytes)return;
  $('planText').value='';
  try{$('planText').value=decodePlan(fileBytes,$('encoding').value);}
  catch(err){$('planError').textContent=err.message;}
};
$('planFile').onchange=async e=>{
  const f=e.target.files[0];if(!f)return;
  const seq=++fileSequence;
  e.target.value='';fileBytes=null;clearCandidate();$('planText').value='';
  try{
    if(f.size>500000)throw Error('ファイルは500,000バイト以下です。');
    const bytes=new Uint8Array(await f.arrayBuffer());
    if(seq!==fileSequence)return;
    fileBytes=bytes;$('encoding').onchange();
  }catch(err){if(seq===fileSequence)$('planError').textContent=err.message;}
};

function preparePlan(){
  const text=$('planText').value, plans=parsePlans(text);
  const source=$('source').value.trim(),reason=$('reason').value.trim();
  const warning=refWarning(plans,correcting);
  const fingerprint=JSON.stringify([revision,text,correcting,source,reason,warning]);
  const next=cp(state);
  let details='';
  if(correcting){
    requireIdle();
    if(c()?.historyReview)throw Error('旧履歴を照合できない計画は訂正できません。');
    if(c()?.uid!==correcting||plans.length!==1)throw Error('訂正対象を再選択し、1計画だけ指定してください。');
    if(!source||!reason)throw Error('原票版と訂正理由を入力してください。');
    const before=savedSnapshot(c()),after=plans[0];
    if(JSON.stringify(before)===JSON.stringify(after))throw Error('変更がありません。');
    if(retired().some(p=>after.items.some(([name])=>name===p.sku)))
      throw Error('旧SKU実績との混在を避けるため再追加できません。手動で照合してください。');
    const change={before,after,source,reason,at:Date.now(),confirmed:true,wasFinished:d().finished};
    next.plans[state.ci]={...after,uid:correcting,changes:[...c().changes,change]};
    const x=next.containers[state.ci];
    x.sku=Math.max(0,after.items.findIndex(([name])=>name===sku()));
    x.finished=false;
    x.events.push({type:'計画訂正',detail:source+' ／ '+reason,at:change.at});
    details=diff(before,after)+'\n'+source+' ／ '+reason+'\n'+(d().finished?'終了を解除します。':'')+
      '削除・変更したSKUの実績は旧SKUに保持します。誤配分防止のため付替不可。旧SKUに有効実績があれば終了保留。';
  }else{
    checkCount(plans.length);
    next.ci=next.plans.length;
    next.plans.push(...plans.map(p=>({...p,uid:crypto.randomUUID(),changes:[]})));
    next.containers.push(...plans.map(newContainer));
  }
  const {valid,record}=recordFor(next,revision+1);
  const preview=[warning,details,...plans.map(p=>planKey(p)+' ／ '+p.items.length+' SKU\n'+
    p.items.map(([sku,q])=>sku+': '+q).join('\n')+'\n予定合計 '+p.items.reduce((a,x)=>a+x[1],0)),
    '保存後の目安 '+record.length+' / '+STORAGE_LIMIT+' 文字（他の保存分を除く）'].filter(Boolean).join('\n\n');
  return {fingerprint,valid,preview,warning,count:plans.length};
}
$('previewPlan').onclick=()=>{
  clearCandidate();
  try{
    const result=preparePlan();
    candidate=result.fingerprint;
    $('planPreview').textContent=result.preview;
    $('planPreview').classList.remove('hidden');
    $('importPlan').classList.remove('hidden');
  }catch(e){$('planError').textContent=e.message;}
};
$('importPlan').onclick=()=>{
  try{
    requireIdle();
    const result=preparePlan();
    if(candidate!==result.fingerprint)throw Error('内容または記録が変わりました。再度内容確認してください。');
    if(result.warning&&!confirm(result.warning+'\n原票を確認し、別計画として扱いますか？'))return;
    if(!confirm('合計一致だけでは誤配分を検出できません。原票の全ページ・各SKU・個口数と照合し、'+
        (correcting?'差分どおり訂正':result.count+'件を追加')+'しますか？'))return;
    if(!tx(()=>Object.assign(state,result.valid),result.count))throw Error(failure);
    resetForm();$('planPanel').classList.add('hidden');render();toast('計画を保存しました');
  }catch(e){$('planError').textContent=e.message;}
};

function readBackup(text){
  if(new Blob([text]).size>BACKUP_LIMIT)throw Error('退避は32 MBまでです。');
  const b=JSON.parse(text);
  if(b?.app!==APP||![1,2].includes(b.version)||b.state?.schema!==b.version)
    throw Error('このアプリの対応する退避形式ではありません。');
  const imported=validateState(b.state);
  if(!imported.plans.length)throw Error('復元対象がありません。');
  for(const x of imported.containers){
    if(!x.running)continue;
    const g=x.gaps.find(y=>y.id===x.activeGap);
    if(g){g.end=Math.max(g.start,Date.now());g.reason=g.reason||'復元で中断';}
    x.activeGap=null;x.running=false;x.anchor=null;x.acked=false;x.uncertain=true;
    x.events.push({type:'復元',detail:'保存時の進行中作業を中断として復元',at:Date.now()});
  }
  recordFor(imported,1);
  return imported;
}
function backupText(value){
  const payload={app:APP,version:2,state:validateState(value)};
  let text=JSON.stringify(payload,null,2);
  if(new Blob([text]).size>BACKUP_LIMIT)text=JSON.stringify(payload);
  readBackup(text);
  return text;
}
$('rescueRaw').onclick=()=>{
  try{
    if(demo)return;
    const raw=localStorage.getItem(KEY);
    if(raw===null)throw Error('保存原文がありません。');
    // Wrap as a string to preserve even unpaired UTF-16 code units.
    download('container-inspection-UNVERIFIED-raw.json',
      JSON.stringify({kind:'unverified-localStorage-copy',raw}),'application/json');
    $('restoreStatus').textContent='未検証の原文コピーです。通常の退避・復元には使用できません。非公開で保管してください。';
  }catch(e){$('restoreStatus').textContent='原文を取得できません。'+e.message;}
};
$('backupBtn').onclick=()=>exportBackup(false);
$('backupOne').onclick=()=>exportBackup(true);
function exportBackup(single){
  if(demo)return;
  try{
    if(readError||localStorage.getItem(KEY)!==rawSaved)throw Error('端末保存を再読込してください。');
    const target=single?{...real,ci:0,plans:[c()],containers:[d()]}:real;
    const text=backupText(target);
    const suffix=single?'plan-'+(real.ci+1)+'-':'all-';
    download('container-inspection-backup-'+suffix+new Date().toISOString().slice(0,10)+'.json',text,'application/json');
    $('restoreStatus').textContent='保存済み分の復元形式を検証しダウンロードを開始。ファイル保存と別環境での復元を確認してください。';
  }catch(e){$('restoreStatus').textContent='退避できません。'+e.message+' 元の記録を消去せず、計画別退避や閲覧用CSVを保管してください。';}
};
$('restoreBtn').onclick=()=>$('restoreFile').click();
$('restoreFile').onchange=async e=>{
  const f=e.target.files[0];if(!f)return;
  e.target.value='';$('restoreStatus').textContent='検証中…';
  let count=0;
  try{
    requireIdle();
    if(f.size>BACKUP_LIMIT)throw Error('退避は32 MBまでです。');
    const bytes=await f.arrayBuffer();
    requireIdle();
    const imported=readBackup(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    count=imported.plans.length;
    checkCount(count);
    const next=state.plans.length?{...state,ci:state.plans.length,
      plans:state.plans.concat(imported.plans),containers:state.containers.concat(imported.containers)}:imported;
    recordFor(next,revision+1);
    const warning=refWarning(imported.plans);
    if(warning&&!confirm(warning+'\n別計画として復元しますか？'))throw Error('復元を取消しました。');
    const review=imported.plans.filter(p=>p.historyReview).length;
    const note=review?'旧履歴を照合できない'+review+'件は要確認・入力停止です。':'';
    if(!confirm(note+count+'件を追加復元しますか？進行中だった作業は中断として復元します。'))throw Error('復元を取消しました。');
    if(!tx(()=>Object.assign(state,next),count))throw Error(failure);
    $('restoreStatus').textContent=count+'件を追加復元しました。'+note;render();
  }catch(err){
    $('restoreStatus').textContent=(count?'未保存 '+count+'件。':'復元なし。')+err.message+
      ' 元データと退避ファイルを保管し、容量不足時は空の別環境で再試行してください。';
  }
};
async function offlineReady(){
  const ctrl=navigator.serviceWorker.controller;if(!ctrl){$('offlineStatus').textContent='オフライン準備中（初回はオンライン接続）';return;}
  const ch=new MessageChannel();let timeout=setTimeout(()=>{$('offlineStatus').textContent='準備状況を確認できません。再読込してください。';},3000);
  ch.port1.onmessage=e=>{clearTimeout(timeout);$('offlineStatus').textContent=e.data?.ready?'オフライン準備完了':'オフライン準備不足。オンラインで再読込してください。';};ctrl.postMessage({type:'CHECK_READY'},[ch.port2]);
}
function foundUpdate(w){if(!w||!navigator.serviceWorker.controller)return;swWaiting=w;$('applyUpdate').classList.remove('hidden');render();}
if('serviceWorker' in navigator){
  let knownController=navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(updating){location.reload();return;}
    if(knownController&&knownController!==navigator.serviceWorker.controller){versionStale=true;render();}
    knownController=navigator.serviceWorker.controller;offlineReady();
  });
  navigator.serviceWorker.register('./sw.js',{scope:'./'}).then(reg=>{
    offlineReady();foundUpdate(reg.waiting);
    reg.addEventListener('updatefound',()=>{const w=reg.installing;if(w)w.addEventListener('statechange',()=>{if(w.state==='installed')foundUpdate(reg.waiting);});});
  }).catch(()=>{$('offlineStatus').textContent='オフライン準備に失敗（オンライン接続で再試行）';});
}else $('offlineStatus').textContent='この起動方法はオフライン準備に非対応';
$('applyUpdate').onclick=()=>{if(!swWaiting||!canWrite()||demo||real.containers.some(x=>x.running)||entry||selected!==null){toast('作業を中断し、入力・修正を確定してから更新してください。');return;}if($('planText').value&&!confirm('未保存の計画入力は破棄されます。更新を続けますか？'))return;if(!confirm('保存済みデータを保持して更新しますか？'))return;updating=true;render();swWaiting.postMessage({type:'SKIP_WAITING_AFTER_USER_ACTION'});};
readSaved();render();acquire();setInterval(tick,1000);tick();
