'use strict';
/* UI は提供された SKU一覧版を維持。元資料のデータは含めない。 */
const $=id=>document.getElementById(id), KEY='personal-web-tools:container-inspection:v1', LOCK=KEY+':writer', APP='container-inspection';
const newContainer=()=>({p:[],events:[],gaps:[],samples:[],running:false,anchor:null,acked:false,activeGap:null,next:1,sku:0,finished:false,fromStart:true,uncertain:false});
const fresh=()=>({schema:1,ci:0,base:180,mult:2.2,plans:[],containers:[]});
const DEMO_PLANS=[{id:'FICTIONAL-DEMO-A',ref:'SYNTHETIC',items:[['EXAMPLE-X07',30],['EXAMPLE-X70',48],['EXAMPLE-Y01',19]]},{id:'FICTIONAL-DEMO-B',ref:'SYNTHETIC',items:[['EXAMPLE-X07',24],['EXAMPLE-X70',32],['EXAMPLE-Z01',14]]}];
const cp=v=>structuredClone(v), esc=v=>String(v??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
const isInt=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const ts=n=>isInt(n,0,8640000000000000), str=(v,min,max)=>typeof v==='string'&&v.length>=min&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const planKey=p=>JSON.stringify([p.id,p.ref]);
const normSKU=v=>String(v).normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu,'');
function normalizePlan(v) {
  if(!v||!str(v.id,1,100)||!str(v.ref??'',0,100)||!Array.isArray(v.items)||!v.items.length||v.items.length>1000)throw Error('コンテナ・SKU・数量の形式をご確認ください。');
  const id=v.id.trim(),ref=(v.ref??'').trim(), seen=new Set(),items=[];
  if(!id)throw Error('コンテナ番号が空です。');
  for(const row of v.items){
    if(!Array.isArray(row)||row.length!==2||!str(row[0],1,120)||!isInt(row[1],1,9999999))throw Error('SKUと予定数を確認してください（正の整数）');
    const sku=row[0].trim(), n=normSKU(sku);
    if(!sku||!n||seen.has(n))throw Error('同じコンテナ内に重複したSKUがあります。');
    seen.add(n);items.push([sku,row[1]]);
  }
  return {id,ref,items};
}
function validateState(v){
  if(!v||v.schema!==1||!Array.isArray(v.plans)||v.plans.length>500||!Array.isArray(v.containers)||v.plans.length!==v.containers.length||!isInt(v.ci,0,Math.max(0,v.plans.length-1))||!isInt(v.base,30,1800)||typeof v.mult!=='number'||!Number.isFinite(v.mult)||v.mult<1.5||v.mult>5)throw Error('保存形式が不正です。');
  const plans=v.plans.map(normalizePlan), keys=plans.map(planKey);
  if(new Set(keys).size!==keys.length)throw Error('重複コンテナがあります。');
  const containers=v.containers.map((x,i)=>{
    if(!x||!Array.isArray(x.p)||!Array.isArray(x.events)||!Array.isArray(x.gaps)||!Array.isArray(x.samples)||!isInt(x.sku,0,plans[i].items.length-1)||!isInt(x.next,1,999999999)||typeof x.running!=='boolean'||typeof x.finished!=='boolean'||(x.anchor!==null&&!ts(x.anchor))||(x.running&&x.anchor===null)||x.running&&x.finished||typeof x.acked!=='boolean'||typeof x.fromStart!=='boolean'||typeof x.uncertain!=='boolean'||!x.samples.every(n=>isInt(n,0,86400000)))throw Error('記録の形式が不正です。');
    const skus=new Set(plans[i].items.map(z=>z[0])),ids=new Set();
    for(const p of x.p){
      if(!p||!isInt(p.id,1,x.next-1)||ids.has(p.id)||!skus.has(p.sku)||!isInt(p.qty,1,9999)||!ts(p.at)||!isInt(p.interval,0,86400000)||typeof p.gap!=='boolean'||typeof p.checked!=='boolean'||typeof p.edited!=='boolean'||(p.deleted!==undefined&&typeof p.deleted!=='boolean'))throw Error('パレット記録の形式が不正です。');
      ids.add(p.id);
    }
    if(!x.events.every(e=>e&&str(e.type,1,50)&&str(e.detail,0,1000)&&ts(e.at)))throw Error('変更履歴の形式が不正です。');
    const gIds=new Set();
    for(const g of x.gaps){
      if(!g||!str(g.id,1,100)||gIds.has(g.id)||!ts(g.start)||!ts(g.detected)||(g.end!==null&&!ts(g.end))||!isInt(g.limit,0,86400000)||!isInt(g.after,0,x.next-1)||(g.reason!==null&&!str(g.reason,0,300)))throw Error('登録間隔の履歴が不正です。');
      gIds.add(g.id);
    }
    if(x.activeGap!==null&&(!gIds.has(x.activeGap)||!x.running||x.gaps.find(g=>g.id===x.activeGap).end!==null))throw Error('登録間隔の状態が不正です。');
    if(x.gaps.some(g=>g.end===null&&g.id!==x.activeGap))throw Error('未終了の登録間隔が不正です。');
    return {p:x.p.map(p=>({id:p.id,sku:p.sku,qty:p.qty,at:p.at,interval:p.interval,gap:p.gap,checked:p.checked,edited:p.edited,deleted:p.deleted===true})),events:x.events.map(e=>({type:e.type,detail:e.detail,at:e.at})),gaps:x.gaps.map(g=>({id:g.id,start:g.start,detected:g.detected,end:g.end,limit:g.limit,after:g.after,reason:g.reason})),samples:x.samples.slice(-8),running:x.running,anchor:x.anchor,acked:x.acked,activeGap:x.activeGap,next:x.next,sku:x.sku,finished:x.finished,fromStart:x.fromStart,uncertain:x.uncertain};
  });
  return {schema:1,ci:v.ci,base:v.base,mult:v.mult,plans,containers};
}
let real=fresh(),revision=0,rawSaved=null,locked=false,releaseLock=null,saveBlocked=false,readError='',demo=false,state=real,tab='count',selected=null,entry='',toastTimer,pickerFilter='all',candidate=null,clockLast=Date.now(),swWaiting=null,updating=false,versionStale=false;
const empty=newContainer(),d=()=>state.containers[state.ci]||empty,c=()=>state.plans[state.ci]||null,sku=()=>c()?.items[d().sku]?.[0]||'',active=()=>d().p.filter(p=>!p.deleted),skuRows=()=>active().filter(p=>p.sku===sku()),sum=a=>a.reduce((s,p)=>s+p.qty,0),pad=n=>String(n).padStart(2,'0'),fmt=t=>new Date(t).toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit',second:'2-digit'}), duration=s=>pad(Math.floor(s/60))+':'+pad(s%60);
function readSaved(){
  try {
    const raw=localStorage.getItem(KEY);
    if(raw===null){real=fresh();revision=0;}
    else{const v=JSON.parse(raw);if(v.app!==APP||!isInt(v.revision,1,Number.MAX_SAFE_INTEGER-1))throw Error('保存形式が不正です');real=validateState(v.state);revision=v.revision;}
    rawSaved=raw;readError='';saveBlocked=false;if(!demo)state=real;
  }catch(e){readError='保存データを読み込めません。元データは上書きしません。';saveBlocked=true;}
}
function canWrite(){return locked&&!saveBlocked&&!readError&&!updating&&!versionStale}
function status(){
  const label=demo?'デモ専用データ（保存しない）':versionStale?'新バージョンへ切替済み：再読込してください':readError||saveBlocked?'保存エラー・編集停止':locked?'端末内保存（このブラウザー）':'閲覧のみ：他画面の編集中または編集権未取得';
  $('storageStatus').textContent=label;$('writeStatus').textContent=readError||label;
  $('writeStatus').classList.toggle('bad',!demo&&!canWrite());$('retryWrite').classList.toggle('hidden',canWrite()||demo);
}
function toast(msg){$('toast').textContent=msg;$('toast').classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.add('hidden'),2400)}
function tx(fn){
  if(!demo&&!canWrite()){toast(readError||'編集できません。他の画面を閉じて再読込してください。');return false;}
  const before=state,next=cp(state);state=next;
  try{
    fn();if(demo){render();return true;}
    const valid=validateState(next);
    if(localStorage.getItem(KEY)!==rawSaved)throw Error('他の画面で記録が変更されました。');
    const record=JSON.stringify({app:APP,revision:revision+1,state:valid});
    localStorage.setItem(KEY,record);
    rawSaved=record;revision++;real=valid;state=real;return true;
  }catch(e){state=before;if(!demo){saveBlocked=true;readError='保存または入力検証に失敗しました。変更を記録せず編集を停止しました。'+String(e.message||'').slice(0,180);}toast(readError||String(e.message));render();return false;}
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
$('retryWrite').onclick=()=>{if(versionStale){location.reload();return;}if(!demo&&!entry&&selected===null){if(locked){readSaved();render();}else acquire();}else toast('入力・修正を取消してから再読込してください。')};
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
function pause(){if(!c())return;if(tx(()=>{if(d().running)pauseMutation();else begin()}))render()}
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
  if(!c())return;const n=Number(value);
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
      const p={id:x.next++,sku:sku(),qty:n,at:now,interval:delta,gap,checked:false,edited:false,deleted:false};x.p.push(p);
      event('登録','P'+pad(p.id)+' '+p.sku+' × '+n,now);x.anchor=now;x.acked=false;x.fromStart=false;x.uncertain=false;msg='P'+pad(p.id)+' '+n+'ケース 登録';
    }
  }))return;
  entry='';selected=null;$('message').textContent='';render();toast(msg);
}
function keypress(k){if(!c()||!demo&&!canWrite())return;$('message').textContent='';if(k==='C')entry='';else if(k==='⌫')entry=entry.slice(0,-1);else if(k==='確定'){commit(entry);return}else if(['12','15','16'].includes(k)){commit(k);return}else entry=(entry+k).replace(/^0+(?=\d)/,'').slice(0,4);$('entry').textContent=entry||'0'}
function pick(p){if(!demo&&!canWrite())return;selected=p.id;entry=String(p.qty);render()}
function renderHistory(){const x=d();$('historyHelp').textContent='現在の警告基準 '+duration(threshold())+' ／学習対象 '+x.samples.length+'件。登録漏れは推定です。';
const lines=[...x.gaps.map(g=>({t:g.detected,html:'<div class="logrow" style="border-color:#e8ba72"><strong class="warn">登録空白 '+(g.end!==null?duration(Math.max(0,Math.floor((g.end-g.start)/1000))):'継続中')+'</strong><small>'+fmt(g.start)+' ～ '+(g.end!==null?fmt(g.end):'現在')+' ｜ P'+pad(g.after)+' の後<br>'+esc(g.reason||'未確認')+'</small></div>'})),...x.events.map(e=>({t:e.at,html:'<div class="logrow"><strong>'+esc(e.type)+'　'+esc(e.detail)+'</strong><small>'+fmt(e.at)+'</small></div>'}))].sort((a,b)=>b.t-a.t);$('logList').innerHTML=lines.length?lines.map(l=>l.html).join(''):'<div class="empty">履歴はまだありません</div>'}
function render(){
  const x=d(),items=c()?.items||[],rows=skuRows(),a=sum(rows),t=items[x.sku]?.[1]||0,total=sum(active()),target=items.reduce((s,v)=>s+v[1],0),writable=demo||canWrite();
  $('demoBanner').classList.toggle('hidden',!demo);$('leaveDemo').classList.toggle('hidden',!demo);
  const opts=state.plans.map((v,i)=>'<option value="'+i+'">'+esc(v.id)+'　｜　'+esc(v.ref||'参照なし')+'</option>');$('container').innerHTML=opts.join('')||'<option value="">計画を追加してください</option>';$('container').value=c()?String(state.ci):'';
  $('overall').textContent=total+' / '+target+' ケース';$('progress').style.width=(target?Math.min(100,total/target*100):0)+'%';$('progress').style.background=total>target?'#b92035':'#007c70';
  document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));['count','summary','history'].forEach(v=>$(v+'Panel').classList.toggle('hidden',tab!==v));$('palletPanel').classList.toggle('hidden',tab!=='count');
  $('activeSkuText').textContent=sku()||'計画なし';renderRecent();$('prevSku').disabled=!writable||!c()||x.sku===0;$('nextSku').disabled=!writable||!c()||x.sku>=items.length-1;$('planned').textContent=t;$('actual').textContent=a;$('remaining').textContent=Math.abs(t-a);$('remainLabel').textContent=a>t?'超過':'残数';$('remaining').className='metric '+(a>t?'bad':a===t?'good':'');
  $('entry').textContent=entry||'0';$('entryLabel').textContent=selected===null?'新規パレット':'P'+pad(selected)+' の数量を修正';$('cancelEdit').classList.toggle('hidden',selected===null);$('editActions').classList.toggle('hidden',selected===null);const sel=rows.find(p=>p.id===selected);$('checkBtn').textContent=sel?.checked?'再確認印を解除':'再確認済みにする';
  $('palletCount').textContent=rows.length+'枚 ／ 合計 '+a;$('palletList').innerHTML='';if(!rows.length)$('palletList').innerHTML='<div class="empty" style="grid-column:1/-1">未登録</div>';rows.forEach(p=>{const b=document.createElement('button');b.className='pallet'+(p.id===selected?' selected':'')+(p.checked?' checked':'')+(p.edited?' edited':'');b.innerHTML='<span>P'+pad(p.id)+(p.checked?' ✓':'')+'</span><strong>'+p.qty+'</strong><span class="'+(p.gap?'gapflag':'')+'">'+(p.gap?'! ':'')+fmt(p.at).slice(0,5)+'</span>';b.disabled=!writable;b.onclick=()=>pick(p);$('palletList').append(b)});
  let matches=0;$('summaryList').innerHTML='';items.forEach((v,i)=>{const pr=active().filter(p=>p.sku===v[0]),q=sum(pr),diff=v[1]-q;if(!diff)matches++;const div=document.createElement('div');div.className='skurow';div.innerHTML='<div><button>'+esc(v[0])+'</button><small>'+pr.length+'枚　'+q+' / '+v[1]+' ケース</small><div class="bar"><span style="width:'+Math.min(100,q/v[1]*100)+'%;background:'+(q>v[1]?'#b92035':'#007c70')+'"></span></div></div><span class="tag '+(diff===0?'good':diff<0?'bad':'warn')+'">'+(diff===0?'一致':diff<0?'超過 '+(-diff):'残 '+diff)+'</span>';div.querySelector('button').disabled=!writable;div.querySelector('button').onclick=()=>{if(selectSku(i))setTab('count')};$('summaryList').append(div)});$('completed').textContent=matches+' / '+items.length+' SKU 一致';$('finishBtn').textContent=x.finished?'終了済み':'検品を終了する';$('finishBtn').disabled=!c()||x.finished||!writable;
  $('baseThreshold').value=state.base;$('multiplier').value=state.mult;
  ['pauseBtn','skuPickerBtn','checkBtn','deleteBtn','resetBtn','container','ackBtn'].forEach(id=>$(id).disabled=!c()||!writable);
  document.querySelectorAll('#keyboard button').forEach(b=>b.disabled=!c()||!writable);
  ['baseThreshold','multiplier'].forEach(id=>$(id).disabled=!writable);
  $('openPlan').disabled=demo||!canWrite();$('backupBtn').disabled=demo||!!readError&&rawSaved===null;$('restoreBtn').disabled=demo||!canWrite();$('applyUpdate').disabled=demo||!canWrite()||state.containers.some(z=>z.running)||!!entry||selected!==null;
  $('planHelp').textContent=state.plans.length?state.plans.length+'件の計画（現在の記録は端末保存）':'初めて使う場合は検品計画を追加してください。';
  $('csvBtn').disabled=!c();renderHistory();status();
}
$('container').onchange=e=>{const n=Number(e.target.value);if(!isInt(n,0,state.plans.length-1))return;if(entry&&!confirm('入力途中の数量を破棄しますか？')){render();return;}if(tx(()=>{if(d().running)pauseMutation();state.ci=n;})){entry='';selected=null;}render();};
$('prevSku').onclick=()=>selectSku(d().sku-1);$('nextSku').onclick=()=>selectSku(d().sku+1);
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>setTab(b.dataset.tab));$('pauseBtn').onclick=pause;
$('ackBtn').onclick=()=>{if(tx(()=>{const x=d(),g=x.gaps.find(g=>g.id===x.activeGap);if(g)g.reason=(g.reason||'登録間隔')+'／確認済み';x.acked=true;event('警告確認','作業継続（漏れなしとは断定しない）');}))render()};$('gapHistoryBtn').onclick=()=>setTab('history');
['7','8','9','12','4','5','6','15','1','2','3','16','C','0','⌫','確定'].forEach(k=>{const b=document.createElement('button');const quick=['12','15','16'].includes(k);b.className=quick?'quick':k==='確定'?'primary':'';b.innerHTML=k+(quick?'<span class="sub">即登録</span>':'');b.onclick=()=>keypress(k);$('keyboard').append(b)});
$('cancelEdit').onclick=()=>{selected=null;entry='';render()};
$('checkBtn').onclick=()=>{if(tx(()=>{const p=d().p.find(p=>p.id===selected&&!p.deleted);if(!p)throw Error('記録なし');p.checked=!p.checked;event('再確認','P'+pad(p.id)+' '+(p.checked?'確認済み':'確認解除'));})){entry='';selected=null;render();}};
$('deleteBtn').onclick=()=>{const p=d().p.find(p=>p.id===selected&&!p.deleted);if(p&&confirm('P'+pad(p.id)+' の記録を取り消しますか？')&&tx(()=>{const q=d().p.find(p=>p.id===selected&&!p.deleted);q.deleted=true;event('取消','P'+pad(q.id)+' '+q.sku+' × '+q.qty);})){entry='';selected=null;render();}};
$('finishBtn').onclick=()=>{if(entry||selected!==null){toast('入力・修正を確定または取消してください。');return;}const mismatch=c().items.filter(v=>sum(active().filter(p=>p.sku===v[0]))!==v[1]).length;if(!confirm(mismatch?mismatch+' SKUに数量差があります。終了しますか？':'登録上の数量一致を確認して終了しますか？'))return;if(tx(()=>{const x=d();closeGap(Date.now(),'検品終了');x.running=false;x.anchor=null;x.finished=true;x.uncertain=false;event('終了',mismatch?'数量不一致あり':'登録上の数量一致');})){render();toast('検品を終了しました');}};
$('settingsBtn').onclick=()=>{$('settingsPanel').classList.toggle('hidden');if(!$('settingsPanel').classList.contains('hidden'))$('settingsPanel').scrollIntoView({behavior:'smooth',block:'nearest'})};$('closeSettings').onclick=()=>$('settingsPanel').classList.add('hidden');
$('baseThreshold').onchange=e=>{tx(()=>{state.base=Math.max(30,Math.min(1800,Math.round(Number(e.target.value)||180)))});render()};$('multiplier').onchange=e=>{tx(()=>{state.mult=Math.max(1.5,Math.min(5,Number(e.target.value)||2.2))});render()};
$('demoBtn').onclick=()=>{if(entry||selected!==null){toast('入力・修正を確定または取消してください。');return;}if(real.containers.some(x=>x.running)){toast('実作業を中断してからデモを開始してください。');return;}demo=true;state=fresh();state.plans=cp(DEMO_PLANS);state.containers=state.plans.map(newContainer);const x=d(),now=Date.now();x.samples=[75,82,90,78];x.p.push({id:1,sku:sku(),qty:15,at:now-400000,interval:0,checked:false,edited:false,gap:false,deleted:false});x.p.push({id:2,sku:sku(),qty:12,at:now-325000,interval:75,checked:false,edited:false,gap:false,deleted:false});x.next=3;x.running=true;x.anchor=now-325000;x.fromStart=false;entry='';selected=null;tab='count';$('settingsPanel').classList.add('hidden');render();tick();toast('架空デモ：5分25秒の空白')};
$('leaveDemo').onclick=()=>{demo=false;readSaved();state=real;entry='';selected=null;tab='count';render()};
$('resetBtn').onclick=()=>{if(!c()||!confirm('現在の有効記録をすべて取消します。元の時刻・数量・取消履歴は残ります。続けますか？'))return;if(tx(()=>{for(const p of active()){p.deleted=true;event('取消','P'+pad(p.id)+' '+p.sku+' × '+p.qty)}if(d().running)pauseMutation();d().finished=false;d().samples=[];})){selected=null;entry='';render()}};
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);}
function safeFilename(s){return String(s).replace(/[^\p{L}\p{N}_.-]/gu,'_').slice(0,100)||'inspection'}
function csvField(v){let s=String(v??'');if(/^[\s]*[=+\-@]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
$('csvBtn').onclick=()=>{if(!c())return;const rows=[['コンテナ','参照','SKU','パレット番号','ケース数','登録時刻','間隔秒','警告','再確認','取消'],...d().p.map(p=>[c().id,c().ref,p.sku,p.id,p.qty,new Date(p.at).toISOString(),p.interval,p.gap?'あり':'',p.checked?'済':'',p.deleted?'取消':'']),[],['種別','時刻','詳細'],...d().events.map(e=>[e.type,new Date(e.at).toISOString(),e.detail]),[],['警告開始','終了','警告基準秒','直前パレット','確認状況'],...d().gaps.map(g=>[new Date(g.start).toISOString(),g.end!==null?new Date(g.end).toISOString():'',g.limit,g.after,g.reason||'未確認'])];download((demo?'demo_':'')+safeFilename(c().id)+'_inspection.csv','\ufeff'+rows.map(r=>r.map(csvField).join(',')).join('\r\n'),'text/csv;charset=utf-8')};
document.addEventListener('keydown',e=>{if(tab!=='count'||!$('skuOverlay').classList.contains('hidden')||!$('planPanel').classList.contains('hidden')||!$('settingsPanel').classList.contains('hidden')||['INPUT','SELECT','TEXTAREA','BUTTON'].includes(document.activeElement.tagName))return;if(/^\d$/.test(e.key)){e.preventDefault();keypress(e.key)}else if(e.key==='Enter'){e.preventDefault();keypress('確定')}else if(e.key==='Backspace'){e.preventDefault();keypress('⌫')}});
function renderRecent(){const box=$('recentSKUs'),latest=[...new Set(active().slice().reverse().map(p=>p.sku))].filter(v=>v!==sku()).slice(0,3);box.innerHTML='';box.classList.toggle('hidden',latest.length===0);if(!latest.length)return;const label=document.createElement('span');label.className='caption';label.textContent='直近';box.append(label);for(const v of latest){let b=document.createElement('button');b.textContent=v;b.title=v;b.disabled=!demo&&!canWrite();b.onclick=()=>selectSku(c().items.findIndex(item=>item[0]===v));box.append(b)}}
function renderPicker(){
  if(!c())return;const query=normSKU($('skuSearch').value),items=c().items;
  const mapped=items.map((v,i)=>{const ps=active().filter(p=>p.sku===v[0]),q=sum(ps);return {id:v[0],i,planned:v[1],qty:q,diff:v[1]-q,pallets:ps.length}});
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
  const push=()=>{row.push(field);field='';closed=false;}, line=()=>{push();if(row.some(v=>v.trim()))rows.push(row);row=[];};
  for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;}
    else if(c===',' ){push();}else if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;line();}else if(c==='"'&&!field&&!closed){quoted=true;}else if(closed||c==='"')throw Error('CSVの引用符が不正です。');else field+=c;}
  if(quoted)throw Error('CSVの引用符が閉じられていません。');line();return rows;
}
function parsePlans(text){
  text=text.replace(/^\ufeff/,'').trim();if(!text||text.length>500000)throw Error('計画が空または大きすぎます。');
  let plans;
  if(text.startsWith('{')||text.startsWith('[')){
    const v=JSON.parse(text);plans=Array.isArray(v)?v:v.containers;
  }else{
    const rows=parseCsv(text),map=new Map();
    if(rows[0]?.map(v=>v.trim().toLowerCase()).slice(0,3).join(',')==='container,sku,qty')rows.shift();
    for(const row of rows){
      if(row.length<3||row.length>4)throw Error('CSV列は container,sku,qty,ref（任意）です。');
      const [id,sku,qty,ref='']=row.map(v=>v.trim());if(!/^\d+$/.test(qty))throw Error('予定数量は数字の整数で入力してください。');
      const k=planKey({id,ref});if(!map.has(k))map.set(k,{id,ref,items:[]});map.get(k).items.push([sku,Number(qty)]);
    }
    plans=[...map.values()];
  }
  if(!Array.isArray(plans)||!plans.length||plans.length>500)throw Error('検品計画がありません、または件数が多すぎます。');
  plans=plans.map(normalizePlan);if(new Set(plans.map(planKey)).size!==plans.length)throw Error('コンテナと参照番号の重複があります。');return plans;
}
function clearCandidate(){candidate=null;$('importPlan').classList.add('hidden');$('planPreview').classList.add('hidden');$('planError').textContent='';}
$('openPlan').onclick=()=>{$('planPanel').classList.toggle('hidden');};$('closePlan').onclick=()=>{$('planPanel').classList.add('hidden');};
$('planText').oninput=clearCandidate;$('loadPlanFile').onclick=()=>$('planFile').click();
$('planFile').onchange=async e=>{clearCandidate();try{const f=e.target.files[0];if(!f)return;if(f.size>500000)throw Error('ファイルが大きすぎます。');$('planText').value=await f.text();}catch(err){$('planError').textContent=err.message;}finally{e.target.value='';}};
$('previewPlan').onclick=()=>{clearCandidate();try{const plans=parsePlans($('planText').value);if(plans.some(p=>real.plans.some(r=>planKey(p)===planKey(r))))throw Error('既存と同一のコンテナ・参照番号があります。');candidate=plans;$('planPreview').textContent=plans.map(p=>p.id+' / '+p.ref+'\n'+p.items.map(x=>x[0]+': '+x[1]).join('\n')+'\n予定合計 '+p.items.reduce((a,x)=>a+x[1],0)).join('\n\n');$('planPreview').classList.remove('hidden');$('importPlan').classList.remove('hidden');}catch(e){$('planError').textContent=e.message;}};
$('importPlan').onclick=()=>{if(!candidate||demo||!canWrite())return;if(state.containers.some(x=>x.running)||entry||selected!==null){$('planError').textContent='実作業を中断し、入力・修正を確定または取消してから追加してください。';return;}if(!confirm(candidate.length+'件の計画を追加しますか？'))return;if(tx(()=>{if(candidate.some(p=>state.plans.some(r=>planKey(p)===planKey(r))))throw Error('重複計画');const i=state.plans.length;state.plans.push(...cp(candidate));state.containers.push(...candidate.map(newContainer));state.ci=i;})){$('planText').value='';clearCandidate();$('planPanel').classList.add('hidden');render();toast('検品計画を追加しました');}};
$('backupBtn').onclick=()=>{if(demo)return;const text=rawSaved??JSON.stringify({app:APP,revision:1,state:real});try{const b=JSON.parse(text);validateState(b.state);download('container-inspection-backup-'+new Date().toISOString().slice(0,10)+'.json',JSON.stringify({app:APP,version:1,state:b.state},null,2),'application/json');toast('退避ファイルを出力しました');}catch(e){toast('保存データの検証に失敗し退避できません。');}};
$('restoreBtn').onclick=()=>$('restoreFile').click();
$('restoreFile').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>5000000)throw Error('復元ファイルが大きすぎます。');if(demo||!canWrite()||state.containers.some(x=>x.running)||entry||selected!==null)throw Error('作業を中断し、入力を確定・取消してから復元してください。');const b=JSON.parse(await f.text());if(b.app!==APP||b.version!==1)throw Error('このアプリの復元ファイルではありません。');const imported=validateState(b.state);if(!imported.plans.length)throw Error('復元対象の計画はありません。');if(imported.plans.some(p=>real.plans.some(r=>planKey(p)===planKey(r))))throw Error('既存計画と重複するため復元しません。既存データは保持しました。');if(!confirm(imported.plans.length+'件の計画・記録を追加復元しますか？\n進行中だった作業は中断として復元します。'))return;
  if(tx(()=>{const i=state.plans.length;for(const x of imported.containers){if(x.running){const g=x.gaps.find(y=>y.id===x.activeGap);if(g){g.end=Math.max(g.start,Date.now());g.reason='復元で中断';}x.activeGap=null;x.running=false;x.anchor=null;x.acked=false;x.uncertain=true;x.events.push({type:'復元',detail:'保存時の進行中作業を中断として復元',at:Date.now()});}}state.plans.push(...imported.plans);state.containers.push(...imported.containers);state.ci=i;if(i===0){state.base=imported.base;state.mult=imported.mult;}})){$('restoreStatus').textContent='追加復元しました。';render();toast('復元完了');}
}catch(err){$('restoreStatus').textContent=err.message;}finally{e.target.value='';}};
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
$('applyUpdate').onclick=()=>{if(!swWaiting||!canWrite()||demo||real.containers.some(x=>x.running)||entry||selected!==null){toast('作業を中断し、入力・修正を確定してから更新してください。');return;}if(!confirm('保存済みデータを保持して更新しますか？'))return;updating=true;render();swWaiting.postMessage({type:'SKIP_WAITING_AFTER_USER_ACTION'});};
readSaved();render();acquire();setInterval(tick,1000);tick();
