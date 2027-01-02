const {chromium}=require('playwright');
module.exports=async(size={width:1400,height:860},dsf=1)=>{const b=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});const p=await b.newPage({viewport:size,deviceScaleFactor:dsf});
p.on('pageerror',e=>console.log('ERR',e.message,e.stack?.slice(0,500)));p.on('console',m=>{if(!/GPU stall/.test(m.text()))console.log(m.text().slice(0,400))});
await p.addInitScript(()=>localStorage.setItem('livepatch.first-patch','done'));
await p.goto('http://127.0.0.1:'+(process.env.PORT||4601));await p.waitForFunction(()=>window.t?.mirror.up,null,{timeout:45000}/* The pictures of the Library alone take 15 s in software rendering. */);await p.waitForTimeout(500);
p.setDefaultTimeout(+process.env.T||6000);const S=(f,a)=>p.evaluate(f,a);
const reset=edits=>S(async e=>{const m=t.mirror;await m.edit(Object.entries(m.patch.blocks).filter(([,b])=>!b.within).map(([id])=>({edit:'removeBlock',id})));if(e)await m.edit(e);t.fit()},edits);
const jack=(id,out=14)=>S(([id,out])=>{t.survey();const q=t.sockets.get(id);if(!q)throw Error('no jack '+id+' in '+[...t.sockets.keys()]);const v=t.view;return [(q.piece.x+q.socket.x+q.socket.dx*out-v.x)*v.scale,(q.piece.y+q.socket.y+q.socket.dy*out-v.y)*v.scale]},[id,out]);
const ctl0=(pid,id)=>S(([pid,id])=>{t.survey();const q=t.list().find(q=>q.id===pid);const c=q.controls.find(c=>c.id===id);const v=t.view;return [(q.x+c.x-v.x)*v.scale,(q.y+c.y-v.y)*v.scale]},[pid,id]);
// The camera may still lean from what was done at the back.
const ctl=async(...a)=>{await p.mouse.move(...await ctl0(...a));await p.waitForFunction(()=>!t.view.lean);return ctl0(...a)};
const drag=async(a,z,n=6)=>{await p.mouse.move(...a);await p.mouse.down();for(let i=1;i<=n;i++)await p.mouse.move(a[0]+(z[0]-a[0])*i/n,a[1]+(z[1]-a[1])*i/n);await p.mouse.up();await p.waitForTimeout(1200)};
let bad=0;const ok=(n,v,x='')=>{if(!v)bad++;console.log(v?'ok  ':'FAIL',n,x)};
return {b,p,S,reset,jack,ctl,drag,ok,end:async()=>{console.log('failed',bad);await b.close()}}};
