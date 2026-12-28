/* Block settings in the document of another window: a name being typed there is not replaced by a change that arrives. */
(async()=>{const t=await require('./lib.js')();const {p,ok}=t;
await p.evaluate(()=>lp.bench.add('mixer'));await p.waitForTimeout(700);
const r=await p.evaluate(async()=>{const m=lp.bench.mirror,id=Object.keys(m.patch.blocks).find(i=>m.patch.blocks[i].kind==='mixer');
const f=document.createElement('iframe');document.body.append(f);const s=lp.bench.settings(id);f.contentDocument.body.append(s.element);
const field=()=>[...s.element.querySelectorAll('input')].find(i=>i.type==='text');const one=field();f.contentWindow.focus();one.focus();one.value='Half a na';
await m.edit([{edit:'addBlock',id:'zz',block:{kind:'eq',name:'EQ',at:{x:-900,y:-900}}}]);
await new Promise(r=>setTimeout(r,500));const kept=field()===one&&one.value==='Half a na',there=f.contentDocument.activeElement===one;s.close();f.remove();return{kept,there}});
ok('has the keyboard',r.there);ok('kept',r.kept);await t.end()})()
