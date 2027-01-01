// The Pitch Tracker: what it says of notes that are known, a synth that follows it, and the mark on its screen that sets where the gate opens.
const B=(id,kind,x,y,m={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},...m}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a[0],port:a[1]},to:{block:b[0],port:b[1]}}});
(async()=>{const q=await require('./lib.js')({width:1000,height:620});const {p,S,ok,ctl}=q;const body={look:{body:process.env.BODY??'module'}};
await q.reset([B('o','oscillator',-400,0,{params:{frequency:110}}),B('v','gain',-180,0),B('t','tracker',0,0,body),B('f','oscillator',300,0),B('u','tuner',500,0),C('c',['o','saw'],['v','in']),C('d',['v','out'],['t','in']),C('e',['t','pitch'],['f','pitch']),C('g',['f','sine'],['u','in'])]);
const set=(id,o)=>S(([id,o])=>t.mirror.edit(Object.entries(o).map(([param,value])=>({edit:'setParam',id,param,value}))),[id,o]);
const read=k=>S(k=>t.mirror.patch.blocks.t.params?.[k]??t.mirror.kind('tracker').params.find(q=>q.id===k).default,k);
const look=()=>S(()=>t.shown.get('t moving')?.past.look??''),follows=()=>S(()=>[...(t.mirror.trace('u')??[])][0]??0),told=()=>S(()=>[...(t.mirror.trace('t')??[])]);
const until=async(f,get=look)=>{for(let i=0;i<60;i++){if(f(await get()))return true;await p.waitForTimeout(100)}return false};
ok('it names the note',await until(l=>l.startsWith('A2,110.0 Hz true')),await look());
ok('and an oscillator follows it in tune',await until(h=>Math.abs(h-110)<.15,follows),await follows());
await set('o',{frequency:150});ok('to another note',await until(h=>Math.abs(h-150)<.15,follows),await follows());
ok('the control for it can be turned on',(await p.mouse.click(...await ctl('t','snap')),await p.waitForTimeout(300),await read('snap'))===1);
ok('then it is the nearest semitone',await until(h=>Math.abs(h-146.83)<.2,follows),await follows());
const at=await S(()=>{t.survey();const g=t.list().find(q=>q.id==='t'),h=g.grips.find(h=>h.id==='threshold'),v=t.view;return h&&[(g.x+h.x+h.grip.at[0]*h.w-v.x)*v.scale,(g.y+h.y+(1-h.grip.at[1])*h.h-v.y)*v.scale]});
const before=await read('threshold');await p.mouse.move(...at);await p.mouse.down();for(let i=1;i<=4;i++)await p.mouse.move(at[0]+4*i,at[1]);await p.mouse.up();await p.waitForTimeout(200);ok('the mark moves where the gate opens',await read('threshold')>before*1.3,await read('threshold'));
await set('v',{gain:-60});ok('too quiet shuts the gate',await until(a=>a[1]===0,told),await told());
await p.waitForTimeout(600);ok('and the pitch stays',Math.abs(await follows()-146.83)<.2,await follows());
await q.end()})();
