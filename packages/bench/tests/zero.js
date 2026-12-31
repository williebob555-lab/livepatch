// What goes both ways from 0 catches there while it is dragged, and no value beside it gets lost.
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
(async()=>{const q=await require('./lib.js')({width:1500,height:900});const {p,S,ok}=q;
await q.reset([B('m','mixer','Mixer',0,0,{strips:[{id:'a',name:'Mic'}],mixes:[{id:'main',name:'Main'}]}),B('e','eq','EQ',700,0),B('o','oscillator','Oscillator',700,320),B('c','compressor','Compressor',950,0)]);
const read=(id,k)=>S(([id,k])=>t.mirror.patch.blocks[id].params?.[k],[id,k]);
// The drag before has to have reached the core.
const set=async(id,param,value)=>{await p.waitForFunction(()=>!t.mirror.held);await S(e=>t.mirror.edit([e]),{edit:'setParam',id,param,value});await p.waitForTimeout(450)};
// A drag begins after 4 pixels, so that a click turns nothing. So the first few values are the old one.
// Goes on from here in steps of a pixel, and gives the value after each. All within one picture, or it takes minutes.
const creep=(a,px,id,k,shiftKey=false)=>S(([a,px,id,k,shiftKey])=>{const c=document.elementFromPoint(...a),all=[];for(let i=1;i<=Math.abs(px);i++){c.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:1,pointerType:'mouse',buttons:1,clientX:a[0],clientY:a[1]-Math.sign(px)*i,shiftKey}));all.push(t.mirror.patch.blocks[id].params?.[k])}return all},[a,px,id,k,shiftKey]);
const walk=async(id,k,from,px,key)=>{await set(id,k,from);const a=await q.ctl(id,k);await p.mouse.down();const all=await creep(a,px,id,k,!!key);await p.mouse.up();await p.waitForTimeout(150);return all};
const zeros=a=>a.filter(v=>v===0).length,up=a=>a.every((v,i)=>!i||v>=a[i-1]-1e-9),most=a=>Math.max(...a.slice(6).map((v,i)=>Math.abs(v-a[i+5])));
for(const [id,k,from,px,big] of [['m','strip.a/mix.main/level',-6,60,3],['m','strip.a/gain',-6,60,1.2],['m','strip.a/pan',-20,40,4],['e','mid',-3,40,.6],['o','fine',-.2,40,.02]]){
 const a=await walk(id,k,from,px),z=zeros(a);ok(`${id} ${k} catches at 0`,z>=5&&z<=11,z);ok('then goes on, without a jump',up(a)&&a.at(-1)>0&&most(a)<=big,[a.at(-1),most(a)]);
 const b=await walk(id,k,0,4),d=await walk(id,k,0,-9);ok('from 0 it takes a little to leave it, both ways',b.at(-1)===0&&d.at(-1)<0,[b.at(-1),d.at(-1)])}
// The pointer still has the fader: far from 0 the notch leaves no offset.
const px=await S(()=>{t.survey();const c=t.list().find(q=>q.id==='m').controls.find(c=>c.id==='strip.a/mix.main/level');return c.length*t.view.scale});
const place=()=>S(()=>{t.survey();return t.list().find(q=>q.id==='m').controls.find(c=>c.id==='strip.a/mix.main/level').value});
await set('m','strip.a/mix.main/level',-20);const h0=await place();const a=await q.ctl('m','strip.a/mix.main/level');await p.mouse.move(...a);await p.mouse.down();const far=Math.round(px*(.97-h0));await p.mouse.move(a[0],a[1]-far,{steps:12});await p.waitForTimeout(200);const h1=await place();await p.mouse.up();ok('a fader pulled past 0 is under the pointer',Math.abs((h1-h0)*px-far)<1.5,[(h1-h0)*px,far]);
const f=await walk('m','strip.a/gain',0,5,'Shift');ok('with Shift it leaves 0 at once, in fine steps',f.at(-1)>0&&f.at(-1)<.3,f.at(-1));
await set('m','strip.a/gain',.4);const g=await q.ctl('m','strip.a/gain');await p.mouse.move(...g);await p.mouse.down();await p.mouse.up();await p.waitForTimeout(200);ok('taking it beside 0 does not move it',await read('m','strip.a/gain')===.4);
const c=await walk('c','makeUp',4,-40);ok('an end at 0 is as before',c.at(-1)===0&&c[8]<4&&c[8]>0);
// The points on a screen.
const at=g=>S(g=>{t.survey();const q=t.list().find(q=>q.id==='e'),h=q.grips.find(h=>h.id===g),v=t.view;return [(q.x+h.x+h.grip.at[0]*h.w-v.x)*v.scale,(q.y+h.y+(1-h.grip.at[1])*h.h-v.y)*v.scale]},g);
await set('e','mid',0);await set('e','low',6);await set('e','high',-5);const s=await at('high');await p.mouse.move(...s);await p.mouse.down();const all=await creep(s,22,'e','high');await p.mouse.up();
ok('a point on a screen catches as well',zeros(all)>=2&&zeros(all)<=9&&up(all)&&all.at(-1)>0,[zeros(all),all.at(-1)]);
await q.end()})().catch(e=>{console.log('FAIL',e.message);process.exit(1)})
