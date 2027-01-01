// The camera tilted by hand: how one gets there and back, and that everything is still taken where it is seen.
(async()=>{const h=await require('./lib')();const {p,S,reset,drag,ok,end}=h;
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}}),C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a,port:'out'},to:{block:b,port:'in'}}});
await reset([B('a','app-in','Music',0,0),B('q','eq','Tone',300,-60),B('c','compressor','Squeeze',300,340),B('o','app-out','Stream',640,0),B('u','group','Night Shift',900,-60),C('1','a','q'),C('2','q','o')]);await p.waitForTimeout(1200);
const lean=()=>S(()=>t.view.lean??0),rest=async()=>{await p.waitForTimeout(250);await S(()=>{window.same=0});await p.waitForFunction(()=>{const a=t.view.lean??0;if(window.was===a&&++window.same>3)return true;if(window.was!==a)window.same=0;window.was=a;return false},null,{polling:120,timeout:15000})};
// Where something at a place on a piece is seen in the window.
const seen=(id,x,y)=>S(([id,x,y])=>{t.survey();const q=t.list().find(q=>q.id===id),v=t.view;return [(q.x+x-v.x)*v.scale,(q.y+y-t.up(q,x,y)-v.y)*v.scale]},[id,x,y]);
const knob=(id,c)=>S(([id,c])=>{const k=t.list().find(q=>q.id===id).controls.find(q=>q.id===c);return [k.x,k.y]},[id,c]);
const tiltBy=async(by,button='right')=>{await p.mouse.move(700,500);await p.keyboard.down('Shift');await p.mouse.down({button});await p.mouse.move(700,500-by,{steps:4});await p.mouse.up({button});await p.keyboard.up('Shift');await rest()};
const param=(id,k)=>S(([id,k])=>t.mirror.patch.blocks[id].params?.[k]??null,[id,k]);
const v0=await S(()=>({...t.view}));ok('straight at first',await lean()===0);
await p.keyboard.press('t');await rest();ok('T tilts it',Math.abs(await lean()-.5)<.01,await lean());
const v1=await S(()=>({...t.view}));ok('and nothing else moves',v1.x===v0.x&&v1.y===v0.y&&v1.scale===v0.scale);
for(const way of [1,-1]){
  await tiltBy(way*1000);ok(way>0?'a drag goes to the front':'and to the back',Math.abs(await lean()-way*.85)<.001,await lean());
  ok('no menu after it',!(await p.locator('.lp-pop').count()));
  for(const [id,c] of await S(()=>t.list().filter(q=>['q','c'].includes(q.id)).flatMap(q=>q.controls.filter(c=>c.type==='knob').map(c=>[q.id,c.id])))){await p.mouse.move(...await seen(id,...await knob(id,c)));const u=await S(()=>{const h=t.hover();return h?.on==='control'&&h.piece.id+h.id});if(u!==id+c)ok(`takes ${id} ${c}`,false,u)}
  const [x,y]=await seen('q',...await knob('q','low'));const was=await param('q','low');await drag([x,y],[x,y-60*way]);ok('a knob turns where it is seen',await param('q','low')!==was,await param('q','low'));
  // The side of a case is the case, and not what is hidden by it.
  const edge=await S(w=>{const q=t.list().find(q=>q.id==='c'),v=t.view;return [(q.x+q.w/2-v.x)*v.scale,(q.y+(w>0?q.h+8:-8)-v.y)*v.scale]},way);await p.mouse.move(...edge);ok('its side belongs to it',await S(()=>t.hover()?.piece?.id)==='c',await S(()=>JSON.stringify([t.hover()?.on,t.hover()?.piece?.id])));
  // Dragged, it stays under the pointer, and its cable with it.
  const grab=await seen('c',100,way>0?250:245);const at0=await S(()=>{const q=t.list().find(q=>q.id==='c');return [q.x,q.y]});await p.mouse.move(...grab);await p.mouse.down();await p.mouse.move(grab[0]+30,grab[1]+10);await p.mouse.move(grab[0]+40,grab[1]+20);await p.mouse.up();await p.waitForTimeout(900);
  const d=await S(a=>{const q=t.list().find(q=>q.id==='c');return [q.x-a[0],q.y-a[1],t.view.scale]},at0);ok('a block moves as far as the pointer, on the grid',Math.hypot(d[0]-40/d[2],d[1]-20/d[2])<14,d.join());
  // Jacks and plugs stay where they are, so patching works as before.
  const j=await h.jack('c:out',20);await p.mouse.move(...j);ok('a jack is where it was',await S(()=>t.hover()?.jack)==='c:out',await S(()=>JSON.stringify(t.hover()?.on)));
}
await drag(await h.jack('c:out',20),await h.jack('o:in',20));ok('a cable goes in while it is tilted',await S(()=>Object.values(t.mirror.patch.cables).some(c=>c.from.block==='c'&&c.to.block==='o')));
// No words in front of what hides them: the picture of what stands there is as large as the canvas, and made once.
ok('knows what stands in front',await S(()=>!!t.stage.sight(t.view)));
await p.keyboard.press('t');await rest();ok('T makes it straight',await lean()===0);ok('and nothing stands in front then',await S(()=>t.stage.sight(t.view))===null);
await p.keyboard.press('t');await rest();ok('and back to where it was',Math.abs(await lean()+.85)<.001,await lean());
await tiltBy(255);ok('nearly straight is straight',Math.abs(await lean())<.06===((await lean())===0),await lean());
// What is written on keys stays readable: nothing of the key itself is taller than its lettering.
await S(async()=>{await t.mirror.edit([{edit:'addBlock',id:'k',block:{kind:'keypad',name:'Keys',at:{x:0,y:900}}}]);t.lean(null);t.view={x:-100,y:850,scale:2}});await p.waitForTimeout(600);
const ink=async()=>{const b=(await p.screenshot()).toString('base64');return S(async b=>{const i=new Image;i.src='data:image/png;base64,'+b;await i.decode();const k=new OffscreenCanvas(i.width,i.height).getContext('2d',{willReadFrequently:true});k.drawImage(i,0,0);const q=t.list().find(q=>q.id==='k'),v=t.view;let n=0;for(const c of q.controls){const x=Math.round((q.x+c.x-v.x)*v.scale),y=Math.round((q.y+c.y-t.up(q,c.x,c.y)-v.y)*v.scale);const d=k.getImageData(x-12,y-10,24,20).data;let lo=999,hi=0;for(let j=0;j<d.length;j+=4){const s=d[j]+d[j+1]+d[j+2];lo=Math.min(lo,s);hi=Math.max(hi,s)}if(hi-lo>250)n++}return n},b)};
const flat=await ink();await p.keyboard.press('t');await rest();const leant=await ink();ok('keys keep their lettering',flat>9&&leant===flat,leant+' of '+flat);await p.keyboard.press('t');await rest();
// By the wheel, and never while one goes through a glass.
await S(()=>{t.fit()});const s=await S(()=>t.view.scale);await p.mouse.move(700,820);await p.keyboard.down('Alt');for(let i=0;i<4;i++)await p.mouse.wheel(0,-100);await p.keyboard.up('Alt');await rest();ok('Alt and the wheel',Math.abs(await lean()-.4)<.02,await lean());
ok('without a zoom',await S(()=>t.view.scale)===s);
await S(()=>{window.most=-1;const look=()=>{const q=t.trip();if(q?.then)window.most=Math.max(window.most,Math.abs(t.view.lean??0));requestAnimationFrame(look)};t.go('u');look()});
await p.waitForFunction(()=>!t.trip(),null,{timeout:15000});await rest();const most=await S(()=>window.most);ok('straight through the glass',most===0,most);ok('tilted again inside',Math.abs(await lean()-.4)<.02,await lean());
const f=await S(()=>t.frames());await p.waitForTimeout(800);ok('rests when nothing moves',await S(()=>t.frames())-f<40,await S(()=>t.frames())-f);
await end()})().catch(e=>{console.log(e);process.exit(1)})
