/* The switches for the sound cards, and updates with a stand-in for the app window. */
(async()=>{const t=await require('./lib.js')();const {p,ok,go}=t;p.setDefaultTimeout(4000);const S=(f,a)=>p.evaluate(f,a);
await p.addInitScript(()=>{let now={state:'none',notes:'',part:0,problem:''};const heard=new Set();window.told=[];window.tell=u=>{now={...now,...u};for(const h of heard)h(now)};window.livepatchApp={version:async()=>'0.2.1',startAtLogin:async()=>true,setStartAtLogin:async on=>{told.push('login '+on)},update:{now:async()=>now,watch:h=>{heard.add(h);return()=>heard.delete(h)},look:async()=>{told.push('look')},restart:async()=>{told.push('restart')}}}});
await go();await p.click('.pn-toggle:has-text("Settings")');await p.waitForTimeout(400);
const cards=()=>S(()=>({cards:lp.bench.mirror.cards.map(c=>[c.name,c.taken]),leave:lp.bench.mirror.settings.leave}));const a=await cards();ok('cards are listed',a.cards.length>1&&await p.locator('.pn-settings section:nth-of-type(2) [role=switch]').count()===a.cards.length,JSON.stringify(a));
await p.screenshot({path:'/tmp/c1.png'});
const sw=n=>p.locator('.pn-settings section:nth-of-type(2) [role=switch]').nth(n);
await sw(0).click();await sw(1).click();await p.waitForTimeout(1500);const b=await cards();ok('both given away',b.leave.length===2&&b.cards.slice(0,2).every(c=>!c[1]),JSON.stringify(b));
await sw(0).click();await p.waitForTimeout(1500);const c=await cards();ok('one back',c.leave.length===1&&c.cards[0][1]);
await p.selectOption('[aria-label="Delay"]','256');await p.waitForTimeout(400);ok('the delay leaves the cards alone',(await cards()).leave.length===1);
console.log('rates',(await p.locator('[aria-label="Sample rate"] option').allTextContents()).join(' '));
await p.screenshot({path:'/tmp/c2.png'});await sw(1).click();
const up=p.locator('.pn-settings section:last-of-type');ok('version',(await up.textContent()).includes('LivePatch 0.2.1'));
await up.locator('button').click();await p.waitForTimeout(200);ok('looked',(await S(()=>told.join())).includes('look')&&(await up.textContent()).includes('newest'));
await S(()=>tell({state:'fetching',version:'0.2.2',part:.42}));ok('fetching',(await up.textContent()).includes('42%')&&!await p.locator('.pn-update').isVisible());
await S(()=>tell({state:'ready',part:1,notes:'The Library, Settings and Customize windows.\n<b>x</b>'}));ok('ready',await p.locator('.pn-update').isVisible()&&(await up.textContent()).includes('<b>x</b>'));await up.scrollIntoViewIfNeeded();await p.screenshot({path:'/tmp/c3.png'});
await up.locator('button').click();await p.waitForTimeout(100);ok('restarts only on a press',await S(()=>told.filter(x=>x==='restart').length)===1);
await S(()=>tell({state:'none',problem:'No connection to GitHub.'}));ok('says what is wrong',(await up.textContent()).includes('GitHub'));await t.end()})()
