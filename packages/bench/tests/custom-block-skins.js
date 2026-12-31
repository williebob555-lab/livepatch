// A custom block with another skin, copies of it, and the sound on the way in and out.
(async()=>{const {p,S,reset,jack,ctl,drag,ok,end}=await require('./lib.js')();
const pt=()=>S(()=>t.mirror.patch);const key=async k=>{await p.keyboard.press(k);await p.waitForTimeout(1000)};
await reset(require('./scene.js'));await p.waitForTimeout(300);
await S(()=>{const J=(id,x,y,dx,dy,output)=>({id,title:id,x,y,dx,dy,output,color:'#888888'});
const make=(id,title,jacks)=>t.SKINS.set(id,{id,title,look:'blue',screen:{x:20,y:20,w:160,h:90},pages:1,jacks,places:()=>[{key:'k2',title:'Dial',steps:false},{key:'s1',title:'Stomp',steps:true}],
build(q,id,b,m,put){q.w=200;q.h=260;q.controls.push({id:'k2',type:'knob',x:100,y:160,r:20,length:0,value:.5},{id:'s1',type:'foot',x:100,y:225,r:16,length:0,value:0});q.actions.set('k2',{does:'tie',key:'k2'});q.actions.set('s1',{does:'tie',key:'s1'});
const v=Object.entries(m.patch.blocks).filter(([,c])=>c.within===id&&/group-/.test(c.kind)).sort(([a],[b])=>a<b?-1:1);const n={in:0,out:0};for(const [k,c] of v){const out=c.kind==='group-out';const s=jacks.filter(j=>j.output===out)[n[out?'out':'in']++];if(s)q.sockets.push({id:id+':'+k,x:s.x,y:s.y,dx:s.dx,dy:s.dy,output:out,title:c.name})}}});
make('box','Box',[J('a',0,60,-1,0,false),J('b',0,120,-1,0,false),J('c',200,60,1,0,true),J('d',200,120,1,0,true)]);make('small','Small',[J('a',0,60,-1,0,false),J('c',200,60,1,0,true)])});
const strip=q=>{q=structuredClone(q);delete q.blocks.u.look.skin;for(const b of Object.values(q.blocks))delete b.at;return JSON.stringify(q)};
const sockets=()=>S(()=>{t.survey();return [...t.sockets.keys()].filter(k=>k.startsWith('u:')&&!k.includes('~')).sort().join()});
const drawn=()=>S(()=>{t.survey();return [...t.wires().values()].filter(w=>w.from.jack&&w.to.jack).length});
const before=await pt(),jacks=await sockets(),wires=await drawn();
const menu=async text=>{const c=await S(()=>{const q=t.list().find(q=>q.id==='u'),v=t.view;return [(q.x+q.w/2-v.x)*v.scale,(q.y+6+ (q.w<300?0:200)-v.y)*v.scale]});await p.mouse.click(...c,{button:'right'});await p.click('text='+text);await p.waitForTimeout(500)};
await menu('Change its body to Small');ok('too few jacks: stays',(await pt()).blocks.u.look.skin===undefined&&strip(await pt())===strip(before));
await menu('Change its body to Box');let q=await pt();ok('other body',q.blocks.u.look.skin==='box');
ok('inside, ties, portals and cables as before',strip(q)===strip(before));ok('all jacks there',await sockets()===jacks,await sockets());ok('all cables plugged',await drawn()===wires);

await S(()=>t.enter(t.list().find(q=>q.id==='u')));await p.waitForTimeout(400);ok('goes in through its own screen',await S(()=>t.floor().id)==='u');
let seen=await S(()=>{t.survey();return t.list().length});await S(()=>t.leave());await p.waitForTimeout(300);ok('all blocks inside',seen===8,seen);
await menu('Change its body to Pod Go');q=await pt();ok('and back',strip(q)===strip(before)&&q.blocks.u.look.skin==='pod-go');
await S(()=>t.mirror.edit([{edit:'setLook',id:'u',look:{...t.mirror.patch.blocks.u.look,skin:'from-later'}}]));ok('an unknown one: drawn as the first and kept',(await sockets())===jacks&&(await pt()).blocks.u.look.skin==='from-later');
await S(()=>t.mirror.edit([{edit:'setLook',id:'u',look:{...t.mirror.patch.blocks.u.look,skin:'pod-go'}}]));
// a copy with all that is inside
await S(()=>t.fit());await p.waitForTimeout(300);await menu('Copy');await key('Control+v');await p.waitForTimeout(500);q=await pt();
const copy=Object.entries(q.blocks).find(([k,b])=>b.kind==='group'&&k!=='u');const inn=copy&&Object.entries(q.blocks).filter(([,b])=>b.within===copy[0]);
ok('copied with its inside',inn?.length===8,inn?.length);const mine=new Set(inn?.map(([k])=>k));
ok('cables inside too',Object.values(q.cables).filter(c=>mine.has(c.from.block)&&mine.has(c.to.block)).length===7);
ok('its controls turn its own blocks',Object.values(copy[1].look.board.ties).flat().every(t=>mine.has(t.block)));
await key('Control+z');ok('one undo',strip(await pt())===strip(before));
// sound on the way in and out
const st=()=>S(()=>({v:t.mirror.patch.version,s:t.mirror.status}));const a=await st();
await S(()=>{window.heard=[];window.iv=setInterval(()=>heard.push([t.floor().id,!!t.trip(),Math.max(...t.mirror.peaks('8')),Math.max(...t.mirror.peaks('9'))]),40)});
for(let i=0;i<3;i++){await S(()=>t.go('u'));await p.waitForTimeout(2300);await p.locator('canvas').focus();await key('Escape');await p.waitForTimeout(2300)}
const z=await st();const h=await S(()=>{clearInterval(iv);return heard});
// The simulated app is silent for some seconds now and then: only what goes in can come out.
const loud=h.filter(q=>q[2]>.01);let run=0,worst=0;for(const q of h){run=q[2]>.01&&q[3]<1e-4?run+1:0;worst=Math.max(worst,run)}
ok('went in and out',new Set(h.map(q=>q[0])).size===2&&h.some(q=>q[1]),h.length);ok('sound went in while zooming',loud.some(q=>q[1]),loud.length);
ok('and came out all the time',worst<3,worst);ok('the patch was not touched',a.v===z.v);
console.log(JSON.stringify(a.s));console.log(JSON.stringify(z.s));
await end()})().catch(e=>{console.log(e);process.exit(1)})
