/* t15 · v1.0 交互验收：滚动位置保持 / 阈值滑轨 / 右栏单滚动条 / 清单排序 / 旧样本不改写
 *
 * 用法：node tests/t15.mjs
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
const PORT = 9393;
const PROF = path.join(ROOT, '.tmp', 'prof15') + Date.now();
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
  click: (sel) => { const el = document.querySelector(sel); if (!el) throw new Error('找不到 ' + sel); el.click(); return true; },
  setInput: (sel, v, evt) => {
    const el = document.querySelector(sel); if (!el) throw new Error('找不到 ' + sel);
    el.value = String(v);
    el.dispatchEvent(new Event(evt || 'change', { bubbles: true }));
    return true;
  },
  names: () => [...document.querySelectorAll('#listItems .list-name')].map(function (e) { return e.innerText.trim(); }),
  sheet: (n) => window.__WB.buildSampleSheets(window.__WB.S.lists[0]).filter(function (s) { return s.name === n; })[0]
};`);
await ev(`(()=>{window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();})()`);

/* ---------- 1. 导入 ---------- */
const B64 = fs.readFileSync(SRC).toString('base64');
const imp = await step('导入 分配样本.xlsx', () => ev(`(async()=>{
  const b=atob("${B64}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
  await window.__WB.handleFile(new File([u],'分配样本.xlsx'));await new Promise(r=>setTimeout(r,300));
  document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,400));
  const l=window.__WB.S.lists[0];
  return {行:l.rows.length, 名称:l.name};
})()`, true));
ok('导入成功', imp && imp.行 === 128, imp);

/* ---------- 2. 抽凭页滚动位置保持 ---------- */
const sc0 = await step('切到抽凭页，压低可视区使其可滚', () => ev(`(()=>{
  /* 用样式表规则压低可视区，不能用内联样式：每次操作都会重渲染并重建 .sample-scroll，内联样式会随旧节点一起丢掉 */
  const st = document.createElement('style');
  st.id = '__t15Scroll';
  st.textContent = '.sample-scroll{flex:0 0 320px !important;height:320px !important;max-height:320px !important;overflow-y:auto !important;}';
  document.head.appendChild(st);
  document.querySelector('.tabs button[data-tab=sample]').click();
  const sc = document.querySelector('.sample-scroll');
  sc.scrollTop = 200;
  return {scrollTop: sc.scrollTop, 可滚: sc.scrollHeight > sc.clientHeight};
})()`));
ok('页面可滚动且已滚到 200', sc0 && sc0.scrollTop === 200 && sc0.可滚 === true, sc0);

const keep = await step('改数量 / 开月份覆盖 / 改每月最少 / 开金额覆盖 → 滚动位置不变', () => ev(`(()=>{
  const top = function () { const s = document.querySelector('.sample-scroll'); return s ? s.scrollTop : -1; };
  const before = top();
  window.__T.setInput('#smN', 12);
  const a = top();
  document.querySelector('#smCover').click();
  const b = top();
  window.__T.setInput('#smMin', 2);
  const c = top();
  document.querySelector('#amtOn').click();
  const d = top();
  return {before: before, 改数量: a, 开覆盖: b, 改每月最少: c, 开金额: d};
})()`));
ok('任何操作后滚动位置都不变（v1.0 第 2 条）',
  keep && keep.before === 200 && keep.改数量 === 200 && keep.开覆盖 === 200 && keep.改每月最少 === 200 && keep.开金额 === 200, keep);

/* ---------- 3. 阈值滑轨 ---------- */
const drag = await step('拖滑轨手柄到轨道中点 → X% 变、输入框同步', () => ev(`(()=>{
  const rail = document.getElementById('amtRail');
  const h = document.getElementById('amtHandle');
  const r = rail.getBoundingClientRect();
  const before = window.__T.S().sm.amtTopPct;
  h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: r.left + 20 }));
  window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: r.left + r.width * 0.5 }));
  window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: r.left + r.width * 0.5 }));
  const h2 = document.getElementById('amtHandle');
  return {before: before, after: window.__T.S().sm.amtTopPct,
    X输入: document.querySelector('#amtTop').value,
    手柄标签: h2 ? h2.getAttribute('data-label') : ''};
})()`));
ok('拖手柄改阈值并与输入框同步（走 invX，对数轴下也成立）',
  drag && drag.after !== drag.before && +drag.X输入 === drag.after && drag.手柄标签.indexOf('前') >= 0, drag);

const noDrag = await step('在点状图上按下并拖动 → 阈值不变（图上不再可拖）', () => ev(`(()=>{
  const cv = document.getElementById('amtPlot');
  const before = window.__T.S().sm.amtTopPct;
  const r = cv.getBoundingClientRect();
  cv.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: r.left + r.width * 0.2 }));
  window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: r.left + r.width * 0.8 }));
  window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: r.left + r.width * 0.8 }));
  return {before: before, after: window.__T.S().sm.amtTopPct};
})()`));
ok('画布上的阈值虚线只作显示，不可拖', noDrag && noDrag.after === noDrag.before, noDrag);

const dbl = await step('双击手柄 → 复位 25%', () => ev(`(()=>{
  document.getElementById('amtHandle').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  return {X: window.__T.S().sm.amtTopPct};
})()`));
ok('双击手柄复位 25%', dbl && dbl.X === 25, dbl);

const kb = await step('键盘 → +1%，Shift+→ +10%', () => ev(`(()=>{
  const h = document.getElementById('amtHandle');
  h.focus();
  h.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  const a = window.__T.S().sm.amtTopPct;
  const h2 = document.getElementById('amtHandle');
  h2.focus();
  h2.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
  return {after1: a, after10: window.__T.S().sm.amtTopPct};
})()`));
ok('键盘微调生效（1% / 10%）', kb && kb.after1 === 26 && kb.after10 === 36, kb);

/* ---------- 4. 右栏只有一个滚动条 ---------- */
const panel = await step('连建 6 个条件组 → 检查右栏滚动归属', () => ev(`(()=>{
  const l = window.__WB.S.lists[0];
  const ci = l.headers.indexOf('摘要');
  l.filters.mode = 'voucher';
  l.filters.vgroups = l.filters.vgroups || [];
  for (let i = 0; i < 6; i++) {
    l.filters.vgroups.push({ id: 'pad' + i, name: '填充' + i, on: true, logic: 'AND',
      conds: [{ col: ci, op: 'contains', v: '确认', on: true }] });
  }
  /* 组库也塞 20 个组：验收第 56 项要求「第 6 组与组库末尾都可见」 */
  const glib = window.__WB.S.glib;
  glib.cats = ['测试'];
  for (let i = 0; i < 20; i++) {
    glib.groups.push({ id: 'lib' + i, name: '库组' + i, cat: '测试', mode: 'voucher',
      conds: [{ colName: '摘要', op: 'contains', v: '确认', on: true }], vgroups: [], logic: 'AND', at: Date.now(), src: l.name });
  }
  document.querySelector('.tabs button[data-tab=data]').click();
  const body = document.querySelector('.panel-body.flexcol');
  const card = body.querySelector('.fcard');
  const cb = card.querySelector('.fcard-body');
  const lib = body.querySelector('.lib-scroll');
  const cs = function (el) { return el ? getComputedStyle(el) : null; };
  const vgrps = body.querySelectorAll('.fcard .vgrp');
  const last = vgrps[vgrps.length - 1];
  /* 第 6 组能滚进可视区 = 内容往下铺，不是被裁掉（回归 v0.8 坑 #14） */
  last.scrollIntoView({ block: 'end' });
  const br = body.getBoundingClientRect(), lr = last.getBoundingClientRect();
  const 末组可见 = lr.bottom <= br.bottom + 1 && lr.top >= br.top - 1;
  /* 再把面板滚到底：组库末尾也必须露出来 */
  body.scrollTop = body.scrollHeight;
  const gis = body.querySelectorAll('.lib-scroll .gi');
  const gl = gis.length ? gis[gis.length - 1] : null;
  const gr2 = body.getBoundingClientRect(), qr = gl ? gl.getBoundingClientRect() : null;
  return {
    组数: l.filters.vgroups.length,
    渲染组数: vgrps.length,
    面板overflowY: cs(body).overflowY,
    卡内overflowY: cs(cb).overflowY,
    组库overflowY: lib ? cs(lib).overflowY : '(无)',
    面板可滚: body.scrollHeight > body.clientHeight,
    卡内可滚: cb.scrollHeight > cb.clientHeight + 1,
    末组可见: 末组可见,
    面板已滚动: body.scrollTop > 0,
    组库组数: gis.length,
    组库末尾可见: qr ? qr.bottom <= gr2.bottom + 1 : false,
    末组标签: last.innerText.split(String.fromCharCode(10)).join(' ').slice(0, 40)
  };
})()`));
ok('右栏只有面板自身滚动；条件卡与组库都不再各自滚动，第 6 组与组库末尾都滚得到',
  panel && panel.面板overflowY === 'auto' && panel.卡内overflowY !== 'auto' && panel.卡内可滚 === false &&
  panel.组库overflowY !== 'auto' && panel.面板可滚 === true && panel.面板已滚动 === true &&
  panel.渲染组数 === 6 && panel.末组可见 === true && panel.组库组数 === 20 && panel.组库末尾可见 === true, panel);

/* ---------- 5. 按行筛选时的金额口径 ---------- */
const rowMode = await step('切到按行筛选 → 金额口径固定为「当前筛选命中的行」', () => ev(`(()=>{
  const l = window.__WB.S.lists[0];
  l.filters.mode = 'row';
  l.filters.vgroups = [];
  l.filters.conds = [{ col: l.headers.indexOf('科目名称'), op: 'contains', v: '应收账款', on: true }];
  window.__WB.render();
  document.querySelector('.tabs button[data-tab=sample]').click();
  const on = document.querySelector('#amtOn');
  if (on && !on.checked) on.click();
  const sel = document.querySelector('#amtGroup');
  return {选项: sel ? [...sel.options].map(function (o) { return o.text; }) : [], 组: window.__T.S().sm.amtGroup};
})()`));
ok('按行筛选时只有一个口径选项', rowMode && rowMode.选项.length === 1 && rowMode.选项[0].indexOf('当前筛选命中的行') >= 0, rowMode);

/* ---------- 6. 旧样本（v0.8 快照）不被改写 ---------- */
const legacy = await step('构造 v0.8 旧样本（reps 无金额、代表行=组内第一行）→ 导出', () => ev(`(()=>{
  const l = window.__WB.S.lists[0];
  const H = function (n) { return l.headers.indexOf(n); };
  const cond = function (n, op, v) { return { col: H(n), op: op, v: String(v), on: true }; };
  l.filters.mode = 'voucher';
  l.filters.conds = [];
  l.filters.vgroups = [
    { id: 'g1', name: '组1', on: true, logic: 'AND', conds: [cond('科目名称', 'contains', '应收账款'), cond('借方', 'gt', 0)] },
    { id: 'g2', name: '组2', on: true, logic: 'AND', conds: [cond('科目名称', 'contains', '主营业务收入'), cond('贷方', 'gt', 0)] }
  ];
  const v = l._c.voucherList[0];
  const hits = v.rows.filter(function (ri) {
    return String(l.rows[ri][H('科目名称')] || '').indexOf('应收账款') >= 0 && Number(l.rows[ri][H('借方')]) > 0;
  });
  l.pool = [{ key: v.key, source: 'random', batchId: 'legacy', at: Date.now(),
    reps: [{ gid: 'g1', title: '组1', row: hits[0], hits: hits.length },
           { gid: 'g2', title: '组2', row: v.rows[0], hits: 0 }] }];
  window.__WB.render();
  const p = window.__T.sheet('抽样参数');
  const get = function (k) { const r = p.rows.filter(function (x) { return x[0] === k; })[0]; return r ? r[1] : ''; };
  const d = window.__T.sheet('抽样明细');
  const ti = Object.keys(d.titleRows || {}).map(Number).sort(function (a, b) { return a - b; })[0];
  const hdr = d.rows[ti + 1];
  const kRowNo = hdr.indexOf('原表行号');
  return {口径: get('抽样明细口径'), 块1原表行号: kRowNo >= 0 ? d.rows[ti + 2][kRowNo] : null,
    快照行号: l.rowNos[hits[0]], 命中: hits.length};
})()`));
ok('旧样本按快照导出，参数页注明 v1.0 前口径',
  legacy && legacy.口径.indexOf('v1.0 前抽取') >= 0 && legacy.块1原表行号 === legacy.快照行号, legacy);

/* ---------- 7. 清单固定按名称升序 ---------- */
const sort = await step('再导入三份清单（序时账 / 合同台账 / 明细）', () => ev(`(async()=>{
  const b=atob("${B64}");
  const mk=function(){const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return new File([u],'分配样本.xlsx');};
  const names=['序时账','合同台账','明细'];
  for (let k = 0; k < names.length; k++) {
    await window.__WB.handleFile(mk());
    await new Promise(function (r) { setTimeout(r, 300); });
    const inp = document.querySelector('#wzName');
    if (inp) { inp.value = names[k]; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    document.querySelector('#wzOk').click();
    await new Promise(function (r) { setTimeout(r, 400); });
  }
  return {order: window.__T.names()};
})()`, true));
ok('清单固定按名称升序（拼音首字母）',
  sort && JSON.stringify(sort.order) === JSON.stringify(['分配样本', '合同台账', '明细', '序时账']), sort);

const ren = await step('把「明细」改名为「A明细」→ 立即重排', () => ev(`(()=>{
  const li = window.__WB.S.lists.filter(function (x) { return x.name === '明细'; })[0];
  li.name = 'A明细';
  window.__WB.render();
  return {order: window.__T.names()};
})()`));
ok('改名后立即重排，英文 / 数字排在前', ren && ren.order[0] === 'A明细', ren);

if (errs.length) { console.log('\n✘ 运行期报错：\n' + errs.join('\n')); fail++; }
else console.log('\n✔ 无运行期报错');
console.log('\n通过 ' + pass + ' · 失败 ' + fail);
await cleanupEdgeProfile(proc, PROF);
process.exit(fail ? 1 : 0);
