// The tray with the controls of CV at the lower edge of gear: turning them, its keys, and where it has no room.
(async()=>{const {p,S,reset,ctl,jack,drag,ok,end}=await require('./lib.js')({width:1200,height:800},+process.env.DSF||1);
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
await reset([B('l','lfo','LFO',-200,0),B('q','eq','EQ',0,0),B('f','filter','Filter',400,0),B('o','oscillator','Oscillator',400,290)]);
await S(()=>t.fit());await p.waitForTimeout(700);
const cable=()=>S(()=>Object.values(t.mirror.patch.cables)[0]),id=()=>S(()=>Object.keys(t.mirror.patch.cables)[0]);
const soon=async f=>{for(let i=0;i<40;i++){if(await f())return true;await p.waitForTimeout(100)}return false};
const tray=b=>S(b=>{t.survey();const q=t.list().find(q=>q.id===b+' tray');return q&&{x:q.x,y:q.y,w:q.w,h:q.h,n:q.controls.length}},b),at=(b,part)=>id().then(k=>ctl(b+' tray',`${k} ${part}`));
ok('no tray without CV',!await tray('q'));
await drag(await jack('l:sine',0),await ctl('q','mid'));let q=await tray('q');ok('CV on a control brings it out, with no menu',q&&q.y===260&&q.w===200&&await p.locator('.lp-sway').count()===0,JSON.stringify(q));
let k=await at('q','amount');await drag(k,[k[0],k[1]-64]);ok('its knob turns the amount',Math.abs((await cable()).amount-.9)<.03,(await cable()).amount);
await p.keyboard.press('Control+z');ok('in one undo',await soon(async()=>(await cable()).amount===.5));
await p.mouse.click(...await at('q','up'));ok('a key for up only',await soon(async()=>(await cable()).only==='up'));
k=await at('q','least');await drag(k,[k[0],k[1]-80]);let c=await cable();ok('a lowest value, and up only stays',c.lowest>-12&&c.lowest<-3&&c.only==='up',JSON.stringify(c));
await p.mouse.dblclick(...await at('q','least'));ok('a double click takes that off',await soon(async()=>(await cable()).lowest===undefined));
await p.mouse.click(...await at('q','up'));ok('the key again, and it goes both ways',await soon(async()=>!(await cable()).only));
await p.mouse.click(...await at('q','amount'),{button:'right'});ok('its menu has the exact values',await p.locator('.lp-sway').count()===1);await p.keyboard.press('Escape');
// it goes along with its gear
const name=await S(()=>{const q=t.list().find(q=>q.id==='q'),v=t.view;return [(q.x+120-v.x)*v.scale,(q.y+238-v.y)*v.scale]});await drag(name,[name[0],name[1]+60]);const moved=await S(()=>t.mirror.patch.blocks.q.at.y);q=await tray('q');ok('it goes along with its gear',moved>20&&q.y===moved+260,moved);
await S(()=>t.mirror.edit([{edit:'moveBlock',id:'q',at:{x:0,y:0}}]));await p.waitForTimeout(500);
await p.mouse.move(...name);const t0=await S(()=>{const q=t.list().find(q=>q.id==='q tray'),v=t.view;return [(q.x+10-v.x)*v.scale,(q.y+22-v.y)*v.scale]});await drag(t0,[t0[0],t0[1]+40]);ok('and can be taken by it',await S(()=>t.mirror.patch.blocks.q.at.y)>10);
// no room
const s=await jack('q:=mid',0);await drag(s,await ctl('f','cutoff'));ok('pulled out, the tray is gone',!await tray('q')&&(await cable()).to.block==='f');await p.keyboard.press('Escape');
ok('with a module right below it stays in',!await tray('f'));await p.mouse.move(20,780);await p.mouse.click(20,780);
await p.mouse.click(...await ctl('f','cutoff'));ok('a click on the control takes it out over that',!!await tray('f'));
await p.mouse.click(...await at('f','down'));ok('its keys work there, and it stays',await soon(async()=>(await cable()).only==='down')&&!!await tray('f'));
if(process.env.SHOT){await p.waitForTimeout(600);await p.screenshot({path:process.env.SHOT})}
await p.mouse.click(20,780);ok('a click elsewhere puts it back in',!await tray('f'));
await end()})().catch(e=>{console.log(e);process.exit(1)});
