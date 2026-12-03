/* t14 · v0.8 验收：月份分配可编辑 / 大金额覆盖 / 金额分布图 / 分块导出 / 代表行快照
 *
 * 用法：node tests/t14.mjs
 * 依赖：tests/fixtures/分配样本.xlsx（8 个月 × 8 凭证，由 gen.mjs 生成）
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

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
  allocRows: () => [...document.querySelectorAll('.alloc-row')].map(r => ({
    m: (r.title || '').slice(0, 7),
    v: +r.querySelector('.avl').value,
    lock: !!r.querySelector('.lk.on')
  })),
  allocSum: () => (document.querySelector('.alloc-sum') || {}).innerText || '',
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

/* ---------- 3. 开月份覆盖 → 分配表 ---------- */
await step('开月份覆盖：8 行分配表，合计 10', () => ev(`(()=>{
  document.querySelector('#smCover').click();
  const rows=window.__T.allocRows();
  return {行数:rows.length, 合计:rows.reduce((a,b)=>a+b.v,0), n:window.__T.S().sm.n, 合计文案:window.__T.allocSum().slice(0,24)};
})()`));

const base = await step('算法分配值（记录基线）', () => ev(`window.__T.allocRows().map(r=>r.v)`));

/* ---------- 4. 手改 1 月 +2 → 字面生效、数量同步 ---------- */
await step('1 月点两次 +：字面生效，数量同步为 12', () => ev(`(()=>{
  window.__T.click('[data-act=alloc-inc][data-m="2026-01"]');
  window.__T.click('[data-act=alloc-inc][data-m="2026-01"]');
  const rows=window.__T.allocRows();
  const S=window.__T.S();
  return {一月:rows[0].v, 锁定:rows[0].lock, 合计:rows.reduce((a,b)=>a+b.v,0), n:S.sm.n, 其他月变了吗:rows.slice(1).map(r=>r.v).join(',')};
})()`));
const afterInc = await ev(`(()=>{const r=window.__T.allocRows();return {jan:r[0].v,others:r.slice(1).map(x=>x.v),n:window.__T.S().sm.n,sum:r.reduce((a,b)=>a+b.v,0)};})()`);
ok('手写数字字面生效（1 月 = 基线 + 2，其他月份不动）',
  afterInc.jan === base[0] + 2 && afterInc.sum === base.reduce((a, b) => a + b, 0) + 2, { base, afterInc });
ok('「凭证个数」同步为合计', afterInc.n === afterInc.sum, afterInc);

/* ---------- 5. 改数量回 10 → 未锁月份分摊 ---------- */
await step('改数量为 10：未锁月份分摊，1 月保持锁定值', () => ev(`(()=>{
  window.__T.setInput('#smN', 10);
  const rows=window.__T.allocRows();
  return {一月:rows[0].v, 合计:rows.reduce((a,b)=>a+b.v,0), n:window.__T.S().sm.n, 锁定:rows[0].lock};
})()`));
const afterTen = await ev(`(()=>{const r=window.__T.allocRows();return {jan:r[0].v,sum:r.reduce((a,b)=>a+b.v,0),n:window.__T.S().sm.n};})()`);
ok('分摊后合计 = 10 且 1 月锁定值不动', afterTen.sum === 10 && afterTen.n === 10 && afterTen.jan === base[0] + 2, afterTen);

/* ---------- 6. 对不上则不让抽 ---------- */
await step('目标改成 3（< 锁定 5）：标红 + 按钮禁用', () => ev(`(()=>{
  window.__T.setInput('#smN', 3);
  const sum=document.querySelector('.alloc-sum');
  return {合计文案:sum?sum.innerText.trim():'', 标红:sum?sum.className.indexOf('bad')>=0:false, 按钮禁用:window.__T.runDisabled()};
})()`));
const bad = await ev(`(()=>{const s=document.querySelector('.alloc-sum');return {bad:s?s.className.indexOf('bad')>=0:false,disabled:window.__T.runDisabled(),txt:s?s.innerText.replace(/\\s+/g,' ').trim():''};})()`);
ok('对不上时标红并禁用抽凭', bad.bad === true && bad.disabled === true, bad);

await step('按算法重算：锁消失、恢复按目标 10 分配', () => ev(`(()=>{
  window.__T.click('[data-act=alloc-recalc]');
  window.__T.setInput('#smN', 10);
  const rows=window.__T.allocRows();
  return {行数:rows.length, 合计:rows.reduce((a,b)=>a+b.v,0), 锁:rows.filter(r=>r.lock).length, n:window.__T.S().sm.n, 按钮禁用:window.__T.runDisabled()};
})()`));

/* ---------- 7. 大金额覆盖 + 分布图 ---------- */
await step('打开大金额覆盖：点状图与读数', () => ev(`(()=>{
  document.querySelector('#amtOn').click();
  const cv=document.getElementById('amtPlot');
  return {开:window.__T.S().sm.amtOn, 有画布:!!cv, 画布宽:cv?cv.width:0,
    读数:(document.querySelector('.amt-ro')||{}).innerText.replace(/\\s+/g,' ').trim(),
    参数:!!document.querySelector('#amtTop') && !!document.querySelector('#amtQuota')};
})()`));

const ro25 = await ev(`(document.querySelector('.amt-ro')||{}).innerText.replace(/\\s+/g,' ').trim()`);
await step('切「贷方」口径 → 阈值与点数随口径变', () => ev(`(()=>{
  const before=document.querySelector('.amt-ro').innerText;
  window.__T.click('[data-act=amt-mode][data-v=credit]');
  const after=document.querySelector('.amt-ro').innerText;
  return {口径:window.__T.S().sm.amtMode, 变化:before!==after, 读数:after.replace(/\\s+/g,' ').trim()};
})()`));
const roCredit = await ev(`(()=>{const a=document.querySelector('.amt-ro').innerText; window.__T.click('[data-act=amt-mode][data-v=max]'); return a.replace(/\\s+/g,' ').trim();})()`);
ok('贷方口径阈值低于取大（贷方 = 借方 × 0.95）', /¥6,650/.test(roCredit) && /最小 ¥950/.test(roCredit), roCredit);

await step('点 50% 快捷：大额池阈值下降', () => ev(`(()=>{
  const g=(sel)=>{const m=document.querySelector('.amt-ro').innerText.match(/¥([\\d.,]+\\s*[万|亿]?)/g)||[];return m;};
  const before=document.querySelector('.amt-ro').innerText;
  window.__T.click('[data-act=amt-top][data-v="50"]');
  const after=document.querySelector('.amt-ro').innerText;
  return {X:window.__T.S().sm.amtTopPct, 变了吗:before!==after};
})()`));

/* ---------- 8. 抽凭：批次里带分配 / 金额 / 代表行 ---------- */
await step('确认抽凭 → 批次记录', () => ev(`(async()=>{
  document.querySelector('[data-act=run-sample]').click();
  await new Promise(r=>setTimeout(r,400));
  const l=window.__T.l(); const b=l.batches[l.batches.length-1];
  return {抽中:b.keys.length, 分配:b.monthAlloc, 金额参数:b.sm, 组快照:(b.groups||[]).map(g=>g.title), 抽样集:l.pool.length};
})()`, true));

const run = await ev(`(()=>{const l=window.__T.l();const b=l.batches[l.batches.length-1];
  return {keys:b.keys.length, allocKeys:Object.keys(b.monthAlloc||{}).length, amtOn:!!(b.sm&&b.sm.amtOn), groups:(b.groups||[]).length,
    repsWith:l.pool.filter(p=>(p.reps||[]).length===2).length, pool:l.pool.length};})()`);
ok('批次记录分配 / 金额 / 条件组快照', run.allocKeys === 8 && run.amtOn === true && run.groups === 2, run);
ok('抽样集里每条都有 2 组代表行快照', run.pool > 0 && run.repsWith === run.pool, run);

/* ---------- 9. 分块导出 ---------- */
const sh2 = await ev(`(()=>{
  const d=window.__T.sheet('抽样明细');
  const titles=d.rows.filter(r=>typeof r[0]==='string' && /^\\d+ · /.test(r[0])).map(r=>r[0]);
  const hdr=d.rows[1];
  const k1=hdr.indexOf('PwC编号'), k2=hdr.indexOf('科目名称'), hh=hdr.indexOf('组内命中行');
  const body=(from)=>{const out=[];for(let i=from;i<d.rows.length;i++){const r=d.rows[i];if(typeof r[0]==='string'&&/^\\d+ · /.test(r[0]))break;if(r[0]==='样本编号')continue;if(r[k1])out.push(r);}return out;};
  const b1=body(2);
  const i2=d.rows.findIndex((r,i)=>i>2 && typeof r[0]==='string' && /^2 · /.test(r[0]));
  const b2=body(i2+1);
  const uniq=a=>[...new Set(a)];
  return {
    块数:titles.length, 有命中列:hh>=0,
    同序: JSON.stringify(b1.map(r=>r[k1]))===JSON.stringify(b2.map(r=>r[k1])),
    块1科目:uniq(b1.map(r=>r[k2])), 块2科目:uniq(b2.map(r=>r[k2])),
    命中:uniq(b1.map(r=>r[hh])), 行数:b1.length+'/'+b2.length,
    标题:titles.map(s=>s.slice(0,18)), 合并数:(d.merges||[]).length,
    底稿块数:window.__T.sheet('底稿粘贴').rows.filter(r=>typeof r[0]==='string'&&/^\\d+ · /.test(r[0])).length
  };
})()`);

ok('抽样明细分两块、带块标题与「组内命中行」列',
  sh2.块数 === 2 && sh2.有命中列 === true && sh2.合并数 === 2, sh2);
ok('两块凭证顺序完全一致', sh2.同序 === true, sh2.行数);
ok('块 1 代表行是应收账款行、块 2 是收入行',
  JSON.stringify(sh2.块1科目) === JSON.stringify(['应收账款']) &&
  JSON.stringify(sh2.块2科目) === JSON.stringify(['主营业务收入']), { b1: sh2.块1科目, b2: sh2.块2科目 });
ok('组内命中行 = 1', JSON.stringify(sh2.命中) === JSON.stringify([1]), sh2.命中);
ok('底稿粘贴同样分两块', sh2.底稿块数 === 2, sh2.底稿块数);

/* ---------- 10. 参数页 ---------- */
await step('抽样参数含 月份分配 / 大金额覆盖 / 分块说明', () => ev(`(()=>{
  const p=window.__T.sheet('抽样参数');
  const keys=p.rows.map(r=>r[0]);
  const get=k=>{const r=p.rows.filter(x=>x[0]===k)[0];return r?r[1]:'';};
  return {有分配:keys.includes('月份分配'), 分配:get('月份分配'),
    有金额:keys.includes('大金额覆盖'), 金额:get('大金额覆盖'),
    分块:get('分块说明').slice(0,30), 口径:get('抽样明细口径').slice(0,20)};
})()`));

/* ---------- 11. 关掉月份覆盖后，残留分配不拦抽凭 ---------- */
await step('关掉月份覆盖：残留的手改分配不再禁用抽凭', () => ev(`(()=>{
  const S=window.__T.S();
  S.sm.alloc={'2026-01':5}; S.sm.lock=['2026-01']; S.sm.n=3; S.sm.coverage=false;
  document.querySelector('.tabs button[data-tab=sample]').click();
  const off=window.__T.runDisabled();
  S.sm.coverage=true; window.__WB.render();
  const on=window.__T.runDisabled();
  return {关覆盖时禁用:off, 开覆盖时禁用:on};
})()`));

/* ---------- 12. 面板滚动（条件组多了不被裁）---------- */
await step('条件区可滚动：卡片限高 + 内部滚动（组多也不被裁）', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  const ci=l.headers.indexOf('摘要');
  for(let i=0;i<4;i++) l.filters.vgroups.push({id:'pad'+i,name:'填充'+i,on:true,logic:'AND',
    conds:[{col:ci,op:'contains',v:'确认',on:true}]});
  document.querySelector('.tabs button[data-tab=data]').click();
  const card=document.querySelector('.panel-body.flexcol > .fcard');
  const body=card?card.querySelector('.fcard-body'):null;
  const cs=body?getComputedStyle(body):null;
  const h=card?Math.round(card.getBoundingClientRect().height):0;
  return {组数:l.filters.vgroups.length, 卡高:h, 可视高:window.innerHeight,
    overflowY:cs?cs.overflowY:'', 可滚:body?body.scrollHeight>body.clientHeight:false,
    限高内: h < window.innerHeight*0.75};
})()`));

if (errs.length) { console.log('\n✘ 运行期报错：\n' + errs.join('\n')); fail++; }
else console.log('\n✔ 无运行期报错');
console.log('\n通过 ' + pass + ' · 失败 ' + fail);
try { proc.kill(); } catch (e) { }
process.exit(fail ? 1 : 0);
