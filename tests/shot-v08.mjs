/* v0.8 截图：可编辑分配表 / 大金额覆盖与点状图 / 条件卡滚动
 * 用法：node tests/shot-v08.mjs
 * 输出：docs/screenshots/v08-*.png
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { cleanupEdgeProfile } from './lib/edgeprof.mjs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');
const FIX = path.join(import.meta.dirname, 'fixtures');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9396;
const PROF = path.join(ROOT, '.tmp', 'shot08') + Date.now();
fs.mkdirSync(path.dirname(PROF), { recursive: true });

const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1560,1000',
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
const ev = async (x, a = false) => {
  const r = await send('Runtime.evaluate', { expression: x, awaitPromise: a, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
await send('Runtime.enable'); await send('Page.enable');
for (let i = 0; i < 80; i++) { if (await ev('typeof window.__WB') === 'object') break; await sleep(200); }

async function shot(name) {
  await sleep(400);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, 'base64'));
  console.log('📸', name);
}

const b64 = fs.readFileSync(path.join(FIX, '分配样本.xlsx')).toString('base64');
await ev(`(()=>{window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();})()`);
await ev(`(async()=>{const b=atob("${b64}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'分配样本.xlsx'));await new Promise(r=>setTimeout(r,300));
 document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,400));})()`, true);

// 两个凭证级条件组
await ev(`(()=>{
  const l=window.__WB.S.lists[0]; const H=n=>l.headers.indexOf(n);
  const cond=(n,op,v)=>({col:H(n),op,v:String(v),on:true});
  l.filters.mode='voucher'; l.filters.conds=[];
  l.filters.vgroups=[
    {id:'g1',name:'组1',on:true,logic:'AND',conds:[cond('科目名称','contains','应收账款'),cond('借方','gt',0)]},
    {id:'g2',name:'组2',on:true,logic:'AND',conds:[cond('科目名称','contains','主营业务收入'),cond('贷方','gt',0)]}
  ];
  window.__WB.render();
})()`);
await shot('v08-01-按凭证筛选.png');

// 抽凭页：开月份覆盖 + 手改分配 + 开大金额
await ev(`(()=>{
  document.querySelector('.tabs button[data-tab=sample]').click();
  document.querySelector('#smCover').click();
  document.querySelector('[data-act=alloc-inc][data-m="2026-01"]').click();
  document.querySelector('[data-act=alloc-inc][data-m="2026-01"]').click();
  document.querySelector('#amtOn').click();
})()`);
await ev(`(()=>{const s=document.querySelector('.sample-scroll'); s.scrollTop = 0;})()`);
await shot('v08-02-抽凭页上半.png');

await ev(`(()=>{const s=document.querySelector('.sample-scroll'); const c=[...document.querySelectorAll('.card')].find(x=>/覆盖策略/.test(x.innerText)); s.scrollTop = c.offsetTop - 12;})()`);
await shot('v08-03-覆盖策略.png');

await ev(`(()=>{const s=document.querySelector('.sample-scroll'); const c=document.querySelector('.amt-plot-wrap'); s.scrollTop = c.offsetTop - 60;})()`);
await shot('v08-04-金额分布.png');

// 条件卡滚动：再加 4 组
await ev(`(()=>{
  const l=window.__WB.S.lists[0]; const ci=l.headers.indexOf('摘要');
  for(let i=0;i<4;i++) l.filters.vgroups.push({id:'pad'+i,name:'填充'+i,on:true,logic:'AND',conds:[{col:ci,op:'contains',v:'确认',on:true}]});
  document.querySelector('.tabs button[data-tab=data]').click();
  const b=document.querySelector('.panel-body.flexcol > .fcard .fcard-body'); if(b) b.scrollTop = 120;
})()`);
await shot('v08-05-条件卡滚动.png');

await cleanupEdgeProfile(proc, PROF);
console.log('done');
