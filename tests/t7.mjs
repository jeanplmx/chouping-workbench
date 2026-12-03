import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');   // file:/// 需要正斜杠
const FIX = path.join(import.meta.dirname, 'fixtures');
const OUTDIR = path.join(import.meta.dirname, '_out');
fs.mkdirSync(OUTDIR, { recursive: true });
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9377;
const PROF = ROOT + '/.tmp/t7' + Date.now();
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
const step = async (n, f) => { try { const v = await f(); console.log('✔', n, '→', JSON.stringify(v)); } catch (e) { console.log('✘', n, '→', e.message); } };
const shot = async (name, sel) => {
  const box = await ev(`(()=>{const e=document.querySelector('${sel}');const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})()`);
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 2 } });
  fs.writeFileSync(OUTDIR + '/' + name, Buffer.from(r.data, 'base64'));
};

const b64 = fs.readFileSync(path.join(FIX, '序时账-大.xlsx')).toString('base64');
await step('导入序时账', () => ev(`(async()=>{
 window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.S.glib={groups:[],cats:[]};window.__WB.render();
 const b=atob("${b64}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'序时账.xlsx'));await new Promise(r=>setTimeout(r,300));
 document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,500));
 return {rows:window.__WB.S.lists[0].rows.length, headers:window.__WB.S.lists[0].headers};})()`, true));

await step('加两条条件', () => ev(`(()=>{const l=window.__WB.S.lists[0];
 const i1=l.headers.indexOf('科目名称'), i2=l.headers.indexOf('贷方');
 l.filters.conds=[{col:i1,op:'contains',v:'银付',on:true},{col:i2,op:'in',v:'应收账款,其他应收款',on:true}];
 window.__WB.render();
 const r=document.querySelector('.hit-box');
 return {i1,i2,hit:r?r.innerText.replace(/\\s+/g,' '):null};})()`));

await step('保存到新建分组「甲集团」', () => ev(`(async()=>{
 const inp=document.querySelector('#groupName'); inp.value='应收账款-银付凭证'; inp.dispatchEvent(new Event('input',{bubbles:true}));
 const sel=document.querySelector('#groupCat'); sel.value='__new__'; sel.dispatchEvent(new Event('change',{bubbles:true}));
 await new Promise(r=>setTimeout(r,200));
 const p=document.querySelector('#p2v'); p.value='甲集团'; document.querySelector('#p2ok').click();
 await new Promise(r=>setTimeout(r,250));
 document.querySelector('[data-act=save-group]').click();
 await new Promise(r=>setTimeout(r,250));
 const g=window.__WB.S.glib.groups[0];
 return {cats:window.__WB.S.glib.cats, name:g.name, cat:g.cat, conds:g.conds.map(c=>c.colName+' '+c.op+' '+c.v)};})()`, true));

await step('清空后应用', () => ev(`(async()=>{
 document.querySelector('[data-act=reset-filter]').click(); await new Promise(r=>setTimeout(r,250));
 const before=window.__WB.S.lists[0].filters.conds.length;
 document.querySelector('[data-act=apply-group]').click(); await new Promise(r=>setTimeout(r,300));
 const l=window.__WB.S.lists[0];
 return {before, after:l.filters.conds.length, cols:l.filters.conds.map(c=>l.headers[c.col]+' '+c.v)};})()`, true));

await shot('shot-panel.png', '#panelFilter');

await step('再存一个未分组组', () => ev(`(async()=>{
 window.__WB.S.lists[0].filters.conds=[{col:window.__WB.S.lists[0].headers.indexOf('摘要'),op:'contains',v:'报销',on:true}];
 window.__WB.render();
 const inp=document.querySelector('#groupName'); inp.value='报销-摘要'; inp.dispatchEvent(new Event('input',{bubbles:true}));
 const sel=document.querySelector('#groupCat'); sel.value=''; sel.dispatchEvent(new Event('change',{bubbles:true}));
 await new Promise(r=>setTimeout(r,150));
 document.querySelector('[data-act=save-group]').click(); await new Promise(r=>setTimeout(r,250));
 return window.__WB.S.glib.groups.map(g=>(g.cat||'未分组')+' / '+g.name);})()`, true));

await step('刷新后组还在', async () => {
  await sleep(1400); await send('Page.reload', {}); await sleep(900);
  for (let i = 0; i < 40; i++) { if (await ev('typeof window.__WB') === 'object') break; await sleep(200); }
  await sleep(500);
  return ev(`(()=>({groups:window.__WB.S.glib.groups.map(g=>(g.cat||'-')+'/'+g.name), cats:window.__WB.S.glib.cats, lists:window.__WB.S.lists.length}))()`);
});

await step('换清单应用（列名不匹配）', () => ev(`(async()=>{
 const b64b=atob("${fs.readFileSync(path.join(FIX, '合同台账样例.xlsx')).toString('base64')}");
 const u=new Uint8Array(b64b.length);for(let i=0;i<b64b.length;i++)u[i]=b64b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'合同台账样例.xlsx'));await new Promise(r=>setTimeout(r,300));
 document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,600));
 const L=window.__WB.S.lists; window.__WB.S.activeId=L[L.length-1].id; window.__WB.render();
 await new Promise(r=>setTimeout(r,200));
 const btn=document.querySelector('[data-act=apply-group]');
 if(!btn) return 'no group button: '+document.querySelector('#panelFilter').innerText.slice(0,120);
 btn.click(); await new Promise(r=>setTimeout(r,300));
 const l=window.__WB.S.lists.find(x=>x.id===window.__WB.S.activeId);
 return {清单:l.name, 应用后条件数:l.filters.conds.length, 条件:l.filters.conds.map(c=>(c.col>=0?l.headers[c.col]:'PwC编号')+' '+c.v), toast:(function(a){return a.length?a[a.length-1].innerText:null})([].slice.call(document.querySelectorAll('.toast')))};})()`, true));

await shot('shot-panel2.png', '#panelFilter');
console.log('错误:', errs.length ? errs.join('\n') : '无');
ws.close(); proc.kill(); await sleep(300);
try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) { }
process.exit(0);
