import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');   // file:/// 需要正斜杠
const FIX = path.join(import.meta.dirname, 'fixtures');
const OUTDIR = path.join(import.meta.dirname, '_out');
fs.mkdirSync(OUTDIR, { recursive: true });
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9386;
const PROF = ROOT + '/.tmp/t12' + Date.now();
fs.mkdirSync(PROF, { recursive: true });
const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1500,980',
  '--js-flags=--max-old-space-size=4096',
  '--allow-file-access-from-files', '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROF, PAGE], { stdio: 'ignore' });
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
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise(r => pend.set(i, r)); };
const ev = async (x, a = false) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: a, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
await send('Runtime.enable'); await send('Page.enable');
for (let i = 0; i < 60; i++) { if (await ev('typeof window.__WB') === 'object') break; await sleep(200); }

const BIG = FIX + '/big.xlsx';
if (!fs.existsSync(BIG)) {
  console.error('缺少 big.xlsx：先跑 node tests/fixtures/gen.mjs big 300000');
  process.exit(1);
}
const b64 = fs.readFileSync(BIG).toString('base64');
console.log('导入 23.6MB / 30 万行…');
const r = await ev(`(async()=>{
 const b=atob("${b64}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 const t0=performance.now();
 await window.__WB.handleFile(new File([u],'2026年度序时账.xlsx'));
 const tW=Math.round(performance.now()-t0);
 let ok=null;
 for(let i=0;i<300;i++){ await new Promise(r=>setTimeout(r,100)); ok=document.querySelector('#wzOk'); if(ok) break; }
 if(!ok) return 'wizard 未出现';
 const tP=Math.round(performance.now()-t0);
 ok.click();
 for(let i=0;i<120;i++){ await new Promise(r=>setTimeout(r,250)); if(window.__WB.S.lists.length) break; }
 const tC=Math.round(performance.now()-t0);
 await new Promise(r=>setTimeout(r,500));
 const l=window.__WB.S.lists[0];
 return {rows:l.rows.length, vouchers:l._c.stats.voucherCount, 解析ms:tW, 向导ms:tP-tW, 确认ms:tC-tP, 总ms:Math.round(performance.now()-t0),
   内存MB: performance.memory? Math.round(performance.memory.usedJSHeapSize/1048576):null};})()`, true);
console.log(JSON.stringify(r));

await sleep(600);
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(OUTDIR, 'shot-big-import.png'), Buffer.from(shot.data, 'base64'));
console.log('错误:', errs.length ? errs.slice(0, 2).join(' | ') : '无');
ws.close(); proc.kill(); await sleep(400);
try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) { }
process.exit(0);
