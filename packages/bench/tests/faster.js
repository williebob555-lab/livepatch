// Copies with their cables, and a MIDI controller that turns things. The server's core needs LIVEPATCH_SIMULATE_MIDI=$MIDI,
// a file that this test writes messages into.
const fs=require('fs');const FILE=process.env.MIDI;
if(!FILE)throw Error('Set MIDI to the file that the core of the server reads (LIVEPATCH_SIMULATE_MIDI).');
const B=(id,kind,name,x,params={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y:0},params}});
const C=(id,a,b,more={})=>{const [f,o]=a.split('.');const [t,i]=b.split('.');return {edit:'addCable',id,cable:{from:{block:f,port:o},to:i[0]==='='?{block:t,param:i.slice(1)}:{block:t,port:i},...more}}};
(async()=>{const q=await require('./lib.js')({width:1500,height:860},+process.env.DSF||1);const {p,S,ok}=q;const wait=n=>p.waitForTimeout(n);
const patch=()=>S(()=>t.mirror.patch);const key=async k=>{await p.keyboard.press(k);await wait(700)};
const turn=async(...all)=>{fs.writeFileSync(FILE+'.new',Buffer.from(all.flat()));fs.renameSync(FILE+'.new',FILE);await wait(350)};
const soon=async f=>{for(let i=0;i<40;i++){if(await f())return true;await wait(100)}return false};
const three=[B('o','oscillator','Oscillator',0),B('f','filter','Filter',200,{cutoff:900}),B('l','lfo','LFO',400),B('v','vca','VCA',600),C('1','o.saw','f.in'),C('2','l.sine','f.=cutoff',{amount:.3,highest:4000}),C('3','f.out','v.in')];
await q.reset(three);await wait(500);
const pickAll=ids=>S(ids=>{t.survey();const v=t.view,l=t.list().filter(q=>ids.includes(q.id));return l.map(q=>[(q.x+q.w/2-v.x)*v.scale,(q.y+9-v.y)*v.scale])},ids);
const pick=async ids=>{await key('Escape');const at=await pickAll(ids);for(let i=0;i<at.length;i++){if(i)await p.keyboard.down('Shift');await p.mouse.click(...at[i]);if(i)await p.keyboard.up('Shift')}await wait(200)};
await pick(['o','f','l']);await key('Control+d');let now=await patch();const kinds=n=>Object.values(n.blocks).map(b=>b.kind).sort().join();
ok('three blocks are doubled',kinds(now)==='filter,filter,lfo,lfo,oscillator,oscillator,vca',kinds(now));
const fresh=Object.entries(now.cables).filter(([k])=>!'123'.includes(k)).map(([,c])=>c);const cv=fresh.find(c=>c.to.param);const twin=Object.keys(now.blocks).find(k=>k!=='f'&&now.blocks[k].kind==='filter');
ok('with the cables between them, and not the one that leads away',fresh.length===2,JSON.stringify(fresh));
ok('CV goes to the copy, as far as before',cv?.to.block===twin&&cv.amount===.3&&cv.highest===4000);ok('and knobs stand the same',now.blocks[twin].params.cutoff===900);
await key('Control+z');ok('one undo takes all of it back',Object.keys((await patch()).blocks).length===4&&Object.keys((await patch()).cables).length===3);
await pick(['o','f']);await key('Control+x');ok('cut takes them away',await soon(async()=>kinds(now=await patch())==='lfo,vca'&&!Object.keys(now.cables).length),kinds(now));
await p.mouse.move(500,600);await key('Control+v');ok('and they come back where the pointer is, still connected',await soon(async()=>kinds(now=await patch())==='filter,lfo,oscillator,vca'&&Object.keys(now.cables).length===1));
await key('Control+v');ok('as often as one likes',await soon(async()=>kinds(await patch())==='filter,filter,lfo,oscillator,oscillator,vca'));

await q.reset([B('f','filter','Filter',0,{cutoff:900}),B('e','eq','EQ',300),B('v','vca','VCA',620)]);await wait(500);
const learn=async(id,c)=>{await key('Escape');await p.mouse.click(...await q.ctl(id,c),{button:'right'});await wait(150);await p.click('text=Turn it with a MIDI controller');await wait(400)};
const param=(id,k)=>S(([id,k])=>t.mirror.patch.blocks[id].params?.[k],[id,k]);const text=()=>p.locator('.lp-jack').innerText();
await learn('f','cutoff');ok('it asks for a knob',/Move a knob, fader or pad on KeyStep/.test(await text()),await text());
await turn([0xB0,21,40]);ok('moving one ties it',/CC 21 on KeyStep/.test(await text())&&Object.values((await patch()).bindings).length===1,await text());ok('which turns nothing yet',await param('f','cutoff')===900);
if(process.env.SHOT)await p.screenshot({path:process.env.SHOT});
await turn([0xB0,21,127]);const high=await param('f','cutoff');await turn([0xB0,21,0]);const low=await param('f','cutoff');ok('then it turns from end to end',high>15000&&low<50,`${low} ${high}`);
await p.fill('[aria-label^="All the way up"]','2 k');await p.keyboard.press('Enter');await soon(()=>S(()=>Object.values(t.mirror.patch.bindings)[0].highest===2000));await turn([0xB0,21,127]);ok('or only as far as one says',await soon(async()=>await param('f','cutoff')===2000),await param('f','cutoff'));
await key('Escape');const undo=await S(()=>t.mirror.undos.length);await turn([0xB0,21,64]);ok('its turning is no step to undo',await S(()=>t.mirror.undos.length)===undo);
await learn('e','on');await turn([0x90,36,100]);ok('a pad flips a switch',/Note 36 on KeyStep/.test(await text())&&await p.getAttribute('text=Each press flips it','aria-pressed')==='true');await turn([0x80,36,0]);
await turn([0x90,36,100],[0x80,36,0]);const off=await param('e','on');await turn([0x90,36,100],[0x80,36,0]);ok('off, and on again',off===0&&await param('e','on')===undefined,off);
await p.click('text=On while held');await soon(()=>S(()=>Object.values(t.mirror.patch.bindings).every(b=>!b.flips)));await turn([0x80,36,0]);const up=await soon(async()=>await param('e','on')===0);await turn([0x90,36,100]);ok('or is on while it is held',up&&await soon(async()=>await param('e','on')===undefined));
await key('Escape');await learn('v','level').catch(()=>{});await key('Escape');await turn([0xB0,22,5]);ok('Escape ends the waiting',Object.values((await patch()).bindings).length===2);
await turn([0xB0,21,127]);ok('and the others turn again',await param('f','cutoff')===2000);
await p.mouse.click(...await q.ctl('f','cutoff'),{button:'right'});await wait(150);await p.click('text=MIDI controller…');await wait(300);await p.click('[aria-label^="Remove CC 21"]');await wait(500);ok('it can be untied',Object.values((await patch()).bindings).length===1);
await key('Escape');await S(()=>t.mirror.edit([{edit:'removeBlock',id:'e'}]));ok('and goes with its block',!Object.values((await patch()).bindings??{}).length);
await q.end()})().catch(e=>{console.log(e.stack.slice(0,900));process.exit(1)})
