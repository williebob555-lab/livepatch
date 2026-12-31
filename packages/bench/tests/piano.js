// The Keyboard module: played with the mouse and with the computer's keys, as 1V/Oct and as MIDI.
const B=(id,kind,name,x,params={},y=0)=>({edit:'addBlock',id,block:{kind,name,at:{x,y},params}});
let n=0;const C=(a,b)=>{const [f,o]=a.split('.'),[t,i]=b.split('.');return {edit:'addCable',id:'k'+n++,cable:{from:{block:f,port:o},to:{block:t,port:i}}}};
(async()=>{const q=await require('./lib.js')({width:1500,height:860});const {p,S,ok}=q;
await q.reset([B('k','keyboard','Keyboard',0),B('m','midi-in','MIDI In',350),B('o','oscillator','Oscillator',450),B('e','envelope','Envelope',610),B('v','vca','VCA',770),C('k.pitch','o.pitch'),C('k.gate','e.gate'),C('o.saw','v.in'),C('e.out','v.cv')]);await p.waitForTimeout(800);
const plays=()=>S(()=>t.mirror.reading('k')),until=async want=>{for(let i=0;i<60;i++){if(await plays()===want)return true;await p.waitForTimeout(50)}return false};
const look=id=>S(id=>{t.survey();const c=t.list().find(q=>q.id==='k').controls.find(c=>c.id===id);return {sunk:!!c.sunk,lit:c.lit.join()}},'key '+id);
const at=async(key,low=0)=>{const a=await q.ctl('k','key '+key);return [a[0],a[1]+low*await S(()=>t.view.scale)]};
const plain=(await look(60)).lit;
await p.mouse.move(...await at(60,50));await p.mouse.down();ok('a key plays while the mouse holds it',await until(60));let l=await look(60);ok('it goes down and lights up',l.sunk&&l.lit!==plain);
await p.mouse.move(...await at(64,50),{steps:4});ok('the mouse slides to another key',await until(64));await p.mouse.up();ok('and it ends when let go',await until(-1));
await p.mouse.click(...await at(61));await p.mouse.move(...await at(61));await p.mouse.down();ok('black keys lie over the white ones',await until(61));await p.mouse.up();await until(-1);
await p.mouse.click(...await q.ctl('k','hold'));await p.waitForTimeout(300);await p.mouse.click(...await at(55,50));ok('Hold keeps a note',await until(55));await p.waitForTimeout(300);l=await look(55);ok('which stays lit, but is not down',!l.sunk&&l.lit!==plain);
await p.mouse.click(...await at(55,50));ok('the same key ends it',await until(-1));await p.mouse.click(...await q.ctl('k','hold'));await p.waitForTimeout(300);
await p.keyboard.press('s');await p.waitForTimeout(200);ok('letters play nothing at first',await plays()===-1);
await p.mouse.click(...await q.ctl('k','type'));await p.keyboard.down('a');ok('with Type on they do',await until(48));await p.keyboard.down('w');ok('the newest key sounds',await until(49));await p.keyboard.up('w');ok('then the one before',await until(48));
await p.evaluate(()=>window.dispatchEvent(new Event('blur')));ok('all are let go when the window is left',await until(-1));await p.keyboard.up('a');
const octave=()=>S(()=>t.mirror.patch.blocks.k.params?.octave??0);const is=async want=>{for(let i=0;i<60;i++){if(await octave()===want)return true;await p.waitForTimeout(50)}return false};
await p.keyboard.press('x');await p.keyboard.press('x');ok('X is an octave up',await is(2));await p.waitForFunction(()=>t.mirror.undos.at(-1)?.[0].param==='octave'&&t.mirror.undos.at(-1)[0].value===1);await p.keyboard.press('Control+z');ok('and Ctrl+Z still undoes, one at a time',await is(1));
ok('A opens no library meanwhile',await S(()=>!document.querySelector('input:focus')));
await p.keyboard.press('Escape');await p.keyboard.press('d');await p.waitForTimeout(200);ok('Escape ends it',await plays()===-1);
const cables=()=>S(()=>Object.values(t.mirror.patch.cables).map(c=>`${c.from.block}.${c.from.port}>${c.to.block??''}.${c.to.port??''}`));
await q.drag(await q.jack('k:midi',0),await q.jack('m:midi',0));let c=await cables();ok('MIDI plugs into MIDI',c.includes('k.midi>m.midi'),c);
ok('and MIDI In says so',await S(()=>{t.survey();return t.list().find(q=>q.id==='m').words.some(w=>w.text==='MIDI cable')}));
await q.drag(await q.jack('k:velocity',0),await q.jack('m:midi',0));c=await cables();ok('CV does not',!c.includes('k.velocity>m.midi'),c);
await S(()=>t.mirror.edit([{edit:'removeBlock',id:'k'}]));ok('a keyboard that is gone does no harm',await S(()=>{t.survey();return !t.list().some(q=>q.id==='k')}));
await q.end()})()
