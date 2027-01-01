// The Noise Gate says when it is open: its gate out plays an envelope, from both bodies.
const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const C=(id,a,b,to='in')=>({edit:'addCable',id,cable:{from:{block:a,port:'out'},to:{block:b,port:to}}});
(async()=>{const q=await require('./lib.js')({width:1240,height:620},+process.env.DSF||1);const {p,S,ok}=q;
await q.reset([B('h','hardware-in','Mic 1',-420,40,{config:{device:'',channels:[1]}}),B('g','noise-gate','Noise Gate',0,0,{params:{threshold:-45,hold:.3}}),B('r','noise-gate','Noise Gate',0,320,{look:{body:'module'},params:{threshold:-45,hold:.3}}),
 B('e','envelope','Envelope',300,0),B('f','envelope','Envelope',300,320),B('o','app-out','Stream',640,60,{config:{channels:2}}),C('1','h','g'),C('2','h','r'),C('3','g','o'),C('4','e','o'),C('5','f','o')]);
await p.waitForTimeout(400);
for(const [gate,envelope] of [['g','e'],['r','f']]){
 await q.drag(await q.jack(`${gate}:gate`),await q.jack(`${envelope}:gate`));
 ok(`a cable from the gate out of ${gate}`,await S(([a,b])=>Object.values(t.mirror.patch.cables).some(c=>c.from.block===a&&c.from.port==='gate'&&c.to.block===b&&c.to.port==='gate'),[gate,envelope]));
}
// The simulated tone pauses for up to 4 seconds.
const level=id=>S(id=>t.mirror.reading(id),id);const until=async want=>{for(let i=0;i<120;i++){if(await level('g')===want)return true;await p.waitForTimeout(100)}return false};
ok('it opens',await until(1));await p.waitForTimeout(200);if(process.env.SHOTS)await p.screenshot({path:`${process.env.SHOTS}/gate-out.png`});
ok('and shuts',await until(0));
await q.end()})();
