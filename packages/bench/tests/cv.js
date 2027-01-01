// CV into knobs, faders and switches: plugging, how far it moves, its limits, and moving its plug. More in cv-more.js.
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
// plug
await plug('l:sine','q','mid');let a=await into('q','mid');
ok('a cable on a knob moves it',a.length===1&&a[0].amount===.5&&a[0].from.port==='sine',JSON.stringify(a));
ok('and says how far',await p.locator('.lp-sway').count()===1&&(await p.textContent('.lp-sway output'))==='50 %');
ok('the core moves it',await spread('q','mid')>.3,await spread('q','mid'));
// panel
await p.locator('.lp-sway input[type=range]').evaluate(e=>{e.value='-20';e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))});await p.waitForTimeout(400);
a=await into('q','mid');ok('the slider sets the amount',a[0]?.amount===-.2,a[0]?.amount);
await p.fill('.lp-sway label:nth-child(2) input','3');await p.keyboard.press('Enter');await p.waitForTimeout(400);
a=await into('q','mid');ok('a limit',a[0]?.highest===3&&a[0]?.lowest===undefined,JSON.stringify(a[0]));
await p.click('.lp-sway button[aria-label^=Unplug]');await p.waitForTimeout(400);ok('unplugged',(await into('q','mid')).length===0);
await shut();await p.keyboard.press('Control+z');await p.waitForTimeout(400);a=await into('q','mid');ok('undo plugs it in again with all of it',a[0]?.amount===-.2&&a[0]?.highest===3,JSON.stringify(a[0]));
// the knob still turns, and Ctrl sets the amount
const val=(b,q)=>S(([b,q])=>t.mirror.patch.blocks[b].params?.[q]??null,[b,q]);
let k=await ctl('q','mid');await drag(k,[k[0],k[1]-40]);const turned=await val('q','mid');ok('the knob still turns',turned>0,turned);
k=await ctl('q','mid');await p.keyboard.down('Control');await drag(k,[k[0],k[1]-60]);await p.keyboard.up('Control');
a=await into('q','mid');ok('Ctrl and dragging sets the amount alone',a[0]?.amount>-.2&&await val('q','mid')===turned,a[0]?.amount);
const far=a[0].amount*160;await p.keyboard.down('Control');await drag(k,[k[0],k[1]+far+2]);await p.keyboard.up('Control');ok('it catches at 0',(await into('q','mid'))[0]?.amount===0,(await into('q','mid'))[0]?.amount);
// move the plug to a fader, then off it
const plugAt=j=>S(j=>{t.survey();const q=t.sockets.get(j),v=t.view;return [(q.piece.x+q.socket.x-v.x)*v.scale,(q.piece.y+q.socket.y-v.y)*v.scale]},j);
await plug('l:triangle','m','strip.a/mix.main/level');await shut();let f=await into('m','strip.a/mix.main/level');ok('a fader',f.length===1&&f[0].from.port==='triangle');
await drag(await plugAt('m:=strip.a/mix.main/level'),await ctl('m','strip.b/pan'));await shut();
ok('its plug goes to another knob',(await into('m','strip.a/mix.main/level')).length===0&&(await into('m','strip.b/pan'))[0]?.id===f[0].id);
const faderAt=await ctl('m','strip.a/mix.main/level');await plug('l:sine','m','strip.a/mix.main/level');await shut();
await drag(faderAt,[faderAt[0],faderAt[1]+40]);ok('the fader still moves by hand',await val('m','strip.a/mix.main/level')<0,await val('m','strip.a/mix.main/level'));
const pan=await plugAt('m:=strip.b/pan');
const put=(await cables()).find(c=>c.id===f[0].id);await p.mouse.move(...pan);await p.mouse.down();await p.mouse.move(pan[0]-30,pan[1]+60,{steps:4});await p.waitForTimeout(400);
ok('pulled, it moves nothing any more, still in the hand',(await into('m','strip.b/pan')).length===0);
await p.keyboard.press('Escape');await p.waitForTimeout(500);await p.mouse.up();ok('Escape puts it back with its amount',JSON.stringify((await cables()).find(c=>c.id===put.id))===JSON.stringify(put));
await drag(pan,[pan[0],705]);ok('pulled off and let go, it is gone',!(await cables()).some(c=>c.id===f[0].id));
await p.keyboard.press('Control+z');await p.waitForTimeout(500);ok('one undo plugs it in again',JSON.stringify((await cables()).find(c=>c.id===put.id))===JSON.stringify(put));
await end()})().catch(e=>{console.log(e);process.exit(1)});
