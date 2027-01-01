// The calculator from the Library opens in a tab of its own, works there, and one undo takes it away.
(async()=>{const t=await require('./lib.js')({width:1500,height:900});const {p,ok}=t;const S=(f,a)=>p.evaluate(f,a);
const count=()=>S(()=>{const all=Object.values(lp.bench.mirror.patch.blocks);return {all:all.length,out:all.filter(b=>!b.within).map(b=>b.name),cables:Object.keys(lp.bench.mirror.patch.cables).length}});
const before=await count();
const tile=p.locator('.pn-tile[data-kind="preset calculator"]');ok('in the Library',await tile.count()===1);
await p.fill('.pn-search input','sum');ok('found by what it does',(await p.locator('.pn-tile').allTextContents()).includes('Calculator'));await p.fill('.pn-search input','');
await tile.scrollIntoViewIfNeeded();await p.screenshot({path:'/tmp/lib.png'});await tile.dblclick();await p.waitForTimeout(2500);
const after=await count();ok('one more tab, and all else as it was',after.all-before.all===75&&after.cables-before.cables===152&&after.out.length===before.out.length+1,JSON.stringify([before,after]));
await p.screenshot({path:'/tmp/calc.png'});
const keys=await S(()=>Object.entries(lp.bench.mirror.patch.blocks).find(([,b])=>b.kind==='keypad')[0]);
const press=async k=>{for(const v of [1,0]){await S(([b,k,v])=>lp.bench.mirror.play(b,k,v),[keys,k,v]);await p.waitForTimeout(200)}};
for(const k of [7,10,5,12])await press(k);
const shown=await S(()=>Object.values(lp.bench.mirror.patch.blocks).some(b=>b.kind==='display')&&Object.fromEntries(Object.entries(lp.bench.mirror.patch.blocks).filter(([,b])=>b.kind==='display').map(([id,b])=>[b.name,lp.bench.mirror.reading(id)])));
ok('7 + 5 = 12',shown.Tens===1&&shown.Ones===2,JSON.stringify(shown));
await p.click('.pn-toggle:has-text("Settings")');await p.waitForTimeout(1500);ok('the work is shown',/^\d+(\.\d)?%$/.test(await p.locator('.pn-value').textContent()),await p.locator('.pn-value').textContent());await p.screenshot({path:'/tmp/set.png'});
await p.click('[title^="Undo"]');await p.waitForTimeout(600);ok('one undo takes it away',JSON.stringify(await count())===JSON.stringify(before));
await t.end()})()
