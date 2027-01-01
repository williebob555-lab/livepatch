// Wavefolder, Vowel, Frequency Shifter and Comb: what is dragged on their screens goes with the hand and turns their knobs.
const B=(id,kind,x,m={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y:0},...m}});
(async()=>{const q=await require('./lib.js')({width:1400,height:620});const {p,S,ok}=q;
const body=process.env.BODY==='module'?{look:{body:'module'}}:{};
await q.reset([B('f','wavefolder',0,body),B('v','vowel',300,body),B('s','shifter',600,body),B('c','comb',900,body)]);await p.waitForTimeout(600);
const read=(id,k)=>S(([id,k])=>t.mirror.patch.blocks[id].params?.[k]??t.mirror.kind(t.mirror.patch.blocks[id].kind).params.find(q=>q.id===k).default,[id,k]);
const at=(id,g)=>S(([id,g])=>{t.survey();const q=t.list().find(q=>q.id===id),h=q.grips.find(h=>h.id===g);const c=v=>Math.max(0,Math.min(1,v)),v=t.view;return [(q.x+h.x+c(h.grip.at[0])*h.w-v.x)*v.scale,(q.y+h.y+(1-c(h.grip.at[1]))*h.h-v.y)*v.scale]},[id,g]);
const pull=async(id,g,dx,dy)=>{const a=await at(id,g);await p.mouse.move(...a);await p.mouse.down();for(let i=1;i<=5;i++)await p.mouse.move(a[0]+dx*i/5,a[1]+dy*i/5);await p.mouse.up();await p.waitForTimeout(300);const z=await at(id,g);return [z[0]-a[0],z[1]-a[1]]};
const near=(a,b,d=1.5)=>Math.abs(a-b)<=d;const words=id=>S(id=>{t.survey();return t.list().find(q=>q.id===id).words.map(w=>w.text)},id);
const step=async(n,f)=>{try{await f()}catch(e){ok(n+' threw',false,e.message.split('\n')[0])}};
await step('wavefolder',async()=>{
 let z=await pull('f','fold',12,0);ok('its first turn follows the hand',near(z[0],12),JSON.stringify([z,await read('f','fold')]));ok('farther out it folds less',await read('f','fold')<35);
 await pull('f','fold',-200,0);ok('at the middle it folds the most',await read('f','fold')===100);await pull('f','fold',300,0);ok('and at the edge not at all',await read('f','fold')===0,await read('f','fold'));
 z=await pull('f','symmetry',0,-10);ok('its middle follows too',near(z[1],-10)&&await read('f','symmetry')>10,await read('f','symmetry'));
});
await step('vowel',async()=>{
 const b=await S(()=>{const q=t.list().find(q=>q.id==='v').grips[0];return q.w*t.view.scale});
 let z=await pull('v','vowel',b*.22*2,0);ok('two letters on it says I',await read('v','vowel')===2&&(await words('v')).filter(w=>w==='I').length===2,await read('v','vowel'));
 await pull('v','vowel',b*.11,0);ok('between two it is between them',(await words('v')).includes('I–O'));await pull('v','vowel',-500,0);ok('A is the first',await read('v','vowel')===0);
 z=await pull('v','throat',-12,-4);ok('the first resonance follows both ways',near(z[0],-12)&&near(z[1],-4),JSON.stringify([z,await read('v','throat'),await read('v','focus')]));
});
await step('shifter',async()=>{
 let z=await pull('s','shift',-30,0);ok('the tone goes with the hand',near(z[0],-30)&&await read('s','shift')<0,await read('s','shift'));ok('and stays whole',await read('s','mix')===100);
 z=await pull('s','shift',0,8);ok('down there is less of it',near(z[1],8)&&await read('s','mix')<50,await read('s','mix'));
 ok('it says which way',(await words('s')).some(w=>/^-\d+ Hz$/.test(w)));
});
await step('comb',async()=>{
 let z=await pull('c','tune',15,3);ok('the first tooth follows both ways',near(z[0],15)&&near(z[1],3),JSON.stringify([z,await read('c','tune'),await read('c','ring')]));
 z=await pull('c','tune',0,70);ok('far down it rings the other way',await read('c','ring')<0,await read('c','ring'));
});
ok('nothing drawn is broken',await S(()=>t.list().every(q=>q.drawn.every(m=>[m.x,m.y,m.w,m.h].every(Number.isFinite)))));
// Every end of every knob has a picture that stays in its glass.
const bad=await S(async()=>{const out=[];for(const id of ['f','v','s','c']){const kind=t.mirror.kind(t.mirror.patch.blocks[id].kind),ps=kind.params.filter(q=>q.unit!=='switch');
 for(let n=0;n<2**ps.length;n++){await t.mirror.edit(ps.map((q,i)=>({edit:'setParam',id,param:q.id,value:n>>i&1?q.max:q.min})));t.survey();const g=t.list().find(q=>q.id===id),s=g.panes[0];
  for(const m of g.drawn)if(![m.x,m.y,m.w,m.h].every(Number.isFinite)||m.x+m.w/2<s.x||m.x+m.w/2>s.x+s.w||m.y+m.h/2<s.y||m.y+m.h/2>s.y+s.h){out.push([id,n,m.x,m.y,m.w,m.h]);break}
  if(g.drawn.length>420)out.push([id,n,'marks',g.drawn.length])}}return out});
ok('at every end of every knob the picture stays in the glass',!bad.length,JSON.stringify(bad.slice(0,6)));
await q.end()})().catch(e=>{console.log(e);process.exit(1)});
