const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
test('two independent installable app manifests and assets',()=>{
 const names=['pallet-counter','container-inspection'], ids=[];
 for(const name of names){
  const root=path.join(__dirname,'../apps',name);
  const m=JSON.parse(fs.readFileSync(path.join(root,'manifest.webmanifest'),'utf8'));
  assert.equal(m.display,'standalone');assert.equal(m.scope,'./');assert.equal(m.start_url,'./');
  assert.equal(m.id,'/personal-web-tools/apps/'+name+'/');ids.push(m.id);
  for(const icon of m.icons){
   const b=fs.readFileSync(path.join(root,icon.src));
   const [w,h]=icon.sizes.split('x').map(Number);
   assert.equal(b.readUInt32BE(16),w);assert.equal(b.readUInt32BE(20),h);
  }
  assert.ok(fs.existsSync(path.join(root,'sw.js')));
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  assert.match(html,/rel="manifest"/);assert.doesNotMatch(html,/https?:\/\/[^\s"']+/);
 }
 assert.notEqual(ids[0],ids[1]);
});
