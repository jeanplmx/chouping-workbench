/* t17 · v1.1 验收：滚动位置保持 / 清除全部筛选 / 类别覆盖 / 参数页新格式 / 抽样集弹窗
 *
 * 用法：node tests/t17.mjs
 * 依赖：dist/抽凭工作台.html 已构建（本用例会开浏览器，需要 Edge）
 */
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { cleanupEdgeProfile } from './lib/edgeprof.mjs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9397;
const PROF = path.join(ROOT, '.tmp', 'prof17') + Date.now();
fs.mkdirSync(path.dirname(PROF), { recursive: true });

const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1440,1000',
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
if (!t) { console.log('✘ 无法连接浏览器'); await cleanupEdgeProfile(proc, PROF); process.exit(1); }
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
const ok = (name, cond, detail) => {
  console.log((cond ? '✔ ' : '✘ ') + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : ''));
  if (cond) pass++; else fail++;
};
const step = async (n, f) => {
  try { const v = await f(); console.log('✔', n, '→', JSON.stringify(v)); pass++; return v; }
  catch (e) { console.log('✘', n, '→', e.message); fail++; return null; }
};

/* ---------- 样本：6 个凭证，科目名称分三类 ---------- */
const HDR = '期间,凭证类型,凭证号,记账日期,摘要,科目编码,科目名称,借方,贷方,核算维度';
const LINES = [
  '2026年1期,转账,0001,2026-01-05,广告投放,6602.01,管理费用-广告费,1000,,客商:甲客商; 状态:未结算',
  '2026年1期,转账,0001,2026-01-05,广告投放,1002.01,银行存款,,1000,',
  '2026年1期,转账,0002,2026-01-08,业务招待,6602.01,管理费用-招待费,2000,,客商:乙客商; 状态:未结算',
  '2026年1期,转账,0002,2026-01-08,业务招待,1002.01,银行存款,,2000,',
  '2026年2期,转账,0003,2026-02-03,运费,6601.02,销售费用-运费,880,,客商:丙客商; 状态:未结算',
  '2026年2期,转账,0003,2026-02-03,运费,1002.01,银行存款,,880,',
  '2026年2期,转账,0004,2026-02-11,工资计提,6602.02,管理费用-工资,4500,,客商:丁客商; 状态:未结算',
  '2026年2期,转账,0004,2026-02-11,工资计提,1002.01,应付职工薪酬,,4500,',
  '2026年3期,转账,0005,2026-03-01,广告投放,6602.01,管理费用-广告费,300,,客商:戊客商; 状态:未结算',
  '2026年3期,转账,0005,2026-03-01,广告投放,1002.01,银行存款,,300,',
  '2026年3期,转账,0006,2026-03-02,业务招待,6602.01,管理费用-招待费,400,,客商:己客商; 状态:未结算',
  '2026年3期,转账,0006,2026-03-02,业务招待,1002.01,银行存款,,400,'
];
const b64 = () => Buffer.from([HDR].concat(LINES).join('\n'), 'utf8').toString('base64');

/* ---------- 1 导入 ---------- */
await ev(`(()=>{window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();})()`);
const imp = await step('导入 6 凭证 CSV', () => ev(`(async()=>{
  const b=atob("${b64()}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
  await window.__WB.handleFile(new File([u],'v11.csv',{type:'text/csv'}));await new Promise(r=>setTimeout(r,300));
  document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,500));
  const l=window.__WB.S.lists[0];
  return {rows:l.rows.length, vouchers:l._c.stats.voucherCount, cols:l.headers.length};})()`, true));
ok('导入成功：12 行 / 6 凭证', imp && imp.rows === 12 && imp.vouchers === 6, imp);

/* ---------- 2 表格横向位置保持 ---------- */
const hscroll = await step('横向滚动后改筛选条件 → 横向位置不变', () => ev(`(()=>{
  const w=document.querySelector('#tableWrap');
  const canScroll = w.scrollWidth > w.clientWidth + 10;
  w.scrollLeft = 300;
  const before = w.scrollLeft;
  const l=window.__WB.S.lists[0];
  l.filters.conds=[{col:6,op:'contains',v:'费用',on:true}];
  window.__WB.render();
  const w2=document.querySelector('#tableWrap');
  return {canScroll, before, after:w2.scrollLeft, delta:Math.abs(w2.scrollLeft-before)};
})()`));
ok('表格横向滚动位置保持（改条件不弹回最左边）', hscroll && (hscroll.canScroll ? hscroll.delta <= 2 : true), hscroll);

/* ---------- 3 右栏位置保持 ---------- */
const pscroll = await step('右栏滚动后点按钮 → 右栏位置不变', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  l.filters.conds=[];
  for(let i=0;i<12;i++) l.filters.conds.push({col:6,op:'contains',v:'费用'+i,on:false});
  window.__WB.render();
  const p=document.querySelector('#panelFilter .panel-body.flexcol');
  const canScroll = p.scrollHeight > p.clientHeight + 10;
  p.scrollTop = 180;
  const before = p.scrollTop;
  const btn=document.querySelector('#panelFilter [data-act="toggle-logic"]');
  if(btn) btn.click();
  const p2=document.querySelector('#panelFilter .panel-body.flexcol');
  return {canScroll, before, after:p2.scrollTop, delta:Math.abs(p2.scrollTop-before)};
})()`));
ok('右栏滚动位置保持（点按钮不跳回最上面）', pscroll && (pscroll.canScroll ? pscroll.delta <= 2 : true), pscroll);

/* ---------- 4 清除全部筛选 ---------- */
const cleared = await step('点「清除全部筛选」', () => ev(`(()=>{
  const btn=document.querySelector('#panelFilter [data-act="reset-filter"]');
  if(!btn) return {noBtn:true};
  const l=window.__WB.S.lists[0];
  const hadConds=(l.filters.conds||[]).length, hadGroups=(l.filters.vgroups||[]).length;
  btn.click();
  const l2=window.__WB.S.lists[0];
  return {hadConds, hadGroups, conds:(l2.filters.conds||[]).length, groups:(l2.filters.vgroups||[]).length,
    months:(l2.filters.months||[]).length, label:(btn.innerText||'').trim(),
    hit:(document.querySelector('.hit-box')||{innerText:''}).innerText.replace(/\\s+/g,' ')};
})()`));
ok('「清除全部筛选」是看得见的文字按钮', cleared && /清除全部筛选/.test(cleared.label || ''), cleared && cleared.label);
ok('清除后条件 / 条件组 / 月份都空，命中回到全量', cleared && cleared.conds === 0 && cleared.groups === 0 && cleared.months === 0 && /6 凭证/.test(cleared.hit || ''), cleared);

/* ---------- 5 类别覆盖 ---------- */
const cover = await step('类别覆盖：广告费 / 招待费 各至少 1 个', () => ev(`(async()=>{
  const S=window.__WB.S;
  S.sm.n=4; S.sm.coverage=false;
  S.sm.coverDims=[{id:'c1',col:6,values:[{id:'v1',text:'广告费',min:1}]},{id:'c2',col:6,values:[{id:'v2',text:'招待费',min:1}]}];
  document.querySelector('.tabs button[data-tab=sample]').click();
  await new Promise(r=>setTimeout(r,300));
  document.querySelector('[data-act=run-sample]').click();
  await new Promise(r=>setTimeout(r,700));
  const l=S.lists[0];
  const names=l.pool.map(function(p){
    const v=l._c.byKey.get(p.key); if(!v) return '';
    return v.rows.map(function(ri){return String(l.rows[ri][6]||'');}).join(' ');
  });
  return {pool:l.pool.length, names:names,
    hit广告:names.some(function(n){return n.indexOf('广告费')>=0;}),
    hit招待:names.some(function(n){return n.indexOf('招待费')>=0;})};
})()`, true));
ok('覆盖项「广告费」「招待费」都被抽到', cover && cover.hit广告 && cover.hit招待, cover);

/* ---------- 5b 覆盖没达到时给提示（验收 67） ----------
 * 关键：月份覆盖**关着**时也要提示（v1.1 修：core 里 coverCheck 只在分月分支算过）。 */
const coverWarn = await step('覆盖没达到时给提示', () => ev(`(async()=>{
  const S=window.__WB.S;
  S.sm.n=1; S.sm.coverage=false; S.sm.excludePool=false;
  S.sm.coverDims=[{id:'c1',col:6,values:[{id:'v1',text:'广告费',min:3}]},{id:'c2',col:6,values:[{id:'v2',text:'压根没有这个科目XYZ',min:1}]}];
  document.querySelector('.tabs button[data-tab=sample]').click();
  await new Promise(r=>setTimeout(r,400));
  const msg=[].map.call(document.querySelectorAll('#stageSample .diag-msg.warn'),function(e){return e.innerText;}).join(' | ');
  return {msg:msg};
})()`, true));
ok('覆盖项不够 / 取值不存在时给提示（不开月份覆盖也要提示）',
  coverWarn && /还差/.test(coverWarn.msg || '') && /没有符合条件的凭证/.test(coverWarn.msg || ''), coverWarn);

/* ---------- 5d 月份覆盖 + 类别覆盖同时开：月份配额不变 ---------- */
const quota = await step('各月名额与算法一致（覆盖项只影响桶里挑谁）', () => ev(`(async()=>{
  const C=window.__WB.C, l=window.__WB.S.lists[0];
  const pop=l._c.voucherList;
  const mb=C.monthBuckets(pop);
  const pops={}; mb.ms.forEach(function(m){pops[m]=mb.buckets[m].length;});
  const n=6, minPer=1;
  const alloc=C.algoAlloc(pops, mb.ms, n, minPer);
  const res=C.drawVouchers({
    vouchers:pop, n:n, months:mb.ms, minPerMonth:minPer, seed:'t17q',
    excludeKeys:new Set(), sm:null, amountFn:function(){return 0;},
    units:[{min:1,label:'随便命中',hit:function(){return true;}}]
  });
  const got={}; res.byMonth.forEach(function(b){got[b.month]=b.alloc;});
  const diff=[];
  mb.ms.forEach(function(m){ if((got[m]||0)!==(alloc[m]||0)) diff.push(m+': '+alloc[m]+'→'+got[m]); });
  return {alloc:alloc, got:got, diff:diff, total:res.total};
})()`, true));
ok('月份覆盖与类别覆盖同时开时，各月名额不变（月份口径没动）', quota && quota.diff.length === 0, quota);

/* ---------- 5c 覆盖上限（v1.2：规则 30 条 / 取值 30 个） ---------- */
const coverCap = await step('覆盖规则加到 30 条后，第 31 条被拦下', () => ev(`(async()=>{
  const S=window.__WB.S;
  S.sm.coverDims=[];
  for(var i=0;i<30;i++) S.sm.coverDims.push({id:'x'+i,col:6,values:[{id:'v'+i,text:'t'+i,min:1}]});
  const btn=document.querySelector('[data-act=add-cover]');
  if(!btn) return {noBtn:true};
  btn.click();
  await new Promise(r=>setTimeout(r,200));
  const toast=(document.querySelector('#toasts')||{innerText:''}).innerText;
  return {n:(S.sm.coverDims||[]).length, toast:toast};
})()`, true));
ok('覆盖规则第 31 条被拦下（上限 30 条）', coverCap && coverCap.n === 30 && /最多 30 条/.test(coverCap.toast || ''), coverCap);

/* ---------- 6 参数页新格式 ---------- */
const prm = await step('抽样参数页新格式', () => ev(`(()=>{
  const l0=window.__WB.S.lists[0];
  l0.filters.conds=[{col:6,op:'contains',v:'费用',on:true}];
  window.__WB.render();
  const sh=window.__WB.buildSampleSheets(window.__WB.S.lists[0]);
  const p=sh.filter(function(s){return s.name==='抽样参数';})[0];
  const rows=p.rows;
  const pick=function(k){for(var i=0;i<rows.length;i++) if(rows[i][0]===k) return rows[i][1]; return undefined;};
  const l=window.__WB.S.lists[0];
  const idx=window.__WB.filteredIdx(l);
  const ks={}; idx.forEach(function(ri){ks[l._c.keys[ri]]=1;});
  const fv=Object.keys(ks).length;
  return {head:rows[0], cond1:(rows[1]||[])[0], total:pick('符合条件的凭证总量：'), hitRows:idx.length,
    cover:pick('类别覆盖'),
    hasFile:rows.some(function(r){return r[0]==='文件信息';}),
    hasFilter:rows.some(function(r){return r[0]==='筛选设置';}),
    firstKeys:rows.slice(1,5).map(function(r){return r[0];}), fv:fv};
})()`));
ok('参数页顶部是「条件1：」+「符合条件的凭证总量：」', prm && prm.head[0] === '项目' && /^条件\d+：$/.test(prm.cond1 || '') && prm.total !== undefined, prm);
ok('「文件信息」「筛选设置」两段都在', prm && prm.hasFile && prm.hasFilter, prm && prm.firstKeys);
ok('凭证总量以凭证为单位（等于筛选命中的凭证数）', prm && typeof prm.total === 'number' && prm.total === prm.fv, { total: prm && prm.total, fv: prm && prm.fv });
ok('参数页写明这一批的类别覆盖项', prm && /广告费/.test(prm.cover || ''), prm && prm.cover);

/* ---------- 6b 抽样范围=全部数据 → 总量口径跟着变 ---------- */
const allScope = await step('范围=全部数据 → 参数页写全部数据的总量', () => ev(`(async()=>{
  const l=window.__WB.S.lists[0];
  const lb=(l.batches||[]).slice(-1)[0];
  if(!lb) return {noBatch:true};
  const old=lb.scope; lb.scope='all';
  const sh=window.__WB.buildSampleSheets(l);
  const rows=sh.filter(function(s){return s.name==='抽样参数';})[0].rows;
  const pick=function(k){for(var i=0;i<rows.length;i++) if(rows[i][0]===k) return rows[i][1]; return undefined;};
  const allN=l._c.stats.voucherCount;
  lb.scope=old;
  return {all:pick('全部数据的凭证总量：'), cond:pick('符合条件的凭证总量：'), allN:allN};
})()`, true));
ok('范围=全部数据时写「全部数据的凭证总量」，值 = 全部数据的凭证数',
  allScope && allScope.all === allScope.allN && allScope.cond === undefined, allScope);

/* ---------- 7 抽样集清单常驻在抽凭页（v1.2：弹窗取消） ---------- */
const poolUi = await step('右栏抽样集面板与弹窗都取消，清单常驻在抽凭页', () => ev(`(()=>{
  const noPanel=!document.querySelector('#panelPool');
  const openBtn=document.querySelector('[data-act=pool-open]');
  const cards=[].slice.call(document.querySelectorAll('#stageSample .card'));
  const card=cards.filter(function(c){ const t=c.querySelector('.card-title'); return t && t.innerText.indexOf('抽样集清单')>=0; })[0];
  const ov=document.querySelector('.overlay');
  const items=document.querySelectorAll('#stageSample .pool-item').length;
  if(ov) ov.remove();
  return {noPanel, hasBtn:!!openBtn, hasCard:!!card, items:items};
})()`));
ok('右栏没有 #panelPool，抽凭页有「抽样集清单」卡', poolUi && poolUi.noPanel && poolUi.hasCard, poolUi);
ok('抽样集弹窗入口取消（没有「查看 / 删除」按钮）', poolUi && !poolUi.hasBtn, poolUi);

/* ---------- 8 抽凭批次上方有导出按钮 ---------- */
const exp = await step('抽凭批次卡片里有导出按钮', () => ev(`(()=>{
  const cards=[...document.querySelectorAll('#stageSample .card')];
  const bc=cards.filter(function(c){return (c.querySelector('.card-title')||{innerText:''}).innerText.indexOf('抽凭批次')>=0;})[0];
  const b=bc?bc.querySelector('[data-act=export]'):null;
  return {hasCard:!!bc, hasBtn:!!b, label:b?b.innerText.trim():''};
})()`));
ok('抽凭批次区上方有「导出样本 xlsx」按钮', exp && exp.hasBtn && /导出/.test(exp.label || ''), exp);

/* ---------- 9 「删除本次结果」 ---------- */
const delRes = await step('「删除本次结果」移除该批、手选的保留', () => ev(`(async()=>{
  const l=window.__WB.S.lists[0];
  const lb=(l.batches||[]).slice(-1)[0];
  if(!lb) return {noBatch:true};
  const bid=lb.id, keys=lb.keys.slice();
  const v0=l._c.voucherList.filter(function(v){return keys.indexOf(v.key)<0;})[0];
  const mk=v0?v0.key:null;
  if(mk) l.pool.push({key:mk,source:'manual',batchId:null,at:Date.now(),reps:[]});
  const poolBefore=l.pool.length;
  const btn=document.querySelector('[data-act=undo-batch][data-id="'+bid+'"]');
  if(!btn) return {noBtn:true, poolBefore:poolBefore};
  btn.click();
  const okb=document.querySelector('#c2ok');
  if(!okb) return {noConfirm:true, poolBefore:poolBefore};
  okb.click();
  const l2=window.__WB.S.lists[0];
  const left=l2.pool.map(function(p){return p.key;});
  return {poolBefore:poolBefore, poolAfter:l2.pool.length,
    batchGone:!(l2.batches||[]).some(function(x){return x.id===bid;}),
    batchLeft:l2.pool.filter(function(p){return p.batchId===bid;}).length,
    manualKept: mk ? left.indexOf(mk)>=0 : null};
})()`, true));
ok('「删除本次结果」撤销该批、批次记录一起删',
  delRes && delRes.batchGone && delRes.batchLeft === 0 && delRes.poolAfter < delRes.poolBefore, delRes);
ok('手动加样的凭证不跟着删',
  delRes && delRes.manualKept === true, delRes);

if (errs.length) { console.log('\n⚠ 运行期报错：\n' + errs.join('\n')); fail++; }
else console.log('\n✔ 无运行期报错');

console.log('\n通过 ' + pass + ' · 失败 ' + fail);
try { ws.close(); } catch (e) { }
await cleanupEdgeProfile(proc, PROF);
process.exit(fail ? 1 : 0);
