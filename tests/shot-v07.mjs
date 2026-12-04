/* v0.7 截图：凭证级筛选 + 列宽/隐藏列/全选
 * 用法：node tests/shot-v07.mjs
 * 输出：docs/screenshots/v07-*.png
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
const PORT = 9395;
const PROF = path.join(ROOT, '.tmp', 'shot07') + Date.now();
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
  await sleep(350);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, 'base64'));
  console.log('📸', name);
}

const SRC = path.join(FIX, '筛选样本.xlsx');
const b64 = fs.readFileSync(SRC).toString('base64');
await ev(`(()=>{window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();})()`);
await ev(`(async()=>{const b=atob("${b64}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'筛选样本.xlsx'));await new Promise(r=>setTimeout(r,300));
 document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,400));})()`, true);
await shot('v07-01-导入.png');

await ev(`(()=>{
  window.__T={
    l:()=>window.__WB.S.lists[0],
    addCond(target,colName,op,val){
      const l=this.l();
      const cur=document.querySelector('#panelFilter [data-act=add-cond]');
      if(!cur||cur.getAttribute('data-t')!==target){
        document.querySelector('#panelFilter [data-act=toggle-add][data-t="'+target+'"]').click();
      }
      const ci=l.headers.indexOf(colName);
      const cs=document.querySelector('#condCol');cs.value=String(ci);cs.dispatchEvent(new Event('change',{bubbles:true}));
      const os=document.querySelector('#condOp');os.value=op;os.dispatchEvent(new Event('change',{bubbles:true}));
      const vin=document.querySelector('#condV1');if(vin){vin.value=String(val);vin.dispatchEvent(new Event('input',{bubbles:true}));}
      document.querySelector('#panelFilter [data-act=add-cond][data-t="'+target+'"]').click();
    },
    ids:()=>(window.__WB.S.lists[0].filters.vgroups||[]).map(g=>g.id)
  };
  document.querySelector('[data-act=set-mode][data-m=voucher]').click();
  document.querySelector('[data-act=add-vg]').click();
})()`);
await sleep(200);
await ev(`(async()=>{
  const g=window.__T.ids()[0];
  window.__T.addCond(g,'科目名称','contains','应收账款');await new Promise(r=>setTimeout(r,60));
  window.__T.addCond(g,'核算维度','contains','未结算');await new Promise(r=>setTimeout(r,60));
  window.__T.addCond(g,'借方','gt','0');await new Promise(r=>setTimeout(r,60));
  document.querySelector('[data-act=add-vg]').click();await new Promise(r=>setTimeout(r,60));
  const g2=window.__T.ids()[1];
  window.__T.addCond(g2,'科目名称','contains','主营业务收入');await new Promise(r=>setTimeout(r,60));
  window.__T.addCond(g2,'贷方','gt','0');await new Promise(r=>setTimeout(r,150));
})()`, true);
await shot('v07-02-凭证级筛选.png');

/* 隐藏几列 + 拉宽核算维度，展示「已隐藏 n 列」与拖宽结果 */
await ev(`(()=>{
  const l=window.__WB.S.lists[0];
  const H=n=>l.headers.indexOf(n);
  l.hidden=['期间','凭证类型','记账日期','摘要'].map(H).filter(i=>i>=0);
  l.widths=l.widths||{}; l.widths[H('核算维度')]=300;
  window.__WB.render();
})()`);
await shot('v07-03-隐藏列与列宽.png');

/* 表头浮层：全选 + 列操作 */
await ev(`(()=>{
  const l=window.__WB.S.lists[0];
  const ci=l.headers.indexOf('科目名称');
  document.querySelector('[data-act=hdr-menu][data-col="'+ci+'"]').click();
})()`);
await shot('v07-04-表头全选.png');

/* 列设置弹窗 */
await ev(`(()=>{
  document.querySelector('[data-act=hdr-menu][data-col="'+(window.__WB.S.lists[0].headers.indexOf('科目名称'))+'"]');
  document.querySelector('[data-hm=settings]').click();
})()`);
await shot('v07-05-列设置.png');

try { ws.close(); } catch (e) { }
await cleanupEdgeProfile(proc, PROF);
