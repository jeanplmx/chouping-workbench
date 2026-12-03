import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');   // file:/// 需要正斜杠
const FIX = path.join(import.meta.dirname, 'fixtures');
const OUTDIR = path.join(import.meta.dirname, '_out');
fs.mkdirSync(OUTDIR, { recursive: true });
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9383;
const PROF = ROOT + '/.tmp/t10' + Date.now();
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
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise(r => pend.set(i, r)); };
const ev = async (x, a = false) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: a, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
await send('Runtime.enable'); await send('Page.enable');
for (let i = 0; i < 60; i++) { if (await ev('typeof window.__WB') === 'object') break; await sleep(200); }
const step = async (n, f) => { try { const v = await f(); console.log('✔', n, '→', JSON.stringify(v)); } catch (e) { console.log('✘', n, '→', e.message); } };
const shotEl = async (name, sel) => {
  const box = await ev(`(()=>{const e=document.querySelector('${sel}');const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})()`);
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 2 } });
  fs.writeFileSync(OUTDIR + '/' + name, Buffer.from(r.data, 'base64'));
};
const H = '期间,凭证类型,凭证号,记账日期,摘要,科目编码,科目名称,借方,贷方,审核人';
const p1 = [H,
  '2026年1期,银付,0001,2026-01-05,支付供应商A,6602.01,管理费用,1200,,张三',
  '2026年1期,银付,0001,2026-01-05,支付供应商A,1002.01,银行存款,,1200,张三',
  '2026年1期,银付,0002,2026-01-08,收到货款B,1002.01,银行存款,5600,,李四',
  '2026年1期,银付,0002,2026-01-08,收到货款B,1122.01,应收账款,,5600,李四'].join('\n');
const p2 = [H,
  '2026年2期,银付,0003,2026-02-03,支付运费C,6601.02,销售费用,880,,王五',
  '2026年2期,银付,0003,2026-02-03,支付运费C,1002.01,银行存款,,880,王五'].join('\n');
const bad = ['期间,凭证类型,凭证号,记账日期,摘要,科目编码,科目名称,借方,贷方,复核人',
  '2026年3期,银付,0005,2026-03-01,测试,6602.01,管理费用,100,,某人'].join('\n');
const b64 = s => Buffer.from(s, 'utf8').toString('base64');

await step('导入 part1', () => ev(`(async()=>{
 window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();
 const b=atob("${b64(p1)}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'part1.csv',{type:'text/csv'}));await new Promise(r=>setTimeout(r,350));
 document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,500));
 return {rows:window.__WB.S.lists[0].rows.length};})()`, true));

await step('表头不一致 → 报错弹窗', () => ev(`(async()=>{
 const l=window.__WB.S.lists[0];
 const f=new File([Uint8Array.from(atob("${b64(bad)}"),function(c){return c.charCodeAt(0)})],'part3.csv',{type:'text/csv'});
 window.__WB.appendData(l,f); await new Promise(r=>setTimeout(r,600));
 const m=[...document.querySelectorAll('.modal, .overlay, [class*=modal]')].pop();
 return {title:(m?m.innerText:'').split('\\n')[0], body:(m?m.innerText:'').slice(0,160)};})()`, true));

await shotEl('shot-merge-bad.png', '.modal');
await ev(`(()=>{const b=document.querySelector('.modal [data-close]'); if(b) b.click();})()`);
await sleep(200);

await step('⊕ 按钮接线', () => ev(`(()=>{
 let created=false;
 const old=document.createElement.bind(document);
 document.createElement=function(tag){ const el=old(tag); if(String(tag).toLowerCase()==='input'){ const oc=el.click; el.click=function(){created=true;}; } return el; };
 const btn=document.querySelector('[data-act=append-data]');
 if(!btn) return 'no button';
 btn.click();
 document.createElement=old;
 return {button:!!btn, inputCreated:created};})()`));
await sleep(200);

await step('合并确认弹窗', () => ev(`(async()=>{
 const l=window.__WB.S.lists[0];
 const f=new File([Uint8Array.from(atob("${b64(p2)}"),function(c){return c.charCodeAt(0)})],'part2.csv',{type:'text/csv'});
 window.__WB.appendData(l,f); await new Promise(r=>setTimeout(r,600));
 const m=[...document.querySelectorAll('.modal')].pop();
 return {title:(m?m.innerText:'').split('\\n')[0], body:(m?m.innerText:'').slice(0,180)};})()`, true));

await shotEl('shot-merge-ok.png', '.modal');
await step('确认合并', () => ev(`(async()=>{
 document.querySelector('#c2ok').click(); await new Promise(r=>setTimeout(r,500));
 const l=window.__WB.S.lists[0];
 return {rows:l.rows.length, vouchers:l._c.stats.voucherCount, sources:(l.sources||[]).map(s=>s.name)};})()`, true));

// v0.6：体积门槛已移除，65MB 的文件不应再出现任何"文件较大"确认框
await step('v0.6 无体积门槛（65MB 直接解析，不弹确认）', () => ev(`(async()=>{
 const big=new File([new Uint8Array(65*1024*1024)],'huge.xlsx');
 await window.__WB.handleFile(big); await new Promise(r=>setTimeout(r,800));
 const modals=[...document.querySelectorAll('.modal')];
 const titles=modals.map(m=>m.innerText.split('\\n')[0]);
 return {弹窗数:modals.length, 标题:titles, 有体积提示:titles.some(t=>/文件较大|解析失败/.test(t))};})()`, true));
await ev(`(()=>{const b=document.querySelector('.modal [data-close]'); if(b) b.click();})()`);

console.log('错误:', errs.length ? errs.join('\n') : '无');
ws.close(); proc.kill(); await sleep(400);
try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) {
  const cp = await import('child_process'); try { cp.execSync(`cmd /c rmdir /s /q "${PROF.replace(/\//g, '\\')}"`); } catch (e2) { }
}
process.exit(0);
