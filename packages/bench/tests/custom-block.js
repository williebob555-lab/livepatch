(async()=>{const {p,S,reset,jack,ctl,drag,ok,end}=await require('./lib.js')();
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const pt=()=>S(()=>t.mirror.patch);const key=async k=>{await p.keyboard.press(k);await p.waitForTimeout(800)};
await reset([B('h','app-in','Guitar',-300,-260,{config:{channels:1}}),B('u','group','Night Shift',200,60),B('o','app-out','Stream',1100,-260,{config:{channels:2}})]);await p.waitForTimeout(300);
// plug into jacks nothing uses
await drag(await jack('h:out'),await jack('u:~in',14));let q=await pt();let po=Object.entries(q.blocks).filter(([,b])=>b.within==='u');
ok('plugging makes a portal',po.length===1&&po[0][1].name==='In'&&po[0][1].kind==='group-in',JSON.stringify(po));
await drag(await jack('u:~left'),await jack('o:in',14));q=await pt();po=Object.entries(q.blocks).filter(([,b])=>b.within==='u');
ok('from a jack too',po.length===2&&po.some(([,b])=>b.name==='Main L'&&b.kind==='group-out')&&Object.keys(q.cables).length===2);
await key('Control+z');ok('one undo takes both back',Object.keys((await pt()).blocks).length===4&&Object.keys((await pt()).cables).length===1);await key('Control+Shift+z');ok('and redo',Object.keys((await pt()).blocks).length===5);
// unplug: portal goes when nothing inside uses it
const main=Object.entries((await pt()).blocks).find(([,b])=>b.name==='Main L')[0],inn=Object.entries((await pt()).blocks).find(([,b])=>b.name==='In')[0];
let c=await jack('u:'+main,16);await p.mouse.click(...c);await p.waitForTimeout(100);await key('Delete');q=await pt();ok('unplugged and unused: gone',!q.blocks[main]&&Object.keys(q.cables).length===1);await key('Control+z');
await S(([i,m])=>t.mirror.edit([{edit:'addCable',id:'k',cable:{from:{block:i,port:'out'},to:{block:m,port:'in'}}}]),[inn,main]);await p.waitForTimeout(200);
await p.mouse.click(...c);await p.waitForTimeout(100);await key('Delete');q=await pt();ok('used inside: stays',!!q.blocks[main]&&Object.keys(q.cables).length===2);
ok('its jack stays too',await S(m=>t.sockets.has('u:'+m),main));await key('Control+z');
// move the plug to another jack
await S(()=>t.mirror.edit([{edit:'removeCable',id:'k'}]));await p.waitForTimeout(200);
await drag(await jack('u:'+main,16),await jack('u:~send',14));q=await pt();ok('replug moves the portal',!q.blocks[main]&&Object.values(q.blocks).some(b=>b.name==='Send'),Object.values(q.blocks).map(b=>b.name).join());
// inside
const box=await ctl('u','view');await p.mouse.click(...box);await p.waitForTimeout(2600);ok('VIEW goes inside',await S(()=>t.floor().id)==='u'&&!(await S(()=>t.trip())));

await p.click('text=+ Add block');await p.click('.lp-add button:has-text("Portal Out")');await p.waitForTimeout(300);await p.click('text=+ Add block');await p.click('.lp-add button:has-text("Compressor")');await p.waitForTimeout(400);
q=await pt();ok('added inside',Object.values(q.blocks).filter(b=>b.within==='u').length===4&&Object.values(q.blocks).some(b=>b.name==='Main L'&&b.within==='u'),Object.values(q.blocks).map(b=>b.name+':'+b.within).join());
const comp=Object.entries(q.blocks).find(([,b])=>b.kind==='compressor')[0];const inp=Object.entries(q.blocks).find(([,b])=>b.name==='In')[0];
await S(()=>t.fit());await p.waitForTimeout(200);await drag(await jack(inp+':out'),await jack(comp+':in',14));q=await pt();ok('wired inside',Object.values(q.cables).some(c=>c.from.block===inp&&c.to.block===comp));
let e=await jack(comp+':in',20);await drag(e,[e[0]-40,e[1]+160]);q=await pt();ok('loose end lies inside',Object.values(q.cables).some(c=>c.to.loose&&c.to.within==='u'),JSON.stringify(Object.values(q.cables).at(-1)));
await key('Control+z');
// put a knob on the unit from inside
let k=await ctl(comp,'threshold');await p.mouse.click(...k,{button:'right'});await p.click('text=Put on Night Shift');await p.click('.lp-ties button:has-text("Pedal")');await p.waitForTimeout(300);
k=await ctl(comp,'on');await p.mouse.click(...k,{button:'right'});await p.click('text=Put on Night Shift');await p.click('.lp-ties button:has-text("Footswitch 1")');await p.waitForTimeout(300);
q=await pt();ok('tied',JSON.stringify(q.blocks.u.look.board.ties.pedal)===JSON.stringify([{block:comp,param:'threshold'}])&&q.blocks.u.look.board.ties.s1.length===1,JSON.stringify(q.blocks.u.look));
await p.locator('canvas').focus();await key('Escape');await p.waitForTimeout(200);if(await S(()=>t.floor().id==='u'&&!t.trip()))await key('Escape');await p.waitForTimeout(2300);ok('Esc goes out',await S(()=>t.floor().id)===null);

// controls outside
k=await ctl('u','s1');await p.mouse.click(...k);await p.waitForTimeout(1000);ok('footswitch switches',(await pt()).blocks[comp].params?.on===0);
k=await ctl('u','pedal');await drag(k,[k[0],k[1]+80]);let v=(await pt()).blocks[comp].params.threshold;ok('pedal moves it',v<-1,v);await key('Control+z');ok('one undo',(await pt()).blocks[comp].params?.threshold===undefined);
k=await ctl('u','k1');await p.mouse.click(...k);await p.waitForTimeout(200);await p.click('.lp-list button:has-text("Ratio")');await p.waitForTimeout(250);await p.click('.lp-list button:has-text("Attack")');await p.waitForTimeout(250);await key('Escape');
await drag(await ctl('u','k1'),[k[0],k[1]-50]);q=(await pt()).blocks[comp].params;ok('one knob, two settings',q.ratio>4&&q.attack!==undefined,JSON.stringify(q));
await p.mouse.click(...await ctl('u','k1'),{button:'right'});await p.click('text=Ratio: type a value');await p.keyboard.press('Control+a');await p.keyboard.type('20');await key('Enter');q=(await pt()).blocks[comp].params;ok('a typed value turns both',q.ratio===20&&q.attack===0.1,JSON.stringify(q));
await p.mouse.dblclick(...await ctl('u','k1'));await p.waitForTimeout(1200);ok('double click resets both',(await pt()).blocks[comp].params.ratio===undefined&&(await pt()).blocks[comp].params.attack===undefined);
await p.mouse.click(...await ctl('u','next'));await p.waitForTimeout(1500);console.log(JSON.stringify((await pt()).blocks.u.look),await S(()=>[...t.list().find(q=>q.id==='u').actions.keys()].join()));ok('page 2 has free knobs',await S(()=>t.list().find(q=>q.id==='u').actions.get('k6').does)==='tie');
// rename at the jack
c=await S(()=>{const q=t.list().find(q=>q.id==='u'),s=q.sockets.find(s=>s.title==='In'),v=t.view;return [(q.x+s.x-v.x)*v.scale,(q.y+17-v.y)*v.scale]});await p.mouse.dblclick(...c);await p.waitForTimeout(700);await p.keyboard.type('Strat');await key('Enter');await p.waitForTimeout(700);ok('renamed at the jack',(await pt()).blocks[inp].name==='Strat');

// signal at the jack
await p.waitForTimeout(700);await p.mouse.click(...c,{button:'right'});await p.click('text=Use for CV');await p.waitForTimeout(400);ok('CV at the jack',(await pt()).blocks[inp].look.signal==='cv'&&(await pt()).blocks[inp].look.port==='in');
await end()})().catch(e=>{console.log(e);process.exit(1)})
