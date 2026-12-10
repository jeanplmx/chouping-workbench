/* v1.3 截图：筛选条件 / 只看本条件折叠 / 类别覆盖新填法 / 一轮制结果表 / 凭证明细取值行 / 导出记录
 * 用法：node tests/shot-v13.mjs
 * 输出：docs/screenshots/v13-*.png
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { cleanupEdgeProfile } from './lib/edgeprof.mjs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9401;
const PROF = path.join(ROOT, '.tmp', 'shot13') + Date.now();
fs.mkdirSync(path.dirname(PROF), { recursive: true });

const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1560,1000',
  '--force-device-scale-factor=1', '--allow-file-access-from-files', '--remote-debugging-port=' + PORT,
  '--user-data-dir=' + PROF, PAGE], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let target = null;
for (let i = 0; i < 60 && !target; i++) {
  try {
    const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
    target = list.find(x => x.type === 'page' && x.webSocketDebuggerUrl && decodeURI(x.url).includes('抽凭'));
  } catch (e) { }
  if (!target) await sleep(300);
}
if (!target) { console.log('无法连接浏览器'); await cleanupEdgeProfile(proc, PROF); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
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
  await sleep(450);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, 'base64'));
  console.log('shot', name);
}
function scrollTo(sel) {
  return ev('(()=>{const el=document.querySelector("' + sel + '");if(!el)return -1;const sc=document.querySelector(".sample-scroll")||document.scrollingElement;sc.scrollTop+=el.getBoundingClientRect().top-sc.getBoundingClientRect().top-14;return sc.scrollTop;})()');
}

/* ---- 样例数据：10 张凭证，摘要里带 5 家船运/人力/咨询公司名 ---- */
const HDR = '期间,凭证类型,凭证号,记账日期,摘要,科目编码,科目名称,借方,贷方,核算维度';
const V = [
  ['0001', '2026-01-05', '支付锦江航运运费', '6601.01', '管理费用-运费', '12000', '甲客商'],
  ['0002', '2026-01-09', '支付海华轮船运费', '6601.01', '管理费用-运费', '8600', '乙客商'],
  ['0003', '2026-01-21', '支付锦航人力劳务费', '6602.01', '管理费用-人工', '4500', '丙客商'],
  ['0004', '2026-02-04', '支付锦诚国际咨询费', '6602.02', '管理费用-咨询费', '6800', '丁客商'],
  ['0005', '2026-02-12', '支付满强航运运费', '6601.01', '管理费用-运费', '9300', '戊客商'],
  ['0006', '2026-02-18', '报销办公用品', '6602.03', '管理费用-其他', '1500', '己客商'],
  ['0007', '2026-03-04', '支付锦江航运运费', '6601.01', '管理费用-运费', '7000', '庚客商'],
  ['0008', '2026-03-09', '支付海华轮船运费', '6601.01', '管理费用-运费', '5200', '辛客商'],
  ['0009', '2026-03-15', '支付其他零星费用', '6602.03', '管理费用-其他', '900', '壬客商'],
  ['0010', '2026-03-22', '支付锦诚国际咨询费', '6602.02', '管理费用-咨询费', '3300', '癸客商'],
  ['0011', '2026-03-25', '支付锦航人力运费', '6601.01', '管理费用-运费', '2400', '子客商'],
  ['0012', '2026-03-28', '支付锦诚国际运费', '6601.01', '管理费用-运费', '3600', '丑客商']
];
const LINES = [];
V.forEach(function (v, i) {
  const per = i < 3 ? '2026年1期' : (i < 6 ? '2026年2期' : '2026年3期');
  LINES.push([per, '转账', v[0], v[1], v[2], v[3], v[4], v[5], '', '客商:' + v[6] + '; 状态:未结算'].join(','));
  const bankSum = v[0] === '0005' ? v[2] : '';
  LINES.push([per, '转账', v[0], v[1], bankSum, '1002.01', '银行存款', '', v[5], ''].join(','));
});
const NL = String.fromCharCode(10);
const b64 = Buffer.from([HDR].concat(LINES).join(NL), 'utf8').toString('base64');

/* ---- 1 导入 ---- */
await ev('(()=>{window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();})()');
const impExpr = '(async()=>{const b=atob("' + b64 + '");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);await window.__WB.handleFile(new File([u],"2026年3月序时账.csv",{type:"text/csv"}));await new Promise(r=>setTimeout(r,300));document.querySelector("#wzOk").click();await new Promise(r=>setTimeout(r,600));})()';
await ev(impExpr, true);

/* ---- 2 建两个凭证级条件组 ---- */
await ev('(()=>{const S=window.__WB.S;const l=S.lists[0];const H=n=>l.headers.indexOf(n);l.filters.mode="voucher";l.filters.conds=[];l.filters.vgroups=[{id:"g1",name:"运费",on:true,logic:"AND",only:false,conds:[{col:H("摘要"),op:"contains",v:"运费",on:true}]},{id:"g2",name:"费用",on:true,logic:"AND",only:false,conds:[{col:H("科目名称"),op:"contains",v:"管理费用",on:true}]}];S.tab="data";window.__WB.render();})()');
await sleep(3200);
await shot('v13-01-筛选条件.png');

/* ---- 3 只看本条件 + 按凭证折叠 ---- */
await ev('(()=>{const b=document.querySelector("[data-act=toggle-vg-only]");if(b)b.click();})()');
await sleep(400);
await ev('(()=>{const tr=document.querySelector("#tableWrap tbody tr.fold-row");if(tr)tr.click();})()');
await shot('v13-02-只看本条件折叠.png');
await ev('(()=>{const b=document.querySelector("[data-act=toggle-vg-only]");if(b)b.click();})()');
await sleep(300);

/* ---- 4 抽凭页：类别覆盖 ---- */
await ev('(()=>{const S=window.__WB.S;S.tab="sample";S.sm.n=5;S.sm.coverage=false;S.sm.seed="2026";window.__WB.render();})()');
await ev('(()=>{const b=document.querySelector("[data-act=add-cover]");if(b)b.click();})()');
await sleep(300);
await ev('(()=>{const ta=document.querySelector("#coverText0");ta.value="锦江航运、海华轮船、锦航人力、锦诚国际、满强航运";ta.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));})()');
await sleep(400);
await ev('(()=>{const ta=document.querySelector("#coverText0");ta.value="鑫海港口";ta.dispatchEvent(new Event("input",{bubbles:true}));})()');
await scrollTo('.ov-cover');
await shot('v13-03-类别覆盖.png');

/* ---- 5 抽凭 → 删一条 → 继续补抽 ---- */
await ev('(()=>{const b=document.querySelector("[data-act=run-sample]");if(b)b.click();})()');
await sleep(1200);
await ev('(()=>{const b=document.querySelector("#stageSample [data-act=del-pool-item]");if(b)b.click();})()');
await sleep(500);
await scrollTo('[data-act=run-sample]');
await shot('v13-04-抽凭结果与补抽.png');

/* ---- 6 凭证明细：候选分录 + 设为取值行 ---- */
await ev('(()=>{const b=document.querySelector("#stageSample [data-act=view-voucher]");if(b)b.click();})()');
await sleep(600);
await shot('v13-05-取值行人工指定.png');
await ev('(()=>{const b=document.querySelector("[data-act=rep-set]");if(b)b.click();})()');
await sleep(600);
await shot('v13-06-取值行已指定.png');
await ev('(()=>{const o=document.querySelector(".overlay");if(o)o.remove();})()');

/* ---- 7 导出 → 导出记录 ---- */
await ev('(()=>{document.querySelector("#btnExport").click();})()');
await sleep(1200);
await ev('(()=>{const b=document.querySelector("[data-act=toggle-export]");if(b)b.click();})()');
await sleep(400);
await scrollTo('.batch-list');
await shot('v13-07-导出记录.png');

try { ws.close(); } catch (e) { }
await cleanupEdgeProfile(proc, PROF);
process.exit(0);
