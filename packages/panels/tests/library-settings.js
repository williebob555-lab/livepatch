(async()=>{const t=await require('./lib.js')();const {p,ok,c}=t;
const S=(f,a)=>p.evaluate(f,a);
const mid=async s=>{await p.locator(s).first().scrollIntoViewIfNeeded();const b=await p.locator(s).first().boundingBox();return [b.x+b.width/2,b.y+b.height/2]};
const blocks=()=>S(()=>Object.values(lp.bench.mirror.patch.blocks).map(b=>b.kind).sort().join());
const step=async(n,f)=>{try{await f()}catch(e){ok(n+' threw',false,e.message.split('\n')[0])}};
// clear what an earlier run left
const b0=await blocks();
await step('drag',async()=>{const a=await mid('.pn-tile[data-kind=equalizer], .pn-tile[data-kind=eq]');await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(a[0]+40,a[1]+5);await p.mouse.move(500,200,{steps:4});await p.screenshot({path:'/tmp/carry.png'});await p.mouse.up();await p.waitForTimeout(500);ok('drag adds',(await blocks())!==b0,await blocks());ok('picked',!!await S(()=>lp.bench.picked()))});
await step('click',async()=>{const b=await blocks();const a=await mid('.pn-tile[data-kind=compressor]');await p.mouse.click(...a);await p.mouse.move(700,600,{steps:4});await p.mouse.click(700,600);await p.waitForTimeout(500);ok('click carry adds one',(await blocks()).split(',').length===b.split(',').length+1,await blocks());
 const n=await blocks();await p.mouse.click(...a);await p.mouse.move(700,200,{steps:3});await p.keyboard.press('Escape');await p.mouse.click(860,740);await p.waitForTimeout(300);ok('escape cancels',(await blocks())===n)});
await step('return',async()=>{const n=await blocks();const id=await S(()=>Object.values(lp.bench.mirror.patch.blocks).find(b=>b.kind==='compressor')&&Object.entries(lp.bench.mirror.patch.blocks).find(([,b])=>b.kind==='compressor')[0]);
 // grab at the lower left of the block that was dropped at 700,600
 await p.mouse.move(655,650);await p.mouse.down();await p.mouse.move(600,620,{steps:3});await p.mouse.move(130,500,{steps:5});await p.waitForTimeout(200);await p.screenshot({path:'/tmp/return.png'});ok('tray',await p.locator('.pn-return').count()===1);await p.mouse.up();await p.waitForTimeout(400);ok('returned',(await blocks())!==n,await blocks());
 await p.click('[title^="Undo"]');await p.waitForTimeout(400);ok('undo',(await blocks())===n)});
await step('search',async()=>{await p.fill('.pn-search input','loud');ok('search',await p.locator('.pn-tile').count()>0,await p.locator('.pn-tile').allTextContents());await p.fill('.pn-search input','zzz');ok('none',(await p.locator('.pn-hint').textContent()).includes('zzz'));await p.press('.pn-search input','Escape');await p.click('.pn-tabs button:last-child');ok('tab',await p.locator('.pn-tabs [aria-current]').textContent());});
await step('settings',async()=>{await p.click('.pn-toggle:has-text("Settings")');await p.waitForTimeout(300);await p.selectOption('[aria-label="Sample rate"]','96000');await p.waitForTimeout(500);ok('rate',await S(()=>lp.bench.mirror.settings.rate)===96000);await p.screenshot({path:'/tmp/set.png'});await p.selectOption('[aria-label="Sample rate"]','')});
await step('custom',async()=>{const id=await S(()=>{const m=lp.bench.mirror.patch.blocks;const id=Object.keys(m).find(k=>m[k].kind==='compressor');lp.bench.show(id);return id});await p.waitForTimeout(600);await p.click('.pn-shapes button:nth-child(4)');await p.click('.pn-colors button:nth-child(5)');await p.fill('.pn-form label input:not([type=range])','Squish');await p.press('.pn-form label input:not([type=range])','Enter');await p.waitForTimeout(500);const b=await S(id=>lp.bench.mirror.patch.blocks[id],id);ok('look',b.name==='Squish'&&JSON.stringify(b).includes('#7a35b0'),JSON.stringify(b).slice(0,300));
 S(id=>window.dispatchEvent(new Event('x')),id);await p.screenshot({path:'/tmp/cust.png'})});
await t.end()})()
