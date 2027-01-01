// Delay, Reverb and Looper: their screens turn their knobs, the loop is seen, and both bodies do the same.
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a[0],port:a[1]},to:{block:b[0],port:b[1]}}});
(async()=>{const q=await require('./lib.js')({width:1240,height:620});const {p,S,ok,ctl,end}=q;
const body=process.env.BODY==='module'?{look:{body:'module'}}:{};
await q.reset([B('hi','hardware-in','Guitar',-460,120,{config:{channels:[1]}}),B('d','delay','Delay',0,0,body),B('r','reverb','Reverb',300,0,body),B('l','looper','Looper',600,0,body),B('ho','hardware-out','Main',1020,120,{config:{channels:[1,2]}}),
 C('c1',['hi','out'],['d','in']),C('c2',['d','out'],['r','in']),C('c3',['r','out'],['l','in']),C('c4',['l','out'],['ho','in'])]);
const read=(id,k)=>S(([id,k])=>t.mirror.patch.blocks[id].params?.[k]??t.mirror.kind(t.mirror.patch.blocks[id].kind).params.find(q=>q.id===k).default,[id,k]);
const set=(id,o)=>S(([id,o])=>t.mirror.edit(Object.entries(o).map(([param,value])=>({edit:'setParam',id,param,value}))),[id,o]);
const at=(id,g)=>S(([id,g])=>{t.survey();const q=t.list().find(q=>q.id===id),h=q.grips.find(h=>h.id===g);if(!h)return null;const c=v=>Math.max(0,Math.min(1,v)),v=t.view;return [(q.x+h.x+c(h.grip.at[0])*h.w-v.x)*v.scale,(q.y+h.y+(1-c(h.grip.at[1]))*h.h-v.y)*v.scale]},[id,g]);
const pull=async(id,g,dx,dy)=>{const a=await at(id,g);if(!a)throw Error('no grip '+g);await p.mouse.move(...a);await p.mouse.down();for(let i=1;i<=5;i++)await p.mouse.move(a[0]+dx*i/5,a[1]+dy*i/5);await p.mouse.up();await p.waitForTimeout(300);const z=await at(id,g);return z&&[z[0]-a[0],z[1]-a[1]]};
const near=(a,b,d)=>Math.abs(a-b)<=d;const step=async(n,f)=>{try{await f()}catch(e){ok(n+' threw',false,e.message.split('\n')[0])}};
const trace=()=>S(()=>[...(t.mirror.trace('l')??[])]);const press=async id=>{await p.mouse.click(...await ctl('l',id));await p.mouse.move(5,300)};
await step('delay',async()=>{
 let z=await pull('d','time',20,6);ok('the first echo follows the hand',near(z[0],20,1.5)&&near(z[1],6,1.5),JSON.stringify([z,await read('d','time'),await read('d','mix')]));
 await set('d',{time:.3});z=await pull('d','repeats',0,-4);ok('the second one is louder, higher up',near(z[1],-4,1.5)&&await read('d','repeats')>40,await read('d','repeats'));
 z=await pull('d','time',-400,0);ok('not shorter than it can be',near(await read('d','time'),.01,1e-6));
 z=await pull('d','time',0,-60);ok('all the way up it is all of both',near(await read('d','mix'),50,.01));
 z=await pull('d','dry',0,5);ok('then the dry sound can go down',near(z[1],5,1.5)&&await read('d','mix')>50,await read('d','mix'));
});
await step('clock',async()=>{
 const has=()=>S(()=>{t.survey();return t.list().find(q=>q.id==='d').controls.map(c=>c.id)});
 ok('without a clock it has its time',(await has()).includes('time')&&!(await has()).includes('note'));
 await S(()=>t.mirror.edit([{edit:'addBlock',id:'s',block:{kind:'sequencer',name:'Sequencer',at:{x:0,y:400}}},{edit:'addCable',id:'k',cable:{from:{block:'s',port:'clockOut'},to:{block:'d',port:'clock'}}}]));await p.waitForTimeout(400);
 ok('with one it has a note',(await has()).includes('note')&&!(await has()).includes('time'));
 const words=()=>S(()=>{t.survey();return t.list().find(q=>q.id==='d').words.map(w=>w.text)});ok('an eighth at first',(await words()).includes('1/8')&&(await words()).includes('1 beat'));
 const w=await S(()=>{const q=t.list().find(q=>q.id==='d').grips.find(h=>h.id==='time');return q.w*t.view.scale});
 await pull('d','time',w*(.75-.5)/4,0);ok('the first echo goes from note to note',await read('d','note')===7&&(await words()).includes('1/8 D'),await read('d','note'));
 await S(()=>t.mirror.edit([{edit:'removeCable',id:'k'},{edit:'removeBlock',id:'s'}]));await p.waitForTimeout(400);
 ok('and back to its time',(await has()).includes('time')&&(await words()).includes('1 s'));
});
await step('reverb',async()=>{
 let z=await pull('r','decay',20,0);ok('the line follows the hand',near(z[0],20,1.5)&&await read('r','decay')>3,await read('r','decay'));
 z=await pull('r','preDelay',8,5);ok('and where it begins',near(z[0],8,1.5)&&near(z[1],5,1.5),JSON.stringify([await read('r','preDelay'),await read('r','mix')]));
 await p.mouse.click(...await ctl('r','freeze'));await p.waitForTimeout(300);ok('frozen, it has no end',await read('r','freeze')===1&&!await at('r','decay'));
 await S(()=>t.mirror.step(true));await p.waitForTimeout(300);ok('undo thaws it',await read('r','freeze')===0);
});
await step('looper',async()=>{
 // Drawn in software, a press can take a while to arrive.
 const until=async(does)=>{for(let i=0;i<50&&(await trace())[0]!==does;i++)await p.waitForTimeout(100)};
 const steps=()=>S(()=>t.mirror.undos.length);const before=await steps();
 const c=await ctl('l','record');await p.mouse.move(...c);await p.mouse.down();await p.waitForTimeout(150);ok('it records as soon as it is pressed',await read('l','record')===1);await p.mouse.up();
 await p.waitForTimeout(2500);ok('recording',(await trace())[0]===3);await press('record');await until(2);
 const a=await trace();ok('and it plays',a[0]===2&&a[2]>2&&a[2]<6,a.slice(0,3));ok('with a picture',Math.max(...a.slice(3))>.05&&await S(()=>[...t.shown.keys()].some(k=>k==='l wave')));
 await p.waitForTimeout(700);ok('that moves',(await trace())[1]!==a[1]);
 ok('none of it is a step to undo',await steps()===before);
 let z=await pull('l','start',30,0);ok('its start follows the hand',near(z[0],30,1.5),await read('l','start'));
 z=await pull('l','end',-40,0);ok('its end too',near(z[0],-40,1.5),await read('l','end'));
 const wide=await read('l','end')-await read('l','start');z=await pull('l','part',15,0);ok('and both together',near(z[0],15,1.5)&&near(await read('l','end')-await read('l','start'),wide,1e-6));
 const heads=[];for(let i=0;i<12;i++){heads.push((await trace())[1]*100);await p.waitForTimeout(120)}const [s,e]=[await read('l','start'),await read('l','end')];ok('it plays only between them',heads.every(h=>h>s-1&&h<e+1),`${s} ${e} ${heads.map(Math.round)}`);
 await press('record');await until(4);ok('more on top',(await trace())[0]===4);await press('record');
 await press('play');await until(1);ok('stopped',(await trace())[0]===1);
 await S(()=>t.mirror.edit([{edit:'removeCable',id:'c3'}]));await p.waitForTimeout(400);await press('play');await until(2);const k=await trace();ok('it keeps the loop without its cable',k[0]===2&&near(k[2],a[2],.01),k.slice(0,3));
 await press('clear');await until(0);const z0=await trace();ok('empty',z0[0]===0&&Math.max(...z0.slice(3))===0,[z0[0],Math.max(...z0.slice(3))]);
});
await end()})().catch(e=>{console.log(e);process.exit(1)});
