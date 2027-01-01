// CV only to one side of where a control is set, and the quick ways to what CV does there.
(async()=>{const {p,S,reset,ctl,jack,ok,end}=await require('./lib.js')({width:1200,height:720},+process.env.DSF||1);
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
await reset([B('l','lfo','LFO',-200,0),B('q','eq','EQ',0,0),{edit:'addCable',id:'k',cable:{from:{block:'l',port:'sine'},to:{block:'q',param:'mid'},amount:.5}}]);
await S(()=>t.fit());await p.waitForTimeout(700);
const cable=()=>S(()=>t.mirror.patch.cables.k);
const soon=async f=>{for(let i=0;i<40;i++){if(await f())return true;await p.waitForTimeout(100)}return false};
const range=()=>S(async()=>{let lo=9,hi=-9;for(let i=0;i<30;i++){const v=t.mirror.moved('q','mid');if(v===v){lo=Math.min(lo,v);hi=Math.max(hi,v)}await new Promise(r=>setTimeout(r,60))}return [lo,hi]});
const open=()=>p.locator('.lp-sway').count(),shut=()=>p.keyboard.press('Escape'),knob=await ctl('q','mid');
// the ways there
await p.mouse.click(...knob);ok('a click on a control that CV moves opens it',await open()===1);
ok('beside the knob, not over it',await S(([x,y])=>{const r=document.querySelector('.lp-jack').getBoundingClientRect();return x<r.left||x>r.right||y<r.top||y>r.bottom},knob));
await p.mouse.click(...knob);ok('a second click closes it',await open()===0);await p.waitForTimeout(600);
await S(()=>t.mirror.edit([{edit:'setParam',id:'q',param:'mid',value:3}]));await p.mouse.dblclick(...knob);await p.waitForTimeout(300);
ok('a double click still goes back to the usual value',await S(()=>!t.mirror.patch.blocks.q.params?.mid)&&await open()===0);
await p.waitForTimeout(500);await p.mouse.move(knob[0]+1,knob[1]);await p.waitForTimeout(200);await p.keyboard.press('c');ok('C opens it',await open()===1);await shut();
const plug=await jack('q:=mid',0),scale=await S(()=>t.view.scale);await p.mouse.click(plug[0]+32*scale,plug[1]);ok('so does a click on its name below',await open()===1);await shut();
await p.mouse.click(...await ctl('q','low'));ok('a control without CV opens nothing',await open()===0);
await p.keyboard.press('c');ok('but C does, to choose what moves it',await p.locator('.lp-ties button').count()>0);await shut();
await p.mouse.move(...knob);await p.mouse.down();await p.mouse.move(knob[0],knob[1]-30,{steps:4});await p.mouse.up();ok('turning it opens nothing',await open()===0);
await S(()=>t.mirror.edit([{edit:'setParam',id:'q',param:'mid',value:0}]));
// the limits
await p.mouse.click(...knob);await p.click('text=Not below set point');await soon(async()=>(await cable()).only==='up');await p.waitForTimeout(300);
let [lo,hi]=await range();ok('not below where it is set',lo>=.4999&&hi>.6,[lo,hi]);
await S(()=>t.mirror.edit([{edit:'setParam',id:'q',param:'mid',value:-6}]));await p.waitForTimeout(200);const at=await S(()=>{t.survey();return t.list().find(q=>q.id==='q').controls.find(c=>c.id==='mid').value});
[lo,hi]=await range();ok('it goes along when the knob is turned',at<.45&&lo>=at-.001&&lo<at+.05&&hi>at+.1,[at,lo,hi]);
await p.click('text=Not above set point');await soon(async()=>(await cable()).only==='down');await p.waitForTimeout(300);[lo,hi]=await range();ok('not above, in place of not below',hi<=at+.001&&lo<at-.1,[lo,hi]);
await p.fill('[aria-label^="Not below,"]','-9');await p.keyboard.press('Enter');await soon(async()=>(await cable()).lowest===-9);const c=await cable();ok('a fixed limit goes with it',c.lowest===-9&&c.only==='down',JSON.stringify(c));
if(process.env.SHOT)await p.screenshot({path:process.env.SHOT});
await p.click('text=Not above set point');ok('once more takes it off, and only that',await soon(async()=>!(await cable()).only)&&(await cable()).lowest===-9);
await shut();await p.keyboard.press('Control+z');ok('undo',await soon(async()=>(await cable()).only==='down')&&(await cable()).lowest===-9);
await end()})().catch(e=>{console.log(e);process.exit(1)});
