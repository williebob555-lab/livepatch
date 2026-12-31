/* An Audio In and an App Mic plugged straight into an app: the simulated core has an Ableton with 8 channels each way. */
const start=require('./lib.js');
(async()=>{const {p,ok,end}=await start({scale:2});
const add=(id,kind,name,x)=>p.evaluate(([id,kind,name,x])=>lp.bench.mirror.edit([{edit:'addBlock',id,block:{kind,name,at:{x,y:0}}}]),[id,kind,name,x]);
/* What is set comes back from the core a moment later. */
const config=id=>p.evaluate(id=>lp.bench.mirror.patch.blocks[id].config??{},id);
const becomes=async(id,want)=>{for(let i=0;i<40;i++){if(want(await config(id)))return true;await p.waitForTimeout(100)}return false};
const J=JSON.stringify;
await add('t1','app-in','From Ableton',0);await add('t2','app-out','To Ableton',300);
await p.evaluate(()=>{const o=document.createElement('div');o.id='try';o.className='lp-bench';o.style.cssText='position:fixed;left:20px;top:60px;width:340px;height:420px;z-index:99;background:#1b212a;padding:14px';document.body.append(o);window.open_=id=>{window.now_?.close();window.now_=lp.bench.settings(id);o.replaceChildren(now_.element)}});
for(const [id,label] of [['t1','Sound from'],['t2','Sound to']]){
await p.evaluate(id=>open_(id),id);
const pick=`#try [aria-label="${label}"]`;
ok('any app at first',await p.inputValue(pick)==='');
const app=await p.$eval(`${pick} option:nth-child(2)`,o=>({v:o.value,t:o.textContent}));
ok('Ableton is offered',/Ableton/.test(app.t)&&/8/.test(app.t),app.t);
await p.selectOption(pick,app.v);
ok('chosen, and direct',await becomes(id,c=>J(c)===J({app:app.v,direct:true})),J(await config(id)));
await p.click('#try .lp-list button:has-text("3+4")');
ok('channels 3+4',await becomes(id,c=>J(c.appChannels)==='[3,4]'));
await p.click('#try button:has-text("Mono")');
ok('one channel',await becomes(id,c=>J(c.appChannels)==='[3]'));
await p.click('#try button:has-text("Stereo")');await becomes(id,c=>J(c.appChannels)==='[3,4]');
await p.click('#try .lp-check');
ok('not direct',await becomes(id,c=>!('direct' in c)));
await p.click('#try .lp-check');await becomes(id,c=>c.direct===true);
if(id==='t2'){await p.locator('#try').screenshot({path:'/tmp/app-settings.png'});
await p.evaluate(()=>{const m=lp.bench.mirror;m.kept=m.apps;m.event({event:'apps',apps:[]})});await p.waitForTimeout(200);await p.evaluate(id=>open_(id),id);
ok('one that is closed stays chosen',/not running/.test(await p.$eval(pick,s=>s.selectedOptions[0].textContent)));
await p.evaluate(()=>lp.bench.mirror.event({event:'apps',apps:lp.bench.mirror.kept}));await p.evaluate(id=>open_(id),id)}
await p.selectOption(pick,'');
ok('and back to any app',await becomes(id,c=>J(c)==='{}'),J(await config(id)))}
/* Several channels in one block, each with its own app. */
await p.evaluate(()=>open_('t1'));
await p.selectOption('#try [aria-label="Sound from"]',{index:1});await becomes('t1',c=>c.direct===true);
await p.click('#try [aria-label="One more: Channels"]');
const two=()=>p.evaluate(()=>Object.entries(lp.bench.mirror.patch.blocks).find(([id,b])=>id!=='t1'&&b.look?.unit==='t1')?.[0]);
let other;for(let i=0;i<40&&!(other=await two());i++)await p.waitForTimeout(100);
ok('the next channel takes the next sockets',J((await config(other)).appChannels)==='[3,4]',J(await config(other)));
ok('each shows its own',J(await p.$$eval('#try .lp-which',l=>l.map(b=>b.textContent)))==='["1+2","3+4"]');
await p.click('#try .lp-which >> nth=1');
await p.click('#try .lp-list button:has-text("7+8")');
ok('and changes alone',await becomes(other,c=>J(c.appChannels)==='[7,8]')&&!(await config('t1')).appChannels);
await p.locator('#try').screenshot({path:'/tmp/app-channels.png'});
await end()})();
