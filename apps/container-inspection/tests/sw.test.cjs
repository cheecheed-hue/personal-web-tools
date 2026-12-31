const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const base='https://test.invalid/personal-web-tools/apps/container-inspection/';
const hooks=new Map(), other='personal-web-tools-pallet-counter-shell-v9',old='personal-web-tools-container-inspection-shell-v0';
class Cache {
  constructor(){this.entries=new Map()}
  async addAll(items){for(const req of items)this.entries.set(req.url,new Response('fixture:'+req.url))}
  async match(u){return this.entries.get(u)}
}
const cachesMap=new Map([[other,new Cache()],[old,new Cache()]]);
let claimed=false,skipped=false;
const self={registration:{scope:base},clients:{claim:()=>{claimed=true;}},skipWaiting:()=>{skipped=true;},addEventListener:(k,cb)=>hooks.set(k,cb)};
const caches={open:async name=>{if(!cachesMap.has(name))cachesMap.set(name,new Cache());return cachesMap.get(name)},keys:async()=>[...cachesMap.keys()],delete:async name=>cachesMap.delete(name)};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../sw.js'),'utf8'),{self,caches,URL,Request,Response,Promise});
async function event(name,data={}){let promise;hooks.get(name)({...data,waitUntil:p=>promise=p,respondWith:p=>promise=p});return promise?await promise:undefined}
(async()=>{
 await event('install');
 assert(!skipped,'install must not skip waiting automatically');
 assert(cachesMap.has(other));
 await event('activate');assert(claimed);assert(cachesMap.has(other));assert(!cachesMap.has(old));
 const app=cachesMap.get('personal-web-tools-container-inspection-shell-v3');assert(app.entries.has(base+'app.js'));
 const res=await event('fetch',{request:{method:'GET',url:base,mode:'navigate'}});assert.equal(await res.text(),'fixture:'+base);
 const scriptRes=await event('fetch',{request:{method:'GET',url:base+'app.js',mode:'cors'}});assert.equal(await scriptRes.text(),'fixture:'+base+'app.js');
 assert.equal(await event('fetch',{request:{method:'GET',url:'https://test.invalid/personal-web-tools/apps/pallet-counter/',mode:'navigate'}}),undefined);
 assert.equal(await event('fetch',{request:{method:'POST',url:base,mode:'cors'}}),undefined);
 app.entries.delete(base+'app.js');
 const missing=await event('fetch',{request:{method:'GET',url:base+'app.js',mode:'cors'}});assert.equal(missing.status,503);
 let ready;await event('message',{data:{type:'CHECK_READY'},ports:[{postMessage:v=>ready=v.ready}]});assert.equal(ready,false);
 await event('message',{data:{type:'SKIP_WAITING_AFTER_USER_ACTION'}});assert(skipped);
 console.log('PASS: mocked Service Worker install, no automatic skipWaiting, own-cache cleanup only, exact shell caching, cross-app untouched, missing asset 503, explicit update');
})().catch(e=>{console.error(e);process.exitCode=1});
