(async()=>{const h=await require('./lib')();const {p,S,reset,jack,ctl,ok,end}=h;await reset(require('./scene'));await p.waitForTimeout(1200);
const T=()=>S(()=>({l:t.view.lean??0,x:t.view.x,y:t.view.y,s:t.view.scale}));
let a=await jack('o:in');const b=await S(()=>{t.survey();const q=t.list().find(q=>q.id==='u'),s=q.sockets.find(s=>s.title==='Phones'),v=t.view;return [(q.x+s.x-v.x)*v.scale,(q.y-14-v.y)*v.scale]});
const v0=await T();ok('flat',v0.l===0);
// a new cable from the pedal's plugless jack: pull the Stream plug to the back
const from=await jack('h:out',30);
await p.mouse.move(...(await jack('o:in',14)));await p.mouse.down();await p.mouse.move(b[0]+300,b[1]-200,{steps:4});await p.waitForTimeout(300);
await p.mouse.move(b[0]+30,b[1]-60,{steps:6});for(let i=0;i<14;i++){await p.mouse.move(b[0]+30-(i%2),b[1]-40);await p.waitForTimeout(60)}
await p.waitForTimeout(700);const v1=await T();ok('leans',v1.l<-.38,v1.l);ok('stays put',v1.x===v0.x&&v1.y===v0.y&&v1.s===v0.s);

await p.mouse.move(b[0]+60,b[1]-560,{steps:6});await p.waitForTimeout(1500);const v2=await T();ok('straight again',v2.l===0,v2.l);
await p.keyboard.press('Escape');await p.mouse.up();
const f=await S(()=>t.frames());await p.waitForTimeout(800);console.log('frames idle',await S(()=>t.frames())-f);
await end()})().catch(e=>{console.log(e);process.exit(1)})
