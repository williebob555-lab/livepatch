// Needs the page with the panels (PANELS=1 sh build.sh ...): blocks come out of the Library as by hand.
(async()=>{const {p,S,reset,jack,drag,ok,end}=await require('./lib.js')({width:1500,height:900});
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const floor=()=>S(()=>t.floor().id),blocks=()=>S(()=>Object.entries(t.mirror.patch.blocks).map(([id,b])=>({id,...b}))),said=()=>S(()=>document.querySelector('.lp-say').textContent);
const left=async()=>(await p.locator('.lp-bench canvas').first().boundingBox());const o=await left();
const tile=async k=>{const q=p.locator(`.pn-tile[data-kind="${k}"]`);await q.scrollIntoViewIfNeeded();const b=await q.boundingBox();return [b.x+b.width/2,b.y+b.height/2]};
const pull=async(k,to)=>{const a=await tile(k);await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(a[0]+20,a[1]+20);await p.mouse.move(...to,{steps:5})};
const glass=()=>S(()=>{const q=t.list().find(q=>q.screen),v=t.view,r=document.querySelector('.lp-bench canvas').getBoundingClientRect();return [r.x+(q.x+q.screen.x+q.screen.w/2-v.x)*v.scale,r.y+(q.y+q.screen.y+q.screen.h/2-v.y)*v.scale]});
const wheel=async(n,by,gap=10)=>{for(let i=0;i<n;i++){await p.mouse.wheel(0,by);await p.waitForTimeout(gap)}};
const settle=()=>p.waitForFunction(()=>!t.trip(),null,{timeout:15000});
const start=async()=>{await S(()=>lp.bench.enter(null));await reset([B('q','eq','Q',3000,0)]);await p.waitForFunction(()=>Object.values(t.mirror.patch.blocks).every(b=>b.kind==='eq')&&!!t.mirror.patch.blocks.q);await S(()=>{t.view={x:-600,y:-300,scale:1}});await p.waitForTimeout(300)};

// The way it failed: into the glass in the moment in which the new block is not there yet.
await start();await pull('group',[700,450]);await p.mouse.up();await p.mouse.move(...await glass());await wheel(40,-120,0);await p.waitForTimeout(600);
ok('never inside of something that is not there',[null,...(await blocks()).map(b=>b.id)].includes(await floor()),await floor());
const u=(await blocks()).find(b=>b.kind==='group').id;
if(await floor()!==u){await p.mouse.move(...await glass());await wheel(20,-120);await p.waitForTimeout(400)}ok('inside the real one',await floor()===u,await floor());
for(const [k,x] of [['group-in',600],['eq',800],['group-out',1100],['mixer',800],['group',950],['wireless',700]]){await pull(k,[x,500]);await p.mouse.up();await p.waitForTimeout(500);}
let b=await blocks();const inside=b.filter(q=>q.within===u).map(q=>q.kind).sort().join();ok('everything lands inside',inside==='eq,group,group-in,group-out,mixer',inside);ok('no complaint',!/There is no/.test(await said()),await said());
ok('wireless too',(await S(()=>Object.values(t.mirror.patch.cables).some(c=>c.wireless&&(c.to.within||c.from.within)))));
await p.keyboard.press('Escape');await p.keyboard.press('Escape');

// Carried along into another one.
await start();await S(([e])=>t.mirror.edit([e]),[B('u','group','Night Shift',0,0)]);await p.waitForTimeout(300);
await pull('eq',await glass());const at=await glass();await wheel(20,-120,20);await p.waitForTimeout(300);ok('a block in the hand comes along',await floor()==='u');
const c=await S(()=>{const q=t.list().find(q=>q.id==='carried'),v=t.view,r=document.querySelector('.lp-bench canvas').getBoundingClientRect();return q&&[r.x+(q.x+q.w/2-v.x)*v.scale,r.y+(q.y+q.h/2-v.y)*v.scale]});ok('and stays under the pointer',c&&Math.hypot(c[0]-at[0],c[1]-at[1])<2,JSON.stringify([c,at]));
await p.mouse.up();await p.waitForTimeout(600);ok('and lands inside',(await blocks()).some(q=>q.kind==='eq'&&q.within==='u'));

// Out again only on purpose.
await p.mouse.move(800,500);await wheel(60,120,15);const far=await S(()=>t.view.scale);ok('zooming out stays inside',await floor()==='u'&&!(await S(()=>!!t.trip())),far);ok('far enough to see around',far<=0.36);ok('and says how to leave',/Scroll out again to leave Night Shift/.test(await said()),await said());
await p.waitForTimeout(400);await wheel(2,120);await p.waitForTimeout(400);ok('two notches are not enough',await floor()==='u'&&!(await S(()=>!!t.trip())));
const before=await S(()=>{const q=t.list().find(q=>q.kind==='eq'),v=t.view;return q.w*v.scale});
await p.waitForTimeout(400);await wheel(4,120);ok('a push leaves',await S(()=>t.trip()?.out===true));
// On the way out nothing gets larger than it was.
let most=0;for(let i=0;i<60&&await S(()=>!!t.trip());i++){most=Math.max(most,await S(()=>{if(t.floor().id!=='u')return 0;const q=t.list().find(q=>q.kind==='eq');return q.w*t.view.scale}));await p.waitForTimeout(20)}
await settle();ok('on the bench',await floor()===null);ok('without zooming in first',most<before*1.05,most+' '+before);ok('the glass shows as much as ever',await S(()=>t.floors.get('u').slack===1));
// The rest of the same push does not zoom the bench.
await p.waitForTimeout(400);const s=await S(()=>t.view.scale);await wheel(1,120);ok('the wheel works again',await S(()=>t.view.scale)<s);
await end()})().catch(e=>{console.log(e);process.exit(1)})
