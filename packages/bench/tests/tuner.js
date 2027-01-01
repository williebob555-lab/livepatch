// The Tuner: what it says of notes that are known, all its pictures, and the one thing on its screen that can be dragged.
const B=(id,kind,x,y,m={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},...m}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a[0],port:a[1]},to:{block:b[0],port:b[1]}}});
(async()=>{const q=await require('./lib.js')({width:1000,height:620});const {p,S,ok,ctl}=q;const body=process.env.BODY==='module'?{look:{body:'module'}}:{};
await q.reset([B('o','oscillator',-400,0,{params:{frequency:110}}),B('t','tuner',0,0,body),C('c',['o','saw'],['t','in'])]);
const set=(id,o)=>S(([id,o])=>t.mirror.edit(Object.entries(o).map(([param,value])=>({edit:'setParam',id,param,value}))),[id,o]);
const read=k=>S(k=>t.mirror.patch.blocks.t.params?.[k]??t.mirror.kind('tuner').params.find(q=>q.id===k).default,k);
// What its screen shows right now, from the picture that the bench keeps.
const look=()=>S(()=>t.shown.get('t moving')?.past.look??'');
const until=async f=>{for(let i=0;i<60;i++){if(f(await look()))return true;await p.waitForTimeout(100)}return false};
ok('it names the note',await until(l=>l.startsWith('A2,0.0 cents,110.00 Hz')),await look());
await set('o',{frequency:110*2**(20/1200)});ok('and how far it is off',await until(l=>/^A2,\+(19\.9|20\.\d) cents/.test(l)),await look());
await set('t',{transpose:1});ok('another name for it, with a sharp',await until(l=>l.startsWith('A#2')),await look());
await set('t',{flats:1});ok('or a flat',await until(l=>l.startsWith('Bb2')),await look());
await set('t',{a4:440*2**(20/1200),transpose:0,flats:0});ok('another A4 makes it right',await until(l=>/^A2,[+−]?0\.\d cents/.test(l)),await look());
await set('t',{a4:440});
const moving=[];
for(let view=0;view<5;view++){await set('t',{view});await p.waitForTimeout(500);const seen=new Set();for(let i=0;i<8;i++){seen.add(await look());await p.waitForTimeout(90)}moving.push(seen.size);
 const at=await S(()=>{t.survey();const g=t.list().find(q=>q.id==='t'),h=g.grips.find(h=>h.id==='tolerance'),v=t.view;return h&&[(g.x+h.x+h.grip.at[0]*h.w-v.x)*v.scale,(g.y+h.y+(1-h.grip.at[1])*h.h-v.y)*v.scale]});
 if(at){const before=await read('tolerance');await p.mouse.move(...at);await p.mouse.down();const by=view===4?[0,-9]:[12,2];for(let i=1;i<=4;i++)await p.mouse.move(at[0]+by[0]*i/4,at[1]+by[1]*i/4);await p.mouse.up();await p.waitForTimeout(200);ok(`picture ${view}: its edge widens what is in tune`,await read('tolerance')>before+1,await read('tolerance'));await set('t',{tolerance:5})}}
ok('stripes and the line of time go on, the rest stands still',moving[1]>2&&moving[4]>2&&[0,2,3].every(i=>moving[i]<=3),moving.join());
await set('t',{view:0});await p.mouse.click(...await ctl('t','mute'));await p.waitForTimeout(300);ok('mute',await read('mute')===1&&(await look()).startsWith('A2'));
await S(()=>t.mirror.edit([{edit:'removeCable',id:'c'}]));ok('without sound it says nothing',await until(l=>l.startsWith('– ')),await look());
await q.end()})();
