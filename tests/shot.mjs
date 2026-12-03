import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');   // file:/// 需要正斜杠
const FIX = path.join(import.meta.dirname, 'fixtures');
const OUTDIR = path.join(import.meta.dirname, '_out');
fs.mkdirSync(OUTDIR, { recursive: true });
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9372;
const PROF = ROOT + '/.tmp/shot' + Date.now();
fs.mkdirSync(PROF, { recursive: true });
const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1440,1100',
  '--force-device-scale-factor=1.5', '--allow-file-access-from-files', '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROF, PAGE], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let t = null;
for (let i = 0; i < 60 && !t; i++) {
  try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); t = l.find(x => x.type === 'page' && x.webSocketDebuggerUrl && decodeURI(x.url).includes('抽凭')); } catch (e) { }
  if (!t) await sleep(300);
}
const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
await new Promise(r => ws.addEventListener('open', r));
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } });
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise(r => pend.set(i, r)); };
const ev = async (x, a = false) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: a, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
await send('Runtime.enable'); await send('Page.enable');
for (let i = 0; i < 60; i++) { if (await ev('typeof window.__WB') === 'object') break; await sleep(200); }
const SRC = process.argv[2] || path.join(FIX, '序时账-样例.xlsx');
const b64 = fs.readFileSync(SRC).toString('base64');
await ev(`(()=>{window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();})()`);
await ev(`(async()=>{const b=atob("${b64}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'${SRC.split(/[\\/]/).pop()}'));await new Promise(r=>setTimeout(r,300));
 document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,400));
 document.querySelector('.tabs button[data-tab=sample]').click();await new Promise(r=>setTimeout(r,200));
 const n=document.querySelector('#smN');n.value='20';n.dispatchEvent(new Event('input',{bubbles:true}));
 document.querySelector('#smCover').click();await new Promise(r=>setTimeout(r,250));
 document.querySelector('[data-act=run-sample]').click();await new Promise(r=>setTimeout(r,400));
 document.querySelector('#stageSample').scrollTop=0;})()`, true);
await sleep(500);
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(OUTDIR + '/' + name, Buffer.from(r.data, 'base64'));
  console.log('saved', name);
};
await shot('shot-full.png');
await ev(`(()=>{const c=[...document.querySelectorAll('#stageSample .card')].find(x=>x.innerText.includes('抽样明细字段'));
 window.__WB.S.tab='sample'; c.scrollIntoView({block:'start'});})()`);
await sleep(400);
await shot('shot-fields.png');
await ev(`(()=>{const c=[...document.querySelectorAll('#stageSample .card')].find(x=>x.innerText.includes('本次抽凭结果'));
 c.scrollIntoView({block:'center'});})()`);
await sleep(400);
await shot('shot-result.png');
ws.close(); proc.kill(); await sleep(300);
try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) { }
process.exit(0);
