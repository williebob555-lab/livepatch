// The Speakers block and the Panner: the room that is dragged, outputs that go along with their speakers, and where a sound plays.
// BODY=pedal has the Panner as a pedal.
const B=(id,kind,x,y,m={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},...m}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a[0],port:a[1]},to:{block:b[0],port:b[1]}}});
(async()=>{const q=await require('./lib.js')({width:1400,height:800});const {p,S,ok,ctl,drag}=q;const wrong=[];p.on('pageerror',e=>wrong.push(e.message));
await q.reset();
await S(()=>t.add('speakers',{x:200,y:0}));await p.waitForTimeout(400);
const id=await S(()=>Object.entries(t.mirror.patch.blocks).find(([,b])=>b.kind==='speakers')[0]);
const block=(k=id)=>S(k=>t.mirror.patch.blocks[k],k);
const read=(param,k=id)=>S(([k,param])=>t.mirror.patch.blocks[k].params?.[param],[k,param]);
const until=async f=>{for(let i=0;i<60;i++){if(await f())return true;await p.waitForTimeout(100)}return false};
const spot=(k,grip)=>S(([k,grip])=>{t.survey();const g=t.list().find(q=>q.id===k),h=g.grips.find(h=>h.id===grip),v=t.view;return [(g.x+h.x+h.grip.at[0]*h.w-v.x)*v.scale,(g.y+h.y+(1-h.grip.at[1])*h.h-v.y)*v.scale]},[k,grip]);
const names=async()=>(await block()).mixes.map(m=>m.name).join();
ok('a new one is stereo',await names()==='Left,Right',await names());
await S(()=>t.fit());await p.waitForTimeout(600);
// Settings.
await p.mouse.click(...await ctl(id,'output'));await p.waitForSelector('.lp-set');
const row=()=>S(()=>{const all=Object.entries(t.mirror.patch.blocks).filter(([,b])=>b.kind==='hardware-out');return all.map(([id,b])=>[id,b.name,b.config.channels.join()])});
const choose=async(who,c)=>{await p.click(`.lp-set [aria-label="Output of ${who}"]`);await p.click(`.lp-list button:nth-child(${c})`);await p.waitForTimeout(300);await p.click(`.lp-set [aria-label="Output of ${who}"]`)};
await choose('Left',3);let r=await row();
ok('picking an output makes a row on the 828 and a cable',r.length===1&&r[0][2]==='3,0'&&await S(id=>Object.values(t.mirror.patch.cables).some(c=>c.from.block===id&&c.from.port==='out'),id),JSON.stringify(r));
await choose('Right',4);r=await row();ok('the next goes into the same row',r.length===1&&r[0][2]==='3,4',JSON.stringify(r));
await p.selectOption('.lp-set [aria-label="Arrangement"]','5.1');await p.waitForTimeout(500);r=await row();
ok('5.1 keeps the outputs that were there',r[0][2]==='3,4,0,0,0,0'&&(await names())==='Left,Right,Center,Sub,Surround left,Surround right'&&await read('mix.s4/sub')===1,JSON.stringify(r)+await names());
await choose('Sub',3);r=await row();ok('an output has one speaker',r[0][2]==='0,4,0,3,0,0',JSON.stringify(r));
await p.click('.lp-set [aria-label="Remove Center"]');await p.waitForTimeout(400);r=await row();ok('without one, the others keep theirs',r[0][2]==='0,4,3,0,0',JSON.stringify(r));
await p.click('button:text-is("Undo")');await p.waitForTimeout(400);r=await row();ok('undo brings both back',r[0][2]==='0,4,0,3,0,0'&&(await block()).mixes.length===6,JSON.stringify(r));
await p.click('.lp-set [aria-label="Output of the headphones"]');await p.click('.lp-list button:nth-child(2)');await p.waitForTimeout(400);r=await row();
const units=await S(()=>new Set(Object.values(t.mirror.patch.blocks).filter(b=>b.kind==='hardware-out').map(b=>b.look.unit)).size);
ok('headphones get a row of their own beside it',r.length===2&&units===1&&r.some(q=>q[2]==='3,4'),JSON.stringify(r)+units);
ok('each speaker is a channel of one cable',await until(()=>S(id=>Object.entries(t.mirror.patch.cables).some(([k,c])=>c.from.block===id&&c.from.port==='out'&&t.mirror.wide.get(k)===6),id)));
// The cable pulled, and the outputs stay for when it is back.
await S(id=>t.mirror.edit(Object.entries(t.mirror.patch.cables).filter(([,c])=>c.from.block===id&&c.from.port==='out').map(([k])=>({edit:'removeCable',id:k}))),id);await p.waitForTimeout(300);
await choose('Center',5);r=await row();ok('its row is found again after the cable was pulled',r.length===2&&r.some(q=>q[2]==='0,4,5,3,0,0'),JSON.stringify(r));
await p.keyboard.press('Escape');await p.mouse.move(5,790);await S(()=>t.fit());await p.waitForTimeout(600);
// The room.
let a=await spot(id,'mix.s1/speaker');const before=[await read('mix.s1/x'),await read('mix.s1/y')];
await drag(a,[a[0]-20,a[1]+30]);const after=[await read('mix.s1/x'),await read('mix.s1/y')];
ok('a speaker is dragged on the floor',after[0]<before[0]-.1&&after[1]<before[1]-.2,`${before} ${after}`);
a=await spot(id,'mix.s1/speaker');const head=[a[0],a[1]];await drag(head,[head[0]+.01,head[1]]);
ok('and stays below the hand',Math.abs(await read('mix.s1/x')-after[0])<.08&&Math.abs(await read('mix.s1/y')-after[1])<.08,`${await read('mix.s1/x')} ${await read('mix.s1/y')}`);
await p.mouse.move(...await spot(id,'mix.s1/speaker'));await p.mouse.wheel(0,-240);await p.waitForTimeout(500);ok('the wheel lifts it',await read('mix.s1/z')>1.25,await read('mix.s1/z'));
a=await spot(id,'seat');await drag(a,[a[0]+25,a[1]+15]);ok('the seat is dragged too',await read('seatX')>.1&&await read('seatY')<-.1,`${await read('seatX')} ${await read('seatY')}`);
await p.mouse.click(...await spot(id,'mix.s5/speaker'));await p.waitForTimeout(300);
ok('the one that was taken has the controls',await S(id=>{t.survey();return t.list().find(q=>q.id===id).controls.some(c=>c.id==='mix.s5/level')},id));
await p.mouse.click(...await ctl(id,'test'));ok('its test sound plays there',await until(()=>S(id=>{const w=t.mirror.trace(id);return w?.[0]===5&&w[5]>.01&&w[6]<.001},id)),await S(id=>[...t.mirror.trace(id)].join(),id));
a=await spot(id,'seat');await p.mouse.dblclick(a[0]+12,a[1]+70);ok('a double click on the floor adds one',await until(async()=>(await block()).mixes.length===7),(await names()));
await p.click('button:text-is("Undo")');await until(async()=>(await block()).mixes.length===6);
// A sound in the room.
await S(([id,edits])=>t.mirror.edit(edits),[id,[B('o','oscillator',-300,-300,{params:{frequency:500}}),B('pan','panner',-200,0,process.env.BODY?{look:{body:process.env.BODY}}:{}),C('a',['o','sine'],['pan','in']),C('b',['pan','out'],[id,'in'])]]);
await p.waitForTimeout(400);await S(()=>t.fit());await p.waitForTimeout(700);
ok('a Panner has a channel for each speaker',await until(()=>S(()=>t.mirror.wide.get('b')===6)),await S(()=>t.mirror.wide.get('b')));
const screen=await S(()=>{t.survey();const g=t.list().find(q=>q.id==='pan'),h=g.grips[0],v=t.view;return [(g.x+h.x-v.x)*v.scale,(g.y+h.y-v.y)*v.scale,h.w*v.scale,h.h*v.scale]});
const levels=()=>S(id=>[...t.mirror.trace(id)].slice(1),id);
await p.mouse.click(screen[0]+screen[2]*.06,screen[1]+screen[3]*.9);
ok('a click puts the sound there',await until(async()=>await read('x','pan')<-90&&await read('y','pan')<-80),`${await read('x','pan')} ${await read('y','pan')}`);
ok('and it plays from the nearest speaker',await until(async()=>{const l=await levels();return l[4]>.2&&l[1]<l[4]/4}),(await levels()).map(v=>v.toFixed(3)).join());
// By CV: an XY Pad on its two jacks.
await S(([C1,C2,C3])=>t.mirror.edit([{edit:'setParam',id:'pan',param:'x',value:0},{edit:'setParam',id:'pan',param:'y',value:0},C1,C2,C3]),[B('xy','xy',-600,0,{params:{x:5,y:5}}),C('x',['xy','x'],['pan','x']),C('y',['xy','y'],['pan','y'])]);
ok('CV moves it to the corner',await until(()=>S(()=>{const w=t.mirror.trace('pan');return w?.[0]>99&&w[1]>99})),await S(()=>[...t.mirror.trace('pan')].join()));
ok('and then another speaker plays',await until(async()=>{const l=await levels();return l[1]>.2&&l[4]<l[1]/4}),(await levels()).map(v=>v.toFixed(3)).join());
ok('no errors',!wrong.length,wrong.join());
await q.end()})().catch(e=>{console.log('FAIL',e.message.slice(0,500));process.exit(1)});
