/* t14 · v1.0 验收：月份覆盖回退 / 金额按组与代表行统一 / 名额个数 / 分块导出
 *
 * 用法：node tests/t14.mjs
 * 依赖：tests/fixtures/分配样本.xlsx（8 个月 × 8 凭证，由 gen.mjs 生成）
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { cleanupEdgeProfile } from './lib/edgeprof.mjs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');
const FIX = path.join(import.meta.dirname, 'fixtures');
const SRC = path.join(FIX, '分配样本.xlsx');
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9392;
const PROF = path.join(ROOT, '.tmp', 'prof14') + Date.now();
fs.mkdirSync(path.dirname(PROF), { recursive: true });

const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1440,1200',
  '--allow-file-access-from-files', '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROF, PAGE], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function tgt() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const l = await r.json();
      const p = l.find(x => x.type === 'page' && x.webSocketDebuggerUrl && decodeURI(x.url).includes('抽凭'));
      if (p) return p;
    } catch (e) { }
    await sleep(300);
  }
}
const t = await tgt();
if (!t) { console.log('✘ 无法连接浏览器'); process.exit(1); }
const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0; const pend = new Map(); const errs = [];
await new Promise(r => ws.addEventListener('open', r));
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push('console:' + m.params.args.map(a => a.value || a.description).join(' '));
});
function send(m, p = {}) { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise(res => pend.set(i, res)); }
async function ev(x, a = false) {
  const r = await send('Runtime.evaluate', { expression: x, awaitPromise: a, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
await send('Runtime.enable'); await send('Page.enable');
for (let i = 0; i < 80; i++) { if (await ev('typeof window.__WB') === 'object') break; await sleep(200); }

let pass = 0, fail = 0;
const step = async (n, f) => {
  try {
    const v = await f();
    console.log('✔', n, '→', JSON.stringify(v));
    pass++;
    return v;
  } catch (e) { console.log('✘', n, '→', e.message); fail++; }
};
const ok = (name, cond, detail) => {
  console.log((cond ? '✔ ' : '✘ ') + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : ''));
  if (cond) pass++; else fail++;
};

/* ---------- 页面内工具 ---------- */
await ev(`window.__T = {
  l: () => window.__WB.S.lists[0],
  S: () => window.__WB.S,
  dr: () => window.__WB.S.lists.length,
  click: (sel) => { const el = document.querySelector(sel); if (!el) throw new Error('找不到 ' + sel); el.click(); return true; },
  setInput: (sel, v, evt) => {
    const el = document.querySelector(sel); if (!el) throw new Error('找不到 ' + sel);
    el.value = String(v);
    el.dispatchEvent(new Event(evt || 'change', { bubbles: true }));
    return true;
  },
  runDisabled: () => { const b = document.querySelector('[data-act=run-sample]'); return b ? b.disabled : null; },
  sheets: () => window.__WB.buildSampleSheets(window.__WB.S.lists[0]),
  sheet: (n) => window.__WB.buildSampleSheets(window.__WB.S.lists[0]).filter(s => s.name === n)[0]
};`);
await ev(`(()=>{window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();})()`);

/* ---------- 1. 导入 ---------- */
const imp = await step('导入 分配样本.xlsx', () => ev(`(async()=>{
  const b=atob("${fs.readFileSync(SRC).toString('base64')}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
  await window.__WB.handleFile(new File([u],'分配样本.xlsx'));await new Promise(r=>setTimeout(r,300));
  document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,400));
  const l=window.__WB.S.lists[0];const c=window.__WB.C;
  const g=c.groupVouchers(l.rows.map((_,i)=>i),i=>c.buildKey(l.rows[i],l.key.cols,{sep:l.key.sep,trim:true,pad:l.key.pad||0,padCol:l.key.padCol,periodCol:l.key.periodCol}),null);
  const ms={}; l._c.months.forEach(m=>{if(m)ms[m]=1;});
  return {行:l.rows.length, 凭证:g.vouchers.length, 月份:Object.keys(ms).length};
})()`, true));
ok('样本规模 128 行 / 64 凭证 / 8 个月', imp && imp.行 === 128 && imp.凭证 === 64 && imp.月份 === 8, imp);

/* ---------- 2. 两个凭证级条件组，切到抽凭页 ---------- */
await step('建两个条件组并切到抽凭页', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  const H=n=>l.headers.indexOf(n);
  const cond=(n,op,v)=>({col:H(n),op,v:String(v),on:true});
  l.filters.mode='voucher';
  l.filters.conds=[];
  l.filters.vgroups=[
    {id:'g1',name:'组1',on:true,logic:'AND',conds:[cond('科目名称','contains','应收账款'),cond('借方','gt',0)]},
    {id:'g2',name:'组2',on:true,logic:'AND',conds:[cond('科目名称','contains','主营业务收入'),cond('贷方','gt',0)]}
  ];
  window.__WB.render();
  document.querySelector('.tabs button[data-tab=sample]').click();
  return {mode:l.filters.mode, 组数:l.filters.vgroups.length, 命中:document.querySelector('.hit-box') ? document.querySelector('.hit-box').innerText.replace(/\\s+/g,' ').trim() : ''};
})()`));

/* ---------- 3. 月份覆盖回退到 v0.7 ---------- */
const cov = await step('开月份覆盖：只有 chip / 每月最少 / 全选月份', () => ev(`(()=>{
  document.querySelector('#smCover').click();
  return {
    月份chip: document.querySelectorAll('[data-act=cover-month]').length,
    每月最少: !!document.querySelector('#smMin'),
    全选月份: !!document.querySelector('[data-act=cover-month-all]'),
    分配表行: document.querySelectorAll('.alloc-row').length,
    锁: document.querySelectorAll('.lk').length,
    合计行: !!document.querySelector('.alloc-sum'),
    重算: !!document.querySelector('[data-act=alloc-recalc]'),
    步进: document.querySelectorAll('[data-act=alloc-inc],[data-act=alloc-dec]').length,
    只读预览: !!document.querySelector('.alloc-line'),
    n: window.__T.S().sm.n,
    按钮禁用: window.__T.runDisabled()
  };
})()`));
ok('月份覆盖回退到位（无分配表 / 锁 / 合计 / 重算 / 步进）',
  cov && cov.分配表行 === 0 && cov.锁 === 0 && cov.合计行 === false && cov.重算 === false && cov.步进 === 0 &&
  cov.月份chip === 8 && cov.每月最少 === true && cov.全选月份 === true && cov.只读预览 === true && cov.按钮禁用 === false, cov);

const algo = await step('算法分配预览：抽 10、每月最少 1', () => ev(`(()=>{
  window.__T.setInput('#smN', 10);
  const txt = ((document.querySelector('.alloc-line') || {}).innerText || '');
  const i = txt.indexOf('合计');
  let num = '';
  for (let k = i + 2; k < txt.length; k++) { const ch = txt.charAt(k); if (ch >= '0' && ch <= '9') num += ch; else if (num) break; }
  return {预览: txt.trim().slice(0, 90), 合计: num, n: window.__T.S().sm.n};
})()`));
ok('分配预览只读，合计 = 目标 10', algo && +algo.合计 === 10 && algo.n === 10, algo);

const small = await step('把数量改成 3：不标红、不禁用、没有分配表', () => ev(`(()=>{
  window.__T.setInput('#smN', 3);
  return {n: window.__T.S().sm.n, 按钮禁用: window.__T.runDisabled(),
    分配表行: document.querySelectorAll('.alloc-row').length, 标红: !!document.querySelector('.alloc-sum.bad')};
})()`));
ok('数量与月份分配不再互相牵制', small && small.按钮禁用 === false && small.分配表行 === 0 && small.标红 === false, small);
await step('数量恢复 10', () => ev(`(()=>{ window.__T.setInput('#smN', 10); return window.__T.S().sm.n; })()`));

/* ---------- 4. 大金额覆盖：金额按哪一组 + 名额个数 + 滑轨 ---------- */
const amtUi = await step('打开大金额覆盖：组选择 / X% / 名额个数 / 滑轨', () => ev(`(()=>{
  document.querySelector('#amtOn').click();
  const sel = document.querySelector('#amtGroup');
  return {
    开: window.__T.S().sm.amtOn,
    组选项: sel ? [...sel.options].map(function (o) { return o.text.slice(0, 16); }) : [],
    X输入: !!document.querySelector('#amtTop'),
    名额输入: !!document.querySelector('#amtQuotaN'),
    占比: ((document.querySelector('.pctnote') || {}).innerText || '').trim(),
    滑轨: !!document.querySelector('#amtRail') && !!document.querySelector('#amtHandle'),
    画布: !!document.getElementById('amtPlot'),
    快捷chip: document.querySelectorAll('[data-act=amt-top],[data-act=amt-quota],[data-act=amt-mode]').length,
    借贷口径切换: document.querySelectorAll('.amt-mode-row').length
  };
})()`));
ok('金额覆盖界面：可选组、名额填个数、有滑轨、无快捷 chip、无借/贷口径切换',
  amtUi && amtUi.组选项.length === 2 && amtUi.名额输入 && amtUi.滑轨 && amtUi.快捷chip === 0 && amtUi.借贷口径切换 === 0, amtUi);

const grp = await step('切到组 2 → 阈值与读数变', () => ev(`(()=>{
  const before = (document.querySelector('.amt-ro') || {}).innerText || '';
  const sel = document.querySelector('#amtGroup');
  const vals = [...sel.options].map(function (o) { return o.value; }).filter(function (v) { return v !== 'row'; });
  sel.value = vals[1];
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  const after = (document.querySelector('.amt-ro') || {}).innerText || '';
  return {组: window.__T.S().sm.amtGroup, 变化: before !== after, 读数: after.trim().slice(0, 70)};
})()`));
ok('切换金额口径组后读数变化', grp && grp.变化 === true, grp);

const quota = await step('名额填 5 → 占比显示 50%', () => ev(`(()=>{
  window.__T.setInput('#amtQuotaN', 5);
  return {N: window.__T.S().sm.amtQuotaN, 占比: ((document.querySelector('.pctnote') || {}).innerText || '').trim()};
})()`));
ok('名额按个数填，占比自动显示', quota && quota.N === 5 && quota.占比.indexOf('50%') >= 0, quota);

/* ---------- 5. 抽凭：批次 + 代表行快照 ---------- */
await step('确认抽凭', () => ev(`(async()=>{
  document.querySelector('[data-act=run-sample]').click();
  await new Promise(function (r) { setTimeout(r, 400); });
  const l = window.__T.l();
  return {抽中: l.batches[l.batches.length - 1].keys.length, 抽样集: l.pool.length};
})()`, true));

const run = await ev(`(()=>{const l=window.__T.l();const b=l.batches[l.batches.length-1];
  const ah=(b.sm&&b.sm.amtHit)||{};
  return {keys:b.keys.length, 有monthAlloc: !!b.monthAlloc, minPer:b.minPer, amtOn:!!(b.sm&&b.sm.amtOn),
    quotaN:b.sm&&b.sm.amtQuotaN, group:b.sm&&b.sm.amtGroup,
    amtHitSum: Object.keys(ah).reduce(function(a,k){return a+ah[k];},0),
    groups:(b.groups||[]).length,
    repsWith:l.pool.filter(function(p){return (p.reps||[]).length===2 && p.reps.every(function(r){return r.amt!=null;});}).length,
    pool:l.pool.length};})()`);
ok('批次：不再有 monthAlloc，有每月最少 / 名额个数 / 金额口径组',
  run.有monthAlloc === false && run.minPer === 1 && run.quotaN === 5 && run.amtOn === true && run.group !== 'row', run);
ok('大额命中合计 = 填的个数 5（跨月最大余数法）', run.amtHitSum === 5, run.amtHitSum);
ok('抽样集每条都有 2 组代表行快照（含金额）', run.pool > 0 && run.repsWith === run.pool, run);

/* ---------- 6. 分块导出：代表行 = 组内命中行中金额最大的一行 ---------- */
const chk = await ev(`(()=>{
  const l = window.__WB.S.lists[0];
  const d = window.__T.sheet('抽样明细');
  const titleIdx = Object.keys(d.titleRows || {}).map(Number).sort(function (a, b) { return a - b; });
  const hdr = d.rows[titleIdx[0] + 1];
  const kKey = hdr.indexOf('PwC编号'), kSub = hdr.indexOf('科目名称'), kD = hdr.indexOf('借方'),
        kDS = hdr.indexOf('借方合计'), kHits = hdr.indexOf('组内命中行'), kRowNo = hdr.indexOf('原表行号');
  const b1 = [];
  for (let i = titleIdx[0] + 2; i < d.rows.length; i++) {
    if (titleIdx.indexOf(i) >= 0) break;
    const r = d.rows[i];
    if (r[kKey]) b1.push(r);
  }
  const H = function (n) { return l.headers.indexOf(n); };
  const sub = H('科目名称'), dCol = H('借方');
  let bad = 0, checked = 0;
  b1.forEach(function (r) {
    const v = l._c.byKey.get(r[kKey]);
    let best = -1, bestAmt = -Infinity;
    v.rows.forEach(function (ri) {
      const s = String(l.rows[ri][sub] || '');
      const a = Number(l.rows[ri][dCol]) || 0;
      if (s.indexOf('应收账款') >= 0 && a > 0) {
        if (a > bestAmt || (a === bestAmt && ri < best)) { bestAmt = a; best = ri; }
      }
    });
    if (best < 0) return;
    checked++;
    if (Number(r[kD]) !== bestAmt) bad++;
    if (kRowNo >= 0 && l.rowNos && l.rowNos[best] !== r[kRowNo]) bad++;
  });
  return {块数: titleIdx.length, 块1行数: b1.length, 校验: checked, 不一致: bad,
    有借方列: kD >= 0, 有合计列: kDS >= 0, 有命中列: kHits >= 0,
    块1科目: [...new Set(b1.map(function (r) { return r[kSub]; }))],
    合并数: (d.merges || []).length,
    底稿块数: Object.keys((window.__T.sheet('底稿粘贴').titleRows) || {}).length};
})()`);
ok('抽样明细分两块、带块标题与「组内命中行」列', chk.块数 === 2 && chk.有命中列 === true && chk.合并数 === 2, chk);
ok('块 1 代表行 = 组 1 命中行中金额最大的一行（借方列与原表行号都对得上）',
  chk.校验 > 0 && chk.不一致 === 0 && chk.有借方列 === true && chk.有合计列 === true, chk);
ok('底稿粘贴同样分两块', chk.底稿块数 === 2, chk.底稿块数);

/* ---------- 7. 参数页 ---------- */
const prm = await step('抽样参数：覆盖月份 / 每月最少 / 金额按组 / 口径说明', () => ev(`(()=>{
  const p = window.__T.sheet('抽样参数');
  const keys = p.rows.map(function (r) { return r[0]; });
  const get = function (k) { const r = p.rows.filter(function (x) { return x[0] === k; })[0]; return r ? r[1] : ''; };
  return {有覆盖月份: keys.indexOf('覆盖月份') >= 0, 覆盖月份: get('覆盖月份'), 每月最少: get('每月最少'),
    有月份分配: keys.indexOf('月份分配') >= 0, 金额: get('大金额覆盖'), 口径: get('抽样明细口径').slice(0, 46)};
})()`));
ok('参数页不再出「月份分配」，写覆盖月份 / 每月最少 / 金额按组',
  prm && prm.有覆盖月份 === true && prm.有月份分配 === false && prm.金额.indexOf('金额按') >= 0 && prm.口径.indexOf('金额最大') >= 0, prm);

if (errs.length) { console.log('\n✘ 运行期报错：\n' + errs.join('\n')); fail++; }
else console.log('\n✔ 无运行期报错');
console.log('\n通过 ' + pass + ' · 失败 ' + fail);
await cleanupEdgeProfile(proc, PROF);
process.exit(fail ? 1 : 0);
