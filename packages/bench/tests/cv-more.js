// CV into switches, two on one knob, wireless modules on knobs, and controls out of sight.
(async()=>{const {p,S,reset,jack,ctl,drag,ok,end}=await require('./lib.js')({width:1200,height:720},+process.env.DSF||1);
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const C=(id,a,out,b,to)=>({edit:'addCable',id,cable:{from:{block:a,port:out},to:{block:b,port:to}}});
await reset([B('l','lfo','LFO',-160,0),B('e','envelope','Envelope',-320,0),B('o','oscillator','Oscillator',0,0),B('c','compressor','Compressor',340,0),B('q','eq','EQ',340,320),
B('m','mixer','Mixer',600,0,{strips:[{id:'a',name:'One'},{id:'b',name:'Two'}],mixes:[{id:'main',name:'Main',channels:2},{id:'x',name:'Aux',channels:2}],params:{'mix.main/solo':1}}),C('1','o','saw','m','strip.a/in')]);
await S(()=>t.fit());await p.waitForTimeout(700);
const cables=()=>S(()=>Object.entries(t.mirror.patch.cables).map(([id,c])=>({id,...c})));
const into=async(b,q)=>(await cables()).filter(c=>c.to.block===b&&c.to.param===q);
// With Shift another cable begins at a jack that has one.
const plug=async(j,b,c)=>{const a=await jack(j,0),z=await ctl(b,c);await p.keyboard.down('Shift');await drag(a,z);await p.keyboard.up('Shift');if(!await p.locator('.lp-sway').count())await p.keyboard.press('c')};
const shut=()=>p.keyboard.press('Escape');
const until=async f=>{for(let i=0;i<40;i++){if(await f())return true;await p.waitForTimeout(100)}return false};
const spread=(b,q)=>S(async([b,q])=>{let lo=9,hi=-9;for(let i=0;i<25;i++){const v=t.mirror.moved(b,q);if(v===v){lo=Math.min(lo,v);hi=Math.max(hi,v)}await new Promise(r=>setTimeout(r,60))}return hi-lo},[b,q]);
await plug('l:sine','q','mid');await shut();let a;
// switches
await plug('l:square','m','strip.b/mute');a=await into('m','strip.b/mute');ok('a button',a[0]?.amount===.5&&await p.locator('.lp-sway button:has-text("Turns it on")').getAttribute('aria-pressed')==='true');
await shut();await plug('l:square','c','on');a=await into('c','on');ok('one that is on is turned off',a[0]?.amount===-.5);await shut();
ok('and it goes on and off',await spread('c','on')>.9,await spread('c','on'));
// two on one knob, by the menu
await p.mouse.click(...await ctl('q','mid'),{button:'right'});await p.click('text=What moves it…');await p.click('summary');await p.click('.lp-ties button:has-text("Envelope")');await p.waitForTimeout(400);
ok('two on one knob',(await into('q','mid')).length===2&&await p.locator('.lp-sway').count()===2);await shut();
if(process.env.SHOT){await p.mouse.move(20,705);await p.waitForTimeout(1200);await p.screenshot({path:process.env.SHOT})}
// out of sight: a level in a mix that the faders don't show
await S(()=>t.mirror.edit([{edit:'addCable',id:'h',cable:{from:{block:'e',port:'out'},to:{block:'m',param:'strip.b/mix.x/level'},amount:.5}}]));await p.waitForTimeout(400);
ok('a hidden level has its cable at the strip',await S(()=>{t.survey();const q=t.sockets.get('m:=strip.b/mix.x/level');return !!q?.cv.hidden&&q.cv.control?.id.startsWith('strip.b/')}));
ok('all of it stands before the lower edge, and no two names touch',await S(()=>{t.survey();const all=[...t.sockets.values()].filter(q=>q.cv);return all.length>3&&all.every(q=>(q.piece.of||q.socket.y>q.piece.h)&&all.every(o=>o===q||o.piece!==q.piece||Math.hypot(o.socket.x-q.socket.x,o.socket.y-q.socket.y)>38))}));
// a wireless module on a knob
await p.mouse.click(...await ctl('c','ratio'),{button:'right'});await p.click('text=Plug in a wireless module');await until(async()=>(await into('c','ratio')).length);
await p.waitForTimeout(500);await shut();await p.mouse.click(...await jack('l:random',0),{button:'right'});await p.click('text=Plug in a wireless module');await p.waitForTimeout(900);await shut();
const air=(await cables()).filter(c=>c.wireless);ok('a wireless module on a knob, and one on the LFO',air.length===2&&air[0].wireless===air[1].wireless&&air.some(c=>c.to.param==='ratio'&&c.amount===.5),JSON.stringify(air));
ok('it stands there as a cap',await S(()=>{t.survey();const id=t.sockets.get('c:=ratio')?.pack;return t.list().find(q=>q.id===id)?.form})==='cap');
ok('and moves it',await until(async()=>await spread('c','ratio')>.02));
if(process.env.SHOT){await p.mouse.move(20,705);await p.waitForTimeout(1200);await p.screenshot({path:process.env.SHOT.replace('.png','-air.png')})}
// gone with its block
await S(()=>t.mirror.edit([{edit:'removeBlock',id:'q'}]));await p.waitForTimeout(400);ok('without the block no cable is in it',!(await cables()).some(c=>c.to.block==='q'));
// inside a custom block, tied to a control of it and not
await reset([B('u','group','Unit',0,0),B('l','lfo','LFO',-300,0),B('c','compressor','Comp',0,0,{within:'u'})]);await S(()=>t.mirror.edit([{edit:'addCable',id:'z',cable:{from:{block:'l',port:'sine'},to:{block:'c',param:'threshold'},amount:.5}}]));await p.waitForTimeout(500);
ok('into a custom block',(await into('c','threshold')).length===1&&await S(()=>{t.survey();return t.sockets.get('c:=threshold')?.cv.hidden&&t.sockets.get('c:=threshold').cv.piece.id})==='u');
await end()})().catch(e=>{console.log(e);process.exit(1)});
