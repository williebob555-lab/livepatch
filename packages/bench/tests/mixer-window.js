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
const seen=()=>W(()=>{const c=document.querySelector('canvas'),[q]=t.list(),v=t.view;return {n:t.list().length,wires:t.wires().size,x:(q.x-v.x)*v.scale,y:(q.y-v.y)*v.scale,w:q.w*v.scale,h:q.h*v.scale,W:c.clientWidth,H:c.clientHeight,scale:v.scale}});
const fits=a=>a.x>=11&&a.y>=11&&a.x+a.w<=a.W-11&&a.y+a.h<=a.H-11&&(Math.abs(a.w-a.W+24)<2||Math.abs(a.h-a.H+24)<2);
let a=await seen();ok('only the mixer, without cables',a.n===1&&a.wires===0,JSON.stringify(a));ok('as large as the window allows',fits(a));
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
const g=await W(()=>{const [q]=t.list(),v=t.view,r=document.querySelector('canvas').getBoundingClientRect();return [r.left+(q.x+60-v.x)*v.scale,r.top+(q.y+q.h-12-v.y)*v.scale]});
await w.mouse.click(...g);for(const k of ['Delete','Control+d','Control+c','Control+v','Control+x','Control+t','a'])await w.keyboard.press(k);
await w.mouse.move(...g);await w.mouse.down();await w.mouse.move(g[0]+120,g[1]-90,{steps:5});await w.mouse.up();await w.waitForTimeout(500);
ok('it can not be removed, copied or moved',(await count())===n0&&(await S(()=>JSON.stringify(t.mirror.patch.blocks.mix.at)))===at0);a=await seen();ok('and stays in its place',fits(a),JSON.stringify(a));
// Zoom.
await w.mouse.move(300,300);for(let i=0;i<4;i++)await w.mouse.wheel(0,-300);await w.waitForTimeout(400);const b=await seen();ok('the wheel comes closer',b.scale>a.scale*1.5,b.scale);
await w.mouse.down({button:'middle'});await w.mouse.move(1190,700,{steps:4});await w.mouse.up({button:'middle'});await w.waitForTimeout(300);const c=await seen();ok('and it does not slide out of the window',c.x<=12.5&&c.y<=12.5&&c.x+c.w>=c.W-12.5,JSON.stringify(c));
await w.keyboard.press('f');await w.waitForTimeout(300);ok('F shows all again',fits(await seen()));
await w.setViewportSize({width:700,height:600});await w.waitForTimeout(500);ok('it follows the size of the window',fits(await seen()),JSON.stringify(await seen()));await w.setViewportSize({width:1200,height:720});
// CV shows, though the cable does not.
await S(()=>t.mirror.edit([{edit:'addCable',id:'cv',cable:{from:{block:'lfo',port:'sine'},to:{block:'mix',param:'strip.s2/pan'},amount:0.5}}]));await w.waitForTimeout(900);
ok('CV shows at its knob',await W(()=>[...t.shown.keys()].some(k=>/ cv /.test(k))));a=await seen();ok('without a cable',a.wires===0&&a.n===1);
// More channels, set here: the window fits again, and on the bench it makes room.
await w.click('text=Channels and mixes');await w.waitForTimeout(200);for(let i=0;i<3;i++){await w.click('[aria-label="Add a channel"]');await w.waitForTimeout(500)}
if(shots)await w.screenshot({path:shots+'/settings.png'});await w.keyboard.press('Escape');await w.waitForTimeout(500);a=await seen();ok('three channels more, and all in view',fits(a)&&await W(()=>t.mirror.patch.blocks.mix.strips.length)===9,JSON.stringify(a));
ok('it lies on no neighbour on the bench',await S(()=>{t.survey();const l=t.list().filter(q=>['mix','near','app'].includes(q.id));return l.length===3&&l.every(q=>l.every(r=>q===r||q.x+q.w<=r.x||r.x+r.w<=q.x||q.y+q.h<=r.y||r.y+r.h<=q.y))}));
// Right click.
const k=await spot('strip.s1/gain');await w.mouse.click(...k,{button:'right'});await w.waitForTimeout(300);const menu=await w.locator('.lp-pop button').allTextContents();ok('the menu is about the mixer only',menu.some(q=>/type a value/.test(q))&&menu.includes('Channels and mixes…')&&!menu.some(q=>/Remove Desk|Copy|Duplicate|Customize|wireless|Move to/.test(q)),menu.join('|'));await w.keyboard.press('Escape');
const open=await S(()=>{const q=t.list().find(q=>q.id==='mix'),v=t.view,r=document.querySelector('canvas').getBoundingClientRect();return [r.left+(q.x+60-v.x)*v.scale,r.top+(q.y+q.h-12-v.y)*v.scale]});await p.mouse.click(...open,{button:'right'});await p.waitForTimeout(300);ok('the menu on the bench opens it',(await p.locator('.lp-pop button').allTextContents()).includes('Open in its own window'));await p.keyboard.press('Escape');
// Fullscreen.
await w.bringToFront();await w.click('[aria-label^="Fullscreen"]');await w.waitForTimeout(700);ok('fullscreen hides the bar',await W(()=>document.querySelector('.pn-bar').getBoundingClientRect().bottom<=0&&document.querySelector('canvas').clientHeight===innerHeight),await W(()=>[!!document.fullscreenElement,innerHeight,document.querySelector('canvas').clientHeight,document.querySelector('.pn-bar').getBoundingClientRect().bottom,document.activeElement.matches(':focus-visible')].join()));
if(shots)await w.screenshot({path:shots+'/full.png'});
await w.mouse.move(400,200);await w.mouse.move(400,1,{steps:3});await w.waitForTimeout(400);ok('it comes at the upper edge',await W(()=>document.querySelector('.pn-bar').getBoundingClientRect().top===0));await w.mouse.move(400,300,{steps:3});await w.waitForTimeout(400);ok('and goes again',await W(()=>document.querySelector('.pn-bar').getBoundingClientRect().bottom<=0));
await w.click('canvas',{position:{x:3,y:3}});await w.keyboard.press('Escape');await w.waitForTimeout(700);ok('Escape leaves it',await W(()=>!document.fullscreenElement&&!document.querySelector('[data-full]')));
// A second mixer, in another workspace.
await S(b=>t.mirror.edit([{edit:'addBlock',id:'space',block:{kind:'group',name:'Other',at:{x:1,y:0},look:{workspace:'workspace'}}},{edit:'addBlock',id:'two',block:{...b,within:'space'}}]),mixer('Second',0,2));await w.waitForTimeout(700);
ok('with two there are names to choose from',(await w.locator('.pn-mixers button').allTextContents()).join()==='Desk,Second');
await w.click('.pn-mixers button:has-text("Second")');await w.waitForTimeout(700);a=await seen();ok('the other one fills the window',fits(a)&&await W(()=>t.list()[0].id)==='two',JSON.stringify(a));ok('and the workspace stays where it was',await S(()=>t.floor().id)===null);
await S(()=>t.mirror.edit([{edit:'removeBlock',id:'space'}]));await w.waitForTimeout(700);ok('when it is gone the first one comes back',await W(()=>t.list()[0]?.id)==='mix'&&fits(await seen()));
await p.goto(new URL('/none',p.url()).href);await W(()=>t.mirror.edit([{edit:'setParam',id:'mix',param:'strip.s3/mute',value:1}]));ok('it goes on without the workspace',await W(()=>t.mirror.up&&t.mirror.patch.blocks.mix.params['strip.s3/mute']===1));
await W(()=>t.mirror.edit([{edit:'removeBlock',id:'mix'}]));await w.waitForTimeout(500);ok('without any mixer it says so',await w.locator('.pn-none').isVisible());
await t.end()})().catch(e=>{console.log('ERR',e.message);process.exit(1)});
