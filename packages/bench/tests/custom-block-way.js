(async()=>{const {p,S,reset,jack,ctl,drag,ok,end}=await require('./lib.js')();const PNG=require('fs');
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const scene=[...require('./scene.js'),B('v','group','Tiny',1700,420,{within:'u'}),B('vi','group-in','In',0,0,{within:'v',look:{port:'in'}}),B('ve','eq','Deep EQ',300,-60,{within:'v'}),B('w','group','Tinier',800,0,{within:'v'}),B('we','noise-gate','Deepest',0,0,{within:'w'})];
await reset(scene);await p.waitForTimeout(400);
const mid=()=>S(()=>{const q=t.list().find(q=>q.screen),v=t.view;return [(q.x+q.screen.x+100-v.x)*v.scale,(q.y+q.screen.y+50-v.y)*v.scale]});
// Out is two goes: to the end, and a push against it.
const out=async()=>{for(let i=0;i<60;i++){await p.mouse.wheel(0,90);await p.waitForTimeout(20)}await p.waitForTimeout(400);for(let i=0;i<6;i++)await p.mouse.wheel(0,90);await p.waitForTimeout(2600)};
// wheel in at a corner of the screen, look at every step for a jump
await p.mouse.move(...await S(()=>{const q=t.list().find(q=>q.screen),v=t.view;return [(q.x+q.screen.x+160-v.x)*v.scale,(q.y+q.screen.y+20-v.y)*v.scale]}));
const track=()=>S(()=>t.floor().id+' '+t.view.scale.toFixed(3));let path=[];for(let i=0;i<34;i++){await p.mouse.wheel(0,-90);await p.waitForTimeout(25);path.push(await track())}
ok('wheel goes in',path.some(x=>x.startsWith('u')),path.filter((_,i)=>i%5==0).join(' | '));
await out();ok('wheel goes out',(await track()).startsWith('null'),await track());
// a screen near the top edge moves down to the middle, away from the pointer
await S(()=>{const q=t.list().find(q=>q.screen);const s=0.9;t.view={scale:s,x:q.x+q.screen.x+94-700/s,y:q.y+q.screen.y+53-90/s}});await p.waitForTimeout(200);
await p.mouse.move(700,90);for(let i=0;i<34;i++){await p.mouse.wheel(0,-90);await p.waitForTimeout(25)}ok('in from the top edge',(await track()).startsWith('u'),await track());
await out();
// same picture on both sides
await S(()=>t.fit());const f=await S(()=>{const q=t.list().find(q=>q.screen);const a={x:q.x+q.screen.x,y:q.y+q.screen.y,w:188,h:106};const s=Math.max(1400/188,860/106);t.view={scale:s,x:a.x+94-700/s,y:a.y+53-430/s};return s});await p.waitForTimeout(500);
await S(()=>{t.mirror.status.running=false});await p.waitForTimeout(500);
await S(()=>t.enter(t.list().find(q=>q.screen)));await p.waitForTimeout(500);
await S(()=>t.leave());await p.waitForTimeout(200);const back=await S(()=>t.view.scale);ok('out again at the same zoom',Math.abs(back-f)<1e-6);
// nested
await S(()=>{t.enter(t.list().find(q=>q.screen));t.fit()});await p.waitForTimeout(400);
await S(()=>t.go('v'));await p.waitForTimeout(2600);ok('unit in a unit',await S(()=>t.floor().id)==='v');
await S(()=>t.go('w'));await p.waitForTimeout(2300);ok('and one more',await S(()=>t.floor().id)==='w');ok('way',(await p.locator('.lp-way').innerText()).replace(/\s+/g,' ')==='Bench Night Shift Tiny Tinier',await p.locator('.lp-way').innerText());
await p.click('.lp-way button:has-text("Bench")');await p.waitForTimeout(2300);ok('back to the bench at once',await S(()=>t.floor().id)===null);
// nothing is drawn while nothing changes
// A real status, such as after a slow cycle, says again that it plays, so it gets three tries.
let rests=false;for(let i=0;i<3&&!rests;i++){await S(()=>{t.mirror.status.running=false});await p.waitForTimeout(700);const a=await S(()=>t.frames());await p.waitForTimeout(800);rests=await S(()=>t.frames())===a}ok('rests',rests);
// the unit disappears while one is inside
await S(()=>t.enter(t.list().find(q=>q.screen)));await S(()=>t.mirror.edit([{edit:'removeBlock',id:'u'}]));await p.waitForTimeout(400);ok('unit gone: on the bench',await S(()=>t.floor().id)===null);
await end()})().catch(e=>{console.log(e);process.exit(1)})
