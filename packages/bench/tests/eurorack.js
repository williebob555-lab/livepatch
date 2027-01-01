// The modules after real ones: every jack and setting is on the panel, and their buttons, lamps and screens work.
const B=(id,kind,x,y,more={})=>({edit:'addBlock',id,block:{kind,name:id,at:{x,y},...more}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a[0],port:a[1]},to:{block:b[0],port:b[1]}}});
(async()=>{const q=await require('./lib.js')({width:1400,height:860});const {p,S,ok,reset,ctl}=q;const wait=ms=>p.waitForTimeout(ms);
const kinds=['maths','plaits','clouds','ripples','sto','pamela'];
// What has no control of its own: two settings of Plaits, and what the BLEND knob and the screen of Pamela's go through.
const hidden={plaits:['model','colour','decay'],clouds:['blend','spread','feedback','reverb'],pamela:null};
await reset(kinds.map((k,i)=>B(k,k,i*220,0)));await wait(600);
for(const k of kinds){const r=await S(k=>{t.survey();const g=t.list().find(q=>q.id===k),kind=t.mirror.kind(k);const near=(a,b,d)=>Math.hypot(a.x-b.x,a.y-b.y)<d;const s=g.sockets;
 const held=g.controls.filter(c=>c.model!=='bare');
 return {none:kind.ports.filter(q=>!s.some(j=>j.id===k+':'+q.id)).map(q=>q.id),params:kind.params.map(q=>q.id).filter(id=>![...g.actions.values()].some(a=>a.does==='param'&&a.param===id)),
  out:[...s,...g.controls].filter(c=>c.x<6||c.y<6||c.x>g.w-6||c.y>g.h-6).map(c=>c.id),
  close:s.flatMap((a,i)=>[...s.slice(i+1).filter(b=>near(a,b,15)),...held.filter(b=>near(a,b,7+b.r))].map(b=>a.id+' '+b.id)),
  knobs:held.flatMap((a,i)=>held.slice(i+1).filter(b=>near(a,b,a.r+b.r)).map(b=>a.id+' '+b.id)),
  hp:g.w%10===0&&g.h===260}},k);
 ok(`${k} has every jack`,!r.none.length,r.none.join());
 if(hidden[k])ok(`${k} has every setting`,r.params.every(x=>hidden[k].includes(x)),r.params.join());
 ok(`${k} has room around each`,!r.out.length&&!r.close.length&&!r.knobs.length&&r.hp,JSON.stringify(r));}
const param=(b,id)=>S(([b,id])=>t.mirror.patch.blocks[b].params?.[id],[b,id]);
const click=async(b,id)=>{await p.mouse.click(...await ctl(b,id));await wait(700)};
await click('plaits','after');ok('the right button goes to the next model',await param('plaits','model')===1);
await click('plaits','before');await click('plaits','before');ok('and the left one back, around the end',await param('plaits','model')===15);
await ctl('plaits','after');await wait(300);ok('which is told beside the pointer',/Hi-hat/.test(await S(()=>document.querySelector('.lp-told')?.textContent??'')));
await click('clouds','which');ok('BLEND goes to the next of the four',await param('clouds','blend')===1&&await S(()=>{t.survey();const c=t.list().find(q=>q.id==='clouds');return c.actions.has('spread')&&!c.actions.has('mix')}));
await click('clouds','freeze');ok('FREEZE stays on',await param('clouds','freeze')===1);
await click('ripples','steep');const slope=await param('ripples','steep');await click('ripples','steep');ok('the switch of Ripples goes both ways',slope!==await param('ripples','steep'));
await click('maths','cycle1');ok('Cycle of Maths',await param('maths','cycle1')===1);
const knob=()=>S(()=>{t.survey();return t.list().find(q=>q.id==='pamela').actions.get('encoder').param});
await click('pamela','next');ok('the screen of Pamela’s goes on',await knob()==='pulses');
await click('pamela','output 3');ok('a lamp shows its output',/3$/.test(await knob()),await knob());
await click('pamela','output 3');ok('and a second click the clock',await knob()==='bpm',await knob());
const at=await ctl('pamela','encoder');const was=await param('pamela','bpm');await p.mouse.move(...at);await p.mouse.down();await p.mouse.move(at[0],at[1]-25,{steps:5});await p.mouse.up();await wait(300);ok('its knob turns what is shown',await param('pamela','bpm')!==was,await param('pamela','bpm'));
await p.mouse.move(700,840);
const seen=async id=>{const all=new Set();for(let i=0;i<40;i++){all.add(await S(id=>{t.survey();return t.list().find(q=>q.id===id).lamps?.(t.mirror.reading(id)).length},id));await wait(50)}return all};
const [running,cycling]=[await seen('pamela'),await seen('maths')];ok('lamps of Pamela’s blink',running.size>1,[...running].join());ok('and of Maths',cycling.size>1,[...cycling].join());
await click('pamela','run');await wait(500);ok('Start/Stop',await param('pamela','run')===0);
await reset([B('pam','pamela',0,0,{params:{bpm:120}}),B('hear','beat',120,0),B('follow','follower',260,0),C('a',['pam','out1'],['follow','in']),C('b',['pam','out1'],['hear','in'])]);
let loud=0;for(let i=0;i<30;i++){loud=Math.max(loud,await S(()=>t.mirror.reading('follow'))&31);await wait(50)}ok('Follower shows a level',loud>0,loud);
await q.end()})();
