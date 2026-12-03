import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');   // file:/// 需要正斜杠
const FIX = path.join(import.meta.dirname, 'fixtures');
const OUTDIR = path.join(import.meta.dirname, '_out');
fs.mkdirSync(OUTDIR, { recursive: true });
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9379;
const PROF = ROOT + '/.tmp/t8' + Date.now();
fs.mkdirSync(PROF, { recursive: true });
const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1440,1000',
  '--force-device-scale-factor=1.5', '--allow-file-access-from-files', '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROF, PAGE], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let t = null;
for (let i = 0; i < 60 && !t; i++) {
  try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); t = l.find(x => x.type === 'page' && x.webSocketDebuggerUrl && decodeURI(x.url).includes('抽凭')); } catch (e) { }
  if (!t) await sleep(300);
}
const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0; const pend = new Map(); const errs = [];
await new Promise(r => ws.addEventListener('open', r));
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push('console:' + m.params.args.map(a => a.value || a.description).join(' '));
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise(r => pend.set(i, r)); };
const ev = async (x, a = false) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: a, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
await send('Runtime.enable'); await send('Page.enable');
for (let i = 0; i < 60; i++) { if (await ev('typeof window.__WB') === 'object') break; await sleep(200); }
const shot = async (name, sel) => {
  const box = await ev(`(()=>{const e=document.querySelector('${sel}');const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})()`);
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 2 } });
  fs.writeFileSync(OUTDIR + '/' + name, Buffer.from(r.data, 'base64'));
};
const b64 = fs.readFileSync(path.join(FIX, '序时账-大.xlsx')).toString('base64');
await ev(`(async()=>{
 window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.S.glib={groups:[],cats:[]};window.__WB.render();
 const b=atob("${b64}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'序时账.xlsx'));await new Promise(r=>setTimeout(r,300));
 document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,600));
})()`, true);

await ev(`(async()=>{
 const l=window.__WB.S.lists[0], H=n=>l.headers.indexOf(n);
 l.filters.conds=[{col:H('凭证类型'),op:'contains',v:'银付',on:true},{col:H('贷方'),op:'contains',v:'应收账款',on:true}];
 window.__WB.render();
 const g=(name,cat)=>{window.__WB.S.glib.groups.unshift({id:'g'+Math.random().toString(36).slice(2,6),name,cat,logic:'AND',at:Date.now(),src:'序时账',
   conds:l.filters.conds.map(c=>({colName:l.headers[c.col]||'',op:c.op,v:c.v,v2:c.v2,on:true}))}); if(cat&&window.__WB.S.glib.cats.indexOf(cat)<0)window.__WB.S.glib.cats.push(cat);};
 g('应收账款-银付凭证','甲集团');
 l.filters.conds=[{col:H('凭证类型'),op:'contains',v:'银付',on:true},{col:H('摘要'),op:'contains',v:'其他应收',on:true}];
 g('其他应收款-银付','甲集团');
 l.filters.conds=[{col:H('摘要'),op:'contains',v:'报销',on:true},{col:H('借方'),op:'gt',v:'0',on:true}];
 g('费用报销-月度','乙公司');
 l.filters.conds=[{col:H('期间'),op:'in',v:'2026年1期,2026年2期',on:true}];
 g('1-2月抽查','甲集团');
 l.filters.conds=[{col:H('凭证类型'),op:'contains',v:'银付',on:true},{col:H('贷方'),op:'contains',v:'应收账款',on:true}];
 window.__WB.render(); await new Promise(r=>setTimeout(r,300));
 return {cats:window.__WB.S.glib.cats, n:window.__WB.S.glib.groups.length, hit:document.querySelector('.hit-box').innerText.replace(/\\s+/g,' ')};})()`, true);

await sleep(400);
await shot('shot-panel-v4.png', '#panelFilter');
await shot('shot-data-v4.png', '#stageData');
console.log('错误:', errs.length ? errs.join('\n') : '无');
ws.close(); proc.kill(); await sleep(400);
try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) {
  import('child_process').then(cp => cp.execSync(`cmd /c rmdir /s /q "${PROF.replace(/\//g, '\\')}"`));
}
process.exit(0);
