(async()=>{const t=await require('./lib.js')();const {p,ok}=t;p.setDefaultTimeout(4000);const S=(f,a)=>p.evaluate(f,a);
await S(async()=>{if(!Object.values(lp.bench.mirror.patch.blocks).some(b=>b.kind==='compressor'))lp.bench.add('compressor')});await p.waitForTimeout(500);
await S(()=>{localStorage['livepatch.pins']=JSON.stringify([{id:Object.entries(lp.bench.mirror.patch.blocks).find(([,b])=>b.kind==='compressor')[0],corner:'top-right',whole:true}])});await p.reload();await p.waitForTimeout(2500);
const r=p.locator('.pn-turn input').first();ok('knobs',await p.locator('.pn-turn').count()>3);const b=await r.boundingBox();await p.mouse.click(b.x+b.width/2,b.y+b.height/2);await p.waitForTimeout(400);ok('value',await S(()=>JSON.stringify(Object.values(lp.bench.mirror.patch.blocks).find(b=>b.kind==='compressor').params??{}))!=='{}');
await p.locator('.pn-pin .pn-icon').last().click();await p.waitForTimeout(200);ok('unpinned',await p.locator('.pn-pin').count()===0);await t.end()})()
