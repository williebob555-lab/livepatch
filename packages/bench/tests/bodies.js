// Every small block as a pedal and as a Eurorack module: the menu changes it, and its values, cables and jacks stay.
const B=(id,kind,x,y,more={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},...more}});
(async()=>{const q=await require('./lib.js')({width:1500,height:900});const {p,S,ok,reset,ctl,jack,drag}=q;const wait=ms=>p.waitForTimeout(ms);
const kinds=process.env.KINDS?.split(',')??['gain','mix','eq','parametric-eq','compressor','noise-gate','delay','reverb','looper','wavefolder','vowel','shifter','comb','tuner','tracker','scope','spectrum','stereo-view','visualizer','sampler','midi-in','keyboard','oscillator','filter','envelope','vca','lfo','sequencer','noise','sample-hold','math','logic','keypad','display','follower','beat','curves','chance','dice','quantizer','xy','poly','midi-cv','cv-midi','midi-out','clock','arp','chord','roll'];
const look=id=>S(id=>{t.survey();const g=t.list().find(q=>q.id===id);const over=t.list().some(o=>o!==g&&g.x<o.x+o.w&&o.x<g.x+g.w&&g.y<o.y+o.h&&o.y<g.y+g.h);
 const box=w=>{const long=w.text.length*w.size*.5;return w.align==='left'?[w.x,w.x+long]:w.align==='right'?[w.x-long,w.x]:[w.x-long/2,w.x+long/2]};
 return {form:g.form,over,jacks:g.sockets.map(s=>s.id).sort(),odd:g.sockets.filter(s=>!s.front&&(s.x%20||s.y%20||s.y>g.h-20)).map(s=>s.id),controls:[...g.actions].flatMap(([id,a])=>a.does==='param'?[id]:[]).sort(),out:g.words.filter(w=>{const [a,b]=box(w);return a<0||b>g.w||w.y>g.h}).map(w=>w.text),sides:g.sockets.every(s=>!!s.front===(g.form==='module'))}},id);
const turn=async id=>{const at=await S(id=>{t.survey();const g=t.list().find(q=>q.id===id),v=t.view;return [(g.x+g.w/2-v.x)*v.scale,(g.y+4-v.y)*v.scale]},id);await p.mouse.click(...at,{button:'right'});const item=p.getByText(/^Change to a (pedal|Eurorack module)$/);const n=await item.count();if(n!==1)return n;await item.click();await wait(500);return 1};
for(const kind of kinds){
 const ports=await S(k=>t.mirror.kind(k).ports,kind),param=await S(k=>t.mirror.kind(k).params.find(q=>q.unit!=='switch'),kind);
 const far=(d,i)=>d==='in'?{from:{block:'src',port:'sine'},to:{block:'x',port:i}}:{from:{block:'x',port:i},to:{block:'end',port:'a'}};
 // A MIDI jack takes no voltage.
 const cables=ports.filter(q=>q.signal!=='midi').map((q,i)=>({edit:'addCable',id:'c'+i,cable:far(q.direction,q.id)}));
 await reset([B('x',kind,0,0,param?{params:{[param.id]:param.min}}:{}),B('src','lfo',-400,0),B('end','math',600,0),...cables]);await wait(350);
 const state=()=>S(()=>{const {look,at,...b}=t.mirror.patch.blocks.x;return JSON.stringify([b,t.mirror.patch.cables])});
 const [a,was]=[await look('x'),await state()];const n=await turn('x');const b=await look('x');
 const good=n===1&&a.form!==b.form&&!b.over&&a.sides&&b.sides&&a.jacks.join()===b.jacks.join()&&a.controls.join()===b.controls.join()&&!b.odd.length&&!a.odd.length&&!a.out.length&&!b.out.length&&await state()===was;
 ok(`${kind} changes from ${a.form} to ${b.form}`,good,good?'':JSON.stringify({n,a,b,same:await state()===was}));
 await S(()=>t.mirror.step(true));await wait(300);ok('  and one undo changes it back',(await look('x')).form===a.form);
}
const param=(b,id)=>S(([b,id])=>t.mirror.patch.blocks[b].params?.[id],[b,id]);
const P=(id,kind,x,y,more={})=>B(id,kind,x,y,{...more,look:{body:'pedal',...more.look}});
await reset([P('s','sequencer',0,0),P('o','oscillator',640,0),P('k','keyboard',0,400),P('a','math',640,400),B('q','eq',1100,0,{look:{body:'module'}})]);await wait(600);
await drag(await jack('s:pitch'),await jack('o:pitch'));ok('a cable from side to side',await S(()=>Object.values(t.mirror.patch.cables).some(c=>c.from.port==='pitch'&&c.to.port==='pitch')));
await p.mouse.click(...await ctl('s','run'));await wait(300);ok('the foot stops the sequencer',await param('s','run')===0);
const grip=(b,id)=>S(([b,id])=>{t.survey();const q=t.list().find(q=>q.id===b),g=q.grips.find(g=>g.id===id),v=t.view;return [(q.x+g.x+g.grip.at[0]*g.w-v.x)*v.scale,(q.y+g.y+(1-g.grip.at[1])*g.h-v.y)*v.scale]},[b,id]);
for(const [b,id,name] of [['s','note2','note2'],['a','offset','offset'],['q','low','low']]){const at=await grip(b,id);await drag(at,[at[0],at[1]-9]);ok(`its screen can be dragged, ${b} ${name}`,await param(b,name)>0,await param(b,name))}
const key=await ctl('k','key 60');await p.mouse.move(key[0],key[1]+20);await p.mouse.down();let plays=false;for(let i=0;i<60&&!plays;i++){plays=await S(()=>t.mirror.reading('k'))===60;await wait(50)}ok('a key on the pedal plays',plays);await p.mouse.up();
// Another outline, and a jack that was put elsewhere.
await S(()=>t.mirror.edit([{edit:'setLook',id:'a',look:{body:'pedal',style:{size:1.3,places:{'jack sum':[0,80],'jack b':[0,125]}}}}]));await wait(400);
const ys=await S(()=>{t.survey();const g=t.list().find(q=>q.id==='a');return Object.fromEntries(g.sockets.map(s=>[s.id.slice(2),[s.y,g.words.find(w=>w.part==='jack '+s.id.slice(2)).y]]))});
ok('names stay beside their jacks',Object.values(ys).every(([a,b])=>a===b),JSON.stringify(ys));ok('and no jack lands on another',Math.abs(ys.a[0]-ys.b[0])>=40,JSON.stringify(ys));
await q.end()})();
