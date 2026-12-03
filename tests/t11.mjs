import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');   // file:/// 需要正斜杠
const FIX = path.join(import.meta.dirname, 'fixtures');
const OUTDIR = path.join(import.meta.dirname, '_out');
fs.mkdirSync(OUTDIR, { recursive: true });
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9385;
const PROF = ROOT + '/.tmp/t11' + Date.now();
fs.mkdirSync(PROF, { recursive: true });
const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1440,1000',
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
const step = async (n, f) => { try { const v = await f(); console.log('OK ', n, '->', JSON.stringify(v)); } catch (e) { console.log('ERR', n, '->', e.message); } };
const fileB64 = p => fs.readFileSync(p).toString('base64');

await step('cover.xlsx: 首张空表自动跳过', () => ev(`(async()=>{
 window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();
 const b=atob("${fileB64(FIX + '/cover.xlsx')}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'cover.xlsx'));await new Promise(r=>setTimeout(r,600));
 const ov=[...document.querySelectorAll('.modal')].pop();
 const sheetSel=document.querySelector('#wzSheet');
 const r={modal:!!ov, sheet:sheetSel?sheetSel.value:null, sub:ov?ov.innerText.split('\\n').slice(0,3).join(' | '):null};
 const c=ov&&ov.querySelector('[data-close]'); if(c)c.click();
 return r;})()`, true));

await step('upper.xlsx: 部件名大小写不同', () => ev(`(async()=>{
 const b=atob("${fileB64(FIX + '/upper.xlsx')}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'upper.xlsx'));await new Promise(r=>setTimeout(r,600));
 const ov=[...document.querySelectorAll('.modal')].pop();
 const info={modal:!!ov, body:ov?ov.innerText.slice(0,80):null};
 const c=ov&&ov.querySelector('[data-close]'); if(c)c.click();
 return info;})()`, true));

await step('empty.xlsx: 只有表头 -> 点名提示', () => ev(`(async()=>{
 const b=atob("${fileB64(FIX + '/empty.xlsx')}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'empty.xlsx'));await new Promise(r=>setTimeout(r,500));
 const ts=[].slice.call(document.querySelectorAll('.toast'));
 const ov=[...document.querySelectorAll('.modal')].pop();
 return {弹窗:!!ov, toast:ts.length?ts[ts.length-1].innerText:null};})()`, true));

const BIG = FIX + '/big.xlsx';
if (!fs.existsSync(BIG)) {
  console.log('SKIP big.xlsx（先生成：node tests/fixtures/gen.mjs big 300000）');
} else {
await step('big.xlsx: 30 万行源数据（60 万行）', () => ev(`(async()=>{
 const t0=performance.now();
 const b=atob("${fileB64(FIX + '/big.xlsx')}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 const t1=performance.now();
 await window.__WB.handleFile(new File([u],'big.xlsx'));
 await new Promise(r=>setTimeout(r,200));
 const ov=[...document.querySelectorAll('.modal')].pop();
 const ms=Math.round(performance.now()-t0);
 const info={读字节ms:Math.round(t1-t0), 总ms:ms, 弹窗:!!ov, 摘要:ov?ov.innerText.split('\\n').slice(0,4).join(' | '):null,
   内存MB: performance.memory? Math.round(performance.memory.usedJSHeapSize/1048576):null};
 return info;})()`, true));

await step('确认导入大文件并建编号', () => ev(`(async()=>{
 const t0=performance.now();
 let w=null;
 for(let i=0;i<200;i++){ await new Promise(r=>setTimeout(r,200)); w=document.querySelector('#wzOk'); if(w) break; }
 if(!w) return '向导没出现（解析未完成）';
 const 等待ms=Math.round(performance.now()-t0);
 w.click();
 for(let i=0;i<120;i++){ await new Promise(r=>setTimeout(r,250)); if(window.__WB.S.lists.length) break; }
 const l=window.__WB.S.lists[0];
 return {rows:l?l.rows.length:0, vouchers:l?l._c.stats.voucherCount:0, 解析:window.__WB.S.lastParse, 等待ms:等待ms, ms:Math.round(performance.now()-t0),
   内存MB: performance.memory? Math.round(performance.memory.usedJSHeapSize/1048576):null};})()`, true));
}

console.log('ERRCOUNT', errs.length);
if (errs.length) console.log(errs.slice(0, 3).join('\n'));
ws.close(); proc.kill(); await sleep(500);
try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) {
  const cp = await import('child_process'); try { cp.execSync(`cmd /c rmdir /s /q "${PROF.replace(/\//g, '\\')}"`); } catch (e2) { }
}
process.exit(0);
