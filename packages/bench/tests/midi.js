// The MIDI blocks on the bench. MIDI=<file> as for faster.js: the server's core has to read the same one.
const fs=require('fs');const open=require('./lib.js');
const B=(id,kind,x,y,m={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},...m}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a[0],port:a[1]},to:{block:b[0],port:b[1]}}});
(async()=>{
const file=process.env.MIDI;if(!file)throw Error('set MIDI');
const {p,S,reset,ok,ctl,end}=await open({width:1500,height:900});
const send=b=>{fs.writeFileSync(file+'.new',Buffer.from(b));fs.renameSync(file+'.new',file)};
const wait=ms=>p.waitForTimeout(ms);
/** A place on the screen of a block, from 0 to 1 from the upper left of this grip. */
const at=(id,grip,x,y)=>S(([id,grip,x,y])=>{t.survey();const q=t.list().find(q=>q.id===id),g=q.grips.find(g=>g.id===grip),v=t.view;return [(q.x+g.x+g.w*x-v.x)*v.scale,(q.y+g.y+g.h*y-v.y)*v.scale]},[id,grip,x,y]);
const notes=()=>S(()=>t.mirror.patch.blocks.r.config?.notes??[]);
const pull=async(a,z)=>{await p.mouse.move(...a);await wait(100);await p.mouse.down();for(let i=1;i<=5;i++)await p.mouse.move(a[0]+(z[0]-a[0])*i/5,a[1]+(z[1]-a[1])*i/5);await p.mouse.up();await wait(700)};
for(const body of ['module','pedal']){
  await reset([B('r','roll',0,0,{look:{body},params:{run:0}})]);await wait(800);
  // Two bars of 768 ticks, and 24 keys from C3 (48) up. Key 60 is the 13th from below.
  const row=k=>1-(k-48+0.5)/24, tick=n=>(n+1)/768;
  await pull(await at('r','notes',tick(96),row(60)),await at('r','notes',tick(96+50),row(60)));
  ok(body+' a note as long as it is pulled',JSON.stringify(await notes())==='[[60,96,72,100]]',JSON.stringify(await notes()));
  await pull(await at('r','notes',tick(120),row(60)),await at('r','notes',tick(120+192),row(64)));
  ok(body+' a note moves',JSON.stringify(await notes())==='[[64,288,72,100]]',JSON.stringify(await notes()));
  await pull(await at('r','notes',tick(288+69),row(64)),await at('r','notes',tick(288+69+48),row(64)));
  ok(body+' its end moves',JSON.stringify(await notes())==='[[64,288,120,100]]',JSON.stringify(await notes()));
  await p.keyboard.press('Control+z');await wait(600);
  ok(body+' undo',(await notes())[0]?.[2]===72,JSON.stringify(await notes()));
  await wait(700);const here=await at('r','notes',tick(300),row(64));
  await p.mouse.dblclick(...here);await wait(1400);
  ok(body+' two clicks remove it',(await notes()).length===0,JSON.stringify(await notes()));
  await p.mouse.dblclick(...await at('r','notes',tick(10),row(50)));await wait(700);
  ok(body+' two clicks in an empty place leave one',(await notes()).length===1,JSON.stringify(await notes()));
  await pull(await at('r','keys',0.5,0.5),await at('r','keys',0.5,0.5+12/24));
  ok(body+' the keys scroll',await S(()=>t.mirror.patch.blocks.r.params.bottom)===60,await S(()=>t.mirror.patch.blocks.r.params.bottom));
}
// A recording.
await reset([B('k','midi-in',-300,0),B('r','roll',0,0,{params:{record:1,bars:1}}),B('s','poly',0,300),B('o','midi-out',600,0)]);
await S(e=>t.mirror.edit(e),[C('1',['k','notes'],['r','midi']),C('2',['r','notes'],['s','midi']),C('3',['r','notes'],['o','midi'])]);await wait(1000);
send([0x90,62,90]);await wait(400);
ok('the synth plays what the roll hears',await S(()=>[...t.mirror.trace('s')].includes(62)));
send([0x80,62,0]);await wait(900);
const took=await notes();ok('it stays on the roll',took.length===1&&took[0][0]===62&&took[0][3]===90&&took[0][1]%24===0,JSON.stringify(took));
await p.waitForFunction(()=>[...t.mirror.trace('o')??[]].slice(1).includes(62),null,{timeout:4000}).then(()=>ok('and goes round',true),()=>ok('and goes round',false));
// Where it goes, and what leads.
const pick=async(id,label,text)=>{await S(id=>t.settings?.(id),id);return S(([label,text])=>{const l=document.querySelector(`select[aria-label="${label}"]`);if(!l)return null;const all=[...l.options].map(o=>o.textContent);const o=[...l.options].find(o=>o.textContent===text);if(o){l.value=o.value;l.dispatchEvent(new Event('change'))}return all},[label,text])};
const right=async id=>{const [x,y]=await S(id=>{t.survey();const q=t.list().find(q=>q.id===id),v=t.view;return [(q.x+q.w/2-v.x)*v.scale,(q.y+14-v.y)*v.scale]},id);await p.mouse.click(x,y,{button:'right'});await wait(300);await p.getByText('Settings',{exact:false}).first().click();await wait(400)};
await right('o');const all=await pick('o','Goes to','KeyStep');await wait(500);
ok('instruments to choose from',all?.join()==='Ableton and other apps,KeyStep,volca keys',all?.join());
ok('the choice stays',await S(()=>t.mirror.patch.blocks.o.config?.instrument)==='simulated.keystep');
await reset([B('c','clock',0,0),B('a','arp',300,0)]);await S(e=>t.mirror.edit(e),[C('1',['c','clockOut'],['a','clock'])]);await wait(600);
ok('with a clock in it, the arpeggio has no tempo of its own',await S(()=>!t.list().find(q=>q.id==='a').controls.some(c=>c.id==='tempo')));
// An app that leads, at 100 BPM.
for(let i=0;i<50;i++){send([i?0xF8:0xFA,0,0]);await wait(25)}
const trace=await S(()=>[...t.mirror.trace('c')]);ok('the clock follows an app',trace[3]===1,trace.join());
await end();process.exit()
})().catch(e=>{console.log('FAIL',e.message);process.exit(1)});
