// Wireless modules in the jacks on the front of a synthesizer's modules, where they are round caps.
(async()=>{const {p,S,reset,jack,drag,ok,end}=await require('./lib.js')({width:1400,height:800},+process.env.DSF||1);
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});const C=(id,a,out,b,to)=>({edit:'addCable',id,cable:{from:{block:a,port:out},to:{block:b,port:to}}});
await reset([B('o','oscillator','Oscillator',0,0),B('f','filter','Filter',160,0),B('l','lfo','LFO',560,0),B('m','mixer','Mixer',900,0,{strips:[{id:'a',name:''}],mixes:[{id:'main',name:'Main',channels:2}],params:{'mix.main/solo':1}}),C('1','o','saw','f','in')]);await p.waitForTimeout(700);
const jacks=await S(()=>{t.survey();return [...t.sockets].map(([id,q])=>[id,!!q.socket.front,q.socket.output])});const has=id=>jacks.some(j=>j[0]===id);if(process.env.LIST)console.log(jacks.join(' '));
const until=async f=>{for(let i=0;i<40&&!await f();i++)await p.waitForTimeout(150)};const packOf=j=>S(j=>{t.survey();return t.sockets.get(j)?.pack??null},j);
const plug=async j=>{await p.mouse.click(...await jack(j,4),{button:'right'});await p.click('text=Plug in a wireless module');await until(()=>packOf(j));await p.waitForTimeout(150)};
const air=()=>S(()=>Object.values(t.mirror.patch.cables).filter(c=>c.wireless).map(c=>[c.wireless,c.from.port??null,c.to.port??null]));
await plug('l:sine');await plug('f:cv');await plug('f:out');await plug('m:strip.a/in');
const all=await air(),of=q=>all.find(a=>a[1]===q||a[2]===q);
ok('an LFO reaches the filter, and the filter the mixer',of('sine')?.[1]&&of('cv')?.[2]&&of('sine')[0]===of('cv')[0]&&of('out')?.[0]===of('strip.a/in')?.[0]&&of('out')[0]!==of('sine')[0],JSON.stringify(all));
const boxes=await S(()=>{t.survey();return t.list().filter(q=>q.kind==='wireless').map(q=>({form:q.form,x:q.x+q.w/2,y:q.y+q.h/2}))});
ok('round caps on the front, long ones at the side',boxes.filter(b=>b.form==='cap').length===3&&boxes.filter(b=>b.form==='pack').length===1,JSON.stringify(boxes));
ok('a cap covers no other jack',await S(()=>[...t.sockets].every(([id,q])=>t.list().filter(c=>c.form==='cap'&&c.id!==q.pack).every(c=>Math.abs(q.piece.x+q.socket.x-c.x-13)>=20||Math.abs(q.piece.y+q.socket.y-c.y-13)>=20))));
if(process.env.SHOT){await S(()=>t.fit());await p.mouse.move(700,780);await p.waitForTimeout(1500);await p.screenshot({path:process.env.SHOT})}
let peak=0;for(let i=0;i<40&&!peak;i++){await p.waitForTimeout(150);peak=Math.max(0,...await S(j=>t.mirror.peaks(t.sockets.get(j).pack),'m:strip.a/in'))}ok('it sounds',peak>0,peak);
const at=j=>S(j=>{t.survey();const id=t.sockets.get(j).pack,q=t.list().find(q=>q.id===id),v=t.view;return [(q.x+q.w/2-v.x)*v.scale,(q.y+q.h/2-v.y)*v.scale]},j);
await p.mouse.click(...await at('f:cv'));await p.waitForTimeout(200);ok('a click opens the channel',await p.locator('.lp-air').count()===1);await p.keyboard.press('Escape');
const cv=await packOf('f:cv');const a=await at('f:cv');await drag(a,[a[0]-30,a[1]+260]);ok('out of the jack it is a long one',await S(id=>{t.survey();return t.list().find(q=>q.id===id).form==='pack'&&!t.sockets.get('f:cv').pack},cv));
await drag(await S(id=>{const q=t.list().find(q=>q.id===id),v=t.view;return [(q.x+q.w/2-v.x)*v.scale,(q.y+q.h/2-v.y)*v.scale]},cv),await jack('f:cv',0));ok('and in it a cap again',await packOf('f:cv')===cv);
// A cable still goes into a jack with a cap, and stands on it.
await drag(await jack('l:triangle',0),await jack('f:cv',0));ok('a cable goes in too',await S(()=>Object.values(t.mirror.patch.cables).some(c=>c.from.port==='triangle'&&c.to.port==='cv'))&&await packOf('f:cv')===cv);
await p.mouse.click(...await jack('f:cv',0),{button:'right'});ok('and the channel is in its menu',await p.locator('text=Wireless channel…').count()===1);await p.keyboard.press('Escape');
await end()})().catch(e=>{console.log(e);process.exit(1)});
