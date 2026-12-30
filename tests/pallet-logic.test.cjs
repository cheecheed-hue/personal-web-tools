const test=require('node:test');
const assert=require('node:assert/strict');
const p=require('../apps/pallet-counter/app.js');
test('pallet counts, recheck and correction retain timestamps',()=>{
 const start=Date.UTC(2026,0,1);
 let rows=p.add([],12,start);rows=p.add(rows,16,start+30000);rows=p.add(rows,7,start+355000);
 assert.deepEqual(p.totals(rows),{pallets:3,sum:35,checked:0,checkedQty:0});
 assert.equal(rows[2].gapMs,325000);
 rows=p.toggle(rows,0);rows=p.toggle(rows,2);rows=p.revise(rows,2,8);
 assert.deepEqual(p.totals(rows),{pallets:3,sum:36,checked:1,checkedQty:12});
 assert.equal(rows[2].registeredAt,start+355000);assert.equal(rows[2].gapMs,325000);
 assert.deepEqual(p.decode(p.encode(rows)),rows);
 assert.throws(()=>p.decode('{"format":"wrong","version":1,"rows":[]}'));
});
test('quantity validation and independent app storage format',()=>{
 for(const v of ['0','-1','1.2','9999999','abc'])assert.equal(p.parseQty(v),null);
 assert.equal(p.parseQty('12'),12);assert.equal(p.parseQty('16'),16);
 assert.throws(()=>p.decode('{"app":"container-inspection","version":1,"state":{}}',true));
});
