/* アプリごとにスコープ・キャッシュ名を分離。実データ・出力はキャッシュしない。 */
const PREFIX = 'personal-web-tools-container-inspection-shell-';
const CACHE = PREFIX + 'v1';
const BASE = self.registration.scope;
const urls = [
  './','./index.html','./app.js','./manifest.webmanifest','./icons/icon-192.png',
  './icons/icon-512.png','./icons/maskable-512.png'
].map(path => new URL(path, BASE).href);
const allowed = new Set(urls);
self.addEventListener('install', ev => {
  ev.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try { await cache.addAll(urls.map(url => new Request(url,{cache:'reload'}))); }
    catch(error) { await caches.delete(CACHE); throw error; }
  })());
});
self.addEventListener('activate', ev => {
  ev.waitUntil((async () => {
    for(const name of await caches.keys()) {
      if(name.startsWith(PREFIX) && name!==CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', ev => {
  if(ev.request.method !== 'GET') return;
  const url = new URL(ev.request.url);
  if(!url.href.startsWith(BASE)) return;
  const key = ev.request.mode==='navigate' && (url.pathname===new URL(BASE).pathname || url.pathname===new URL('./index.html',BASE).pathname) && !url.search
    ? urls[0] : url.href;
  if(!allowed.has(key)) return;
  ev.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const response = await cache.match(key);
    if(response) return response;
    return new Response('オフライン準備が完了していません。オンラインで再度お試しください。',{status:503,headers:{'Content-Type':'text/plain;charset=UTF-8'}});
  })());
});
self.addEventListener('message',ev=>{
  if(ev.data?.type==='SKIP_WAITING_AFTER_USER_ACTION') self.skipWaiting();
  if(ev.data?.type==='CHECK_READY' && ev.ports[0]) ev.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    const ready=(await Promise.all(urls.map(u=>cache.match(u)))).every(Boolean);
    ev.ports[0].postMessage({ready,version:CACHE});
  })());
});
