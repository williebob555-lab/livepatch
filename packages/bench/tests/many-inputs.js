// An Audio In with several channels, and the network cable that takes them all to a mixer.
(async()=>{const {p,S,reset,jack,ctl,drag,ok,end}=await require('./lib.js')();const wait=n=>p.waitForTimeout(n);
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});const C=(id,a,to)=>({edit:'addCable',id,cable:{from:{block:a,port:'out'},to:{block:'m',port:`strip.${to}/in`}}});
const mixer=(id,x,strips)=>B(id,'mixer',id==='m'?'Desk':'Other',x,0,{strips,mixes:[{id:'main',name:'Main',channels:2}],params:{'mix.main/solo':1}});
const four=[B('a','app-in','Music',0,0),B('b','app-in','Game',0,240),B('c','app-in','Discord',0,480),B('d','app-in','Browser',0,720),mixer('m',600,[{id:'1',name:''},{id:'2',name:''},{id:'3',name:'Voices'}]),C('ca','a','2'),C('cb','b','1'),C('cc','c','3'),{edit:'setParam',id:'m',param:'strip.2/gain',value:-6}];
const patch=()=>S(()=>t.mirror.patch);const wires=()=>S(()=>{t.survey();return [...t.wires().keys()]});const list=()=>S(()=>{t.survey();return t.list().map(q=>({id:q.id,kind:q.kind,blocks:q.blocks,x:q.x,y:q.y,w:q.w,h:q.h}))});
const at=(id,dx,dy)=>S(([id,dx,dy])=>{t.survey();const q=t.list().find(q=>q.id===id),v=t.view;return [(q.x+dx-v.x)*v.scale,(q.y+dy-v.y)*v.scale]},[id,dx,dy]);
const menu=async(id,dx,dy,text)=>{await p.mouse.click(...await at(id,dx,dy),{button:'right'});await wait(150);await p.click(`text=${text}`);await wait(1200);await S(()=>t.fit());await wait(300)};
const undo=async()=>{await p.keyboard.press('Control+z');await wait(900)};
const into=(q,mixer)=>Object.fromEntries(Object.values(q.cables).filter(c=>c.to.block===mixer).map(c=>[c.from.block,c.to.port]));
const sum=async f=>{let most=0;for(let i=0;i<14;i++){most=Math.max(most,await S(f));await wait(400)}return most};

await reset(four);const before=await patch();
await menu('a',100,20,'Combine all 4 Audio Ins into one');let q=await patch(),l=await list();
const rack=l.find(q=>q.kind==='app-in');
ok('one block in place of four',l.length===2&&rack.blocks.length===4,JSON.stringify(rack));
ok('in the order of the mixer',rack.blocks.join()==='b,a,c,d',rack.blocks.join());
ok('the same cables in the same strips',JSON.stringify(into(q,'m'))===JSON.stringify(into(before,'m'))&&Object.keys(q.cables).sort().join()==='ca,cb,cc',JSON.stringify(q.cables));
ok('names and settings of the mixer stay',q.blocks.a.name==='Music'&&JSON.stringify(q.blocks.m)===JSON.stringify(before.blocks.m));
ok('drawn as one cable',(await wires()).join()===`net ${rack.id} m`,(await wires()).join());
await undo();ok('one undo brings back all four',JSON.stringify((await patch()).blocks)===JSON.stringify(before.blocks)&&(await wires()).length===3);
await p.keyboard.press('Control+y');await wait(900);await S(()=>t.fit());await wait(300);

// The one that was not in the mixer comes along when the cable is plugged in again. That takes three answers of the core,
// and a busy page is slow to hear them, so this waits for the result and not for a time.
const until=async f=>{for(let k=0;k<40&&!await f();k++)await wait(250)};
const net=`${rack.id}:net`;{const to=await jack('m:net');await drag(await jack('m:net',20),to)}await until(async()=>!!into(await patch(),'m').d);await wait(300);q=await patch();
ok('a new strip for the one that had none',q.blocks.m.strips.length===4&&!!into(q,'m').d&&(await wires()).length===1,JSON.stringify(into(q,'m')));
await S(()=>t.fit());await wait(300);const n=q.blocks.m.strips.length;await p.mouse.click(...await ctl(rack.id,'more'));await until(async()=>Object.keys(into(await patch(),'m')).length===5);await wait(1200);q=await patch();l=await list();const five=l.find(q=>q.id===rack.id);
ok('+ adds a channel with a strip',five.blocks.length===5&&q.blocks.m.strips.length===n+1&&Object.keys(into(q,'m')).length===5&&(await wires()).length===1);
ok('nothing lies on another',l.every((a,i)=>l.every((b,k)=>i===k||a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y)),JSON.stringify(l));
const fresh=five.blocks[4];await S(()=>t.fit());await wait(300);const last=await at(rack.id,40,60+40*4+20);await p.mouse.dblclick(...last);await wait(300);await p.keyboard.press('Control+a');await p.keyboard.type('Synth');await p.keyboard.press('Enter');await wait(700);
ok('renamed on its face',(await patch()).blocks[fresh].name==='Synth',(await patch()).blocks[fresh].name);
ok('and on the mixer',await S(()=>{t.survey();return t.list().find(q=>q.id==='m').words.some(w=>w.text==='Synth')}));
const loud={};for(let i=0;i<20;i++){Object.assign(loud,await S(()=>{const o={};for(const [k,c] of Object.entries(t.mirror.patch.cables))if(Math.max(0,...t.mirror.peaks(k))>1e-4)o[c.from.block]=1;return o}));if(Object.keys(loud).length===5)break;await wait(400)}
ok('sound in every channel of the cable',Object.keys(loud).length===5,Object.keys(loud).join());ok('and on its meters in the block',await S(async()=>{for(let i=0;i<20;i++){if([...t.shown].filter(([k,v])=>k.startsWith('b ')&&v.lamps>0).length)return true;await new Promise(r=>setTimeout(r,300))}return false}));

// A copy, the settings, and a single one that grows.
l=await list();const unit=rack.id;await S(()=>t.fit());await wait(300);await p.keyboard.press('Escape');await menu(unit,40,30,'Copy');await p.keyboard.press('Control+v');await wait(1200);l=await list();
ok('a copy is a block of its own',l.filter(q=>q.blocks.length===5&&q.kind==='app-in').length===2);const names=Object.values((await patch()).blocks).filter(b=>b.kind==='app-in').map(b=>b.name);ok('every channel has its own name',new Set(names).size===names.length,names.join());
await reset([B('a','app-in','Music',0,0),mixer('m',600,[{id:'1',name:''}]),C('ca','a','1')]);await wait(300);
await p.mouse.click(...await at('a',100,20),{button:'right'});await p.click('text=Channels…');await wait(200);await p.click('[aria-label="One more: Channels"]');await wait(1200);q=await patch();
ok('a single one grows',(await list()).length===2&&Object.keys(into(q,'m')).length===2&&q.cables.ca.to.port==='strip.1/in'&&(await wires()).join()==='net a m',(await wires()).join());
await p.locator('.lp-line input').nth(1).fill('Chat');await p.keyboard.press('Enter');await wait(600);ok('renamed in the settings',Object.values((await patch()).blocks).some(b=>b.name==='Chat'));
await p.click('[aria-label="Remove Chat"]');await wait(900);ok('and shrinks again',(await wires()).join()==='ca'&&(await list()).length===2,(await wires()).join());
await end()})().catch(e=>{console.log(e.stack.slice(0,600));process.exit(1)})
