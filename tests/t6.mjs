import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');   // file:/// 需要正斜杠
const FIX = path.join(import.meta.dirname, 'fixtures');
const OUTDIR = path.join(import.meta.dirname, '_out');
fs.mkdirSync(OUTDIR, { recursive: true });
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9373;
const PROF = ROOT + '/.tmp/t6' + Date.now();
fs.mkdirSync(PROF, { recursive: true });
const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1366,900',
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
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push('console:' + m.params.args.map(a => a.value || a.description).join(' '));
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise(r => pend.set(i, r)); };
const ev = async (x, a = false) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: a, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
await send('Runtime.enable'); await send('Page.enable');
const waitWB = async () => { for (let i = 0; i < 60; i++) { if (await ev('typeof window.__WB') === 'object') return; await sleep(200); } throw new Error('__WB 未加载'); };
await waitWB();
const step = async (n, f) => { try { const v = await f(); console.log('✔', n, '→', JSON.stringify(v)); } catch (e) { console.log('✘', n, '→', e.message); } };

const b64 = fs.readFileSync(path.join(FIX, '序时账-样例.xlsx')).toString('base64');
await step('清库+导入+抽20', () => ev(`(async()=>{
 window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();
 const b=atob("${b64}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'序时账-样例.xlsx'));await new Promise(r=>setTimeout(r,300));
 document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,400));
 document.querySelector('.tabs button[data-tab=sample]').click();await new Promise(r=>setTimeout(r,200));
 const n=document.querySelector('#smN');n.value='20';n.dispatchEvent(new Event('input',{bubbles:true}));
 document.querySelector('#smCover').click();await new Promise(r=>setTimeout(r,250));
 document.querySelector('[data-act=run-sample]').click();await new Promise(r=>setTimeout(r,400));
 return {pool:window.__WB.S.lists[0].pool.length, fields:window.__WB.S.lists[0].exportFields};})()`, true));

await step('改顺序+删+加', () => ev(`(async()=>{
 document.querySelectorAll('[data-act=fld-down]')[0].click(); await new Promise(r=>setTimeout(r,150));
 document.querySelectorAll('[data-act=fld-del]')[2].click(); await new Promise(r=>setTimeout(r,150));
 const sel=document.querySelector('#fldSel'); const opt=[...sel.options].find(o=>o.text==='科目名称')||[...sel.options][0];
 sel.value=opt.value; document.querySelector('[data-act=fld-add]').click(); await new Promise(r=>setTimeout(r,200));
 return {fields:window.__WB.S.lists[0].exportFields, head:window.__WB.buildSampleSheets(window.__WB.S.lists[0])[2].rows[0]};})()`, true));

await sleep(1200);
await step('刷新后字段仍在', async () => {
  await send('Page.reload', {});
  await sleep(900); await waitWB(); await sleep(600);
  return ev(`(()=>{const l=window.__WB.S.lists[0];const c=[...document.querySelectorAll('#stageSample .card')].find(x=>x.innerText.includes('本次抽凭结果'));
   return {fields:l.exportFields, pool:l.pool.length, head:c?[...c.querySelectorAll('table.res-table th')].map(e=>e.innerText.trim()):'no result card'};})()`);
});

await step('抓取导出字节', () => ev(`(async()=>{
 let buf=null;
 const oldCreate=URL.createObjectURL;
 URL.createObjectURL=function(blob){ if(blob&&blob.type&&blob.type.indexOf('spreadsheet')>=0){ window.__x=blob; } return oldCreate.call(URL,blob); };
 window.__WB.exportSamples();
 await new Promise(r=>setTimeout(r,300));
 const ab=await window.__x.arrayBuffer(); const u=new Uint8Array(ab);
 let s=''; const CH=0x8000; for(let i=0;i<u.length;i+=CH){ s+=String.fromCharCode.apply(null,u.subarray(i,i+CH)); }
 return btoa(s);})()`, true).then(b => { fs.writeFileSync(ROOT + '/.tmp/out.xlsx', Buffer.from(b, 'base64')); return { size: Buffer.from(b, 'base64').length }; }));

console.log('错误:', errs.length ? errs.join('\n') : '无');
ws.close(); proc.kill(); await sleep(300);
try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) { }
process.exit(0);
