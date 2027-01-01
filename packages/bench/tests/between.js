// A module that is held over a row opens it between two others, and goes in there. SHOT=<file> takes a picture of that.
const B=(id,kind,x,y=0,params={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},params}});
const C=(id,a,b)=>{const [f,o]=a.split('.'),[t,i]=b.split('.');return {edit:'addCable',id,cable:{from:{block:f,port:o},to:{block:t,port:i}}}};
(async()=>{const q=await require('./lib.js')({width:1400,height:860},+process.env.DSF||1);const {p,S,ok}=q;const wait=n=>p.waitForTimeout(n);
const at=()=>S(()=>Object.fromEntries(Object.entries(t.mirror.patch.blocks).map(([id,b])=>[id,[b.at.x,b.at.y]])));
const places=()=>S(()=>{t.survey();return Object.fromEntries(t.list().map(q=>[q.id,q.x]))});
// Once they have stopped sliding, which takes long in software rendering.
const seen=async()=>{let a=await places();for(let i=0;i<30;i++){await wait(200);const b=await places();if(JSON.stringify(a)===JSON.stringify(b))break;a=b}return a};
const flat=o=>JSON.stringify(Array.isArray(o)?o:Object.entries(o).sort());const same=(a,b)=>flat(a)===flat(b);
// How far the ends of the cables are from their jacks.
const off=()=>S(()=>{t.survey();return Math.max(...[...t.wires()].flatMap(([id,w])=>{const l=t.shapeOf(id);return [[w.from,l[0]],[w.to,l.at(-1)]].map(([s,e])=>{const q=t.sockets.get(s.jack);return Math.hypot(q.piece.x+q.socket.x-e[0],q.piece.y+q.socket.y-e[1])})}))});
const undos=()=>S(()=>t.mirror.undos.length);const cables=()=>S(()=>JSON.stringify(Object.entries(t.mirror.patch.cables).sort()));
const start=async(...e)=>{await q.reset(e);await S(()=>{t.view.scale=1;t.view.x=-200;t.view.y=-120;t.touch('gear','words','cables')});await wait(700)};
// The middle of the module goes to this place.
const hold=async(id,x,y,key)=>{const g=await S(id=>{t.survey();const g=t.list().find(q=>q.id===id);return {x:g.x,y:g.y,w:g.w,h:g.h}},id);const v=await S(()=>({...t.view}));const s=(X,Y)=>[(X-v.x)*v.scale,(Y-v.y)*v.scale];
 const grab=[g.x+g.w/2,g.y+9];if(key)await p.keyboard.down(key);await p.mouse.move(...s(...grab));await p.mouse.down();await p.mouse.move(...s(grab[0]+15,grab[1]+15));await p.mouse.move(...s(x,y-g.h/2+9),{steps:5});await wait(900)};
const let_=async key=>{await p.mouse.up();if(key)await p.keyboard.up(key);await wait(900)};
const row=[B('o','oscillator',0),B('f','filter',160),B('v','vca',300)];
// Widths: every sum below goes by them.
await start(...row,B('l','lfo',700,290));const w=await S(()=>Object.fromEntries(t.list().map(q=>[q.id,q.w])));
const tight=(...ids)=>{let x=0;return ids.map((id,i)=>{const b=row.find(b=>b.id===id)??B(id,'lfo',0);const e={...b,block:{...b.block,at:{x,y:0}}};x+=w[id];return e})};
const wires=[C('a','o.saw','f.in'),C('b','f.out','v.in')];
const seam=w.o;

await start(...tight('o','f','v'),B('l','lfo',700,290),...wires);let was=await at(),n=await undos(),cab=await cables();
await hold('l',seam+5,150);let s=await seen();ok('the row opens while it is held there',s.o===0&&s.f===w.o+w.l&&s.v===w.o+w.l+w.f,JSON.stringify(s));
ok('with their cables',await off()<4,await off());ok('and nothing is changed yet',same(await at(),was));if(process.env.SHOT)await p.screenshot({path:process.env.SHOT});
await let_();let now=await at();ok('it goes in between',same(now,{o:[0,0],l:[w.o,0],f:[w.o+w.l,0],v:[w.o+w.l+w.f,0]}),JSON.stringify(now));
ok('all cables are as before',await cables()===cab);ok('as one step',await undos()===n+1,await undos()-n);
await S(()=>t.mirror.step(true));await wait(500);ok('that one undo takes back',same(await at(),was),JSON.stringify(await at()));

await hold('l',seam+5,150);await hold2(700,435);s=await seen();ok('the row closes when it is taken away again',s.f===w.o&&s.v===w.o+w.f,JSON.stringify(s));ok('with its cables too',await off()<4,await off());
await hold2(seam+5,150);await p.keyboard.press('Escape');await wait(700);s=await seen();ok('and on Escape',s.f===w.o&&s.l===700,JSON.stringify(s));await p.mouse.up();await wait(300);ok('which changes nothing',same(await at(),was));
async function hold2(x,y){const v=await S(()=>({...t.view}));await p.mouse.move((x-v.x)*v.scale,(y-130+9-v.y)*v.scale,{steps:5});await wait(900)}

await hold('l',seam+5,150,'Shift');s=await seen();ok('with Shift the row stays shut',s.f===w.o,JSON.stringify(s));await let_('Shift');now=await at();ok('and no other module moves',same([now.o,now.f,now.v],[was.o,was.f,was.v]),JSON.stringify(now));

// Within one row the others close the hole that it leaves.
await start(...tight('o','f','v','l'),...wires);await hold('o',w.o+w.f+w.v/2+30,150);await let_();now=await at();const end=w.o+w.f+w.v+w.l;
ok('one of the same row changes places',now.f[0]===0&&now.l[0]+w.l===end&&[now.o,now.f,now.v,now.l].every(a=>a[1]===0)&&now.v[0]===w.f&&now.o[0]===w.f+w.v,JSON.stringify(now));
await start(...tight('o','f','v','l'));await hold('l',seam+5,150);await let_();now=await at();ok('and from the right end to the left',same(now,{o:[0,0],l:[w.o,0],f:[w.o+w.l,0],v:[w.o+w.l+w.f,0]}),JSON.stringify(now));

// A gap farther on takes up what it needs, and a wide enough one needs nobody to move.
await start(B('o','oscillator',0),B('f','filter',w.o),B('v','vca',w.o+w.f+500),B('l','lfo',300,580));await hold('l',seam+5,150);await let_();now=await at();ok('what stands beyond a gap stays',now.v[0]===w.o+w.f+500&&now.f[0]===w.o+w.l&&now.l[0]===w.o,JSON.stringify(now));
await start(B('o','oscillator',0),B('f','filter',w.o+w.l+100),B('l','lfo',300,580));await hold('l',w.o+50+w.l/2,150);await let_();now=await at();ok('with room between them nobody moves',now.f[0]===w.o+w.l+100&&now.l[1]===0,JSON.stringify(now));
// A pedal beside the row does not get covered.
await start(...tight('o','f'),B('d','delay',w.o+w.f+120),B('l','lfo',300,580));const d=await S(()=>{t.survey();return t.list().map(q=>({id:q.id,x:q.x,w:q.w}))});await hold('l',seam+5,150);await let_();const over=await S(()=>{t.survey();const a=t.list();return a.some((p,i)=>a.slice(i+1).some(q=>p.x<q.x+q.w&&q.x<p.x+p.w&&p.y<q.y+q.h&&q.y<p.y+p.h))});ok('nothing covers a pedal beside it',!over,JSON.stringify([d,await at()]));

// Two at once, and one out of the Library.
await start(...tight('o','f','v'),B('l','lfo',600,290),B('n','noise',600+w.l,290));const wn=await S(()=>t.list().find(q=>q.id==='n').w);
{const v=await S(()=>({...t.view}));const c=async id=>{const g=await S(id=>{t.survey();const g=t.list().find(q=>q.id===id);return [g.x+g.w/2,g.y+9]},id);return [(g[0]-v.x)*v.scale,(g[1]-v.y)*v.scale]};await p.mouse.click(...await c('l'));await p.keyboard.down('Shift');await p.mouse.click(...await c('n'));await p.keyboard.up('Shift')}
await hold('l',seam-wn/2+5,150);await let_();now=await at();ok('two modules go in together',now.l[0]===w.o&&now.n[0]===w.o+w.l&&now.f[0]===w.o+w.l+wn&&now.n[1]===0,JSON.stringify(now));
await start(...tight('o','f','v'));n=await undos();const place=await S(x=>{const r=document.querySelector('canvas').getBoundingClientRect(),v=t.view;return {x:r.left+(x-v.x)*v.scale,y:r.top+(150-v.y)*v.scale}},seam+5);
await S(a=>t.carry('lfo',a),place);await wait(1800);s=await seen();ok('one from the Library opens the row as well',s.f===w.o+w.l,JSON.stringify(s));if(process.env.SHOT2)await p.screenshot({path:process.env.SHOT2});
await S(a=>{t.carry('lfo',null);return t.add('lfo',a)},place);await wait(900);now=await at();const id=Object.keys(now).find(k=>!'ofv'.includes(k));ok('and goes into it',same(now[id],[w.o,0])&&now.f[0]===w.o+w.l,JSON.stringify(now));ok('as one step too',await undos()===n+1);
await q.end()})().catch(e=>{console.log(e.stack.slice(0,900));process.exit(1)})
