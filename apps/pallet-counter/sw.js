"use strict";
const PREFIX="personal-web-tools:pallet-counter:";
const CACHE=PREFIX+"v1";
const BASE=self.registration.scope;
const URLS=["./","./index.html","./app.js","./manifest.webmanifest","./icons/icon-192.png","./icons/icon-512.png"].map(p=>new URL(p,BASE).href);
self.addEventListener("install",e=>e.waitUntil((async()=>{const c=await caches.open(CACHE);await c.addAll(URLS.map(u=>new Request(u,{cache:"reload"})));})()));
self.addEventListener("activate",e=>e.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener("message",e=>{if(e.data?.type==="APPLY_UPDATE")self.skipWaiting();if(e.data?.type==="CHECK_READY"&&e.ports[0])e.waitUntil((async()=>{try{const c=await caches.open(CACHE);const rs=await Promise.all(URLS.map(u=>c.match(u)));e.ports[0].postMessage({ready:rs.every(Boolean)});}catch{e.ports[0].postMessage({ready:false});}})());});
self.addEventListener("fetch",e=>{if(e.request.method!=="GET")return;const u=new URL(e.request.url);if(u.origin!==new URL(BASE).origin||!u.pathname.startsWith(new URL(BASE).pathname))return;
 if(e.request.mode==="navigate"){e.respondWith((async()=>{const c=await caches.open(CACHE);return await c.match(URLS[1])||await c.match(URLS[0])||Response.error();})());return;}
 if(URLS.includes(u.href)){e.respondWith((async()=>{return await (await caches.open(CACHE)).match(u.href)||Response.error();})());}});
