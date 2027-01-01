// The Parametric EQ: its curve is what the core does, and everything that a hand can do on its screen. BODY=module for the Eurorack module.
const B=(id,kind,x,y,m={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},...m}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a[0],port:a[1]},to:{block:b[0],...(b[1][0]==='='?{param:b[1].slice(1)}:{port:b[1]})},...b[2]}});
(async()=>{const q=await require('./lib.js')({width:1100,height:700});const {p,S,ok,ctl,drag}=q;const body=process.env.BODY==='module'?{look:{body:'module'}}:{};
const near=(a,b,d)=>Math.abs(a-b)<=d;
await q.reset([B('n','noise',-320,0),B('e','parametric-eq',0,0,body),C('c',['n','pink'],['e','in'])]);
const set=o=>S(o=>t.mirror.edit(Object.entries(o).map(([param,value])=>({edit:'setParam',id:'e',param,value}))),o);
const read=k=>S(k=>t.mirror.patch.blocks.e.params?.[k]??t.mirror.kind('parametric-eq').params.find(q=>q.id===k).default,k);
const all=()=>S(()=>JSON.stringify(t.mirror.patch.blocks.e.params??{}));
// How high the white line is at a frequency, in decibels.
const curve=f=>S(f=>{t.survey();const m=t.list().find(q=>q.id==='e').moving;const x=Math.log(f/20)/Math.log(1000)*m.w;
 for(const q of m.draw(undefined,0,undefined).marks){if(q.h!==2||q.color.join()!=='1,1,1'||q.r!==1)continue;const c=q.x+q.w/2,a=Math.cos(q.turn)*(q.w-2)/2;if(Math.abs(x-c)<=a+1e-6)return (.5-(q.y+1+Math.tan(q.turn)*(x-c))/m.h)*40}return -99},f);
// The numbers of crates/lp-core/tests/parametric.rs, which were measured.
const L=-99;let wrong='';
for(const [type,gain4,q4,slope4,list] of [[2,12,1,1,[[1000,12],[500,3.96],[100,.16]]],[2,-12,4,1,[[1000,-12],[500,-.42]]],[1,10,.71,1,[[1000,5],[50,10],[10000,0]]],[3,-10,.71,1,[[1000,-5],[50,0],[10000,-10]]],[0,0,.707,0,[[1000,-3.01],[500,-12.31]]],[0,0,.707,1,[[1000,-3.01],[500,L]]],[4,0,.707,3,[[1000,-3.01],[2000,L]]],[4,0,4,1,[[1000,12.04],[100,.03]]],[5,0,2,1,[[1000,L],[500,-.46]]],[6,0,2,1,[[1000,0],[500,-10],[2000,-10.01]]]]){
 await set({band4:1,type4:type,freq4:1000,gain4,q4,slope4});for(const [f,d] of list){const is=await curve(f);if(d===L?is>-19:!near(is,d,.35))wrong+=` type ${type} at ${f}: ${is.toFixed(2)}, not ${d};`}}
ok('the curve is what the core does',!wrong,wrong);
await S(()=>t.mirror.edit([{edit:'removeBlock',id:'e'}]));await S(e=>t.mirror.edit(e),[B('e','parametric-eq',0,0,body),C('c',['n','pink'],['e','in'])]);await S(()=>t.fit());await p.waitForTimeout(400);
// A place on the screen, by frequency and decibels.
const at=(f,d)=>S(([f,d])=>{t.survey();const g=t.list().find(q=>q.id==='e'),m=g.moving,v=t.view;return [(g.x+m.x+Math.log(f/20)/Math.log(1000)*m.w-v.x)*v.scale,(g.y+m.y+(.5-d/40)*m.h-v.y)*v.scale]},[f,d]);
const label=()=>S(()=>{const g=t.list().find(q=>q.id==='e');return g.controls.filter(c=>c.type==='knob').map(c=>c.id).join()});
await drag(await at(400,0),await at(900,9));ok('a dot goes with the hand',near(await read('freq3'),900,40)&&near(await read('gain3'),9,.6),[await read('freq3'),await read('gain3')]);
await drag(await at(100,0),await at(100,-6));ok('and its band gets the knobs',near(await read('gain2'),-6,.6)&&(await label()).startsWith('type2,freq2,gain2,q2'),await label());
const before=await all();await p.keyboard.press('Control+z');await p.waitForTimeout(300);ok('one drag is one undo',await read('gain2')===0&&near(await read('gain3'),9,.6));await p.keyboard.press('Control+Shift+z');await p.waitForTimeout(300);ok('and redo',await all()===before);
const scale=await S(()=>t.view.scale);const dot=await at(await read('freq3'),await read('gain3'));await p.mouse.move(...dot);// All at once: in software drawing the mouse of a test may rest longer than one go of the wheel lasts.
await S(([clientX,clientY])=>{const on=document.elementFromPoint(clientX,clientY);for(let i=0;i<4;i++)on.dispatchEvent(new WheelEvent('wheel',{clientX,clientY,deltaY:-100,bubbles:true,cancelable:true}))},dot);await p.waitForTimeout(1200);
ok('the wheel makes it narrower, and does not zoom',near(await read('q3'),2,.05)&&await S(()=>t.view.scale)===scale,await read('q3'));await p.keyboard.press('Control+z');await p.waitForTimeout(300);ok('which is one undo',await read('q3')===1&&near(await read('gain3'),9,.6),await read('q3'));
await p.mouse.dblclick(...await at(5000,-10));await p.waitForTimeout(400);ok('a double click adds a band there',await read('band1')===1&&await read('type1')===2&&near(await read('freq1'),5000,200)&&near(await read('gain1'),-10,.6),await all());ok('which has the knobs',(await label()).startsWith('type1'));
await p.mouse.dblclick(...await at(await read('freq1'),await read('gain1')));await p.waitForTimeout(400);ok('and on a dot turns it off',await read('band1')===0);
await p.mouse.click(...await at(2500,0),{button:'right'});await p.waitForTimeout(200);await p.getByText('Make band 6 a notch').click();await p.waitForTimeout(300);ok('its menu changes the type',await read('type6')===5);
await p.mouse.click(...await ctl('e','pick 8'));await p.waitForTimeout(300);ok('a key picks a band, and a cut has a slope',(await label()).startsWith('type8,freq8,slope8'),await label());await p.mouse.click(...await ctl('e','band8'));await p.waitForTimeout(300);ok('which can be turned on',await read('band8')===1);
await drag(await at(18000,20*Math.log10(.71)),await at(8000,6));ok('the dot of a cut makes it ring',near(await read('freq8'),8000,400)&&near(await read('q8'),2,.2),[await read('freq8'),await read('q8')]);
await set({band1:1,band4:1,band5:1});await p.mouse.dblclick(...await at(50,12));await p.waitForTimeout(300);ok('with all in use it says so',await p.getByText('All eight bands are in use').count()>0);
// The sound behind the curve, and where CV has a band.
const look=()=>S(()=>t.shown.get('e moving')?.past.look??'');const loud=l=>l.split(' ')[0].split(',').reduce((a,v)=>a+ +v,0);
let l='';for(let i=0;i<40&&loud(l)<500;i++){l=await look();await p.waitForTimeout(50)}ok('it shows the sound',loud(l)>=500,loud(l));ok('no ghost without CV',!l.split(' ')[1]);
await S(e=>t.mirror.edit(e),[B('l','lfo',-320,300,{params:{rate:2}}),C('cv',['l','sine'],['e','=freq3',{amount:.3}])]);const seen=new Set();for(let i=0;i<12;i++){await p.waitForTimeout(90);seen.add((await look()).split(' ')[1])}ok('CV moves a band that has no knobs now, and the ghost shows it',seen.size>4,seen.size);
await p.screenshot({path:process.env.SHOT||'/tmp/parametric.png'});
await S(()=>t.mirror.edit([{edit:'removeCable',id:'cv'},{edit:'setParam',id:'e',param:'on',value:0}]));await p.waitForTimeout(2500);ok('off it shows none',loud(await look())===0,await look());
await q.end()})();
