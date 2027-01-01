// The workspace and the mixer as windows of the real app. Build first: the page (node build.mjs) and the core
// (cargo build --release -p lp-core). It needs playwright, openbox and xdotool, and takes about two minutes in software rendering:
//   xvfb-run -a -s "-screen 0 1600x900x24" dbus-run-session -- node apps/desktop/test/windows.js
const {_electron}=require('playwright');const {spawn,execFileSync}=require('child_process');const fs=require('fs');
const root=require('path').resolve(__dirname,'../../..'),E=root+'/apps/desktop/node_modules/electron/dist/electron',H=fs.mkdtempSync('/tmp/apphome-');
const env={...process.env,HOME:H,XDG_CONFIG_HOME:H+'/c',XDG_RUNTIME_DIR:H,XDG_DATA_HOME:H+'/d',LIVEPATCH_SOCKET:H+'/core.sock',LIVEPATCH_STATE:H+'/state',LIVEPATCH_SIMULATE:'1'};
const wait=ms=>new Promise(g=>setTimeout(g,ms));const t0=Date.now();let bad=0;const ok=(n,v,x='')=>{if(!v)bad++;console.log(((Date.now()-t0)/1000).toFixed(0)+'s',v?'ok  ':'FAIL',n,v?'':x)};
const sw=['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'];
const until=async(f,ms=40000)=>{for(const e=Date.now()+ms;Date.now()<e;){try{const v=await f();if(v)return v}catch{}await wait(150)}return null};
const launch=(...a)=>_electron.launch({executablePath:E,args:[...sw,root+'/apps/desktop',...a],env});
const second=(...a)=>{const c=spawn(E,[...sw,root+'/apps/desktop',...a],{env,stdio:'ignore'});return new Promise(g=>c.on('exit',g))};
const kind=w=>/mixer=/.test(w.url())?'mixer':'work';const list=a=>a.windows().map(kind).sort().join();
const state=a=>a.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().map(w=>({t:w.getTitle(),full:w.isFullScreen(),b:w.getBounds(),u:w.webContents.getURL()})));
(async()=>{const wm=spawn('openbox',[],{env,stdio:'ignore'});const core=spawn(root+'/target/release/livepatch-core',[],{env,stdio:'ignore'});await until(()=>fs.existsSync(env.LIVEPATCH_SOCKET));
try{
// A patch from before, through the core's socket.
const s=require('net').connect(env.LIVEPATCH_SOCKET);const say=o=>{const c=Buffer.from(JSON.stringify(o));const h=Buffer.alloc(5);h.writeUInt32LE(c.length+1);s.write(Buffer.concat([h,c]))};
const m=(name,x)=>({kind:'mixer',name,at:{x,y:0},strips:['Music','Discord','Guitar','Synth'].map((name,i)=>({id:'s'+i,name})),mixes:[{id:'a',name:'Main',channels:2},{id:'b',name:'Phones',channels:2}]});
say({id:1,command:'hello',protocol:3});say({id:2,command:'edit',edits:[{edit:'addBlock',id:'mix',block:m('Mixer',0)},{edit:'addBlock',id:'two',block:m('Drums',1500)}]});await wait(500);
let a=await launch('--mixer');let w=await a.firstWindow();
ok('--mixer opens only the mixer',await until(()=>w.evaluate(()=>/–/.test(document.title)&&!!document.querySelector('.pn-mixers button')))&&list(a)==='mixer',list(a));
await wait(800);
const pressed=()=>w.evaluate(()=>document.querySelector('.pn-mixers [aria-pressed=true]').textContent);const first=await pressed();
await w.click('[aria-label^="Fullscreen"]');ok('the button makes it fullscreen',await until(async()=>(await state(a))[0].full&&await w.evaluate(()=>!!document.querySelector('[data-full]')),5000),JSON.stringify(await state(a)));
await wait(600);const big=await w.evaluate(()=>[innerWidth,innerHeight,document.querySelector('canvas').clientHeight,screen.width,screen.height]);ok('all of the screen is the mixer',big[0]===big[3]&&big[1]===big[4]&&big[2]===big[4],big.join());

await w.keyboard.press('Escape');ok('Escape leaves it',await until(async()=>!(await state(a))[0].full,5000));
await wait(500);execFileSync('xdotool',['key','F11'],{env});ok('F11 too',await until(async()=>(await state(a))[0].full&&await w.evaluate(()=>!!document.querySelector('[data-full]')),5000));
await second('--mixer=two');ok('asking for another one shows that',await until(async()=>(await pressed())==='Drums',8000)&&list(a)==='mixer',list(a)+await pressed());
await a.close();await wait(1500);
a=await launch('--mixer');w=await a.firstWindow();ok('it opens as it was left, fullscreen and with the same mixer',await until(async()=>(await state(a))[0].full&&(await pressed())==='Drums'),JSON.stringify(await state(a)));
ok('first was Mixer',first==='Mixer',first);
await second();ok('starting LivePatch opens the workspace beside it',await until(()=>list(a)==='mixer,work'),list(a));
const work=a.windows().find(q=>kind(q)==='work');ok('the workspace works',await until(()=>work.evaluate(()=>document.querySelector('.pn-apart')&&!document.querySelector('.pn-apart').hidden)));
await work.close();await wait(500);ok('closing it leaves the mixer',list(a)==='mixer'&&await w.evaluate(()=>/Playing|Ready/.test(document.querySelector('.pn-condition').textContent)),list(a));
await w.evaluate(()=>livepatchWindow.openWorkspace());ok('its button brings the workspace back',await until(()=>list(a)==='mixer,work'),list(a));
const again=await until(()=>a.windows().find(q=>kind(q)==='work'));await w.close();await until(()=>again.evaluate(()=>!document.querySelector('.pn-apart').hidden));
await again.click('.pn-apart');ok('and the button there opens the mixer',await until(()=>list(a)==='mixer,work'),list(a));
await a.close();
}catch(e){bad++;console.log('ERR',e.message.slice(0,600))}finally{core.kill();wm.kill();fs.rmSync(H,{recursive:true,force:true});console.log('failed',bad);process.exit(bad?1:0)}})()
