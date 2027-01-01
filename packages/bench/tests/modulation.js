// The XY Pad, Curves, Chance, Dice and the Quantizer: what a hand does on them, and that their screens follow the core. BODY=pedal for the pedals.
const look=process.env.BODY==='pedal'?{look:{body:'pedal'}}:{look:{body:'module'}};
const B=(id,kind,x,y,m={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},...look,...m}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a[0],port:a[1]},to:{block:b[0],port:b[1]}}});
(async()=>{const q=await require('./lib.js')({width:1500,height:850});const {p,S,ok,ctl,drag}=q;const wait=ms=>p.waitForTimeout(ms);const near=(a,b,d)=>Math.abs(a-b)<=d;
const read=(b,k)=>S(([b,k])=>{const x=t.mirror.patch.blocks[b];return x.params?.[k]??t.mirror.kind(x.kind).params.find(q=>q.id===k).default},[b,k]);
const points=b=>S(b=>{const x=t.mirror.patch.blocks[b],all=t.mirror.kind('curves').params;return Array.from({length:64},(_,i)=>x.params?.['point'+(i+1)]??all.find(q=>q.id==='point'+(i+1)).default)},b);
// A place on a screen that is drawn on, from 0 to 1 from the lower left.
const on=(b,x,y)=>S(([b,x,y])=>{t.survey();const q=t.list().find(q=>q.id===b),g=q.grips.find(g=>g.draws),v=t.view;return [(q.x+g.x+x*g.w-v.x)*v.scale,(q.y+g.y+(1-y)*g.h-v.y)*v.scale]},[b,x,y]);
// The picture and the core come after, later in software drawing.
const soon=async f=>{for(let i=0;i<60;i++){if(await f())return true;await wait(50)}return false};
const undo=async()=>{await p.keyboard.press('Control+z');await wait(350)};
const seen=async(b,ms=2500)=>{const all=new Set();for(let i=0;i<ms/60;i++){all.add(await S(b=>t.shown.get(b+' moving')?.past.look,b));await wait(60)}return all.size};
await q.reset([B('pad','xy',0,0),B('curve','curves',400,0),B('coin','chance',0,460),B('die','dice',300,460),B('notes','quantizer',600,460),B('l','lfo',-400,0,{params:{rate:4}}),B('n','noise',-400,460),
 C('a',['n','white'],['pad','a']),C('b',['n','pink'],['pad','b']),C('c',['l','square'],['coin','in']),C('d',['l','square'],['die','trigger']),C('e',['l','sine'],['notes','in'])]);await wait(900);

await drag(await on('pad',.5,.5),await on('pad',.9,.2));ok('the dot goes with the hand',near(await read('pad','x'),4,.15)&&near(await read('pad','y'),-3,.15),[await read('pad','x'),await read('pad','y')]);
await p.mouse.click(...await on('pad',.1,.9));await wait(400);ok('a click puts it there',near(await read('pad','x'),-4,.15)&&near(await read('pad','y'),4,.15),[await read('pad','x'),await read('pad','y')]);
let gains;ok('near A it is mostly A',await soon(async()=>{gains=await S(()=>[...t.mirror.trace('pad')]);return gains[2]>.95&&gains[3]<.2&&gains.slice(4).every(v=>v===0)}),gains.map(v=>v.toFixed(2)).join());
await undo();ok('which is one undo',near(await read('pad','x'),4,.15),await read('pad','x'));
await p.mouse.dblclick(...await on('pad',.3,.3));await wait(500);ok('a double click puts it in the middle',await soon(async()=>await read('pad','x')===0&&await read('pad','y')===0));
await p.mouse.move(...await on('pad',.3,.3));await wait(200);ok('the pointer is a cross there',await S(()=>[...document.querySelectorAll('canvas')].some(c=>c.style.cursor==='crosshair')));

const was=await points('curve');
await drag(await on('curve',.25,.9),await on('curve',.5,.1),3);let now=await points('curve');
ok('a curve is drawn, also where the hand was fast',near(now[16],4,.2)&&near(now[24],0,.3)&&near(now[32],-4,.2),[now[16],now[24],now[32]]);ok('and the rest stays',now.every((v,i)=>i>=16&&i<=32||near(v,was[i],.001)),now.flatMap((v,i)=>i<16||i>32?near(v,was[i],.001)?[]:[[i,v,was[i]].join(' ')]:[]).join());
await undo();ok('which is one undo',(await points('curve')).join()===was.join());
await p.keyboard.down('Shift');const path=[[.1,.5],[.4,.95],[.7,.05],[.9,.5]];for(const [i,[x,y]] of path.entries()){await p.mouse.move(...await on('curve',x,y));if(!i)await p.mouse.down()}await p.mouse.up();await p.keyboard.up('Shift');await wait(400);
now=await points('curve');ok('with Shift it is a straight line',now.slice(8,57).every(v=>Math.abs(v)<.2),now.slice(8,57).join());
await p.mouse.move(...await on('curve',.2,.8));await p.mouse.down();await p.mouse.move(...await on('curve',.6,.2));await p.keyboard.press('Escape');await p.mouse.up();await wait(400);ok('Escape takes a stroke back',(await points('curve')).join()===now.join());
await p.mouse.click(...await on('curve',.5,.5),{button:'right'});await wait(200);await p.getByText('Start from a ramp up').click();ok('its menu has shapes to start from',await soon(async()=>{now=await points('curve');return now[0]===-5&&now[63]===5&&near(now[32],0,.2)}),[now[0],now[32],now[63]]);
ok('the light runs along it',await seen('curve',1200)>8);
ok('time is in seconds',await S(()=>t.list().find(q=>q.id==='curve').actions.has('time')));
await S(e=>t.mirror.edit(e),[C('k',['l','square'],['curve','clock'])]);await wait(400);ok('and in ticks with a clock',await S(()=>{const a=t.list().find(q=>q.id==='curve').actions;return a.has('length')&&!a.has('time')}));

ok('Chance shows its gates',await seen('coin')>6);ok('Dice shows its throws',await seen('die')>6);ok('the Quantizer its notes',await seen('notes')>6);
await S(()=>t.mirror.edit([{edit:'removeCable',id:'d'}]));await wait(1200);const count=()=>S(()=>t.mirror.trace('die')[0]);const n0=await count();
for(let i=0;i<2;i++){await p.mouse.click(...await ctl('die','roll'));await wait(400)}await soon(async()=>await count()-n0>=2);await wait(500);ok('the hand rolls once each time',await count()-n0===2,[n0,await count()]);

const tones=()=>S(()=>{const b=t.mirror.patch.blocks.notes,all=t.mirror.kind('quantizer').params;return Array.from({length:12},(_,i)=>b.params?.['tone'+(i+1)]??all.find(q=>q.id==='tone'+(i+1)).default).join('')});
const title=()=>S(()=>{t.survey();return t.list().find(q=>q.id==='notes').words.find(w=>w.part==='screen'&&w.text.length>2).text});
ok('it starts in C minor pentatonic',await title()==='C minor pentatonic',await title());
await p.mouse.click(...await ctl('notes','scale 1'));await wait(400);ok('the next scale is a click away',await soon(async()=>await title()==='C major pentatonic'&&await tones()==='101010010100'),[await title(),await tones()]);await p.mouse.click(...await ctl('notes','scale -1'));await wait(400);ok('and so is the one before',await soon(async()=>await title()==='C minor pentatonic'),await title());
await S(()=>t.mirror.edit([{edit:'setParam',id:'notes',param:'root',value:9}]));await wait(400);ok('another root moves the scale',await soon(async()=>await title()==='A minor pentatonic'),await title());
// D sharp is the 7th tone from A: with it the scale is the blues.
const key=await S(()=>{const q=t.list().find(q=>q.id==='notes');const w=q.words.find(w=>w.part==='notes'&&w.text==='D#');return q.controls.find(c=>c.x===w.x&&c.y===w.y).id});await p.mouse.click(...await ctl('notes',key));await wait(400);ok('a key adds its note, whatever the root is',await soon(async()=>await title()==='A blues'),[key,await title()]);
await S(()=>t.mirror.edit([{edit:'setParam',id:'l',param:'rate',value:.5}]));let wrong=0;for(let i=0;i<30;i++){const n=await S(()=>t.mirror.trace('notes')[1]);if(![0,3,5,6,7,10].includes(((Math.round(n)-9)%12+12)%12))wrong++;await wait(60)}ok('only notes of it come out',!wrong,wrong);
await p.screenshot({path:process.env.SHOT||'/tmp/modulation.png'});
await q.end()})();
