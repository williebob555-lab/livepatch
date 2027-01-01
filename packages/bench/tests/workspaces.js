// Several workspaces: tabs, sound in all of them at once, gear that moves between them, and patches from before.
(async()=>{const {p,S,reset,jack,drag,ok,end}=await require('./lib.js')();
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const C=(id,a,b,out='out',to='in')=>({edit:'addCable',id,cable:{from:{block:a,port:out},to:{block:b,port:to}}});
const until=async f=>{for(let i=0;i<60&&!await f();i++)await p.waitForTimeout(100);return f()};
const names=()=>p.locator('.lp-open span').allTextContents();
const now=()=>p.locator('.lp-open[aria-current=true] span').textContent();
const gear=()=>S(()=>{t.survey();return t.list().map(q=>q.id).sort().join()});
const tab=name=>p.locator(`.lp-open:has(span:text-is("${name}"))`);
const mid=async l=>{const b=await l.boundingBox();return [b.x+b.width/2,b.y+b.height/2]};
// The left edge below the screen of a pedal is free of controls.
const grab=id=>S(id=>{t.survey();const q=t.list().find(q=>q.id===id),v=t.view;return [(q.x+10-v.x)*v.scale,(q.y+105-v.y)*v.scale]},id);
const chain=[B('a','app-in','Music',0,0,{config:{channels:2}}),B('e','eq','Warmth',500,0),B('o','hardware-out','Main Out',1000,0,{config:{channels:[1,2]}}),C('1','a','e'),C('2','e','o')];
await reset(chain);await p.waitForTimeout(300);
ok('a patch from before is in the first one',(await names()).join()==='Main'&&await gear()==='a,e,o');
const view=await S(()=>({...t.view}));
// A new one is empty, shown, and asks for its name.
await p.click('.lp-more');await until(()=>p.locator('.lp-tabs input').isVisible());await p.keyboard.type('Creative');await p.keyboard.press('Enter');
ok('a new one, with a name',await until(async()=>(await names()).join()==='Main,Creative')&&await now()==='Creative',await names());
ok('it is empty, and says so',await gear()===''&&await p.locator('.lp-empty').isVisible()&&!await p.locator('.lp-main:has-text("828")').isVisible());
await S(()=>window.bench.add('gain'));await until(async()=>await gear()!=='');const own=await S(()=>t.list()[0].id);
ok('a block goes into the one that is shown',await S(id=>t.mirror.patch.blocks[id].within===t.floor().id,own)&&!await p.locator('.lp-empty').isVisible());
await tab('Main').click();ok('back, as it was left',await gear()==='a,e,o'&&JSON.stringify(await S(()=>({...t.view})))===JSON.stringify(view),[await gear(),JSON.stringify(view)]);
await p.keyboard.press('Control+2');ok('by key',await now()==='Creative');await p.keyboard.press('Control+Tab');ok('and around',await now()==='Main');
// Sound goes on in the one that is not shown.
const W=await S(()=>Object.entries(t.mirror.patch.blocks).find(([,b])=>b.name==='Creative')[0]);
await S(W=>t.mirror.edit([{edit:'addBlock',id:'s',block:{kind:'app-in',name:'Synth',at:{x:0,y:400},config:{channels:2},within:W}},{edit:'addBlock',id:'x',block:{kind:'hardware-out',name:'Phones',at:{x:800,y:400},config:{channels:[3,4]},within:W}},{edit:'addCable',id:'3',cable:{from:{block:'s',port:'out'},to:{block:'x',port:'in'}}}]),W);
let both=false;for(let i=0;i<90&&!both;i++){await p.waitForTimeout(100);both=await S(()=>['2','3'].every(c=>Math.max(0,...t.mirror.peaks(c))>0))&&await p.locator('.lp-tabs i.lp-on').count()===2}
ok('both sound at once, and both lamps are lit',both);
let far=0;for(let i=0;i<90&&!far;i++){await p.waitForTimeout(100);far=await S(()=>Math.max(0,...window.bench.levels('s').flatMap(l=>l.rows)))}
ok('levels of gear in another one can be read',far>0&&await gear()==='a,e,o',far);
// Gear goes over by its tab, and its cables become wireless.
await S(()=>t.fit());await drag(await grab('e'),await mid(tab('Creative')));await until(async()=>await gear()==='a,o');
const air=()=>S(()=>Object.values(t.mirror.patch.cables).filter(c=>c.wireless).map(c=>[c.wireless,c.from.block??'',c.to.block??''].join(':')).sort().join(' '));
ok('dropped on a tab, it is there',await S(W=>t.mirror.patch.blocks.e.within===W,W)&&await now()==='Main');
ok('and still connected',await air()==='1::e 1:a: 2::o 2:e:',await air());
let through=0;for(let i=0;i<90&&!through;i++){await p.waitForTimeout(100);through=await S(()=>{const id=Object.entries(t.mirror.patch.cables).find(([,c])=>c.to.block==='o')[0];return Math.max(0,...t.mirror.peaks(id))})}
ok('the sound goes there and back',through>0,through);
await p.keyboard.press('Control+z');ok('one undo takes it back',await until(async()=>await gear()==='a,e,o')&&await air()===''&&await S(()=>!!t.mirror.patch.cables['1']&&!!t.mirror.patch.cables['2']));
// By the menu, back to the first.
await p.keyboard.press('Control+2');await S(()=>t.fit());await p.mouse.click(...await grab('s'),{button:'right'});await p.click('text=Move to Main');await until(()=>S(()=>!t.mirror.patch.blocks.s.within));
ok('moved by the menu, clear of what is there',await S(()=>{const b=t.mirror.patch.blocks.s;return !b.within&&b.at.y>=260}),await S(()=>JSON.stringify(t.mirror.patch.blocks.s.at)));
await p.keyboard.press('Control+1');await p.keyboard.press('Control+z');ok('undo shows where it happened',await until(()=>S(W=>t.mirror.patch.blocks.s.within===W,W)),await now());
// A custom block inside of it: the way out ends at its workspace.
await p.keyboard.press('Control+2');await S(W=>t.mirror.edit([{edit:'addBlock',id:'u',block:{kind:'group',name:'Box',at:{x:0,y:900},within:W}}]),W);await S(()=>window.bench.enter('u'));await p.waitForTimeout(200);
ok('the way out begins at the workspace',(await p.locator('.lp-way').textContent())==='CreativeBox'&&await now()==='Creative',await p.locator('.lp-way').textContent());
await p.keyboard.press('Escape');ok('Escape leads there',await until(()=>S(W=>t.floor().id===W&&!t.trip(),W)));
await p.keyboard.press('Escape');for(let i=0;i<12;i++)await p.mouse.wheel(0,400);ok('and no farther',await S(W=>t.floor().id===W,W));
// Names.
await tab('Main').dblclick();await until(()=>p.locator('.lp-tabs input').isVisible());await p.keyboard.type('Pipeline');await p.keyboard.press('Enter');ok('the first one gets a name too',await until(async()=>(await names())[0]==='Pipeline')&&await gear()==='a,e,o',await names());
// It opens where it was left, and survives a new page.
await p.keyboard.press('Control+2');await p.reload();await p.waitForFunction(()=>window.t?.mirror.up);await p.waitForTimeout(600);ok('opens in the one that was shown',await now()==='Creative'&&(await names()).join()==='Pipeline,Creative',await names());
// Removed with all that is in it, and back.
await p.click('.lp-tab:has(span:text-is("Creative")) .lp-close');ok('closed with its ×',await until(async()=>(await names()).join()==='Pipeline')&&await gear()==='a,e,o'&&await S(()=>!t.mirror.patch.blocks.x));
await p.keyboard.press('Control+z');ok('and back',await until(async()=>(await names()).join()==='Pipeline,Creative')&&await S(()=>!!t.mirror.patch.blocks.x&&!!t.mirror.patch.cables['3']));
ok('undo of it shows it',await until(async()=>await now()==='Creative'),await now());
// A preset opens beside the others, and its ids may be taken.
await S(()=>window.bench.openTab('Preset',{blocks:{a:{kind:'app-in',name:'Music',at:{x:0,y:0},config:{channels:2}},g:{kind:'group',name:'Box',at:{x:400,y:0}},h:{kind:'group-in',name:'In',at:{x:0,y:0},within:'g'}},cables:{'1':{from:{block:'a',port:'out'},to:{block:'g',port:'h'}}}}));
ok('a preset in a tab of its own',await until(async()=>await now()==='Preset')&&await S(()=>{t.survey();return t.list().length===2&&t.wires().size===1&&t.mirror.patch.blocks.a.name==='Music'&&t.list().some(q=>t.mirror.patch.blocks[q.id].name==='Music 2')}),await S(()=>JSON.stringify([t.list().map(q=>t.mirror.patch.blocks[q.id].name),t.wires().size])));
// Tabs are put in another order by hand. The first stays.
const a=await mid(tab('Preset')),z=await mid(tab('Pipeline'));await p.mouse.move(...a);await p.mouse.down();for(let i=1;i<=6;i++)await p.mouse.move(a[0]+(z[0]-a[0])*i/6,a[1]);await p.mouse.up();
ok('tabs in another order',await until(async()=>(await names()).join()==='Pipeline,Preset,Creative')&&await now()==='Preset',await names());
await p.keyboard.press('Control+z');await p.keyboard.press('Control+z');ok('one undo each',await until(async()=>(await names()).join()==='Pipeline,Creative'),await names());
ok('the first one can not be closed',await p.locator('.lp-tab').first().locator('.lp-close').count()===0);
if(process.env.SHOT)await p.screenshot({path:process.env.SHOT});
await end()})().catch(e=>{console.log(e);process.exit(1)});
