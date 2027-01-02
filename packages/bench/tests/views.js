// The Scope, the Spectrum, the Stereo View and the Visualizer: what they show of sounds that are known, and that they rest in silence.
const B=(id,kind,x,y,m={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},...m}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a[0],port:a[1]},to:{block:b[0],port:b[1]}}});
(async()=>{const q=await require('./lib.js')({width:1200,height:700});const {p,S,ok,ctl,drag}=q;const body=process.env.BODY==='module'?{look:{body:'module'}}:{};
const wrong=[];p.on('pageerror',e=>wrong.push(e.message));p.on('console',m=>/shader|webgl|error/i.test(m.text())&&m.type()==='error'&&wrong.push(m.text()));
await q.reset([B('o','oscillator',-400,0,{params:{frequency:220}}),B('s','scope',0,0,{...body,params:{time:.01}}),B('f','spectrum',400,0,body),B('t','stereo-view',0,360,body),B('z','visualizer',400,360,body),
 C('1',['o','sine'],['s','a']),C('2',['o','saw'],['s','b']),C('3',['o','sine'],['f','in']),C('4',['o','sine'],['t','in']),C('5',['o','sine'],['z','in'])]);
await S(()=>{t.view={...t.view,x:-60,y:-60,scale:.9};t.touch('gear','words','cables','marks')});
const set=(id,o)=>S(([id,o])=>t.mirror.edit(Object.entries(o).map(([param,value])=>({edit:'setParam',id,param,value}))),[id,o]);
const read=(id,k)=>S(([id,k])=>t.mirror.patch.blocks[id].params?.[k],[id,k]);
const look=id=>S(id=>t.shown.get(id+' moving')?.past.look??'',id);
const until=async f=>{for(let i=0;i<80;i++){if(await f())return true;await p.waitForTimeout(100)}return false};
const moves=async id=>{const seen=new Set();for(let i=0;i<10;i++){seen.add(await look(id));await p.waitForTimeout(90)}return seen.size};
ok('the Scope reads the height and the frequency',await until(async()=>/(9\.9|10\.0) V,(9\.\d|10\.0) V,(219\.[89]|220\.[012]) Hz,10\.0 ms/.test(await look('s'))),await look('s'));
ok('the Spectrum names the strongest note',await until(async()=>/A3 +220 Hz/.test(await look('f'))),await look('f'));
ok('one signal on both sides is mono',await until(async()=>/^\S+ 1\.00 /.test(await look('t'))),await look('t'));
for(const [id,k,n] of [['s','layout',3],['f','style',3],['z','scene',4]])for(let i=0;i<n;i++){await set(id,{[k]:i});await p.waitForTimeout(400);const l=await look(id);ok(`${id}: ${k} ${i} is drawn`,l.length>10&&l!=='rests'&&!wrong.length,l.slice(0,90)+wrong.join())}
ok('the Visualizer moves',await moves('z')>4);
await set('s',{layout:0});await set('f',{style:0});await p.waitForTimeout(300);
const grip=await S(()=>{t.survey();const g=t.list().find(q=>q.id==='s'),h=g.grips.find(h=>h.id==='trigger'),v=t.view;return [(g.x+h.x+h.grip.at[0]*h.w-v.x)*v.scale,(g.y+h.y+(1-h.grip.at[1])*h.h-v.y)*v.scale]});
await drag(grip,[grip[0],grip[1]-15]);ok('the trigger is dragged on the screen',await read('s','trigger')>.5,await read('s','trigger'));
const screen=await S(()=>{t.survey();const g=t.list().find(q=>q.id==='z'),v=t.view;return [(g.x+g.w/2-v.x)*v.scale,(g.y+90-v.y)*v.scale]});
await set('z',{scene:3});await p.waitForTimeout(300);await p.mouse.click(...screen);ok('a click on the picture shows the next one, and the first after the last',await until(async()=>await read('z','scene')===0),await read('z','scene'));
await p.mouse.move(5,690);
for(const id of ['s','f'])await p.mouse.click(...await ctl(id,'hold'));
ok('both are held',await until(async()=>await read('s','hold')===1&&await read('f','hold')===1&&/Held/.test(await look('s'))&&/Held/.test(await look('f'))));
await set('o',{frequency:330});await p.waitForTimeout(400);ok('and stand still while the sound goes on',await moves('s')===1&&await moves('f')===1);
await set('s',{hold:0});await set('f',{hold:0});ok('until they are let go',await until(async()=>/E4 +330 Hz/.test(await look('f'))),await look('f'));
await S(()=>t.mirror.edit(['1','2','3','4','5'].map(id=>({edit:'removeCable',id}))));
for(let scene=0;scene<4;scene++){await set('z',{scene});await until(async()=>(await look('z')).startsWith(scene+' '));await p.waitForTimeout(300);
 const goes=()=>S(()=>t.shown.get('z moving')?.past.goes);ok(`in silence it comes to rest, scene ${scene}`,await until(async()=>!await goes())&&await moves('z')===1&&!await goes(),await look('z'))}
// Another kind under the same name, as in another workspace: what one remembers is not for the other.
for(const kind of ['spectrum','stereo-view','visualizer','scope','visualizer']){await q.reset([B('z',kind,0,0,body)]);await p.waitForTimeout(300)}
ok('no errors',!wrong.length,wrong.join());
await q.end()})();
