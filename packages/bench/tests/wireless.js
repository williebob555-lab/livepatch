// Wireless modules: plugging, what they do in each kind of jack, their channel, and what goes along with them.
(async()=>{const {p,S,reset,jack,drag,ok,end}=await require('./lib.js')();
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const C=(id,a,b,out='out',to='in')=>({edit:'addCable',id,cable:{from:{block:a,port:out},to:{block:b,port:to}}});
const air=()=>S(()=>Object.fromEntries(Object.entries(t.mirror.patch.cables).filter(([,c])=>c.wireless).map(([id,c])=>[id,{ch:c.wireless,from:c.from.port&&c.from.block+':'+c.from.port,to:c.to.port&&c.to.block+':'+c.to.port}])));
const at=(j)=>S(j=>{t.survey();const id=t.sockets.get(j).pack,q=t.list().find(q=>q.id===id),v=t.view;return q?[(q.x+q.w/2-v.x)*v.scale,(q.y+q.h/2-v.y)*v.scale]:null},j);
const pack=id=>S(id=>{t.survey();const q=t.list().find(q=>q.id===id),v=t.view;return [(q.x+q.w/2-v.x)*v.scale,(q.y+q.h/2-v.y)*v.scale]},id);
const until=async f=>{for(let i=0;i<40&&!await f();i++)await p.waitForTimeout(150)};
const plug=async j=>{await p.mouse.click(...await jack(j,4),{button:'right'});await p.click('text=Plug in a wireless module');await until(async()=>Object.values(await air()).some(q=>q.from===j||q.to===j));await p.waitForTimeout(100)};
const key=async k=>{await p.keyboard.press(k);await p.waitForTimeout(300)};
const strips={strips:[{id:'a',name:''},{id:'b',name:''}],mixes:[{id:'main',name:'Main',channels:2}],params:{'mix.main/solo':1}};
await reset([B('g','app-in','Guitar',0,0,{config:{channels:2}}),B('e','eq','Offshoot',600,300),B('m','mixer','Mixer',1100,0,strips),B('o','hardware-out','Main Out',1800,100,{config:{channels:[1,2]}}),C('1','g','m','out','strip.a/in'),C('2','m','o','mix.main/out')]);await p.waitForTimeout(400);
// Right-click: from an output that has a cable already, into the effect, and back to the mixer.
await plug('g:out');await plug('e:in');await plug('e:out');await plug('m:strip.b/in');
let a=Object.values(await air());const by=j=>a.find(q=>q.from===j||q.to===j);
ok('an output sends and an input gets',by('g:out')?.from&&by('e:in')?.to&&by('e:out')?.from&&by('m:strip.b/in')?.to,JSON.stringify(a));
ok('partners find each other',by('g:out').ch===by('e:in').ch&&by('e:out').ch===by('m:strip.b/in').ch&&by('g:out').ch!==by('e:out').ch,JSON.stringify(a));
ok('the cable stays, behind the module',await S(()=>{const c=t.mirror.patch.cables['1'];t.survey();const s=t.sockets.get('g:out');return !!c&&t.end('1','from').x===s.piece.x+s.socket.x+110}));
ok('the strip is named after who sends',await S(()=>t.list().find(q=>q.id==='m').words.some(w=>w.text==='Offshoot')));
let peak=[0,0];for(let i=0;i<60&&!(peak[0]>0&&peak[1]>0);i++){await p.waitForTimeout(150);peak=await S(b=>{const id=j=>t.sockets.get(j).pack;return [Math.max(0,...t.mirror.peaks(id('e:in'))),Math.max(0,...t.mirror.peaks(id('m:strip.b/in')))].map((v,i)=>Math.max(v,b[i]))},peak)}
ok('sound arrives',peak[0]>0&&peak[1]>0,peak.join());
if(process.env.SHOT){await S(()=>{t.fit()});await p.mouse.move(700,820);await p.waitForTimeout(900);await p.screenshot({path:process.env.SHOT})}
// The channel, in the panel.
await p.mouse.click(...await at('e:in'));await p.waitForTimeout(200);
if(process.env.SHOT)await p.screenshot({path:process.env.SHOT.replace('.png','-panel.png')});
await p.click('.lp-air button:text-is("7")');await p.waitForTimeout(300);const e=await S(()=>t.sockets.get('e:in').pack);
ok('another channel',(await air())[e].ch===7&&await p.locator('.lp-air button[aria-pressed=true]').textContent()==='7');
await p.click('.lp-mates button:has-text("Guitar")');await p.waitForTimeout(300);ok('sync with another one',(await air())[e].ch===by('g:out').ch);
await key('Escape');await key('Control+z');await until(async()=>(await air())[e].ch===7);ok('undo',(await air())[e].ch===7);await key('Control+Shift+z');
// Dragged from an input to an output it turns around.
const g=await S(()=>t.sockets.get('g:out').pack);await S(()=>t.mirror.edit([{edit:'removeCable',id:t.sockets.get('e:out').pack}]));await p.waitForTimeout(300);
await drag(await at('e:in'),await jack('e:out',44));ok('turns around',(await air())[e]?.from==='e:out',JSON.stringify(await air()));
await drag(await at('e:out'),await jack('g:out',44));ok('one module for each jack',(await air())[e]?.from===undefined&&(await air())[g].from==='g:out',JSON.stringify(await air()));
ok('and lies clear of the one there',await S(e=>{t.survey();const q=t.list().find(q=>q.id===e);return !t.list().some(o=>o!==q&&o.x<q.x+q.w&&q.x<o.x+o.w&&o.y<q.y+q.h&&q.y<o.y+o.h)},e));
const free=await pack(e);await drag(free,[free[0]-20,free[1]+160]);ok('lies where it is let go',await S(e=>'loose' in t.mirror.patch.cables[e].from&&t.mirror.patch.cables[e].from.loose.x!==0,e));
await drag(await pack(e),await jack('e:in',44));ok('and goes into a jack again',(await air())[e]?.to==='e:in');
// With its block.
const before=await at('g:out');const block=await S(()=>{const q=t.list().find(q=>q.id==='g'),v=t.view;return [(q.x+90-v.x)*v.scale,(q.y+145-v.y)*v.scale]});
await drag(block,[block[0],block[1]+150]);const after=await at('g:out');ok('moves with its block',Math.abs(after[1]-before[1]-150)<30&&after[0]===before[0],[before,after].join());
await p.mouse.click(block[0],block[1]+150);await p.waitForTimeout(100);await p.keyboard.press('Control+c');await p.mouse.move(300,650);await p.waitForTimeout(100);await key('Control+v');await until(()=>S(()=>Object.keys(t.mirror.patch.blocks).length===5));ok('is copied with its block',Object.values(await air()).filter(q=>q.from&&q.from!=='g:out'&&q.ch===by('g:out').ch).length===1,JSON.stringify(await air()));await key('Control+z');
await S(()=>t.mirror.edit([{edit:'removeBlock',id:'g'}]));ok('goes with its block',!(await air())[g]);await key('Control+z');await until(async()=>(await air())[g]);ok('and comes back',!!(await air())[g]);
await p.mouse.click(...await at('g:out'));await p.click('text=Remove module');await p.waitForTimeout(300);ok('removed',!(await air())[g]&&await S(()=>!!t.mirror.patch.cables['1']));
// From the list, and into a jack of a custom block that nothing used.
await S(()=>t.mirror.edit([{edit:'addBlock',id:'u',block:{kind:'group',name:'Box',at:{x:0,y:900}}}]));await S(()=>t.fit());await p.waitForTimeout(300);
await p.click('text=+ Add block');const w=await p.locator('.lp-add button:has-text("Wireless")').boundingBox();await drag([w.x+60,w.y+10],await jack('u:~in',44));
ok('dropped on a jack from the list, with a new portal',Object.values(await air()).some(q=>q.to?.startsWith('u:')),JSON.stringify(await air()));
await S(()=>window.bench.enter('u'));await p.waitForTimeout(300);ok('not shown on another level',await S(()=>{t.survey();return !t.list().some(q=>q.kind==='wireless')}));
// The network jack of a mixer takes only its own cable.
await S(()=>window.bench.enter(null)).catch(()=>{});await reset([B('g','app-in','Wide',0,0,{config:{channels:4}}),B('m','mixer','Mixer',900,0,strips)]);await p.waitForTimeout(400);
const nets=await S(()=>{t.survey();return [...t.sockets].filter(([,q])=>q.socket.net).map(([id])=>id)});
for(const j of nets){await p.mouse.click(...await jack(j,4),{button:'right'});await p.waitForTimeout(150);ok('no module offered at '+j,await p.locator('text=Plug in a wireless module').count()===0);await p.keyboard.press('Escape')}
ok('there was a network jack',nets.length>0,nets.join());
await end()})().catch(e=>{console.log(e);process.exit(1)});
