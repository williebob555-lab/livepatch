// Workspaces saved under a name: kept by the core, opened in tabs of their own, and brought back to how they were.
(async()=>{const {p,S,reset,drag,ok,end}=await require('./lib.js')();
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const C=(id,a,b,out='out',to='in')=>({edit:'addCable',id,cable:{from:{block:a,port:out},to:{block:b,port:to}}});
const until=async f=>{for(let i=0;i<60&&!await f();i++)await p.waitForTimeout(100);return f()};
const names=async()=>(await p.locator('.lp-open span').allTextContents()).join();
const now=()=>p.locator('.lp-open[aria-current=true] span').textContent();
const kept=()=>S(()=>t.mirror.saved.map(s=>s.name+':'+s.blocks).join());
const said=()=>p.locator('.lp-say').textContent();
const tab=name=>p.locator(`.lp-open:has(span:text-is("${name}"))`);
// What is in a workspace, by the names of things, whatever their ids are.
const inside=()=>S(()=>{const {blocks,cables,bindings}=t.mirror.patch,id=t.floor().id;const mine=q=>{while(q&&q!==id)q=blocks[q]?.within;return (q??null)===id};
const all=Object.entries(blocks).filter(([q,b])=>q!==id&&!b.look?.workspace&&mine(b.within));const ids=new Set(all.map(([q])=>q));const n=e=>'block' in e?`${blocks[e.block].name}.${blocks[e.port]?.name??e.port??e.param}`:'loose';
return JSON.stringify([all.map(([,b])=>[b.name,b.kind,b.at,b.params,blocks[b.within]?.look?.workspace?undefined:blocks[b.within]?.name]).sort(),Object.values(cables).filter(c=>[c.from,c.to].some(e=>ids.has(e.block))).map(c=>[n(c.from),n(c.to),c.wireless,c.amount]).sort(),Object.values(bindings??{}).filter(b=>ids.has(b.block)).map(b=>[blocks[b.block].name,b.param])])});
await S(async()=>{for(const s of t.mirror.saved)await t.mirror.keep({command:'removeWorkspace',name:s.name})});
await reset([B('a','app-in','Music',0,0,{config:{channels:2}}),B('e','eq','Warmth',500,0,{params:{low:4}}),B('o','hardware-out','Main Out',1000,0,{config:{channels:[1,2]}}),B('l','lfo','Wobble',500,500),
B('g','group','Box',0,500),B('gi','group-in','Way in',0,0,{within:'g'}),B('ge','gain','Inner',300,0,{within:'g'}),C('1','a','e'),C('2','e','o'),C('3','gi','ge'),C('4','a','g','out','gi'),
{edit:'addCable',id:'5',cable:{from:{block:'l',port:'sine'},to:{block:'e',param:'low'},amount:.3}},{edit:'addCable',id:'w1',cable:{from:{block:'e',port:'out'},to:{loose:{x:0,y:0}},wireless:3}},
{edit:'addBinding',id:'k',binding:{control:{device:'',channel:1,sends:{type:'controller',number:21}},block:'e',param:'high'}}]);await p.waitForTimeout(300);
ok('the patch is there',await S(()=>Object.keys(t.mirror.patch.blocks).length===7&&Object.keys(t.mirror.patch.cables).length===6&&Object.keys(t.mirror.patch.bindings).length===1),await S(()=>JSON.stringify(Object.keys(t.mirror.patch.cables))));
const main=await inside();const view=await S(()=>JSON.stringify(t.view));
await p.locator('canvas').first().focus();await p.keyboard.press('Control+s');
ok('Ctrl+S saves it under the name of its tab',await until(async()=>await kept()==='Main:7')&&await said()==='Saved Main.',[await kept(),await said()]);
ok('with a picture, and the view stays',await S(()=>t.mirror.saved[0].picture.length>1500)&&await S(()=>JSON.stringify(t.view))===view);
// Change everything, and go back.
await S(()=>t.mirror.edit([{edit:'removeBlock',id:'g'},{edit:'setParam',id:'e',param:'low',value:-9},{edit:'addBlock',id:'z',block:{kind:'gain',name:'More',at:{x:0,y:1200}}}]));const changed=await inside();
await tab('Main').click({button:'right'});await p.click('text=Go back to how it was saved');
ok('back to how it was saved, all of it',await until(async()=>await inside()===main),await inside());
ok('with the same ids, so the apps see the same devices',await S(()=>!!t.mirror.patch.blocks.a&&!!t.mirror.patch.blocks.ge&&!!t.mirror.patch.cables['5']&&!t.mirror.patch.blocks.z));
await p.keyboard.press('Control+z');ok('one undo takes that back',await until(async()=>await inside()===changed));
await p.keyboard.press('Control+Shift+z');await until(async()=>await inside()===main);
// A second one, closed and opened again.
await p.click('.lp-more');await until(()=>p.locator('.lp-tabs input').isVisible());await p.keyboard.type('Creative');await p.keyboard.press('Enter');await until(async()=>await now()==='Creative');
await p.keyboard.press('Control+s');ok('an empty one is not saved',await until(async()=>/empty/.test(await said()))&&await kept()==='Main:7');
const W=await S(()=>t.floor().id);
await S(async W=>{await t.mirror.edit([{edit:'addBlock',id:'s',block:{kind:'app-in',name:'Synth',at:{x:0,y:0},config:{channels:2},within:W}},{edit:'addBlock',id:'x',block:{kind:'hardware-out',name:'Phones',at:{x:800,y:0},config:{channels:[3,4]},within:W}},{edit:'addCable',id:'8',cable:{from:{block:'s',port:'out'},to:{block:'x',port:'in'}}},{edit:'addCable',id:'w8',cable:{from:{loose:{x:100,y:500},within:W},to:{loose:{x:100,y:500},within:W},wireless:5}}]);t.fit()},W);
const creative=await inside();await p.keyboard.press('Control+s');ok('a second one',await until(async()=>await kept()==='Creative:2,Main:7'),await kept());
await p.click('.lp-tab:has(span:text-is("Creative")) .lp-close');await until(async()=>await names()==='Main');
await p.click('.lp-saved');ok('the list shows both, and which is open',(await p.locator('.lp-take').allTextContents()).join()==='Creative2 blocks,Main7 blocks · open',await p.locator('.lp-take').allTextContents());
if(process.env.SHOT)await p.screenshot({path:process.env.SHOT});
await p.click('.lp-take:has-text("Creative")');
ok('opens in a tab of its own, and nothing else changed',await until(async()=>await names()==='Main,Creative'&&await now()==='Creative')&&await inside()===creative&&await S(()=>t.mirror.patch.blocks.s.name==='Synth'),[await names(),await inside()]);
ok('a wireless module that lay there is back',await S(()=>t.mirror.patch.cables.w8?.to.within===t.floor().id));
await p.keyboard.press('Control+z');ok('one undo closes it',await until(async()=>await names()==='Main'));
await p.keyboard.press('Control+o');await p.click('.lp-take:has-text("Creative")');await until(async()=>await now()==='Creative');
await p.keyboard.press('Control+1');await p.keyboard.press('Control+o');await p.click('.lp-take:has-text("Creative")');
ok('one that is open is shown, not doubled',await until(async()=>await now()==='Creative')&&await names()==='Main,Creative');
// Saving again needs no question. Another one of the same name does.
await S(()=>t.mirror.edit([{edit:'removeBlock',id:'x'}]));await p.keyboard.press('Control+s');ok('saved again at once',await until(async()=>await kept()==='Creative:1,Main:7'),await kept());
await tab('Creative').dblclick();await until(()=>p.locator('.lp-tabs input').isVisible());await p.keyboard.type('Main 9');await p.keyboard.press('Enter');await until(async()=>await now()==='Main 9');
await S(()=>t.mirror.edit([{edit:'renameBlock',id:t.floor().id,name:'Main'}]));await until(async()=>await now()==='Main');
await p.keyboard.press('Control+s');ok('asks before it takes the place of another',await until(()=>p.locator('text=Another workspace is already saved').isVisible())&&await kept()==='Creative:1,Main:7');
await p.click('text=Save this one as “Main 2”');ok('and can go beside it',await until(async()=>await kept()==='Creative:1,Main:7,Main 2:1')&&await names()==='Main,Main 2',[await kept(),await names()]);
// Renaming and removing in the list.
await p.click('.lp-saved');await p.hover('[data-name="Main 2"]');await p.click('[aria-label="Rename Main 2"]');await p.keyboard.type('Calls / 50%');await p.keyboard.press('Enter');
ok('renamed, with its tab',await until(async()=>await kept()==='Calls / 50%:1,Creative:1,Main:7'&&await names()==='Main,Calls / 50%'),[await kept(),await names()]);
await p.hover('[data-name="Creative"]');await p.click('[aria-label="Remove Creative"]');ok('removed',await until(async()=>await kept()==='Calls / 50%:1,Main:7'),await kept());
await p.click('text=Put it back');ok('and put back, with its picture',await until(async()=>await kept()==='Calls / 50%:1,Creative:1,Main:7')&&await S(()=>t.mirror.saved[1].picture?.length>500),await kept());
await p.keyboard.press('Control+o');await p.keyboard.press('Escape');ok('Escape closes the list',await p.locator('.lp-free').count()===0);
await p.reload();await p.waitForFunction(()=>window.t?.mirror.up);await p.waitForTimeout(500);ok('still there in a new window',await kept()==='Calls / 50%:1,Creative:1,Main:7');
await end()})().catch(e=>{console.log(e);process.exit(1)});
