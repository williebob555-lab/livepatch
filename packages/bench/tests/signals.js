// Kinds of signal: which jack is for what, that lights follow the sound, the picture at the pointer, and levels in volts and percent.
const B=(id,kind,x,y,m={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},...m}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a[0],port:a[1]},to:{block:b[0],port:b[1]}}});
(async()=>{const q=await require('./lib.js')({width:1200,height:760});const {p,S,ok,jack,ctl}=q;
const until=async f=>{for(let i=0;i<50;i++){if(await f())return true;await p.waitForTimeout(100)}return false};
await q.reset([B('keys','keyboard',0,0),B('seq','sequencer',330,0),B('osc','oscillator',0,300),B('pam','pamela',230,300),B('maths','maths',330,300),B('in','midi-in',560,300),B('g','gain',800,300),B('comp','compressor',960,300),
 C('midi',['keys','midi'],['in','midi']),C('pitch',['seq','pitch'],['osc','pitch']),C('sound',['osc','saw'],['g','in']),C('on',['g','out'],['comp','in'])]);
await S(()=>t.mirror.edit([{edit:'addBlock',id:'mix',block:{kind:'mixer',name:'Mixer',at:{x:800,y:-330},strips:[{id:'a',name:''}],mixes:[{id:'main',name:'Main',channels:2}]}}]));
await S(()=>t.fit());await p.waitForTimeout(400);
const of=j=>S(j=>{t.survey();return t.sockets.get(j)?.socket.carries},j);
for(const [j,want] of Object.entries({'keys:midi':'midi','keys:pitch':'pitch','keys:gate':'gate','keys:velocity':'cv','seq:clock':'clock','seq:clockOut':'clock','seq:reset':'gate','osc:saw':'audio','osc:fm':'cv','osc:pitch':'pitch','pam:clock':'clock','pam:out1':'cv','maths:trigger1':'gate','maths:cycleCv1':'gate','maths:riseCv1':'cv','maths:eoc':'gate','in:midi':'midi','g:in':'audio','mix:strip.a/in':'audio'}))ok(`${j} is for ${want}`,await of(j)===want,await of(j));
const none=await S(()=>{t.survey();return [...t.sockets].filter(([,q])=>!q.socket.net&&!q.socket.carries).map(([id])=>id)});ok('every jack has a kind',!none.length,none.join());
const light=id=>S(id=>t.shown.get(id+' light')?.level??0,id);
ok('the cable with sound lights up',await until(async()=>await light('sound')>0.5),await light('sound'));
ok('a pitch has a light that stays',await until(async()=>await light('pitch')>=0.4),await light('pitch'));
ok('no light for MIDI without notes',await light('midi')===0);
await S(()=>t.mirror.edit([{edit:'removeCable',id:'sound'}]));
ok('without sound the next cable goes dark',await until(async()=>await light('on')<0.05),await light('on'));
await S(c=>t.mirror.edit([c]),C('sound',['osc','saw'],['g','in']));
// The picture at the pointer.
const card=()=>S(()=>{const c=document.querySelector('.lp-scope');return !c?null:{text:c.textContent,box:c.getBoundingClientRect().toJSON(),through:getComputedStyle(c).pointerEvents}});
await p.mouse.move(5,300);await p.waitForTimeout(200);ok('nothing at the pointer at first',await card()===null);
const at=await jack('osc:pitch',0);await p.mouse.move(...at);await p.waitForTimeout(120);ok('nor at once on a jack',await card()===null);
ok('resting there tells',await until(async()=>/Pitch, 1V\/oct.*V/.test((await card())?.text??'')),JSON.stringify(await card()));
const k=await card();const top=await S(()=>document.querySelector('canvas').getBoundingClientRect().top);
ok('beside the jack, and the mouse goes through it',k.through==='none'&&!(at[0]>k.box.x&&at[0]<k.box.x+k.box.width&&at[1]+top>k.box.y&&at[1]+top<k.box.y+k.box.height));
await p.mouse.move(...await jack('pam:clock',0));ok('a jack with nothing in it says what it is for',await until(async()=>/^Clock/.test((await card())?.text??'')),(await card())?.text);
await p.mouse.move(5,300);ok('and it goes again',await until(async()=>await card()===null));
// Levels in volts and percent: another way to write the same values.
const words=()=>S(()=>JSON.stringify(t.list().map(g=>g.words.map(w=>w.text))));
const kept=()=>S(()=>JSON.stringify(t.mirror.patch));
await S(()=>t.mirror.edit([{edit:'setParam',id:'g',param:'gain',value:-6},{edit:'setParam',id:'comp',param:'threshold',value:-20}]));await p.waitForTimeout(300);
const before=await kept(),spoken=await words();ok('decibels at first',/ dB/.test(spoken));
const choose=async text=>{await p.mouse.click(...await ctl('g','gain'),{button:'right'});await p.getByText(text,{exact:true}).click();await p.waitForTimeout(400)};
await choose('Show levels in volts and percent');
const now=await words();ok('no decibels are left',!/\bdB\b/.test(now),now.match(/.{60}\bdB\b.{20}/)?.[0]);ok('a gain of -6 dB is 50 %',now.includes('"50 %"'));ok('a threshold of -20 dB is 1 V',now.includes('1.0 V'));
ok('no value has changed',await kept()===before);
const gain=()=>S(()=>t.mirror.patch.blocks.g.params.gain);
const type=async text=>{await p.mouse.click(...await ctl('g','gain'),{button:'right'});await p.getByText(/type a value/).click();await p.keyboard.press('Control+A');await p.keyboard.type(text);await p.keyboard.press('Enter');await p.waitForTimeout(300);return gain()};
let v=await type('200');ok('200 is twice as loud',Math.abs(v-6.02)<0.01,v);v=await type('50%');ok('50% is half',Math.abs(v+6.02)<0.01,v);v=await type('-12');ok('-12 is still in decibels',v===-12,v);v=await type('3 dB');ok('and so is 3 dB',v===3,v);v=await type('0');ok('0 is as low as it goes',v===await S(()=>t.mirror.kind('gain').params.find(p=>p.id==='gain').min),v);
await S(()=>t.mirror.edit([{edit:'setParam',id:'g',param:'gain',value:-6}]));await p.waitForTimeout(300);
await choose('Show levels in dB');ok('and back',await words()===spoken&&await kept()===before);
v=await type('50%');ok('percent can be typed here too',Math.abs(v+6.02)<0.01,v);
await q.end()})().catch(e=>{console.log('FAIL',e);process.exit(1)});
