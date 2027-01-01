// The mixer's settings for calls. The server's core needs LIVEPATCH_SIMULATE_CALL=$CALL: Discord is on a call while there is that file.
const fs=require('fs');const FILE=process.env.CALL;
(async()=>{const q=await require('./lib.js')({width:1100,height:900},+process.env.DSF||1);const {p,S,ok}=q;fs.rmSync(FILE,{force:true});
const soon=async f=>{for(let i=0;i<80;i++){if(await f())return true;await p.waitForTimeout(100)}return false};
const L='strip.a/mix.x/level';const scene=(n,name,level)=>({id:`scene${n}`,name,params:{[L]:level}});
await q.reset([{edit:'addBlock',id:'m',block:{kind:'mixer',name:'Mixer',at:{x:0,y:0},strips:[{id:'a',name:'A'}],mixes:[{id:'x',name:'X',channels:2}],params:{[L]:-10}}}]);
await S(()=>{const s=window.s=bench.settings('m');s.element.style.cssText='position:fixed;right:0;top:0;width:380px;background:#eee;z-index:9';document.body.append(s.element)});
ok('nothing about calls without scenes',!await p.locator('text=Switch scenes for Discord calls').count());
await S(v=>t.mirror.edit([{edit:'setConfig',id:'m',key:'scenes',value:v}]),[scene(1,'Main',-10),scene(2,'Discord',-30),scene(3,'Music',-5)]);
const rule=()=>S(()=>t.mirror.patch.blocks.m.config.follow);const level=()=>S(k=>t.mirror.patch.blocks.m.params[k],L);
await p.click('text=Switch scenes for Discord calls');
ok('one press, and it knows the scenes by their names',await soon(async()=>JSON.stringify(await rule())===JSON.stringify([{app:'discord',name:'Discord',scene:'scene2',then:'scene1'}])),JSON.stringify(await rule()));
ok('no call',await p.locator('text=No call now').count()===1);
fs.writeFileSync(FILE,'');ok('a call is seen',await soon(async()=>await p.locator('.lp-calling').count()===1));ok('and brings its scene',await soon(async()=>await level()===-30),await level());
if(process.env.SHOT)await p.screenshot({path:process.env.SHOT});
// A scene picked on the mixer, which is an edit of the window, and a fader after it.
await p.waitForTimeout(400);await p.mouse.click(...await q.ctl('m','scene 3'));ok('another scene by hand',await soon(async()=>await level()===-5));await S(k=>t.mirror.edit([{edit:'setParam',id:'m',param:k,value:-7}]),L);
fs.rmSync(FILE);await p.waitForTimeout(6500);ok('stays after the call',await level()===-7,await level());
await p.selectOption('[aria-label="Scene after a call in Discord"]','');ok('as it was before',await soon(async()=>(await rule())[0].then===undefined));
fs.writeFileSync(FILE,'');await soon(async()=>await level()===-30);fs.rmSync(FILE);ok('goes back to that',await soon(async()=>await level()===-7),await level());
await p.click('text=Add another app');ok('another app',await soon(async()=>(await rule()).length===2&&(await rule())[1].app==='firefox'));
await p.selectOption('[aria-label="Scene after a call in Firefox"]','scene2');await p.waitForTimeout(300);
await p.click('[aria-label="Remove Discord"]');ok('a scene that goes takes its rules along',await soon(async()=>JSON.stringify(await rule())===JSON.stringify([{app:'firefox',name:'Firefox',scene:'scene3'}])),JSON.stringify(await rule()));
await q.end()})().catch(e=>{console.log(e.stack.slice(0,900));process.exit(1)})
