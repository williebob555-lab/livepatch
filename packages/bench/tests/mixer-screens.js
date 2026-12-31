// Dragging on the screens of a mixer's rows sets the channel that they show, and no other.
(async()=>{const q=await require('./lib.js')({width:1240,height:900},+process.env.DSF||1);const {p,S,ok}=q;
const strips=[{id:'a',name:'Mic'},{id:'b',name:'Game'}];
await q.reset([{edit:'addBlock',id:'m',block:{kind:'mixer',name:'Mixer',at:{x:0,y:0},strips,mixes:[{id:'main',name:'Main'}],modules:[{id:'e',kind:'eq'},{id:'c',kind:'compressor'},{id:'g',kind:'noise-gate'}],params:{'strip.b/mod.e/low':3}}}]);
await S(()=>{const q=t.list().find(q=>q.id==='m');t.view.scale=1.4;t.view.x=q.x+q.w-460;t.view.y=q.y+200;t.touch('gear','words','cables')});await p.waitForTimeout(400);
const read=(k)=>S(k=>t.mirror.patch.blocks.m.params?.[k],k);
const at=(g)=>S(g=>{t.survey();const q=t.list().find(q=>q.id==='m'),h=q.grips.find(h=>h.id===g);if(!h)return null;const c=v=>Math.max(0,Math.min(1,v)),v=t.view;return [(q.x+h.x+c(h.grip.at[0])*h.w-v.x)*v.scale,(q.y+h.y+(1-c(h.grip.at[1]))*h.h-v.y)*v.scale]},g);
const pull=async(g,dx,dy)=>{const a=await at(g);if(!a)throw Error('no grip '+g);await p.mouse.move(...a);await p.mouse.down();for(let i=1;i<=5;i++)await p.mouse.move(a[0]+dx*i/5,a[1]+dy*i/5);await p.mouse.up();await p.waitForTimeout(350);return a};
const near=(a,b,d)=>Math.abs(a-b)<=d;
const shown=()=>S(()=>[...new Set(t.list().find(q=>q.id==='m').grips.map(g=>g.id.split('/')[0]))].join());
// Which channel is shown is the one touched last, so touch the second.
await S(()=>t.mirror.edit([{edit:'setParam',id:'m',param:'strip.b/mod.e/low',value:4}]));await p.waitForTimeout(400);
const s=await shown();ok('all three screens show one channel, the one touched last',s==='strip.b',s);
const place=await S(()=>{const b=t.mirror.patch.blocks.m.at;return b.x+' '+b.y});
const mid=`strip.b/mod.e/mid`,a=await pull(mid,25,-20),z=await at(mid);
ok('the mid follows the hand both ways',near(z[0],a[0]+25,1.5)&&near(z[1],a[1]-20,1.5),JSON.stringify([a,z]));
const was=await read(mid);ok('in the core too',was>1&&await read('strip.b/mod.e/midFreq')>0,was);
ok('the other channel stays',await S(()=>!Object.keys(t.mirror.patch.blocks.m.params).some(k=>k.startsWith('strip.a/mod.'))));
ok('its knob turned with it',await S(k=>t.list().find(q=>q.id==='m').controls.find(c=>c.id===k)?.value>.55,mid));
await p.mouse.dblclick(...await at(mid));await p.waitForTimeout(400);ok('double-click puts it back',await read(mid)===undefined&&await read('strip.b/mod.e/midFreq')===undefined);
await S(()=>t.mirror.step(true));await p.waitForTimeout(400);ok('one undo',near(await read(mid)??0,was,.01));
await pull('strip.b/mod.c/threshold',-30,0);const th=await read('strip.b/mod.c/threshold');ok('compressor',th<-6&&th>-60,th);
await pull('strip.b/mod.g/threshold',30,0);const g=await read('strip.b/mod.g/threshold');ok('noise gate',g>-80&&g<0,g);
ok('the mixer did not move',place===await S(()=>{const b=t.mirror.patch.blocks.m.at;return b.x+' '+b.y}));
if(process.env.SHOT){await p.mouse.move(...await at(mid));await p.waitForTimeout(300);await p.screenshot({path:process.env.SHOT})}
await q.end()})().catch(e=>{console.log('FAIL',e.message);process.exit(1)})
