/* An Audio In and an App Mic plugged straight into an app: the simulated core has an Ableton with 8 channels each way. */
const start=require('./lib.js');
(async()=>{const {p,ok,end}=await start({scale:2});
const add=(id,kind,name,x)=>p.evaluate(([id,kind,name,x])=>lp.bench.mirror.edit([{edit:'addBlock',id,block:{kind,name,at:{x,y:0}}}]),[id,kind,name,x]);
const config=id=>p.evaluate(id=>lp.bench.mirror.patch.blocks[id].config??{},id);
await add('t1','app-in','From Ableton',0);await add('t2','app-out','To Ableton',300);
await p.evaluate(()=>{const o=document.createElement('div');o.id='try';o.className='lp-bench';o.style.cssText='position:fixed;left:20px;top:60px;width:340px;height:420px;z-index:99;background:#1b212a;padding:14px';document.body.append(o);window.open_=id=>{window.now_?.close();window.now_=lp.bench.settings(id);o.replaceChildren(now_.element)}});
for(const [id,label] of [['t1','Sound from'],['t2','Sound to']]){
await p.evaluate(id=>open_(id),id);
const pick=`#try [aria-label="${label}"]`;
ok('any app at first',await p.inputValue(pick)==='');
const app=await p.$eval(`${pick} option:nth-child(2)`,o=>({v:o.value,t:o.textContent}));
ok('Ableton is offered',/Ableton/.test(app.t)&&/8/.test(app.t),app.t);
await p.selectOption(pick,app.v);await p.waitForTimeout(300);
ok('chosen, and direct',JSON.stringify(await config(id))===JSON.stringify({app:app.v,direct:true}),JSON.stringify(await config(id)));
await p.click('#try .lp-list button:has-text("3+4")');await p.waitForTimeout(300);
ok('channels 3+4',JSON.stringify((await config(id)).appChannels)==='[3,4]');
await p.click('#try button:has-text("Mono")');await p.waitForTimeout(300);
ok('one channel',JSON.stringify((await config(id)).appChannels)==='[3]');
await p.click('#try button:has-text("Stereo")');await p.waitForTimeout(300);
await p.click('#try .lp-check');await p.waitForTimeout(300);
ok('not direct',!('direct' in await config(id)));
await p.click('#try .lp-check');await p.waitForTimeout(300);
if(id==='t2'){await p.locator('#try').screenshot({path:'/tmp/app-settings.png'});
await p.evaluate(()=>{const m=lp.bench.mirror;m.kept=m.apps;m.event({event:'apps',apps:[]})});await p.waitForTimeout(200);await p.evaluate(id=>open_(id),id);
ok('one that is closed stays chosen',/not running/.test(await p.$eval(pick,s=>s.selectedOptions[0].textContent)));
await p.evaluate(()=>lp.bench.mirror.event({event:'apps',apps:lp.bench.mirror.kept}));await p.evaluate(id=>open_(id),id)}
await p.selectOption(pick,'');await p.waitForTimeout(300);
ok('and back to any app',JSON.stringify(await config(id))==='{}',JSON.stringify(await config(id)))}
await end()})();
