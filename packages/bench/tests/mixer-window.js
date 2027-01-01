// The window with one mixer alone, beside the workspace. It needs the page built with PANELS=1. SHOTS=<folder> keeps pictures.
(async()=>{const t=await require('./lib.js')({width:1400,height:860});const {p,S,ok,reset}=t;const shots=process.env.SHOTS;
const strips=n=>Array.from({length:n},(_,i)=>({id:'s'+i,name:['Music','Discord','Guitar','Synth','Game','Mic'][i]??''}));
const mixer=(name,x,n=6,more={})=>({kind:'mixer',name,at:{x,y:0},strips:strips(n),mixes:[{id:'a',name:'Main',channels:2},{id:'b',name:'Phones',channels:2}],...more});
await reset([{edit:'addBlock',id:'mix',block:mixer('Desk',0)},{edit:'addBlock',id:'app',block:{kind:'app-in',name:'Music',at:{x:-400,y:0},config:{channels:2}}},{edit:'addBlock',id:'lfo',block:{kind:'lfo',name:'LFO',at:{x:-400,y:500}}},
{edit:'addBlock',id:'near',block:{kind:'eq',name:'EQ',at:{x:900,y:0}}},
{edit:'addCable',id:'c1',cable:{from:{block:'app',port:'out'},to:{block:'mix',port:'strip.s0/in'}}}]);
ok('the bar has a button for it',await p.locator('.pn-apart').isVisible());
const [w]=await Promise.all([p.context().waitForEvent('page'),p.click('.pn-apart')]);
w.on('pageerror',e=>console.log('ERR',e.message,e.stack?.slice(0,400)));
await w.setViewportSize({width:1200,height:720});await w.waitForFunction(()=>window.t?.mirror.up&&t.list().length,null,{timeout:15000});await w.waitForTimeout(1200);
const W=(f,a)=>w.evaluate(f,a);
const seen=()=>W(()=>{const c=document.querySelector('canvas'),[q]=t.list(),v=t.view;return {n:t.list().length,wires:t.wires().size,x:(q.x+20-v.x)*v.scale,y:(q.y-v.y)*v.scale,w:(q.w-40)*v.scale,h:(q.h-34)*v.scale,bare:q.bare,words:q.words.length,W:c.clientWidth,H:c.clientHeight,iW:innerWidth,iH:innerHeight,scale:v.scale}});
// The face without its cheeks and the rest for the hands goes from edge to edge of the window.
const fits=a=>Math.abs(a.x)<1.5&&a.y<=0.5&&a.y>-6&&Math.abs(a.x+a.w-a.W)<1.5&&a.y+a.h>=a.H-0.5&&a.y+a.h<a.H+6&&a.H===a.iH&&a.W===a.iW;
const choose=async text=>{await w.mouse.click(...await spot('window Menu'));await w.click(`.lp-pop button:text-is("${text}")`)};
let a=await seen();ok('only the mixer, without cables',a.n===1&&a.wires===0,JSON.stringify(a));ok('its face fills the window to every edge',fits(a),JSON.stringify(a));
ok('it is called after the mixer',/Desk/.test(await w.title()),await w.title());
if(shots)await w.screenshot({path:shots+'/window.png'});
const spot=(id)=>W(id=>{t.survey();const [q]=t.list(),c=q.controls.find(c=>c.id===id),v=t.view,r=document.querySelector('canvas').getBoundingClientRect();return [r.left+(q.x+c.x-v.x)*v.scale,r.top+(q.y+c.y+(c.type==='fader'?(0.5-c.value)*c.length:0)-v.y)*v.scale]},id);
const param=(page,k)=>page.evaluate(k=>t.mirror.patch.blocks.mix.params?.[k],k);
const fader='strip.s1/mix.a/level';const f=await spot(fader);await w.mouse.move(...f);await w.mouse.down();await w.mouse.move(f[0],f[1]+60,{steps:5});await w.mouse.up();await w.waitForTimeout(500);
ok('a fader moves the same one in the workspace',(await param(p,fader))<-3&&Math.abs((await param(p,fader))-(await param(w,fader)))<0.01,await param(p,fader));
await S(()=>t.mirror.edit([{edit:'setParam',id:'mix',param:'strip.s0/mute',value:1}]));await w.waitForTimeout(400);ok('and the other way round',(await param(w,'strip.s0/mute'))===1);
await w.keyboard.press('Control+z');await w.waitForTimeout(600);ok('undo takes back what was done here',(await param(p,fader)??0)===0&&(await param(p,'strip.s0/mute'))===1);
// Nothing of the bench can be changed from here.
const count=()=>S(()=>Object.keys(t.mirror.patch.blocks).length+Object.keys(t.mirror.patch.cables).length);const n0=await count(),at0=await S(()=>JSON.stringify(t.mirror.patch.blocks.mix.at));
const g=await W(()=>{const [q]=t.list(),v=t.view,r=document.querySelector('canvas').getBoundingClientRect();return [r.left+(q.x+q.w-50-v.x)*v.scale,r.top+(q.y+420-v.y)*v.scale]});
await w.mouse.click(...g);for(const k of ['Delete','Control+d','Control+c','Control+v','Control+x','Control+t','a'])await w.keyboard.press(k);
await w.mouse.move(...g);await w.mouse.down();await w.mouse.move(g[0]+120,g[1]-90,{steps:5});await w.mouse.up();await w.waitForTimeout(500);
ok('it can not be removed, copied or moved',(await count())===n0&&(await S(()=>JSON.stringify(t.mirror.patch.blocks.mix.at)))===at0);a=await seen();ok('and stays in its place',fits(a),JSON.stringify(a));
// Zoom.
await w.mouse.move(300,300);for(let i=0;i<4;i++)await w.mouse.wheel(0,-300);await w.waitForTimeout(400);const b=await seen();ok('the wheel comes closer',b.scale>a.scale*1.5,b.scale);
await w.mouse.down({button:'middle'});await w.mouse.move(1190,700,{steps:4});await w.mouse.up({button:'middle'});await w.waitForTimeout(300);const c=await seen();ok('and it does not slide out of the window',c.x<=1&&c.y<=1&&c.x+c.w>=c.W-1,JSON.stringify(c));
await w.keyboard.press('f');await w.waitForTimeout(300);ok('F shows all again',fits(await seen()));
await w.setViewportSize({width:700,height:600});await w.waitForTimeout(500);ok('it follows the size of the window',fits(await seen()),JSON.stringify(await seen()));await w.setViewportSize({width:1200,height:720});
// CV shows, though the cable does not.
await S(()=>t.mirror.edit([{edit:'addCable',id:'cv',cable:{from:{block:'lfo',port:'sine'},to:{block:'mix',param:'strip.s2/pan'},amount:0.5}}]));await w.waitForTimeout(900);
ok('CV shows at its knob',await W(()=>[...t.shown.keys()].some(k=>/ cv /.test(k))));a=await seen();ok('without a cable or a tray',a.wires===0&&a.n===1);
await w.mouse.click(...await spot('strip.s2/pan'));await w.waitForTimeout(300);ok('a click on that knob opens what the CV does',await w.locator('.lp-pop').count()===1);await w.keyboard.press('Escape');
// More channels, set here: the window fits again, and on the bench it makes room.
await choose('Channels and mixes…');await w.waitForTimeout(200);for(let i=0;i<3;i++){await w.click('[aria-label="Add a channel"]');await w.waitForTimeout(500)}
if(shots)await w.screenshot({path:shots+'/settings.png'});await w.keyboard.press('Escape');await w.waitForTimeout(500);a=await seen();ok('three channels more, and all in view',fits(a)&&await W(()=>t.mirror.patch.blocks.mix.strips.length)===9,JSON.stringify(a));
ok('it lies on no neighbour on the bench',await S(()=>{t.survey();const l=t.list().filter(q=>['mix','near','app'].includes(q.id));return l.length===3&&l.every(q=>l.every(r=>q===r||q.x+q.w<=r.x||r.x+r.w<=q.x||q.y+q.h<=r.y||r.y+r.h<=q.y))}));
// Right click.
const k=await spot('strip.s1/gain');await w.mouse.click(...k,{button:'right'});await w.waitForTimeout(300);const menu=await w.locator('.lp-pop button').allTextContents();ok('the menu is about the mixer only',menu.some(q=>/type a value/.test(q))&&menu.includes('Channels and mixes…')&&!menu.some(q=>/Remove Desk|Copy|Duplicate|Customize|wireless|Move to/.test(q)),menu.join('|'));await w.keyboard.press('Escape');
const open=await S(()=>{const q=t.list().find(q=>q.id==='mix'),v=t.view,r=document.querySelector('canvas').getBoundingClientRect();return [r.left+(q.x+60-v.x)*v.scale,r.top+(q.y+q.h-12-v.y)*v.scale]});await p.mouse.click(...open,{button:'right'});await p.waitForTimeout(300);ok('the menu on the bench opens it',(await p.locator('.lp-pop button').allTextContents()).includes('Open in its own window'));await p.keyboard.press('Escape');
// Shapes of small screens.
for(const [width,height] of [[800,480],[1280,400],[480,800]]){await w.setViewportSize({width,height});await w.waitForTimeout(900);a=await seen();ok(`${width} x ${height} is full of it`,fits(a),JSON.stringify(a));if(shots)await w.screenshot({path:`${shots}/${width}.png`})}
await w.setViewportSize({width:1024,height:600});await w.waitForTimeout(900);
// Fullscreen.
await w.bringToFront();await choose('Fullscreen');await w.waitForTimeout(900);ok('fullscreen',await W(()=>!!document.fullscreenElement)&&fits(await seen()),JSON.stringify(await seen()));
await w.keyboard.press('Escape');await w.waitForTimeout(700);ok('Escape leaves it',await W(()=>!document.fullscreenElement));
// By fingers alone.
await W(()=>t.mirror.edit([{edit:'setParam',id:'mix',param:'strip.s1/mix.a/level',value:0},{edit:'setParam',id:'mix',param:'strip.s2/mix.a/level',value:0}]));await w.waitForTimeout(900);
const cdp=await w.context().newCDPSession(w);const touch=(type,...at)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:at.map(([x,y,id])=>({x,y,id}))});
const level=i=>param(w,`strip.s${i}/mix.a/level`);const one=await spot('strip.s1/mix.a/level'),two=await spot('strip.s2/mix.a/level');
const settle=()=>w.waitForTimeout(500);
await touch('touchStart',[...one,1]);await touch('touchStart',[...one,1],[...two,2]);for(let i=1;i<=6;i++)await touch('touchMove',[one[0],one[1]+i*12,1],[two[0],two[1]-i*5,2]);
await settle();const both=[await level(1),await level(2)];ok('two fingers move two faders at once',both[0]<-3&&both[1]>1,both.join());
await touch('touchMove',[two[0],two[1]-30,2]);await touch('touchMove',[two[0],two[1]-10,2]);await touch('touchEnd');await settle();ok('the second goes on when the first is gone',(await level(2))<both[1]-0.5&&Math.abs((await level(1))-both[0])<0.01,await level(2));
for(let i=0;i<4&&((await level(1))||(await level(2)));i++){const u=await spot('window Undo');await touch('touchStart',[...u,1]);await touch('touchEnd');await settle()}ok('the Undo key takes both back',!(await level(1))&&!(await level(2)),[await level(1),await level(2)].join());
const near=await spot('strip.s1/mute');await touch('touchStart',[near[0]-4,near[1]-17,1]);await touch('touchEnd');await settle();ok('a finger beside a key still presses it',(await param(w,'strip.s1/mute'))===1);
const solo=await spot('strip.s2/solo'),mute=await spot('strip.s3/solo');await touch('touchStart',[...solo,1]);await touch('touchStart',[...solo,1],[...mute,2]);await touch('touchEnd');await settle();ok('two keys at once',(await param(w,'strip.s2/solo'))===1&&(await param(w,'strip.s3/solo'))===1);
await touch('touchStart',[...one,1]);await w.waitForTimeout(900);ok('a finger that rests on a fader opens nothing',!await w.locator('.lp-pop').count());await touch('touchEnd');
const gain=await spot('strip.s1/gain');await touch('touchStart',[...gain,1]);await w.waitForTimeout(900);ok('on a knob it opens the menu',(await w.locator('.lp-pop button').allTextContents()).some(q=>/type a value/.test(q)));await touch('touchEnd');await w.waitForTimeout(200);ok('which stays when it is lifted',await w.locator('.lp-pop').count()===1);
ok('its lines are large enough for a finger',await W(()=>[...document.querySelectorAll('.lp-pop button')].every(q=>q.offsetHeight>=42)));if(shots)await w.screenshot({path:shots+'/menu.png'});await w.keyboard.press('Escape');
const s0=(await seen()).scale,[mx,my]=await spot('window Undo');const empty=my+70;await touch('touchStart',[mx,empty,1]);await touch('touchStart',[mx,empty,1],[mx-10,empty+40,2]);for(let i=1;i<=5;i++)await touch('touchMove',[mx,empty-i*12,1],[mx-10,empty+40+i*12,2]);await touch('touchEnd');await settle();a=await seen();ok('two fingers on no control bring it closer',a.scale>s0*1.5,a.scale/s0);
await w.keyboard.press('f');await settle();ok('and F fits it again',fits(await seen()));
// A second mixer, in another workspace.
await S(b=>t.mirror.edit([{edit:'addBlock',id:'space',block:{kind:'group',name:'Other',at:{x:1,y:0},look:{workspace:'workspace'}}},{edit:'addBlock',id:'two',block:{...b,within:'space'}}]),mixer('Second',0,2));await w.waitForTimeout(700);
await choose('Show Second');await w.waitForTimeout(900);a=await seen();ok('the other one fills the window',fits(a)&&await W(()=>t.list()[0].id)==='two',JSON.stringify(a));ok('and the workspace stays where it was',await S(()=>t.floor().id)===null);
await S(()=>t.mirror.edit([{edit:'removeBlock',id:'space'}]));await w.waitForTimeout(700);ok('when it is gone the first one comes back',await W(()=>t.list()[0]?.id)==='mix'&&fits(await seen()));
await p.goto(new URL('/none',p.url()).href);await W(()=>t.mirror.edit([{edit:'setParam',id:'mix',param:'strip.s3/mute',value:1}]));ok('it goes on without the workspace',await W(()=>t.mirror.up&&t.mirror.patch.blocks.mix.params['strip.s3/mute']===1));
await W(()=>t.mirror.edit([{edit:'removeBlock',id:'mix'}]));await w.waitForTimeout(500);ok('without any mixer it says so',await w.locator('.pn-none').isVisible());
await t.end()})().catch(e=>{console.log('ERR',e.message);process.exit(1)});
