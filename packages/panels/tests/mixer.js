(async()=>{const t=await require('./lib.js')();const {p,ok}=t;p.setDefaultTimeout(4000);const S=(f,a)=>p.evaluate(f,a);
const mid=async s=>{const b=await p.locator(s).first().boundingBox();return [b.x+b.width/2,b.y+b.height/2]};
const a=await mid('.pn-tile[data-kind=mixer]');await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(a[0]+40,a[1]+5);await p.mouse.move(620,430,{steps:4});await p.mouse.up();await p.waitForTimeout(800);
const id=await S(()=>Object.entries(lp.bench.mirror.patch.blocks).find(([,b])=>b.kind==='mixer')?.[0]);ok('mixer from the library',!!id);
await S(id=>lp.bench.show(id),id);await p.waitForTimeout(900);await p.screenshot({path:'/tmp/mix1.png'});
const n=await S(id=>{const s=lp.bench.settings(id);window.held=s;document.body.append(s.element);const n=s.element.querySelectorAll('.lp-rows .lp-row').length;return n},id);ok('its settings',n===2,n);
await S(()=>held.element.querySelector('[aria-label="Add a channel"]').click());await p.waitForTimeout(500);ok('they follow the patch',await S(()=>held.element.querySelectorAll('.lp-rows .lp-row').length)===3);
await S(()=>{held.close();held.element.remove()});await t.end()})()
