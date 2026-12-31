// + on a normal Audio In and App Mic, and the network cable that takes the mixes of a mixer to App Mics.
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

const no=l=>l.every((a,i)=>l.every((b,k)=>i===k||a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y));
const out=(q)=>Object.fromEntries(Object.values(q.cables).filter(c=>c.from.block==='m').map(c=>[c.to.block,c.from.port]));
const plus=async id=>{await S(()=>t.fit());await wait(400);await p.mouse.click(...await ctl(id,'more'));await wait(1200);await S(()=>t.fit());await wait(300)};
const desk=(mixes=[{id:'main',name:'Main',channels:2}])=>B('m','mixer','Desk',600,0,{strips:[{id:'1',name:''}],mixes,params:{'mix.main/solo':1}});
const M=(id,mix,to)=>({edit:'addCable',id,cable:{from:{block:'m',port:`mix.${mix}/out`},to:{block:to,port:'in'}}});let q,l;

// Audio In, straight from the Library's kind of block.
await reset([B('a','app-in','Music',0,0,{config:{channels:2}}),desk(),C('ca','a','1')]);await plus('a');q=await patch();l=await list();
ok('+ on a normal Audio In',l.length===2&&l.find(q=>q.id==='a').blocks.length===2&&Object.keys(into(q,'m')).length===2&&(await wires()).join()==='net a m',JSON.stringify(l));ok('nothing lies on another',no(l));
await undo();ok('one undo',(await list()).find(q=>q.id==='a').blocks.length===1&&(await wires()).join()==='ca'&&(await patch()).blocks.m.strips.length===1);

// An App Mic that no mixer feeds only gets another row.
await reset([B('v','app-out','Discord',1400,0,{config:{channels:2}}),B('h','hardware-in','Mic',0,0,{config:{device:'',channels:[1]},look:{unit:'h',row:0}}),{edit:'addCable',id:'ch',cable:{from:{block:'h',port:'out'},to:{block:'v',port:'in'}}}]);await plus('v');q=await patch();l=await list();
ok('+ on a normal App Mic',l.find(q=>q.id==='v').blocks.length===2&&(await wires()).join()==='ch'&&q.cables.ch.to.block==='v',JSON.stringify(l));

// One that hears a mix keeps it, and the new one gets a mix of its own.
await reset([desk([{id:'main',name:'Main',channels:2},{id:'x',name:'Voices',channels:2}]),B('v','app-out','Discord',1400,0,{config:{channels:2}}),M('cv','x','v')]);await plus('v');q=await patch();l=await list();
const two=l.find(q=>q.id==='v').blocks[1];
ok('the first keeps its mix, the second gets a new one',out(q).v==='mix.x/out'&&q.cables.cv&&q.blocks.m.mixes.length===3&&q.blocks.m.mixes[2].name===q.blocks[two].name&&out(q)[two]===`mix.${q.blocks.m.mixes[2].id}/out`,JSON.stringify([out(q),q.blocks.m.mixes]));
ok('one cable for both',(await wires()).join()==='net v m');ok('nothing lies on another, mics',no(l));
await undo();ok('one undo, mics',(await patch()).blocks.m.mixes.length===2&&(await wires()).join()==='cv');await p.keyboard.press('Control+y');await wait(900);await S(()=>t.fit());await wait(300);

// Pulled and plugged in again, from either end.
const was=JSON.stringify(Object.entries(out(await patch())).sort());const z=await jack('m:net-out',60);await drag(z,[z[0]+50,z[1]+150]);ok('pulled',!Object.keys((await patch()).cables).length);
await drag(await jack('v:net'),await jack('m:net-out'));q=await patch();ok('every mic is back on its mix',JSON.stringify(Object.entries(out(q)).sort())===was&&q.blocks.m.mixes.length===3,JSON.stringify(out(q)));

// Speakers keep the first mix to themselves.
await reset([desk(),B('v','app-out','Discord',1400,0,{look:{unit:'v',row:0}}),B('w','app-out','OBS',1400,0,{look:{unit:'v',row:1}}),B('a','app-in','Music',0,0,{look:{unit:'a',row:0}}),B('b','app-in','Game',0,0,{look:{unit:'a',row:1}}),C('ca','a','1')]);await wait(300);
await drag(await jack('m:net-out'),await jack('v:net'));q=await patch();ok('new mixes, named after the mics',q.blocks.m.mixes.map(q=>q.name).join()==='Main,Discord,OBS'&&!Object.values(out(q)).includes('mix.main/out'),JSON.stringify([q.blocks.m.mixes,out(q)]));
const n=Object.keys(q.cables).length;await S(()=>t.fit());await wait(300);await p.keyboard.down('Shift');await drag(await jack('a:net',-20),await jack('v:net'));await p.keyboard.up('Shift');ok('apps do not plug into apps over the network',Object.keys((await patch()).cables).length===n);
let heard=0;for(let i=0;i<25&&!heard;i++){heard=await S(()=>Object.entries(t.mirror.patch.cables).filter(([k,c])=>c.from.block==='m'&&Math.max(0,...t.mirror.peaks(k))>1e-4).length===2);await wait(400)}ok('sound arrives in both mics',!!heard);
ok('and on their meters',await S(async()=>{for(let i=0;i<25;i++){if(new Set([...t.shown].filter(([k,v])=>/^v [vw]/.test(k)&&v.lamps>0).map(([k])=>k.split(' ')[1])).size===2)return true;await new Promise(r=>setTimeout(r,300))}return false}),await S(()=>[...t.shown.keys()].filter(k=>k.startsWith('v')).slice(0,4).join('|')));

// Several normal ones become one, and one leaves again.
await reset([desk([{id:'main',name:'Main',channels:2},{id:'x',name:'X',channels:2}]),B('w','app-out','OBS',1400,0),B('v','app-out','Discord',1400,300),M('cw','x','w'),M('cv','main','v')]);
await menu('w',100,130,'Combine all 2 App Mics into one');q=await patch();l=await list();ok('combined with the same mixes',l.length===2&&out(q).w==='mix.x/out'&&out(q).v==='mix.main/out'&&q.blocks.m.mixes.length===2&&(await wires()).length===1,JSON.stringify(out(q)));
await S(()=>t.fit());const unit=l.find(q=>q.kind==='app-out').id;await menu(unit,80,80,'Take Discord out');ok('taken out, still plugged in',(await list()).length===3&&Object.keys(out(await patch())).length===2);
// Full of mixes: the block still grows.
await reset([desk([...Array(8)].map((_,i)=>({id:i?'x'+i:'main',name:'M'+i,channels:2}))),B('v','app-out','Discord',1400,0),M('cv','x1','v'),...[2,3,4,5,6,7].map(i=>B('k'+i,'app-out','K'+i,2000,i*220)),...[2,3,4,5,6,7].map(i=>M('ck'+i,'x'+i,'k'+i)),B('s','app-out','S',2000,0),M('cs','main','s')]);await plus('v');q=await patch();ok('without a mix to spare it still grows',(await list()).find(q=>q.id==='v').blocks.length===2&&q.blocks.m.mixes.length===8);
await end()})().catch(e=>{console.log(e.stack.slice(0,600));process.exit(1)})
