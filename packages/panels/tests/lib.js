const {chromium}=require('playwright');
module.exports=async({width=1280,height=800,scale=1,keep}={})=>{const b=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const c=await b.newContext({viewport:{width,height},deviceScaleFactor:scale});const p=await c.newPage();
const hear=p=>{p.on('pageerror',e=>console.log('ERR',e.message,e.stack?.slice(0,500)));p.on('console',m=>{if(!/GPU stall/.test(m.text()))console.log('LOG',m.text().slice(0,300))})};hear(p);c.on('page',hear);
const go=async()=>{await p.goto('http://127.0.0.1:4600');await p.waitForFunction(()=>lp.bench.mirror?.up&&document.querySelector('.pn-tile'),null,{timeout:20000}).catch(e=>console.log(e.message));await p.waitForTimeout(1000)};await go();
let bad=0;const ok=(n,v,x='')=>{if(!v)bad++;console.log(v?'ok  ':'FAIL',n,x)};
return {b,c,p,go,ok,end:async()=>{console.log('failed',bad);await b.close()}}};
