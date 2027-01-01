// Plugs under the mouse: what a press takes, when the sound stops, and what one undo takes back.
(async()=>{const {p,S,reset,jack,drag,ok,end}=await require('./lib.js')({width:1300,height:800},1);
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const C=(id,a,b,more={})=>({edit:'addCable',id,cable:{from:a,to:b,...more}});const J=(block,port)=>({block,port});
const blocks=[B('g1','app-in','Guitar',0,40,{config:{channels:2}}),B('e1','eq','EQ',440,40),B('e2','eq','EQ 2',860,40)];
const cables=()=>S(()=>structuredClone(t.mirror.patch.cables));const count=async()=>Object.keys(await cables()).length;
const undos=()=>S(()=>t.mirror.undos.length);const wait=ms=>p.waitForTimeout(ms);
const spot=(id,side,out)=>S(([id,side,out])=>{t.survey();const e=t.end(id,side);const v=t.view;return [(e.x+e.dx*out-v.x)*v.scale,(e.y+e.dy*out-v.y)*v.scale]},[id,side,out]);
const by=(a,x,y)=>[a[0]+x,a[1]+y];
const joined=C('k1',J('g1','out'),J('e1','in'));
const start=async(...e)=>{await reset([...blocks,...e]);await wait(600)};

await start(joined);
let a=await jack('g1:out',-25);await drag(a,by(a,40,170));ok('the name beside a jack in use starts no cable',await count()===1);
await start(joined);a=await jack('g1:out',-2);await p.mouse.click(...a);await wait(200);ok('a click leaves nothing',await count()===1);
await start();a=await jack('g1:out');await drag(a,by(a,60,220));ok('a new cable that reaches no jack is not kept',await count()===0);
a=await jack('g1:out');await drag(a,await jack('e1:in'));ok('and one that does is',await count()===1);

// Pulled out, the sound stops before it is put down.
await start(joined);let n=await undos();a=await spot('k1','to',20);await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(...by(a,-40,120),{steps:4});await wait(300);
let c=(await cables()).k1;ok('the sound stops while the plug is in the hand',!!c.to.loose,JSON.stringify(c.to));
ok('nothing to undo yet',await undos()===n);
await p.keyboard.press('Escape');await wait(400);c=(await cables()).k1;ok('Escape puts it back',c.to.block==='e1'&&await undos()===n,JSON.stringify(c.to));await p.mouse.up();await wait(200);
a=await spot('k1','to',20);await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(...by(a,-40,160),{steps:4});await wait(150);await p.mouse.move(...a,{steps:4});await p.mouse.up();await wait(400);
c=(await cables()).k1;ok('back in the same jack is no step',c.to.block==='e1'&&await undos()===n,JSON.stringify(c.to));
a=await spot('k1','to',20);await drag(a,await jack('e2:in'));c=(await cables()).k1;ok('in another jack',c.to.block==='e2'&&await undos()===n+1);
await S(()=>t.mirror.step(true));await wait(400);c=(await cables()).k1;ok('one undo takes back the whole move',c.to.block==='e1',JSON.stringify(c.to));
await S(()=>t.mirror.step(false));await wait(400);c=(await cables()).k1;ok('and redo does it again',c.to.block==='e2');
// A quick throw: everything before the core has answered.
a=await spot('k1','to',20);const z=await jack('e1:in');await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(...by(a,-9,9));await p.mouse.move(...z);await p.mouse.up();await wait(500);c=(await cables()).k1;ok('a quick move too',c.to.block==='e1'&&await undos()===n+2,JSON.stringify(c.to));

// Let go away from any jack, there is no cable any more.
const item=async text=>{const e=p.getByText(text,{exact:true});const n=await e.count();if(n)await e.first().click();await wait(400);return n===1};
for(const side of ['to','from']){
 await start(joined);n=await undos();a=await spot('k1',side,20);await drag(a,by(a,0,230));ok('a plug let go on the bench removes its cable, '+side,await count()===0&&await undos()===n+1);
 await S(()=>t.mirror.step(true));await wait(400);c=(await cables()).k1;ok('one undo plugs it in again',c?.to.block==='e1'&&c.from.block==='g1',JSON.stringify(c))}
await start(joined);a=await spot('k1','to',20);await p.mouse.click(...a);await wait(200);await p.keyboard.press('Delete');await wait(300);ok('a click on a plug picks its cable, and Delete removes it',await count()===0);
await start(joined);a=await spot('k1','to',20);await p.mouse.click(...a,{button:'right'});ok('its menu removes it',await item('Remove cable')&&await count()===0);

// Branches, and two signals into one jack.
const along=(id,share)=>S(([id,share])=>{t.survey();const q=t.calm.shape(id);const [x,y]=q[Math.round((q.length-1)*share)];const v=t.view;return [(x-v.x)*v.scale,(y-v.y)*v.scale]},[id,share]);
const ways=async()=>Object.values(await cables()).map(q=>q.from.block+'-'+q.to.block).sort().join();
await start(joined);n=await undos();await drag(await along('k1',.5),await jack('e2:in'));ok('from the middle of a cable another one starts at its output',await ways()==='g1-e1,g1-e2'&&await undos()===n+1,await ways());
await start(joined);a=await along('k1',.5);await drag(a,by(a,20,200));ok('and is not kept without a jack',await ways()==='g1-e1');
await start(joined);await p.mouse.click(...await along('k1',.5));await wait(200);await p.keyboard.press('Delete');await wait(300);ok('a click on the cable picks it',await count()===0);
const two=[B('g2','app-in','Voice',0,340,{config:{channels:2}})];
await start(joined,...two);await drag(await jack('g2:out'),await jack('e1:in'));ok('two cables into one jack',await ways()==='g1-e1,g2-e1',await ways());
await start(joined,...two);await drag(await jack('g2:out'),await along('k1',.5));ok('let go on a cable, a plug goes into the same input',await ways()==='g1-e1,g2-e1',await ways());
await start(joined,...two);a=await jack('e2:in');await drag(a,await along('k1',.5));ok('and from an input, to the same output',await ways()==='g1-e1,g1-e2',await ways());

// Another cable at a jack in use.
await start(joined);a=await jack('g1:out',20);await p.keyboard.down('Shift');await drag(a,await jack('e2:in'));await p.keyboard.up('Shift');ok('Shift pulls another cable',await count()===2);
await start(joined);a=await spot('k1','from',20);await p.mouse.click(...a,{button:'right'});ok('the menu has it',await item('Another cable from this jack'));await p.mouse.move(700,600);const to=await jack('e2:in');await p.mouse.move(...to,{steps:3});await p.mouse.click(...to);await wait(500);c=await cables();ok('and the next click plugs it in',Object.values(c).some(q=>q.to.block==='e2')&&c.k1.to.block==='e1',JSON.stringify(c));

// How that looks: a Y where a cable leaves another or joins it, and plugs on each other in one jack.
const seen=(id,side)=>S(([id,side])=>{t.survey();const e=t.end(id,side);return {tee:!!e.tee,level:e.stack?.level,x:e.x,y:e.y,dx:e.dx,dy:e.dy}},[id,side]);
const other=async()=>Object.keys(await cables()).find(id=>id!=='k1');
await start(joined);const mid=await along('k1',.5);await drag(mid,await jack('e2:in'));let two_=await other();let y=await seen(two_,'from');const v=await S(()=>({x:t.view.x,y:t.view.y,scale:t.view.scale}));
ok('a branch leaves at a Y where it was pulled out',y.tee&&Math.hypot((y.x-v.x)*v.scale-mid[0],(y.y-v.y)*v.scale-mid[1])<40,JSON.stringify(y));
a=await jack('e1:in');await S(()=>t.mirror.edit([{edit:'moveBlock',id:'e1',at:{x:440,y:-160}}]));await wait(900);let y2=await seen(two_,'from');ok('and goes along with that cable',y2.tee&&Math.abs(y2.y-y.y)>20,JSON.stringify(y2));
await S(()=>t.mirror.edit([{edit:'removeCable',id:'k1'}]));await wait(500);y=await seen(two_,'from');ok('without that cable it is in the jack itself',!y.tee&&y.level===undefined&&await ways()==='g1-e2');
await start(joined,...two);await drag(await jack('g2:out'),await along('k1',.5));two_=await other();ok('one that joins comes in at a Y',(await seen(two_,'to')).tee&&!(await seen(two_,'from')).tee);
a=await S(id=>{t.survey();const e=t.end(id,'to'),v=t.view;return [(e.x+e.dx*30-v.x)*v.scale,(e.y+e.dy*30-v.y)*v.scale]},two_);await drag(a,await jack('e2:in'));ok('and can be pulled off it',await ways()==='g1-e1,g2-e2'&&!(await seen(two_,'to')).tee,await ways());
await drag(await spot('k1','to',20),await along(two_,.5));ok('either way around',await ways()==='g1-e2,g2-e2'&&(await seen('k1','to')).tee,await ways());
await S(id=>{const c=t.mirror.patch.cables[id];return t.mirror.edit([{edit:'removeCable',id},{edit:'addCable',id,cable:{...c,look:{taps:{to:{of:'k1',at:.5}}}}}])},two_);await wait(400);const both=[await seen('k1','to'),await seen(two_,'to')];ok('two that lead to each other end in the jack',both.every(q=>!q.tee)&&both.map(q=>q.level).sort().join()==='0,1',JSON.stringify(both));
const apart=Math.abs(Math.atan2(both[0].dy,both[0].dx)-Math.atan2(both[1].dy,both[1].dx));ok('plugs in one jack spread out',Math.min(apart,2*Math.PI-apart)>.5,apart);
a=await S(()=>{t.survey();const e=t.end('k1','to'),v=t.view;return [(e.x+e.dx*60-v.x)*v.scale,(e.y+e.dy*60-v.y)*v.scale]});await drag(a,by(a,0,240));ok('and each can be pulled by itself',Object.keys(await cables()).join()===two_,Object.keys(await cables()).join());

// A branch whose id comes before that of its trunk, in a patch that is opened.
await start(joined);await S(()=>t.mirror.edit([{edit:'addCable',id:'a1',cable:{from:{block:'g1',port:'out'},to:{block:'e2',port:'in'},look:{taps:{from:{of:'k1',at:.5}}}}}]));
const errors=[],hear=e=>errors.push(e.message);p.on('pageerror',hear);await p.reload();await p.waitForFunction(()=>window.t?.mirror.up);await wait(1200);p.off('pageerror',hear);
ok('a saved branch opens',!errors.length&&await ways()==='g1-e1,g1-e2'&&(await seen('a1','from')).tee,errors[0]);

// The wireless module.
await start(C('w1',J('g1','out'),{loose:{x:0,y:0}},{wireless:3}));const way=()=>S(()=>{t.survey();const q=t.list().find(q=>q.id==='w1');const v=t.view;return [(q.x+q.w/2-v.x)*v.scale,(q.y+q.h/2-v.y)*v.scale]});
n=await undos();a=await spot0(18);async function spot0(out){return jack('g1:out',out)}
await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(...by(a,60,200),{steps:4});await wait(300);c=(await cables()).w1;ok('a module taken by its plug is off the air in the hand',!!c&&!!c.from.loose&&c.wireless===3,JSON.stringify(c));
await p.mouse.up();await wait(400);c=(await cables()).w1;ok('it lies there, one step, same channel',!!c.from.loose&&c.wireless===3&&await undos()===n+1);
await S(()=>t.mirror.step(true));await wait(400);c=(await cables()).w1;ok('one undo puts it back',c.from.block==='g1');
await p.mouse.click(...await way());await wait(300);await p.keyboard.press('Delete');await wait(300);ok('a click and Delete remove it',await count()===0);

// The network cable between an app and a mixer.
await reset([B('i1','app-in','Band',0,40,{config:{channels:2}}),B('i2','app-in','Drums',0,40,{config:{channels:2},look:{unit:'i1',row:1}}),B('m1','mixer','Mixer',560,40,{strips:[{id:'a',name:''},{id:'b',name:''}],mixes:[{id:'main',name:'Main',channels:2}]}),B('m2','mixer','Mixer 2',560,900,{strips:[],mixes:[{id:'main',name:'Main',channels:2}]})]);await wait(600);
await drag(await jack('i1:net'),await jack('m1:net'));ok('the network carries both',await count()===2,JSON.stringify(await cables()));
const net=(side,out)=>spot('net i1 m1',side,out);const was=JSON.stringify(await cables());n=await undos();
a=await net('to',20);await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(...by(a,-60,-60),{steps:4});await wait(300);ok('nothing goes over it in the hand',await count()===0);
await p.mouse.move(...a,{steps:3});await p.mouse.up();await wait(500);ok('back again as it was',JSON.stringify(await cables())===was&&await undos()===n);
a=await net('to',20);await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(...by(a,-60,-60),{steps:4});await wait(200);await p.keyboard.press('Escape');await wait(400);await p.mouse.up();ok('also with Escape',JSON.stringify(await cables())===was&&await undos()===n);
await drag(await net('to',20),await jack('m2:net'));c=Object.values(await cables());ok('to another mixer',c.length===2&&c.every(q=>q.to.block==='m2')&&await undos()===n+1,JSON.stringify(c));
await S(()=>t.mirror.step(true));await wait(400);ok('one undo',JSON.stringify(await cables())===was);
await drag(await net('to',20),[60,760]);ok('put down, it is pulled',await count()===0&&await undos()===n+1);await S(()=>t.mirror.step(true));await wait(400);ok('one undo again',JSON.stringify(await cables())===was);
await end()})();
