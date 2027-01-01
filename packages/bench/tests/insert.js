// A block that is let go on a cable goes into it.
(async()=>{const q=await require('./lib.js')({width:1500,height:860},+process.env.DSF||1);const {p,S,ok}=q;const wait=n=>p.waitForTimeout(n);
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const C=(id,a,b,more={})=>{const [f,o]=a.split('.');const [t,i]=b.split('.');return {edit:'addCable',id,cable:{from:{block:f,port:o},to:i[0]==='='?{block:t,param:i.slice(1)}:{block:t,port:i},...more}}};
const patch=()=>S(()=>structuredClone(t.mirror.patch));const undos=()=>S(()=>t.mirror.undos.length);
const soon=async f=>{for(let i=0;i<40;i++){if(await f())return true;await wait(100)}return false};
const s=x=>x.port?`${x.block}.${x.port}`:x.param?`${x.block}.=${x.param}`:'loose';const ways=async()=>Object.values((await patch()).cables).map(c=>`${s(c.from)}>${s(c.to)}`).sort().join(' ');
// Where a cable is halfway, and where a piece is grabbed, in the window.
const half=id=>S(id=>{t.survey();const l=t.shapeOf(id);const n=t.onPath(l,.5);const v=t.view;return [(n.x-v.x)*v.scale,(n.y-v.y)*v.scale]},id);
const grip=id=>S(id=>{t.survey();const g=t.list().find(q=>q.id===id);const v=t.view;return {at:[(g.x+g.w/2-v.x)*v.scale,(g.y+9-v.y)*v.scale],down:(g.h/2-9)*v.scale}},id);
const take=async(id,to,{shift,drop=true}={})=>{const g=await grip(id);await p.mouse.move(...g.at);await p.mouse.down();await p.mouse.move(g.at[0]+20,g.at[1]+20);if(shift)await p.keyboard.down('Shift');await p.mouse.move(to[0],to[1]-g.down,{steps:4});await wait(300);if(drop){await p.mouse.up();if(shift)await p.keyboard.up('Shift');await wait(900)}};
const lit=()=>S(()=>[...t.wires().keys()].filter(t.lit).join());
const start=async(...e)=>{await q.reset(e);await wait(900)};
const row=[B('g','app-in','Guitar',0,0,{config:{channels:2}}),B('o','app-out','Mic',1300,0,{config:{channels:2}}),C('k','g.out','o.in')];

await start(...row,B('e','eq','EQ',600,500));const was=await patch();let n=await undos();let mid=await half('k');
await take('e',mid,{drop:false});ok('the cable lights up under the block',await lit()==='k',await lit());if(process.env.SHOT)await p.screenshot({path:process.env.SHOT});
await p.mouse.up();ok('and leads through it after',await soon(async()=>await ways()==='e.out>o.in g.out>e.in'),await ways());ok('as one step',await undos()===n+1);
await S(()=>t.mirror.step(true));await wait(500);ok('that one undo takes back',JSON.stringify((await patch()).cables)===JSON.stringify(was.cables)&&JSON.stringify((await patch()).blocks.e.at)===JSON.stringify(was.blocks.e.at),await ways());
await start(...row,B('e','eq','EQ',600,500));await take('e',await half('k'),{shift:true});ok('with Shift it only lies there',await ways()==='g.out>o.in',await ways());
await start(...row,B('e','eq','EQ',600,500));mid=await half('k');await take('e',[mid[0],mid[1]+150]);ok('beside the cable too',await ways()==='g.out>o.in',await ways());
await start(...row,B('e','eq','EQ',300,500),B('f','eq','EQ 2',800,500),C('l','e.out','f.in'));await take('e',await half('k'));ok('one with a cable of its own stays as it is',await ways()==='e.out>f.in g.out>o.in',await ways());
await start(...row,B('v','envelope','Envelope',600,500));await take('v',await half('k'));ok('CV gear does not go into an audio cable',await ways()==='g.out>o.in',await ways());

// CV: how far it moves the control stays at the control.
await start(B('l','midi-in','MIDI',0,0),B('f','filter','Filter',900,0,{params:{cutoff:900}}),B('v','envelope','Envelope',400,600),C('k','l.gate','f.=cutoff',{amount:.3,highest:4000}));
await take('v',await half('k'));ok('an envelope goes into a gate',await ways()==='l.gate>v.gate v.out>f.=cutoff',await ways());
const cs=Object.values((await patch()).cables);ok('and the control moves as far as before',cs.some(c=>c.to.param&&c.amount===.3&&c.highest===4000)&&cs.some(c=>c.to.port&&c.amount===undefined&&c.highest===undefined),JSON.stringify(cs));

// Modules in the rack, a strip of the Mixer, and a custom block.
await start(B('o','oscillator','Oscillator',0,0),B('v','vca','VCA',500,0),B('f','filter','Filter',200,600),C('k','o.saw','v.in'));await take('f',await half('k'),{drop:false});if(process.env.SHOT3)await p.screenshot({path:process.env.SHOT3});await p.mouse.up();await wait(900);
ok('a filter goes between two modules',await ways()==='f.out>v.in o.saw>f.in',await ways());
await start(B('g','app-in','Guitar',0,0,{config:{channels:2}}),B('u','group','Custom',500,900),{edit:'addBlock',id:'pi',block:{kind:'group-in',name:'In',at:{x:0,y:0},within:'u'}},{edit:'addBlock',id:'po',block:{kind:'group-out',name:'Out',at:{x:400,y:0},within:'u'}},B('o','app-out','Mic',1300,0,{config:{channels:2}}),C('k','g.out','o.in'));await take('u',await half('k'));
ok('a custom block by its first in and out',await ways()==='g.out>u.pi u.po>o.in',await ways());

// And out again. The sound changes while the block is still in the hand.
const pull=async(id,key,to,early)=>{const g=await grip(id);await p.keyboard.down(key);await p.mouse.move(...g.at);await p.mouse.down();await p.mouse.move(g.at[0]+20,g.at[1]+20,{steps:3});await wait(400);await early?.();await p.mouse.move(g.at[0]+to[0],g.at[1]+to[1],{steps:4});await wait(300);await p.mouse.up();await p.keyboard.up(key);await wait(900)};
const chain=[...row,B('e','eq','EQ',600,0),{edit:'removeCable',id:'k'},C('a','g.out','e.in'),C('b','e.out','o.in'),B('l','lfo','LFO',600,600),C('m','l.sine','e.=high',{amount:.2})];const m='l.sine>e.=high';
await start(...chain);n=await undos();const old=await patch();let mids;await pull('e','Alt',[0,250],async()=>{mids=await ways()});ok('Alt joins the cables at once',mids===`g.out>o.in ${m}`,mids);
ok('and they stay so',await ways()===`g.out>o.in ${m}`&&await undos()===n+1,await ways());await S(()=>t.mirror.step(true));await wait(500);let back=await patch();ok('one undo puts it back in',JSON.stringify([Object.entries(back.cables).sort(),back.blocks.e.at])===JSON.stringify([Object.entries(old.cables).sort(),old.blocks.e.at]),await ways());
await start(...chain);await pull('e','Alt',[0,30]);ok('a short pull does not put it back into the same cable',await ways()===`g.out>o.in ${m}`,await ways());
await start(...chain);await pull('e','Control',[0,250]);ok('Ctrl leaves the gap',await ways()===m,await ways());
await start(...chain);{const g=await grip('e');await p.keyboard.down('Alt');await p.mouse.move(...g.at);await p.mouse.down();await p.mouse.move(g.at[0]+30,g.at[1]+40,{steps:3});await wait(400);await p.keyboard.press('Escape');await wait(500);await p.mouse.up();await p.keyboard.up('Alt')}ok('Escape puts it back',await ways()===`e.out>o.in g.out>e.in ${m}`,await ways());
await start(...chain);await pull('l','Control',[80,40]);ok('an LFO comes off the knob it moves',await ways()==='e.out>o.in g.out>e.in',await ways());
await start(...chain);await pull('l','Alt',[80,40]);ok('and with Alt just moves',await ways()===`e.out>o.in g.out>e.in ${m}`,await ways());
// From one chain into another, in one go.
await start(...chain,B('g2','app-in','Bass',0,900,{config:{channels:2}}),B('o2','app-out','Mic 2',1300,900,{config:{channels:2}}),C('z','g2.out','o2.in'));{const g=await grip('e'),z=await half('z');await pull('e','Alt',[z[0]-g.at[0],z[1]-g.down-g.at[1]])}ok('it can go straight into another cable',await ways()===`e.out>o2.in g.out>o.in g2.out>e.in ${m}`,await ways());
// Two in a row, and two sources in one jack.
await start(...row,{edit:'removeCable',id:'k'},B('e','eq','EQ',500,0),B('c','compressor','Comp',900,0),B('h','app-in','Keys',0,500,{config:{channels:2}}),C('a','g.out','e.in'),C('d','h.out','e.in'),C('b','e.out','c.in'),C('f','c.out','o.in'));
{const [x,y]=[await grip('e'),await grip('c')];await p.mouse.click(...x.at);await p.keyboard.down('Shift');await p.mouse.click(...y.at);await p.keyboard.up('Shift')}await pull('e','Alt',[0,250]);ok('two blocks come out together, still connected, and all that came in goes on',await ways()==='e.out>c.in g.out>o.in h.out>o.in',await ways());

// What adds up takes a cable at its first jack, and leaves with all of them joined.
await start(B('l','lfo','LFO',0,0),B('n','lfo','LFO 2',0,500),B('f','filter','Filter',900,0),B('x','math','Math',400,700),C('k','l.sine','f.cv'));await take('x',await half('k'));ok('Math goes into CV',await ways()==='l.sine>x.a x.sum>f.cv',await ways());
await S(()=>t.mirror.edit([{edit:'addCable',id:'y',cable:{from:{block:'n',port:'sine'},to:{block:'x',port:'b'}}}]));await wait(500);await pull('x','Alt',[0,320]);ok('and both of its inputs go on without it',await ways()==='l.sine>f.cv n.sine>f.cv',await ways());

// Out of the Library.
await start(...row);n=await undos();mid=await half('k');const page=await S(([x,y])=>{const r=document.querySelector('canvas').getBoundingClientRect();return {x:x+r.left,y:y+r.top}},mid);
await S(at=>t.carry('compressor',at),page);await wait(500);ok('one from the Library lights it up as well',await lit()==='k',await lit());
await S(at=>{t.carry('compressor',null);return t.add('compressor',at)},page);await wait(900);const [id]=Object.entries((await patch()).blocks).find(([,b])=>b.kind==='compressor');
ok('and goes into it',await ways()===[`${id}.out>o.in`,`g.out>${id}.in`].sort().join(' '),await ways());ok('as one step too',await undos()===n+1);
if(process.env.SHOT2)await p.screenshot({path:process.env.SHOT2});
await S(()=>t.mirror.step(true));await wait(500);ok('which undo takes away with its cables',await ways()==='g.out>o.in'&&!(await patch()).blocks[id]);
await q.end()})().catch(e=>{console.log(e.stack.slice(0,900));process.exit(1)})
