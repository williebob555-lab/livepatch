// Dragging on the screens of the effects turns their knobs.
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
(async()=>{const q=await require('./lib.js')({width:1240,height:620},+process.env.DSF||1);const {p,S,ok}=q;
await q.reset([B('e','eq','EQ',0,0),B('c','compressor','Compressor',280,0),B('g','noise-gate','Noise Gate',560,0)]);
const read=(id,k)=>S(([id,k])=>t.mirror.patch.blocks[id].params?.[k],[id,k]);
const at=(id,g)=>S(([id,g])=>{t.survey();const q=t.list().find(q=>q.id===id),h=q.grips.find(h=>h.id===g);if(!h)return null;const c=v=>Math.max(0,Math.min(1,v)),v=t.view;return [(q.x+h.x+c(h.grip.at[0])*h.w-v.x)*v.scale,(q.y+h.y+(1-c(h.grip.at[1]))*h.h-v.y)*v.scale]},[id,g]);
const pull=async(id,g,dx,dy,key)=>{const a=await at(id,g);if(!a)throw Error('no grip '+g);if(key)await p.keyboard.down(key);await p.mouse.move(...a);await p.mouse.down();for(let i=1;i<=5;i++)await p.mouse.move(a[0]+dx*i/5,a[1]+dy*i/5);await p.mouse.up();if(key)await p.keyboard.up(key);await p.waitForTimeout(350);return a};
const near=(a,b,d)=>Math.abs(a-b)<=d;const step=async(n,f)=>{try{await f()}catch(e){ok(n+' threw',false,e.message.split('\n')[0])}};
await step('eq',async()=>{
 const a=await pull('e','mid',25,-20);const z=await at('e','mid');ok('the mid follows the hand both ways',near(z[0],a[0]+25,1.5)&&near(z[1],a[1]-20,1.5),JSON.stringify([await read('e','mid'),await read('e','midFreq')]));
 for(const [g,dx,dy] of [['low',0,-9],['high',0,9]]){const a=await pull('e',g,dx,dy);const z=await at('e',g);ok(`the ${g} follows too`,near(z[1],a[1]+dy,1.5)&&near(z[0],a[0],1),await read('e',g))}
 await pull('e','lowCut',45,0);const c=await read('e','lowCut');ok('the low cut comes in from the edge',c>30&&c<400,c);await pull('e','lowCut',-300,0);ok('and goes out again',await read('e','lowCut')===20);
 ok('the knob turned with it',await S(()=>{const q=t.list().find(q=>q.id==='e');return q.controls.find(c=>c.id==='mid').value>.6}));
 const was=await read('e','mid');await p.mouse.move(...await at('e','mid'));await p.mouse.dblclick(...await at('e','mid'));await p.waitForTimeout(400);ok('double-click puts it back',was>1&&await read('e','mid')===undefined&&await read('e','midFreq')===undefined);
 await S(()=>t.mirror.step(true));await p.waitForTimeout(400);ok('one undo',near(await read('e','mid'),was,.01));
});
await step('compressor',async()=>{
 await pull('c','threshold',-50,0);const th=await read('c','threshold');ok('threshold',th<-10&&th>-40,th);
 await pull('c','makeUp',0,-12);const m=await read('c','makeUp');ok('make-up',m>4&&m<20,m);
 const a=await pull('c','ratio',0,4);const z=await at('c','ratio');ok('ratio',near(z[1],a[1]+4,1.5),await read('c','ratio'));
 const b=await at('c','threshold');await p.mouse.move(b[0],b[1]+22);await p.mouse.down();await p.mouse.move(b[0]-20,b[1]+22,{steps:4});await p.mouse.up();await p.waitForTimeout(350);ok('its line can be taken as well',await read('c','threshold')<th-3);
});
await step('gate',async()=>{
 await pull('g','threshold',45,0);const th=await read('g','threshold');ok('threshold',th>-75&&th<-20,th);
 const d=await read('g','depth')??60;await pull('g','depth',0,6);const e=await read('g','depth');ok('depth goes on below the picture, without a jump',e>d&&e<d+15,e);
 await pull('g','threshold',40,0,'Shift');ok('Shift is finer',near(await read('g','threshold'),th,8)&&await read('g','threshold')>th);
});
await step('rest',async()=>{
 const n=await S(()=>JSON.stringify(t.list().map(q=>[q.x,q.y]).sort((a,b)=>a[0]-b[0])));const c=await S(()=>{const q=t.list().find(q=>q.id==='e'),v=t.view;return [(q.x+100-v.x)*v.scale,(q.y+90-v.y)*v.scale]});
 ok('no block moved',n===JSON.stringify([[0,0],[280,0],[560,0]]),n);
 await p.mouse.move(...c);await p.mouse.down();await p.mouse.move(c[0],c[1]+40,{steps:4});await p.mouse.up();await p.waitForTimeout(400);ok('elsewhere on the glass it moves the block',await S(()=>t.list().find(q=>q.id==='e').y>10));
});
await q.end()})()
