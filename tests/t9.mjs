import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');   // file:/// 需要正斜杠
const FIX = path.join(import.meta.dirname, 'fixtures');
const OUTDIR = path.join(import.meta.dirname, '_out');
fs.mkdirSync(OUTDIR, { recursive: true });
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9381;
const PROF = ROOT + '/.tmp/t9' + Date.now();
fs.mkdirSync(PROF, { recursive: true });
const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1440,1000',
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
for (let i = 0; i < 60; i++) { if (await ev('typeof window.__WB') === 'object') break; await sleep(200); }
const step = async (n, f) => { try { const v = await f(); console.log('✔', n, '→', JSON.stringify(v)); } catch (e) { console.log('✘', n, '→', e.message); } };

const H = '期间,凭证类型,凭证号,记账日期,摘要,科目编码,科目名称,借方,贷方,审核人';
const p1 = [
  H,
  '2026年1期,银付,0001,2026-01-05,支付供应商A,6602.01,管理费用,1200,,张三',
  '2026年1期,银付,0001,2026-01-05,支付供应商A,1002.01,银行存款,,1200,张三',
  '2026年1期,银付,0002,2026-01-08,收到货款B,1002.01,银行存款,5600,,李四',
  '2026年1期,银付,0002,2026-01-08,收到货款B,1122.01,应收账款,,5600,李四'
].join('\n');
const p2 = [
  H,
  '2026年2期,银付,0003,2026-02-03,支付运费C,6601.02,销售费用,880,,王五',
  '2026年2期,银付,0003,2026-02-03,支付运费C,1002.01,银行存款,,880,王五',
  '2026年2期,银付,0004,2026-02-11,计提工资D,6602.02,管理费用,45000,,赵六',
  '2026年2期,银付,0004,2026-02-11,计提工资D,2211.01,应付职工薪酬,,45000,赵六'
].join('\n');
const bad = [
  '期间,凭证类型,凭证号,记账日期,摘要,科目编码,科目名称,借方,贷方,复核人',
  '2026年3期,银付,0005,2026-03-01,测试,6602.01,管理费用,100,,某人'
].join('\n');

const b64 = s => Buffer.from(s, 'utf8').toString('base64');
await step('导入 part1.csv', () => ev(`(async()=>{
 window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();
 const b=atob("${b64(p1)}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'part1.csv',{type:'text/csv'}));await new Promise(r=>setTimeout(r,400));
 document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,500));
 const l=window.__WB.S.lists[0];
 return {rows:l.rows.length, vouchers:l._c.stats.voucherCount, headers:l.headers};})()`, true));

await step('合并 part2.csv', () => ev(`(async()=>{
 const l=window.__WB.S.lists[0];
 const csv=new TextDecoder().decode(Uint8Array.from(atob("${b64(p2)}"),c=>c.charCodeAt(0)));
 const raw=csv.split(/\\r?\\n/).map(x=>x.split(','));
 const d=window.__WB.tableFromRaw(raw);
 const diff=window.__WB.headerDiff(l.headers,d.headers);
 window.__WB.doMerge(l,{name:'part2.csv'},d);
 await new Promise(r=>setTimeout(r,400));
 return {diff:diff.ok, rows:l.rows.length, vouchers:l._c.stats.voucherCount, sources:l.sources.map(s=>s.name+':'+s.rows), rowSrc:[...new Set(l.rowSrc)]};})()`, true));

await step('表头不一致被拦下', () => ev(`(()=>{const l=window.__WB.S.lists[0];
 const csv=new TextDecoder().decode(Uint8Array.from(atob("${b64(bad)}"),c=>c.charCodeAt(0)));
 const raw=csv.split(/\\r?\\n/).map(x=>x.split(','));
 const d=window.__WB.tableFromRaw(raw);
 return window.__WB.headerDiff(l.headers,d.headers);})()`));

await step('抽样 + 导出结构', () => ev(`(async()=>{
 const l=window.__WB.S.lists[0];
 document.querySelector('.tabs button[data-tab=sample]').click(); await new Promise(r=>setTimeout(r,250));
 const n=document.querySelector('#smN'); n.value='3'; n.dispatchEvent(new Event('input',{bubbles:true}));
 document.querySelector('[data-act=run-sample]').click(); await new Promise(r=>setTimeout(r,350));
 const sh=window.__WB.buildSampleSheets(l);
 return {pool:l.pool.length,
   sheetNames:sh.map(s=>s.name),
   明细表头:sh[1].rows[0],
   明细首行来源:sh[1].rows[1][sh[1].rows[0].indexOf('来源文件')],
   参数含数据来源:sh[3].rows.filter(r=>r[0]==='数据来源').map(r=>r[1])};})()`, true));

await step('刷新后合并结果还在', async () => {
  await sleep(1200); await send('Page.reload', {}); await sleep(900);
  for (let i = 0; i < 40; i++) { if (await ev('typeof window.__WB') === 'object') break; await sleep(200); }
  await sleep(400);
  return ev(`(()=>{const l=window.__WB.S.lists[0];return {rows:l.rows.length, sources:(l.sources||[]).map(s=>s.name), rowSrcLen:(l.rowSrc||[]).length};})()`);
});
console.log('错误:', errs.length ? errs.join('\n') : '无');
ws.close(); proc.kill(); await sleep(400);
try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) {
  const cp = await import('child_process'); try { cp.execSync(`cmd /c rmdir /s /q "${PROF.replace(/\//g, '\\')}"`); } catch (e2) { }
}
process.exit(0);await step('合并 part2.csv', () => ev(`(async()=>{
 const l=window.__WB.S.lists[0];
 const csv=new TextDecoder().decode(Uint8Array.from(atob("${b64(p2)}"),c=>c.charCodeAt(0)));
 const raw=csv.split(/\\r?\\n/).map(x=>x.split(','));
 const d=window.__WB.tableFromRaw(raw);
 const diff=window.__WB.headerDiff(l.headers,d.headers);
 window.__WB.doMerge(l,{name:'part2.csv'},d);
 await new Promise(r=>setTimeout(r,400));
 return {diff:diff.ok, rows:l.rows.length, vouchers:l._c.stats.voucherCount, sources:l.sources.map(s=>s.name+':'+s.rows), rowSrc:[...new Set(l.rowSrc)]};})()`, true));

await step('表头不一致被拦下', () => ev(`(()=>{const l=window.__WB.S.lists[0];
 const csv=new TextDecoder().decode(Uint8Array.from(atob("${b64(bad)}"),c=>c.charCodeAt(0)));
 const raw=csv.split(/\\r?\\n/).map(x=>x.split(','));
 const d=window.__WB.tableFromRaw(raw);
 return window.__WB.headerDiff(l.headers,d.headers);})()`));

await step('抽样 + 导出结构', () => ev(`(async()=>{
 const l=window.__WB.S.lists[0];
 document.querySelector('.tabs button[data-tab=sample]').click(); await new Promise(r=>setTimeout(r,250));
 const n=document.querySelector('#smN'); n.value='3'; n.dispatchEvent(new Event('input',{bubbles:true}));
 document.querySelector('[data-act=run-sample]').click(); await new Promise(r=>setTimeout(r,350));
 const sh=window.__WB.buildSampleSheets(l);
 return {pool:l.pool.length,
   sheetNames:sh.map(s=>s.name),
   明细表头:sh[1].rows[0],
   明细首行来源:sh[1].rows[1][sh[1].rows[0].indexOf('来源文件')],
   参数含数据来源:sh[3].rows.filter(r=>r[0]==='数据来源').map(r=>r[1])};})()`, true));

await step('刷新后合并结果还在', async () => {
  await sleep(1200); await send('Page.reload', {}); await sleep(900);
  for (let i = 0; i < 40; i++) { if (await ev('typeof window.__WB') === 'object') break; await sleep(200); }
  await sleep(400);
  return ev(`(()=>{const l=window.__WB.S.lists[0];return {rows:l.rows.length, sources:(l.sources||[]).map(s=>s.name), rowSrcLen:(l.rowSrc||[]).length};})()`);
});
console.log('错误:', errs.length ? errs.join('\n') : '无');
ws.close(); proc.kill(); await sleep(400);
try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) {
  const cp = await import('child_process'); try { cp.execSync(`cmd /c rmdir /s /q "${PROF.replace(/\//g, '\\')}"`); } catch (e2) { }
}
process.exit(0);
