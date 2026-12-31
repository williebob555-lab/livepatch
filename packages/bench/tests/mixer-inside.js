// A mixer inside a custom block does all that it does on the bench.
(async()=>{const {p,S,reset,ctl,ok,end}=await require('./lib.js')();const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
await reset([B('u','group','Night Shift',200,60),B('m','mixer','Desk',0,0,{within:'u',strips:[{id:'a',name:'Drums'},{id:'b',name:'Bass'}],mixes:[{id:'main',name:'Main',channels:2}],params:{'mix.main/solo':1}})]);
await S(()=>t.enter(t.list().find(q=>q.id==='u')));await p.waitForTimeout(500);await S(()=>t.fit());await p.waitForTimeout(400);
const m=()=>S(()=>t.mirror.patch.blocks.m);const F='strip.a/mix.main/level';const wait=n=>p.waitForTimeout(n);
const click=async(id,o)=>{await p.mouse.click(...await ctl('m',id),o);await wait(700)};
const ids=await S(()=>{t.survey();return t.list().find(q=>q.id==='m').controls.map(c=>c.id+':'+c.type)});console.log(ids.join(' '));
const store=ids.find(k=>/store/i.test(k)).split(':')[0],one=ids.find(k=>/^scene 1/.test(k)).split(':')[0],two=ids.find(k=>/^scene 2/.test(k)).split(':')[0];
await S(F=>t.mirror.edit([{edit:'setParam',id:'m',param:F,value:-20}]),F);await wait(1000);await click(store);await click(one);await S(F=>t.mirror.edit([{edit:'setParam',id:'m',param:F,value:0}]),F);await wait(1000);await click(store);await click(two);
const at=()=>S(F=>{t.survey();return t.list().find(q=>q.id==='m').controls.find(c=>c.id===F).value},F);await wait(1500);const high=await at();
await click(one);await wait(2000);ok('scene 1 is back',(await m()).params[F]===-20,JSON.stringify((await m()).params));const low=await at();ok('its fader has travelled',low<high-.1,high+' '+low);
await click(F,{button:'right'});await p.click('text=type a value');await p.keyboard.press('Control+a');await p.keyboard.type('-6');await p.keyboard.press('Enter');await wait(800);ok('a typed value',(await m()).params[F]===-6);
await click(F,{button:'right'});ok('can go on the block',await p.locator('text=Put on Night Shift').count()===1);await p.click('text=Put on Night Shift');await p.click('.lp-ties button:has-text("Pedal")');await wait(700);
await click(F,{button:'right'});await p.click('text=Channels and mixes…');await wait(300);await p.click('button:has-text("+") >> nth=-1').catch(()=>{});await p.locator('.lp-count button').last().click();await wait(900);ok('a channel from its settings',(await m()).strips.length>=3,(await m()).strips.length);await p.keyboard.press('Escape');await wait(300);
// on the way: the fader seen through the glass
await S(()=>t.leave());await wait(600);const f0=await S(()=>t.frames());await S(()=>{t.scene=0;return t.mirror.edit([{edit:'setParam',id:'m',param:'strip.a/mix.main/level',value:-30}])});await wait(1500);
ok('seen from outside, it moves',await S(()=>{const f=t.floors.get('u');const c=f.list.find(q=>q.id==='m').controls.find(c=>c.id==='strip.a/mix.main/level');return c.value})<low,'');
ok('the pedal has it',await S(()=>{t.survey();return t.list()[0].actions.get('pedal').param})===F);
await end()})().catch(e=>{console.log(e.message.slice(0,400));process.exit(1)})
