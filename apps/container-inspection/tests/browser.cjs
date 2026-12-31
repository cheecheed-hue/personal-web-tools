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
    legacy=false;
    await p.evaluate(async()=>{await (await navigator.serviceWorker.ready).update()});
    await Promise.all([p.waitForEvent('load'),click('applyUpdate')]);
    await p.waitForSelector('#correctPlan',{state:'attached'});
    assert.deepEqual(await saved(p),old);
    assert.equal(await p.evaluate(()=>localStorage.getItem('other-app')),'untouched');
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
    for(const size of [20,24]){
      const fixture={...old,plans:[],containers:[]};
      for(let i=0;i<size;i++){
        fixture.plans.push({id:'FAKE-'+i,ref:'R',items:Array.from({length:1000},(_,j)=>['0'+j+'架'.repeat(36)+'x'.repeat(72),123])});
        fixture.containers.push({...before.containers[0],p:before.containers[0].p.map(r=>({...r,sku:fixture.plans[i].items[0][0]}))});
      }
      const v1=Buffer.from(JSON.stringify({app:'container-inspection',version:1,state:fixture},null,2));
      const src=await open(await browser.newContext());
      await src.click('#settingsBtn');
      assert.match(await restore(src,v1),/追加復元しました/);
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
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
