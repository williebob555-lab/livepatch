// The Sequencer with its screen, and Noise, Sample & Hold and Math beside it.
const B=(id,kind,name,x,params={},y=0)=>({edit:'addBlock',id,block:{kind,name,at:{x,y},params}});
let n=0;const C=(a,b)=>{const [f,o]=a.split('.'),[t,i]=b.split('.');return {edit:'addCable',id:'k'+n++,cable:{from:{block:f,port:o},to:{block:t,port:i}}}};
(async()=>{const q=await require('./lib.js')({width:1500,height:860});const {p,S,ok}=q;
await q.reset([B('s','sequencer','Sequencer',0,{tempo:240}),B('n','noise','Noise',350),B('h','sample-hold','Sample & Hold',410),B('a','math','Math',510),B('o','oscillator','Oscillator',630),B('v','app-out','V',850)]);await p.waitForTimeout(800);
await S(e=>t.mirror.edit(e),[C('s.pitch','o.pitch'),C('n.white','h.in'),C('s.clockOut','h.trigger'),C('h.out','a.a'),C('a.sum','o.fm'),C('o.saw','v.in')]);
const param=(b,id)=>S(([b,id])=>t.mirror.patch.blocks[b].params?.[id],[b,id]);
const is=async(b,id,f)=>{for(let i=0;i<40;i++){if(f(await param(b,id)))return true;await p.waitForTimeout(50)}return false};
const spot=(b,id,dy=0)=>S(([b,id,dy])=>{t.survey();const q=t.list().find(q=>q.id===b),g=q.grips.find(g=>g.id===id),v=t.view;return[(q.x+g.x+g.grip.at[0]*g.w-v.x)*v.scale,(q.y+g.y+(1-Math.min(1,g.grip.at[1]))*g.h+dy-v.y)*v.scale]},[b,id,dy]);
const seen=new Set();for(let i=0;i<60&&seen.size<8;i++){const at=await S(()=>t.mirror.reading('s'));if(at>=0)seen.add(at);await p.waitForTimeout(40)}
ok('it runs through its steps by itself',[0,1,2,3,4,5,6,7].every(i=>seen.has(i)),[...seen]);
const text=id=>S(id=>{t.survey();const q=t.list().find(q=>q.id==='s');return q.words.map(w=>w.text)},id);
ok('notes have names',(await text()).includes('D#4'));
let at=await spot('s','note2'),k=await S(()=>t.view.scale);await p.mouse.move(...at);await p.mouse.down();await p.mouse.move(at[0],at[1]-20*k,{steps:5});await p.mouse.up();
ok('a step is dragged up on the screen, in semitones',await is('s','note2',v=>v>10&&Number.isInteger(v)),await param('s','note2'));
at=await spot('s','note5',25);await p.mouse.move(at[0]+10*k,at[1]);await p.mouse.down();await p.mouse.move(at[0]+10*k,at[1]+15*k,{steps:5});await p.mouse.up();
ok('also from anywhere in its column',await is('s','note5',v=>v<9&&Number.isInteger(v)),await param('s','note5'));
await p.mouse.click(...await q.ctl('s','on3'));ok('its key makes it a rest',await is('s','on3',v=>v===0));
await p.mouse.click(...await q.ctl('s','run'));ok('Run stops it',await is('s','run',v=>v===0));
let stops=false;for(let i=0;i<40&&!stops;i++){stops=await S(()=>t.mirror.reading('s'))===-1;await p.waitForTimeout(50)}ok('and nothing is lit',stops);
at=await spot('a','offset');await p.mouse.move(...at);await p.mouse.down();await p.mouse.move(at[0],at[1]-10*k,{steps:5});await p.mouse.up();ok('the line on Math moves the offset',await is('a','offset',v=>v>1),await param('a','offset'));
at=await spot('a','amountA');await p.mouse.move(...at);await p.mouse.down();await p.mouse.move(at[0],at[1]+12*k,{steps:5});await p.mouse.up();ok('and its end the amount of A',await is('a','amountA',v=>v<80),await param('a','amountA'));
await q.end()})()
