// The network cable that takes all channels of an Audio In to a mixer: pulling, plugging, and what fits.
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

const N=(id,a,to)=>({...C(id,a,to),cable:{...C(id,a,to).cable,look:{net:true}}});const R=(id,name,row)=>B(id,'app-in',name,0,0,{look:{unit:'b',row}});const rack={id:'b',blocks:['b','a','c','d','s']};const net='b:net';let q,l;
await reset([R('b','Game',0),R('a','Music',1),R('c','Discord',2),R('d','Browser',3),R('s','Synth',4),mixer('m',600,[{id:'1',name:''},{id:'2',name:''},{id:'3',name:'Voices'},{id:'4',name:''},{id:'5',name:''}]),N('cb','b','1'),N('ca','a','2'),N('cc','c','3'),N('cd','d','5'),N('cs','s','4')]);await wait(300);
// Pulled, plugged in again, and into another mixer.
await S(()=>t.fit());await wait(300);const strips=into(await patch(),'m');
await drag(await jack('m:net',60),[...(await jack('m:net',60))].map((v,i)=>v+(i?-150:-60)));
ok('pulled: no cable is left',!Object.keys((await patch()).cables).length,JSON.stringify((await patch()).cables));ok('the strips stay',(await patch()).blocks.m.strips.length===5);
await drag(await jack(net),await jack('m:net'));ok('again: every channel is back in its own strip',['a','b','c','d','s'].every((k,_,all)=>strips[k])&&JSON.stringify(Object.entries(into(await patch(),'m')).sort())===JSON.stringify(Object.entries(strips).sort()),JSON.stringify([strips,into(await patch(),'m')]));
await S(e=>t.mirror.edit([e]),mixer('n',1700,[{id:'x',name:''}]));await S(()=>t.fit());await wait(500);
await drag(await jack('m:net',60),await jack('n:net'));q=await patch();ok('moved to another mixer',!Object.keys(into(q,'m')).length&&Object.keys(into(q,'n')).length===5&&q.blocks.n.strips.length===5,JSON.stringify(into(q,'n')));
await undo();ok('undone at once',Object.keys(into(await patch(),'m')).length===5&&(await patch()).blocks.n.strips.length===1);

// Only the right cables fit.
const cables=Object.keys((await patch()).cables).length;await p.keyboard.down('Shift');await drag(await jack(net,-20),await jack('n:strip.x/in'));await p.keyboard.up('Shift');ok('the network does not fit a strip',Object.keys((await patch()).cables).length===cables);
await S(()=>t.fit());await wait(300);await drag(await jack('a:out'),await jack('n:strip.x/in'));q=await patch();ok('a channel can still go anywhere by itself',into(q,'n').a==='strip.x/in'&&Object.keys(into(q,'m')).length===5&&(await wires()).length===2,(await wires()).join());

// The core keeps it all: a window that opens anew shows the same.
const seen=JSON.stringify([(await wires()).sort(),(await list()).map(q=>q.blocks)]);await p.reload();await p.waitForFunction(()=>window.t?.mirror.up);await wait(700);ok('the same in a new window',JSON.stringify([(await wires()).sort(),(await list()).map(q=>q.blocks)])===seen);
// Taking one out, also the one whose id holds the block together.
const first=rack.blocks[0];await S(()=>t.fit());await wait(300);await menu(rack.id,40,80,'Take Game out');q=await patch();l=await list();
ok('taken out, with its cable',l.some(q=>q.blocks.join()===first)&&l.some(q=>q.blocks.length===4)&&into(q,'m')[first]==='strip.1/in',JSON.stringify(l.map(q=>q.blocks)));
ok('its cable is seen again',(await wires()).length===3,(await wires()).join());
ok('and it lies on nothing',l.every((a,i)=>l.every((b,k)=>i===k||a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y)),JSON.stringify(l));

await end()})().catch(e=>{console.log(e.stack.slice(0,600));process.exit(1)})
