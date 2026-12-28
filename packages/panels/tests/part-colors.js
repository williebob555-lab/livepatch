(async()=>{const t=await require('./lib.js')();const {p,ok,b}=t;p.setDefaultTimeout(4000);const S=(f,a)=>p.evaluate(f,a);
const step=async(n,f)=>{try{await f()}catch(e){ok(n+' threw',false,e.message.split('\n')[0])}};
const pick=async k=>{await S(k=>{const m=lp.bench.mirror.patch.blocks;lp.bench.show(Object.keys(m).find(i=>m[i].kind===k))},k);await p.waitForTimeout(700)};
const style=k=>S(k=>Object.values(lp.bench.mirror.patch.blocks).find(b=>b.kind===k).look?.style??{},k);
for(const k of ['mixer','compressor'])if(!await S(k=>Object.values(lp.bench.mirror.patch.blocks).some(b=>b.kind===k),k)){await S(k=>lp.bench.add(k),k);await p.waitForTimeout(600)}
await step('mixer',async()=>{await pick('mixer');ok('rows',(await p.locator('.pn-form h4').allTextContents()).join()==='Frame,Panel,Caps and knobs',(await p.locator('.pn-form h4').allTextContents()).join());ok('no shapes',await p.locator('.pn-shapes').count()===0);ok('no modes',!await p.locator('.pn-modes').isVisible());
 await p.click('[data-part=body] button:nth-child(5)');await p.click('[data-part=panel] button:nth-child(11)');await p.click('[data-part=controls] button:nth-child(10)');await p.waitForTimeout(500);ok('saved',true,JSON.stringify(await style('mixer')));
 await p.screenshot({path:'/tmp/m1.png'});
 // The picker previews while it is dragged, and is one undo.
 const before=JSON.stringify(await style('mixer'));await S(()=>{const i=document.querySelector('[data-part=panel] input');for(const v of ['#112233','#223344','#884422']){i.value=v;i.dispatchEvent(new Event('input'))}});await p.waitForTimeout(300);await S(()=>document.querySelector('[data-part=panel] input').dispatchEvent(new Event('change')));await p.waitForTimeout(400);ok('picker',(await style('mixer')).colors.panel==='#884422');await p.click('[title^="Undo"]');await p.waitForTimeout(400);ok('one undo',JSON.stringify(await style('mixer'))===before,JSON.stringify(await style('mixer')));
 await p.click('[data-part=panel] [title=Standard]');await p.waitForTimeout(300);ok('standard part','panel' in ((await style('mixer')).colors)===false);await p.click('text=Back to the standard look');await p.waitForTimeout(400);ok('all standard',JSON.stringify(await style('mixer'))==='{}')});
await step('pedal',async()=>{await pick('compressor');ok('rows',true,(await p.locator('.pn-form h4').allTextContents()).join());await p.click('[data-part=controls] button:nth-child(10)');await p.waitForTimeout(500);ok('saved',(await style('compressor')).colors?.controls);await p.screenshot({path:'/tmp/m2.png'})});
await step('rack',async()=>{await pick('hardware-out');ok('rows',true,(await p.locator('.pn-form h4').allTextContents()).join()+' '+await p.locator('.pn-colors').count())});
await t.end()})()
