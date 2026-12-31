// Run explicitly with Playwright and Chromium. Only loopback and synthetic data.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const key='personal-web-tools:container-inspection:v1';
let legacy=true;
const server=http.createServer((req,res)=>{
  const file=req.url==='/'?'index.html':req.url.slice(1);
  if(!/^(index.html|app.js|sw.js|manifest.webmanifest|icons\/[\w-]+\.png)$/.test(file)){
    res.writeHead(404).end();return;
  }
  const mime={html:'text/html',js:'text/javascript',webmanifest:'application/manifest+json',png:'image/png'};
  res.setHeader('Content-Type',mime[file.split('.').pop()]);
  res.setHeader('Cache-Control','no-store');
  res.end(legacy?execFileSync('git',['show','7bd2b18f6e017c6dee8d8f6202b35f145af90f7d:apps/container-inspection/'+file],{cwd:root}):fs.readFileSync(path.join(root,file)));
});
const errors=[];
const raw=p=>p.evaluate(k=>localStorage.getItem(k),key);
const saved=async p=>JSON.parse(await raw(p)).state;
const restore=async(p,buffer)=>{
  await p.setInputFiles('#restoreFile',{name:'test.json',mimeType:'application/json',buffer});
  await p.waitForFunction(()=>!document.querySelector('#restoreStatus').textContent.includes('検証中'));
  return p.textContent('#restoreStatus');
};
const backup=async (p,id="backupBtn")=>{
  const waiting=p.waitForEvent('download');
  await p.click('#'+id);
  return fs.readFileSync(await (await waiting).path());
};
(async()=>{
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const url='http://127.0.0.1:'+server.address().port+'/';
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    async function open(context,writer=true){
      const p=await context.newPage();
      p.setDefaultTimeout(10000);
      p.on('pageerror',e=>errors.push(e.message));
      p.on('dialog',dialog=>dialog.accept());
      await p.goto(url);
      if(writer)await p.waitForFunction(()=>!document.querySelector('#openPlan').disabled);
      return p;
    }
    const context=await browser.newContext({viewport:{width:412,height:840}});
    let p=await open(context);
    const click=id=>p.click('#'+id);
    const inspect=async text=>{
      await p.fill('#planText',text);await click('previewPlan');
    };
    await p.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
    await click('openPlan');
    await inspect('A,0007,30,X\nB,X,1\nC,Y,2');
    await click('importPlan');
    await p.locator('.quick').first().click();
    await click('pauseBtn');
    const old=await saved(p);
    assert.equal(old.schema,1);
    await p.evaluate(()=>localStorage.setItem('other-app','untouched'));
    const damaged=await open(await browser.newContext());
    await damaged.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
    await damaged.click('#openPlan');
    await damaged.setInputFiles('#planFile',{name:'legacy.csv',mimeType:'text/csv',
      buffer:Buffer.concat([Buffer.from('C,'),Buffer.from([0x8f,0xa4,0x95,0x69]),Buffer.from('A,12,R\nD,B,3,R')])});
    await damaged.waitForFunction(()=>document.querySelector('#planText').value.includes('���iA'));
    await damaged.click('#previewPlan');
    await damaged.click('#importPlan');
    await damaged.locator('.quick').first().click();
    await damaged.click('#pauseBtn');
    await damaged.click('#settingsBtn');
    const legacyBackup=await backup(damaged);
    const legacyState=JSON.parse(legacyBackup).state;
    assert.equal(legacyState.containers[0].p[0].sku,'���iA');
    legacy=false;
    await p.evaluate(async()=>{await (await navigator.serviceWorker.ready).update()});
    await Promise.all([p.waitForEvent('load'),click('applyUpdate')]);
    await p.waitForSelector('#correctPlan',{state:'attached'});
    assert.deepEqual(await saved(p),old);
    assert.equal(await p.evaluate(()=>localStorage.getItem('other-app')),'untouched');
    await damaged.evaluate(async()=>{await (await navigator.serviceWorker.ready).update()});
    await Promise.all([damaged.waitForEvent('load'),damaged.click('#applyUpdate')]);
    await damaged.waitForSelector('#reviewWarning');
    assert.deepEqual(await saved(damaged),legacyState);
    assert(await damaged.locator('.quick').first().isDisabled());
    await damaged.keyboard.press('1');await damaged.keyboard.press('Enter');
    assert.deepEqual(await saved(damaged),legacyState);
    await damaged.click('[data-tab=summary]');
    assert(await damaged.isDisabled('#finishBtn'));
    await damaged.click('#settingsBtn');
    const rescued=JSON.parse(await backup(damaged,'rescueRaw'));
    assert.deepEqual(JSON.parse(rescued.raw).state,legacyState);
    assert.equal(JSON.parse(await backup(damaged)).state.containers[0].p[0].sku,'���iA');
    await damaged.selectOption('#container','1');
    await damaged.click('[data-tab=count]');
    await damaged.locator('.quick').first().click();
    assert.equal((await saved(damaged)).containers[1].p[0].qty,12);
    await damaged.context().close();

    // A genuine v1 archive with an unreadable legacy event layout. Never
    // synthesize a registration or allow counting on the affected plan.
    const uncertain=JSON.parse(legacyBackup);
    uncertain.state.plans[0].items[0][0]='OLD';
    uncertain.state.containers[0].p[0].sku='OLD';
    uncertain.state.containers[0].events.find(e=>e.type==='登録').detail='旧形式・識別不能';
    const legacyPage=await open(await browser.newContext());
    assert.match(await restore(legacyPage,Buffer.from(JSON.stringify(uncertain))),/要確認/);
    await legacyPage.waitForSelector('#historyWarning');
    assert(await legacyPage.locator('.quick').first().isDisabled());
    await legacyPage.click('#openPlan');
    assert(await legacyPage.isDisabled('#correctPlan'));
    await legacyPage.click('#closePlan');
    await legacyPage.selectOption('#container','1');
    await legacyPage.locator('.quick').first().click();
    await legacyPage.click('#pauseBtn');
    await legacyPage.click('#settingsBtn');
    const preserved=JSON.parse(await backup(legacyPage));
    assert.deepEqual(preserved.state.containers[0],uncertain.state.containers[0]);
    assert.equal(preserved.state.containers[1].p[0].qty,12);
    await legacyPage.context().close();
    console.log('PASS ambiguous v1 history isolated, original events retained and other plan writable');
    const recover=await open(await browser.newContext());
    await recover.click('#settingsBtn');
    assert.match(await restore(recover,legacyBackup),/追加復元しました/);
    await recover.waitForSelector('#reviewWarning');
    const again=await open(await browser.newContext());
    assert.match(await restore(again,await backup(recover)),/追加復元しました/);
    assert.deepEqual((await saved(again)).containers,legacyState.containers);
    await again.waitForSelector('#reviewWarning');
    await again.context().close();

    const correct=async(page,csv)=>{
      await page.click('#openPlan');await page.click('#correctPlan');
      await page.fill('#source','改訂');await page.fill('#reason','原票と照合');
      await page.fill('#planText',csv);await page.click('#previewPlan');
      await page.click('#importPlan');
    };
    await correct(recover,'C,商品A,12,R');
    assert(await recover.isHidden('#reviewWarning'));
    const fixed=await saved(recover);
    assert.equal(fixed.plans[0].changes[0].before.items[0][0],'���iA');
    assert.deepEqual(fixed.containers[0].p,legacyState.containers[0].p);
    await recover.click('[data-tab=history]');
    assert.match((await backup(recover,'csvBtn')).toString(),/"不明","不明","不明","���iA".*"旧SKU","集計外"/);
    await recover.click('#retiredTitle');
    await recover.click('#retiredActions button'); // empty reason
    assert.deepEqual(await saved(recover),fixed);
    recover.removeAllListeners('dialog');
    recover.on('dialog',d=>d.type()==='prompt'?d.accept('原票で誤登録確認'):d.accept());
    await recover.click('#retiredActions button');
    const resolved=await saved(recover);
    assert.deepEqual(resolved.containers[0].p[0],{...legacyState.containers[0].p[0],deleted:true});
    assert.match(resolved.containers[0].events.at(-1).detail,/誤登録確認/);
    await recover.click('[data-tab=summary]');await recover.click('#finishBtn');
    assert((await saved(recover)).containers[0].finished);
    const cleaned=await open(await browser.newContext());
    assert.match(await restore(cleaned,await backup(recover)),/追加復元しました/);
    assert.deepEqual(await saved(cleaned),await saved(recover));
    await cleaned.context().close();await recover.context().close();
    console.log('PASS legacy CP932 corruption, SW upgrade, unaffected plan, v1/v2 backup, correction and audited cancellation');
    await context.setOffline(true);
    await p.close();
    p=await open(context);
    await p.waitForSelector('#openPlan:enabled');
    assert.equal(await p.textContent('#actual'),'12');
    await context.setOffline(false);
    const second=await open(context,false);
    assert(await second.isDisabled('#openPlan'));
    await second.close();
    await click('openPlan');
    await inspect('container,sku,qty,unit\nA,S,3,PCS');
    assert.match(await p.textContent('#planError'),/unit/);
    await inspect(Array.from({length:498},(_,i)=>'F'+i+',S,1').join('\n'));
    assert.match(await p.textContent('#planError'),/500/);
    await p.setInputFiles('#planFile',{name:'test.csv',mimeType:'text/csv',
      buffer:Buffer.concat([Buffer.from('A,000'),Buffer.from([0x93,0xfa,0x96,0x7b]),Buffer.from(',2,Y')])});
    await p.waitForFunction(()=>document.querySelector('#planText').value.includes('000日本'));
    await click('previewPlan');
    assert.match(await p.textContent('#planPreview'),/別ref/);
    await click('closePlan');
    await p.locator('.pallet').first().click();await click('checkBtn');
    await p.locator('.quick').first().click();
    await p.locator('.pallet').last().click();await click('deleteBtn');
    await click('pauseBtn');
    await p.click('[data-tab=summary]');await click('finishBtn');
    const before=await saved(p);
    assert(before.containers[0].finished);
    await click('openPlan');await click('correctPlan');
    await p.fill('#source','v2');await p.fill('#reason','架空の訂正');
    await inspect('A2,0008,19,Z\nA2,追加,1,Z');
    await p.evaluate(()=>{window.original=Storage.prototype.setItem;
      Storage.prototype.setItem=()=>{throw new DOMException('quota','QuotaExceededError')}});
    await click('importPlan');
    assert.match(await p.textContent('#writeStatus'),/未保存 1件/);
    assert.deepEqual(await saved(p),before);
    await p.evaluate(()=>{Storage.prototype.setItem=window.original});
    await click('importPlan');
    const after=await saved(p);
    assert.equal(after.plans[0].uid,before.plans[0].uid);
    assert.equal(after.containers[0].finished,false);
    assert.deepEqual(after.containers[0].p,before.containers[0].p);
    assert.deepEqual(after.containers[0].events.slice(0,-1),before.containers[0].events);
    assert.equal(await p.textContent('#actual'),'0');
    assert.match(await p.textContent('#retiredRows'),/確認済.*\n.*取消/);
    await click('finishBtn');
    assert.equal((await saved(p)).containers[0].finished,false);
    await click('settingsBtn');
    const partial=await backup(p,'backupOne');
    assert.deepEqual(JSON.parse(partial).state.plans,[after.plans[0]]);
    const audit=await backup(p);
    const another=await open(await browser.newContext());
    assert.match(await restore(another,audit),/追加復元しました/);
    assert.deepEqual(await saved(another),after);
    assert.match(await restore(another,audit),/重複/);
    assert.deepEqual(await saved(another),after);
    console.log('PASS v1 SW update, offline new tab, two tabs, CSV, 3+498, rollback, correction and audit roundtrip');
    const fresh=await open(await browser.newContext());
    await fresh.click('#openPlan');await fresh.fill('#planText','A,X,12,R');
    await fresh.click('#previewPlan');await fresh.click('#importPlan');
    await fresh.locator('.quick').first().click();await fresh.click('#pauseBtn');
    const original=(await saved(fresh)).containers[0].p[0].origin;
    await fresh.locator('.pallet').first().click();
    await fresh.locator('.quick').nth(1).click();
    await correct(fresh,'B,Y,12,T');
    await fresh.click('[data-tab=history]');
    const csv=(await backup(fresh,'csvBtn')).toString();
    assert.match(csv,/"1","A","R","X","1","15".*"旧SKU","集計外","2","B","T"/);
    await fresh.click('#settingsBtn');
    const packet=JSON.parse(await backup(fresh));
    assert.deepEqual(packet.state.containers[0].p[0].origin,original);
    const isolated=await open(await browser.newContext());
    const reject=async mutate=>{
      const bad=structuredClone(packet);
      mutate(bad.state.containers[0],bad.state.plans[0]);
      assert.doesNotMatch(await restore(isolated,Buffer.from(JSON.stringify(bad))),/追加復元しました/);
      assert.equal(await raw(isolated),null);
    };
    await reject(x=>x.p.splice(0,1));
    await reject(x=>x.p[0].deleted=true);
    await reject(x=>x.p[0].edited=false);
    await reject(x=>x.p[0].checked=true);
    await reject(x=>x.events.push(x.events.find(e=>e.type==='登録')));
    await reject(x=>{
      x.p[0].deleted=true;
      x.events.push({type:'旧SKU照合取消',detail:'P1 X × 15 ／ ',at:1});
    });
    await reject(x=>{
      x.p[0].deleted=true;
      x.events.push({type:'取消',detail:'P01 X × 15',at:1});
    });
    await reject(x=>x.finished=true);
    await reject(x=>x.p[0].origin.version=2);
    await reject(x=>x.p[0].origin.id='B');
    await reject((x,plan)=>{
      const r=plan.changes[0];
      plan.changes.push({...r,before:r.after,after:r.before});
      Object.assign(plan,r.before);
      x.events.push({...x.events.at(-1)});
    });
    await isolated.evaluate(k=>localStorage.setItem(k,'{broken'),key);
    await isolated.reload();await isolated.waitForSelector('#openPlan:disabled');
    await isolated.click('#settingsBtn');
    assert(await isolated.isDisabled('#backupBtn'));
    assert.equal(JSON.parse(await backup(isolated,'rescueRaw')).raw,'{broken');
    assert.equal(await raw(isolated),'{broken');
    await isolated.context().close();
    await fresh.click('[data-tab=count]');await fresh.locator('.quick').first().click();
    await fresh.click('#pauseBtn');
    await correct(fresh,'B,Y,13,T');
    await fresh.locator('.pallet').first().click();await fresh.click('#deleteBtn');
    const late=(await saved(fresh)).containers[0].p[1];
    assert(late.deleted);assert.equal(late.origin.version,2);
    // A single real UI-generated backup with both retired and active pallets.
    // Equal timestamps and a clock reversal must not reorder the event stream.
    const sku='A × 12 → 15 ／ P02 記録';
    await correct(fresh,'B,'+sku+',20,T');
    await fresh.evaluate(()=>{Date.now=()=>1700000000000});
    await fresh.locator('.quick').first().click();
    await fresh.click('#pauseBtn');
    const check=async()=>{
      await fresh.locator('.pallet').first().click();
      await fresh.click('#checkBtn');
    };
    await check();
    await fresh.locator('.pallet').first().click();
    await fresh.locator('.quick').nth(1).click();
    assert.equal((await saved(fresh)).containers[0].p[2].checked,false);
    await fresh.evaluate(()=>{Date.now=()=>1600000000000});
    await check();await check();await check();
    const verified=await backup(fresh);
    const source=JSON.parse(verified);
    const finalRows=source.state.containers[0].p;
    assert(finalRows[1].deleted&&finalRows[2].checked&&finalRows[2].edited);
    assert.equal(finalRows[2].qty,15);
    const receiver=await open(await browser.newContext());
    for(const mutate of [
      x=>x.p.shift(),x=>x.p[0].deleted=true,x=>x.p[2].qty=99,x=>x.p[2].checked=false,
      x=>x.p[1].deleted=false,x=>x.events.pop(),x=>x.events.find(e=>e.type==='数量修正').detail='P01 X 11 → 15'
    ]){
      const bad=structuredClone(source);
      mutate(bad.state.containers[0]);
      const result=await restore(receiver,Buffer.from(JSON.stringify(bad)));
      assert.match(result,/復元なし/);
      assert.equal(await raw(receiver),null);
    }
    assert.match(await restore(receiver,verified),/追加復元しました/);
    assert.deepEqual(await saved(receiver),source.state);
    await receiver.click('#settingsBtn');
    assert.deepEqual(JSON.parse(await backup(receiver)).state,source.state);
    await receiver.click('#resetBtn');
    assert((await saved(receiver)).containers[0].p[2].deleted);
    await receiver.context().close();
    console.log('PASS missing retired row, false cancellation, quantity and check tampering rejected; valid edit/recheck/bulk cancel and clock reversal');
    await fresh.context().close();
    console.log('PASS CSV registration identity, later edits, conflicting backups, raw rescue');
    for(const size of [20,24]){
      const fixture={...old,plans:[],containers:[]};
      for(let i=0;i<size;i++){
        fixture.plans.push({id:'FAKE-'+i,ref:'R',items:Array.from({length:1000},(_,j)=>['0'+j+'架'.repeat(36)+'x'.repeat(72),123])});
        const sku=fixture.plans[i].items[0][0];
        const template=before.containers[0];
        fixture.containers.push({...template,
          p:template.p.map(({origin,...r})=>({...r,sku})),
          events:template.events.map(({palletId,...e})=>({...e,detail:e.detail.replace('0007',sku)}))});
      }
      const v1=Buffer.from(JSON.stringify({app:'container-inspection',version:1,state:fixture},null,2));
      const src=await open(await browser.newContext());
      await src.click('#settingsBtn');
      assert.match(await restore(src,v1),/追加復元しました/);
      assert(!(await saved(src)).plans.some(plan=>plan.historyReview));
      const file=await backup(src);
      console.log(size,'plans, v1',v1.length,'bytes, v2',file.length,'bytes');
      const dest=await open(await browser.newContext());
      assert.match(await restore(dest,file),/追加復元しました/);
      assert.deepEqual(await saved(dest),await saved(src));
      assert.deepEqual((await saved(dest)).containers,fixture.containers);
      if(size===24){
        assert(file.length>5000000);
        await p.evaluate(()=>localStorage.setItem('synthetic-space','x'.repeat(3000000)));
        assert.match(await restore(p,file),/未保存 24件/);
        assert.deepEqual(await saved(p),after);
        await p.selectOption('#container','1');
        await p.click('[data-tab=count]');
        await p.locator('.quick').first().click();
        assert.equal((await saved(p)).containers[1].p[0].qty,12);
        assert.equal(await p.evaluate(()=>localStorage.getItem('synthetic-space').length),3000000);
        console.log('PASS actual quota refusal, existing edit, unrelated key preserved');
      }else assert(file.length<5000000&&file.length>4700000);
      await src.context().close();await dest.context().close();
    }
    // Simulate an accidental downgrade only on the isolated loopback server.
    const recoveryContext=await browser.newContext();
    const newer=await open(recoveryContext);
    await newer.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
    assert.match(await restore(newer,audit),/追加復元しました/);
    const priorRaw=await raw(newer);
    legacy=true;
    await newer.evaluate(async()=>{await (await navigator.serviceWorker.ready).update()});
    await Promise.all([newer.waitForEvent('load'),newer.click('#applyUpdate')]);
    await newer.waitForFunction(()=>document.querySelector('#writeStatus').textContent.includes('読み込めません'));
    assert.equal(await raw(newer),priorRaw);
    legacy=false;
    await newer.evaluate(async()=>{await (await navigator.serviceWorker.ready).update()});
    await newer.waitForSelector('#applyUpdate',{state:'visible'});
    const waiting=recoveryContext.serviceWorkers().find(w=>w.url()===url+'sw.js'&&w!==recoveryContext.serviceWorkers()[0]);
    const activated=waiting.evaluate(()=>new Promise(resolve=>{
      if(self.registration.active?.state==='activated'&&!self.registration.waiting)return resolve(true);
      self.addEventListener('activate',()=>resolve(true));
    }));
    await newer.close();
    await Promise.race([activated,new Promise((_,reject)=>setTimeout(()=>reject(Error('worker activation timeout')),8000))]);
    const restarted=await open(recoveryContext);
    assert.equal(await raw(restarted),priorRaw);
    await restarted.click('#settingsBtn');
    assert.deepEqual(JSON.parse(await backup(restarted)).state,after);
    console.log('PASS accidental v1 downgrade preserves data, compatible shell and full restart restore access');
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
