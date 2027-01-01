// The Sampler: a file is dropped on it, and everything that a hand can do on its screen. BODY=pedal for the pedal.
const B=(id,kind,x,y,m={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},...m}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a[0],port:a[1]},to:{block:b[0],port:b[1]}}});
// A WAV file with four drums in a second.
const wav=()=>{const n=48000,b=Buffer.alloc(44+2*n);b.write('RIFF');b.writeUInt32LE(36+2*n,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(n,24);b.writeUInt32LE(2*n,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(2*n,40);
 for(let i=0;i<n;i++){const t=i%12000/48000;b.writeInt16LE(Math.round(26000*Math.sin(2*Math.PI*200*t)*Math.exp(-t*25)),44+2*i)}return b.toString('base64')};
(async()=>{const q=await require('./lib.js')({width:1100,height:700});const {p,S,ok,ctl,drag}=q;const body=process.env.BODY==='pedal'?{look:{body:'pedal'}}:{};
const near=(a,b,d)=>Math.abs(a-b)<=d;const wait=async(f,a)=>{try{await p.waitForFunction(f,a,{timeout:5000});return true}catch{return false}};
await q.reset([B('n','oscillator',-320,0),B('s','sampler',0,0,body),C('c',['n','sine'],['s','in'])]);await p.waitForTimeout(400);
const block=()=>S(()=>t.mirror.patch.blocks.s);const read=async k=>(await block()).params?.[k];const undo=async()=>{await p.keyboard.press('Control+z');await p.waitForTimeout(300)};
const told=()=>S(()=>{const a=Array.from(t.mirror.trace('s')??[]);return {state:a[0],long:a[1],cuts:a.slice(3,3+a[2]),voices:Array.from({length:32},(_,i)=>[a[67+2*i],a[68+2*i]]).filter(v=>v[0]>=0)}});
// A place on the picture, from its upper left.
const at=(x,y=.5)=>S(([x,y])=>{t.survey();const g=t.list().find(q=>q.id==='s'),m=g.touches,v=t.view;return [(g.x+m.x+x*m.w-v.x)*v.scale,(g.y+m.y+y*m.h-v.y)*v.scale]},[x,y]);
const drop=(data,name,[x,y])=>S(([data,name,x,y])=>{const d=new DataTransfer();d.items.add(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],name));const on=document.querySelector('canvas'),r=on.getBoundingClientRect(),o={bubbles:true,cancelable:true,dataTransfer:d,clientX:r.left+x,clientY:r.top+y};on.dispatchEvent(new DragEvent('dragover',o));on.dispatchEvent(new DragEvent('drop',o))},[data,name,x,y]);
ok('a new one is empty',await wait(()=>t.mirror.trace('s')?.[0]===0));
const chooser=p.waitForEvent('filechooser',{timeout:3000}).catch(()=>null);await p.mouse.click(...await at(.5));ok('a click on the empty screen asks for a file',!!await chooser);
await drop(Buffer.from('no sound').toString('base64'),'notes.txt',await at(.5));ok('what is no sound is refused in words',await wait(()=>document.body.innerText.includes('notes.txt is no sound')));
await drop(wav(),'Four drums.wav',await at(.5));ok('a file that is dropped is on it',await wait(()=>t.mirror.trace('s')?.[0]===1),await told());
ok('under its own name',/^Four drums-[0-9a-f]{8}\.wav$/.test((await block()).config?.sample),(await block()).config);
await p.mouse.click(...await ctl('s','mode 1'));ok('a key picks how it plays',await wait(()=>t.mirror.patch.blocks.s.params?.mode===1&&t.mirror.trace('s')[2]===4),await told());
// It plays as long as the hand holds it, and a little longer.
await S(()=>t.mirror.edit([{edit:'setParam',id:'s',param:'loop',value:1}]));await p.waitForTimeout(200);
await p.mouse.move(...await at(.6,.4));await p.mouse.down();await wait(()=>t.mirror.trace('s')[67]>=0);let v=(await told()).voices;ok('a press on a slice plays it',v.length===1&&v[0][1]===2&&v[0][0]>=.49&&v[0][0]<=.76,v);await p.mouse.up();ok('until it is let go',await wait(()=>t.mirror.trace('s')[67]<0),(await told()).voices);
ok('and the block stays where it is',(await block()).at.x===0);
await drag(await at(.5,.8),await at(.6,.8));let cuts=(await block()).config.cuts;ok('a cut goes with the hand, and all are by hand then',await read('cut')===5&&cuts?.length===4&&near(cuts[2],.6,.01)&&near(cuts[1],.25,.01),cuts);
await undo();ok('one drag is one undo',!(await block()).config.cuts&&await read('cut')===undefined,(await block()).config);await p.waitForTimeout(300);
await p.mouse.dblclick(...await at(.37,.5));await p.waitForTimeout(500);cuts=(await block()).config.cuts;ok('a double click adds a cut',cuts?.length===5&&near(cuts[2],.37,.01),cuts);ok('which is heard',await wait(()=>t.mirror.trace('s')[2]===5));
await p.mouse.dblclick(...await at(.75,.9));await p.waitForTimeout(500);cuts=(await block()).config.cuts;ok('and on a cut takes it away',cuts?.length===4&&near(cuts[3],.5,.01),cuts);
await drag(await at(1,.1),await at(.8,.1));ok('the end goes with the hand',near(await read('end'),80,1),await read('end'));await drag(await at(0,.1),await at(.1,.1));ok('and the start',near(await read('start'),10,1),await read('start'));
await drop(wav(),'Again.wav',await at(.5));await wait(()=>t.mirror.patch.blocks.s.config.sample.startsWith('Again'));const b=await block();ok('another file starts afresh',b.config.cuts===undefined&&b.params.end===undefined&&b.params.start===undefined&&b.params.cut===undefined&&b.params.mode===1,b);
await undo();await wait(()=>t.mirror.patch.blocks.s.config.sample.startsWith('Four'));ok('and one undo brings the one before back',(await block()).config.sample.startsWith('Four')&&near(await read('end'),80,1)&&(await block()).config.cuts?.length===4,await block());
await p.mouse.click(...await ctl('s','mode 2'));await p.waitForTimeout(400);await drag(await at(.1+.7*.25,.3),await at(.45,.3));ok('the place of a cloud goes with the hand',near(await read('position'),50,2),await read('position'));
await p.mouse.move(...await at(.7,.5));await p.mouse.down();await p.waitForTimeout(700);v=(await told()).voices;await p.mouse.up();ok('and a press plays grains',v.length>1&&v.every(g=>g[1]<=1),v.length);
if(process.env.SHOT)await p.screenshot({path:process.env.SHOT});
const names=()=>S(()=>t.list().find(q=>q.id==='s').controls.map(c=>c.id).join());ok('each way has its own knobs',(await names()).includes('density')&&!(await names()).includes('hits'),await names());
const before=(await block()).config.sample;await p.mouse.click(...await ctl('s','record'));ok('it records',await wait(()=>t.mirror.trace('s')[0]===2));await p.waitForTimeout(700);await p.mouse.click(...await ctl('s','record'));
ok('and has that then',await wait(was=>t.mirror.patch.blocks.s.config.sample.startsWith('Recording-')&&t.mirror.trace('s')[0]===1,before),(await block()).config);
const n=await S(()=>Object.keys(t.mirror.patch.blocks).length);await drop(wav(),'New one.wav',[60,600]);ok('on the empty bench a file makes a new Sampler',await wait(n=>Object.keys(t.mirror.patch.blocks).length===n+1&&Object.values(t.mirror.patch.blocks).some(b=>b.name==='New one'&&b.config.sample),n));
await q.end()})();
