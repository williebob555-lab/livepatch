// The screens of the effects: they show what is set, follow the sound, and fall back to rest.
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const C=(id,a,b)=>({edit:'addCable',id,cable:{from:{block:a,port:'out'},to:{block:b,port:'in'}}});
const set=(id,param,value)=>({edit:'setParam',id,param,value});
(async()=>{const q=await require('./lib.js')({width:1240,height:620},+process.env.DSF||1);const {p,S,ok}=q;const pic=n=>process.env.SHOTS&&p.screenshot({path:`${process.env.SHOTS}/${n}.png`});
await q.reset([B('h','hardware-in','Mic 1',-420,40,{config:{device:'',channels:[1]}}),B('e','eq','EQ',0,0),B('c','compressor','Compressor',280,0),B('g','noise-gate','Noise Gate',560,0),B('o','app-out','Stream',860,60,{config:{channels:2}}),C('1','h','e'),C('2','e','c'),C('3','c','g'),C('4','g','o')]);
const drawn=id=>S(id=>{t.survey();return JSON.stringify(t.list().find(q=>q.id===id).drawn)},id);
const edit=e=>S(e=>t.mirror.edit(e),e);
ok('as large as before',await S(()=>{t.survey();return ['e','c','g'].every(id=>{const q=t.list().find(q=>q.id===id);return q.w===200&&q.h===260&&q.sockets.every(s=>s.y===(s.id==='g:gate'?180:140))})}));
// At twice the size, software drawing needs more than 0.3 s to get there.
const rests=Date.now();while(Date.now()-rests<4000&&await S(()=>t.shownOf('g gate 0')?.lamps!==1))await p.waitForTimeout(50);
ok('a gate that rests is open',await S(()=>t.shownOf('g gate 0')?.lamps===1),`${Date.now()-rests} ms`);await pic('rest');
// Letters reach .36 of their size above the middle and below it, and those like g another .22.
ok('nothing lies on the round edges',await S(()=>t.list().filter(q=>q.form==='pedal').every(q=>{const r=(q.round??11)/.508,at=[...q.words.flatMap(w=>[w.y-w.size*.36,w.y+w.size*.58]),...(q.panes??[]).flatMap(s=>[s.y-4.9,s.y+s.h+4.9])];return at.every(y=>y>=r&&y<=q.h-r)})));
const flat=await drawn('e');await q.drag(await q.jack('e:in',-60).then(async()=>q.ctl('e','low')),(await q.ctl('e','low')).map((v,i)=>i?v-40:v));
const bent=await drawn('e');ok('turning a knob bends the line',flat!==bent&&await S(()=>t.mirror.patch.blocks.e.params.low>0));
await edit([set('e','lowCut',90),set('e','low',4),set('e','mid',-6),set('e','midFreq',900),set('e','high',5),set('c','threshold',-32),set('c','makeUp',6),set('g','threshold',-45)]);
// The simulated tone pauses for up to 4 seconds.
const dot=id=>S(id=>{const k=t.shownOf(id+' dot');return k&&[k.lamps,k.peak]},id);
const until=async(id,want)=>{for(let i=0;i<90;i++){const d=await dot(id);if(d&&(d[0]>150)===want)return d;await p.waitForTimeout(100)}return null};
const loud=await until('c',true);ok('the dot is where the sound is',!!loud,JSON.stringify(loud));await pic('loud');
ok('and goes back when it is quiet',!!await until('c',false));await pic('quiet');
const lit=await drawn('c');await edit([set('c','on',0)]);ok('grey when switched off',lit!==await drawn('c')&&!(await drawn('c')).includes(JSON.stringify(await S(()=>t.list().find(q=>q.id==='c').look.cable))));
await edit([set('c','on',1),{edit:'renameBlock',id:'c',name:'Night Squeeze'},{edit:'setLook',id:'g',look:{style:{color:'#d9dcdc',size:1.3,shape:[{x:.5,y:0,c:true},{x:1,y:.5,c:true},{x:.5,y:1,c:true},{x:0,y:.5,c:true}]}}}]);
ok('the screen stays inside another shape',await S(()=>{t.survey();const q=t.list().find(q=>q.id==='g'),[s]=q.panes;return s.x>=0&&s.x+s.w<=q.w&&q.drawn.every(m=>m.x+m.w/2>=s.x&&m.x+m.w/2<=s.x+s.w&&m.y+m.h/2>=s.y&&m.y+m.h/2<=s.y+s.h)&&q.dot.x>s.x&&q.dot.y>s.y}));
await S(()=>t.fit());await p.waitForTimeout(700);await pic('changed');
await q.end()})()
