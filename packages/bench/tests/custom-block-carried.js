// A custom block from the Library, and then something placed inside of it.
(async()=>{const {p,S,reset,ok,end}=await require('./lib.js')();await reset([]);
await S(()=>window.bench.carry('group',{x:600,y:400}));await p.waitForTimeout(700);await S(()=>window.bench.add('group',{x:600,y:400}));await p.waitForTimeout(900);
const u=await S(()=>Object.entries(t.mirror.patch.blocks).find(([,b])=>b.kind==='group')[0]);await S(u=>window.bench.enter(u),u);await p.waitForTimeout(400);
await S(()=>window.bench.add('gain'));await p.waitForTimeout(800);
ok('goes inside of it',await S(u=>Object.values(t.mirror.patch.blocks).some(b=>b.kind==='gain'&&b.within===u),u),await p.locator('.lp-say').textContent()+' level '+await S(()=>t.floor().id));await end()})().catch(e=>{console.log(e);process.exit(1)})
