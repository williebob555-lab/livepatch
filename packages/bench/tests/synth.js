// The modules of a synthesizer: jacks in the face, cables over the gear, no gap between two.
const B=(id,kind,name,x,params={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y:0},params}});
let n=0;const C=(a,b)=>{const [f,o]=a.split('.'),[t,i]=b.split('.');return {edit:'addCable',id:'k'+n++,cable:{from:{block:f,port:o},to:{block:t,port:i}}}};
(async()=>{const q=await require('./lib.js')({width:1500,height:860});const {p,S,ok}=q;
await q.reset([B('m','midi-in','MIDI In',0),B('o','oscillator','Oscillator',100),B('f','filter','Filter',260,{cutoff:420}),B('e','envelope','Envelope',400),B('v','vca','VCA',560),B('l','lfo','LFO',640),C('m.pitch','o.pitch'),C('m.gate','e.gate'),C('o.saw','f.in'),C('e.out','v.cv'),C('f.out','v.in')]);await p.waitForTimeout(800);
const cables=()=>S(()=>Object.values(t.mirror.patch.cables).map(c=>`${c.from.block}.${c.from.port}>${c.to.block}.${c.to.port}`));
const pull=async(a,b,beside=0)=>{const [s,e]=[await q.jack(a,0),await q.jack(b,0)];s[0]+=beside*await S(()=>t.view.scale);await q.drag(s,e)};
const all=(await cables()).length;await pull('l:sine','o:fm');let c=await cables();ok('a free output plugs into a free input',c.includes('l.sine>o.fm')&&c.length===all+1);
await pull('o:pulse','f:in');c=await cables();ok('two cables in one input',c.includes('o.pulse>f.in')&&c.includes('o.saw>f.in'));
await q.p.keyboard.down('Shift');await pull('e:out','o:pwm');await q.p.keyboard.up('Shift');c=await cables();ok('Shift begins another cable at a jack in use',c.includes('e.out>o.pwm')&&c.includes('e.out>v.cv'));
await pull('o:fm','l:reset');c=await cables();ok('a plug moves to another jack',c.includes('l.sine>l.reset')&&!c.includes('l.sine>o.fm'));
// A cable that hangs over the modules is in front of them.
const id=async(a,b)=>S(([a,b])=>Object.entries(t.mirror.patch.cables).find(([,c])=>`${c.from.block}.${c.from.port}>${c.to.block}.${c.to.port}`===`${a}>${b}`)?.[0],[a,b]);
const over=async(a,b)=>S(id=>{t.survey();const line=t.calm.shape(id),v=t.view;const at=line.slice(8,-8).find(([x,y])=>{const q=t.list().find(q=>x>q.x&&x<q.x+q.w&&y>q.y&&y<q.y+q.h);if(!q)return false;const near=(cx,cy,r)=>Math.hypot(x-q.x-cx,y-q.y-cy)<r;return !q.controls.some(c=>near(c.x,c.y,c.r+12))&&!q.sockets.some(c=>near(c.x,c.y,26))&&![...t.wires().keys()].some(o=>o!==id&&t.calm.shape(o).some(([ox,oy])=>Math.hypot(ox-x,oy-y)<14))});return at&&[(at[0]-v.x)*v.scale,(at[1]-v.y)*v.scale]},await id(a,b));
let on=await over('f.out','v.in');await p.mouse.move(...on);await p.waitForTimeout(200);ok('over a face the cable is what the pointer has',await S(()=>t.hover()?.on)==='cable',await S(()=>t.hover()?.on));
await q.drag(on,await q.jack('o:fm',0));c=await cables();ok('and dragging it starts another from its output',c.includes('f.out>o.fm')&&c.includes('f.out>v.in'),c.join());
await p.mouse.click(...await over("f.out","v.in"));await p.waitForTimeout(200);await p.keyboard.press('Delete');await p.waitForTimeout(300);c=await cables();ok('a click and Delete remove it',!c.includes('f.out>v.in')&&c.includes('f.out>o.fm'),c.join());
await p.keyboard.press('Control+z');await p.waitForTimeout(300);
const drawn=()=>S(()=>{t.survey();return JSON.stringify(t.list().find(q=>q.id==='f').drawn)});const before=await drawn(),k=await q.ctl('f','cutoff');await q.drag(k,[k[0],k[1]-60]);
ok('a knob turns and its curve follows',await S(()=>t.mirror.patch.blocks.f.params.cutoff>600)&&await drawn()!==before);
const top=await S(()=>{const l=t.list().find(q=>q.id==='l'),v=t.view;return [(l.x+50-v.x)*v.scale,(l.y+12-v.y)*v.scale]});await q.drag(top,[top[0]+7,top[1]+4]);
ok('modules stand side by side',await S(()=>{const {x,y}=t.mirror.patch.blocks.l.at;return Math.abs(x-640)<.01&&Math.abs(y)<.01}));
const at=id=>S(id=>{const {x,y}=t.mirror.patch.blocks[id].at;return [x,y]},id);
const carry=async(id,x,y,key)=>{const [a,b]=await S(([id,x,y])=>{const g=t.list().find(q=>q.id===id),v=t.view;return [[(g.x+g.w/2-v.x)*v.scale,(g.y+9-v.y)*v.scale],[(x+g.w/2-v.x)*v.scale,(y+9-v.y)*v.scale]]},[id,x,y]);if(key)await p.keyboard.down(key);await q.drag(a,b);if(key)await p.keyboard.up(key);return at(id)};
const is=(a,x,y)=>a[0]===x&&a[1]===y;let w;
await S(()=>{t.view.scale=1;t.view.x=-200;t.view.y=-120;t.touch('gear','words','cables')});await p.waitForTimeout(500);
w=await carry('l',113,283);ok('a module falls into the row below',is(w,110,260),w);
w=await carry('v',223,248);ok('and the next one beside it, on steps of 1 HP',is(w,220,260),w);
w=await carry('l',120,30);ok('where all is taken it goes to the nearest free place',w[1]===260&&w[0]%10===0,w);
w=await carry('l',437,333,'Control');ok('with Ctrl it stays where it is let go',Math.abs(w[0]-437)<2&&Math.abs(w[1]-333)<2,w);
w=await carry('l',250,300,'Control');ok('but covers nothing',is(w,300,300)||w[0]===300,w);
const screen=()=>S(()=>{t.survey();const q=t.list().find(q=>q.id==='m');return q.words.find(w=>w.y>36&&w.y<72).text});
ok('a keyboard can be chosen',await screen()==='Any keyboard'&&(await S(()=>t.mirror.edit([{edit:'setConfig',id:'m',key:'keyboard',value:'simulated.keystep'}])),await screen()==='KeyStep')&&(await S(()=>t.mirror.edit([{edit:'setConfig',id:'m',key:'keyboard',value:'gone'}])),await screen()==='Unplugged'));
await S(()=>localStorage.setItem('livepatch.rack','false'));w=await carry('l',417,341);ok('the rack can be turned off',Math.abs(w[0]-417)<2&&Math.abs(w[1]-341)<2,w);
await q.end()})()
