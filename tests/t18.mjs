/* t18 · v1.2 验收：类别覆盖气泡输入 / 抽样集清单常驻 / 导出跟着删除走
 *
 * 用法：node tests/t18.mjs
 * 依赖：dist/抽凭工作台.html 已构建（本用例会开浏览器，需要 Edge）
 */
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { cleanupEdgeProfile } from './lib/edgeprof.mjs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9398;
const PROF = path.join(ROOT, '.tmp', 'prof18') + Date.now();
fs.mkdirSync(path.dirname(PROF), { recursive: true });

const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1440,1000',
  '--allow-file-access-from-files', '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROF, PAGE], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function tgt() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + PORT + '/json/list');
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

/* ---------- 样本：7 个凭证，科目名称分 5 类（电费 2 个） ---------- */
const HDR = '期间,凭证类型,凭证号,记账日期,摘要,科目编码,科目名称,借方,贷方,核算维度';
const LINES = [
  '2026年1期,转账,0001,2026-01-05,业务招待,6602.01,管理费用-业务招待费,1200,,客商:甲客商; 状态:未结算',
  '2026年1期,转账,0001,2026-01-05,业务招待,1002.01,银行存款,,1200,',
  '2026年1期,转账,0002,2026-01-08,广告投放,6602.02,管理费用-广告宣传费,800,,客商:乙客商; 状态:未结算',
  '2026年1期,转账,0002,2026-01-08,广告投放,1002.01,银行存款,,800,',
  '2026年1期,转账,0003,2026-01-09,支付水费,6602.03,管理费用-水费,300,,客商:丙客商; 状态:未结算',
  '2026年1期,转账,0003,2026-01-09,支付水费,1002.01,银行存款,,300,',
  '2026年2期,转账,0004,2026-02-03,支付电费,6602.04,管理费用-电费,500,,客商:丁客商; 状态:未结算',
  '2026年2期,转账,0004,2026-02-03,支付电费,1002.01,银行存款,,500,',
  '2026年2期,转账,0005,2026-02-05,支付电费,6602.04,管理费用-电费,600,,客商:戊客商; 状态:未结算',
  '2026年2期,转账,0005,2026-02-05,支付电费,1002.01,银行存款,,600,',
  '2026年2期,转账,0006,2026-02-09,支付租金,6602.05,管理费用-租费,900,,客商:己客商; 状态:未结算',
  '2026年2期,转账,0006,2026-02-09,支付租金,1002.01,银行存款,,900,',
  '2026年3期,转账,0007,2026-03-02,出差报销,6602.06,管理费用-差旅费,400,,客商:庚客商; 状态:未结算',
  '2026年3期,转账,0007,2026-03-02,出差报销,1002.01,银行存款,,400,'
];
const NL = String.fromCharCode(10);
const b64 = () => Buffer.from([HDR].concat(LINES).join(NL), 'utf8').toString('base64');

/* ---------- 1 导入 ---------- */
await ev('(()=>{window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();})()');
const imp = await step('导入 7 凭证 CSV', () => ev('(async()=>{ const b=atob("' + b64() + '");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i); await window.__WB.handleFile(new File([u],"v12.csv",{type:"text/csv"}));await new Promise(r=>setTimeout(r,300)); document.querySelector("#wzOk").click();await new Promise(r=>setTimeout(r,500)); const l=window.__WB.S.lists[0]; return {rows:l.rows.length, vouchers:l._c.stats.voucherCount, cols:l.headers.length};})()', true));
ok('导入成功：14 行 / 7 凭证', imp && imp.rows === 14 && imp.vouchers === 7, imp);

/* ---------- 2 覆盖规则：一条规则 = 一列 + 多个取值 ---------- */
const rule = await step('加一条覆盖规则，选列「科目名称」', () => ev('(()=>{ const S=window.__WB.S; S.tab="sample"; window.__WB.render(); S.sm.coverDims=[]; const btn=document.querySelector("[data-act=add-cover]"); if(!btn) return {noBtn:true}; btn.click(); const sel=document.querySelector("#coverCol0"); if(!sel) return {noSel:true}; sel.value="6"; sel.dispatchEvent(new Event("change",{bubbles:true})); const ta=document.querySelector("#coverText0"); return {rules:S.sm.coverDims.length, col:S.sm.coverDims[0].col, tag:ta?ta.tagName:"", oldBox:document.querySelectorAll(".cover-min").length};})()'));
ok('覆盖规则用 textarea 输入（粘贴里的换行不会被吃掉）', rule && rule.tag === 'TEXTAREA', rule && rule.tag);
ok('规则选定列 = 科目名称（第 7 列）', rule && rule.col === 6, rule);
ok('规则层不再放第二个数字框（最少个数在气泡上）', rule && rule.oldBox === 0, rule && rule.oldBox);

/* ---------- 3 一次贴多个取值 → 拆成气泡格子 ---------- */
const chips = await step('一次贴 5 个取值 → 拆成 5 个气泡', () => ev('(()=>{ const ta=document.querySelector("#coverText0"); if(!ta) return {noTa:true}; ta.value="业务招待费，广告宣传费、水费"+String.fromCharCode(10)+"电费、租费"; ta.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})); const S=window.__WB.S; const d=S.sm.coverDims[0]; const u=window.__WB.coverUnitsFor(S.lists[0]); return {chips:document.querySelectorAll(".cover-chip").length, values:(d.values||[]).length, texts:(d.values||[]).map(function(v){return v.text;}), mins:(d.values||[]).map(function(v){return v.min;}), units:u.map(function(x){return x.label;})};})()'));
ok('一次贴多个 → 5 个气泡格子', chips && chips.chips === 5 && chips.values === 5, chips);
ok('中文逗号、顿号、换行都认，拆出来就是那 5 类', chips && chips.texts.join(',') === '业务招待费,广告宣传费,水费,电费,租费', chips && chips.texts);
ok('气泡默认「至少 1 个」', chips && chips.mins.join(',') === '1,1,1,1,1', chips && chips.mins);
ok('展开成 5 个覆盖单元，标签写明列与取值', chips && chips.units.length === 5 && chips.units.every(function(x){ return x.indexOf('科目名称 包含「') === 0; }), chips && chips.units);

/* ---------- 4 气泡可单独删 ---------- */
const delChip = await step('删掉「水费」气泡', () => ev('(()=>{ const S=window.__WB.S; const bs=[].slice.call(document.querySelectorAll("[data-act=del-cover-value]")); const hit=bs.filter(function(b){ const t=b.parentNode.querySelector(".chip-text"); return t && t.value === "水费"; })[0]; if(!hit) return {noBtn:true}; hit.click(); const d=S.sm.coverDims[0]; return {chips:document.querySelectorAll(".cover-chip").length, texts:(d.values||[]).map(function(v){return v.text;})};})()'));
ok('删掉一个气泡 → 剩 4 个取值，「水费」不再是覆盖项', delChip && delChip.chips === 4 && delChip.texts.indexOf('水费') < 0, delChip);

/* ---------- 5 最少个数在气泡上改 ---------- */
const min2 = await step('把「电费」气泡上的个数改成 2', () => ev('(()=>{ const S=window.__WB.S; const ins=[].slice.call(document.querySelectorAll(".chip-min")); const hit=ins.filter(function(i){ const t=i.parentNode.querySelector(".chip-text"); return t && t.value === "电费"; })[0]; if(!hit) return {noInput:true}; hit.value="2"; hit.dispatchEvent(new Event("change",{bubbles:true})); const d=S.sm.coverDims[0]; const v=(d.values||[]).filter(function(x){ return x.text === "电费"; })[0]; return {min:v?v.min:null, units:window.__WB.coverUnitsFor(S.lists[0]).map(function(x){return x.label+" "+x.min;})};})()'));
ok('最少个数挂在气泡上：电费至少 2 个', min2 && min2.min === 2, min2);

/* ---------- 6 抽 5 个：覆盖全命中 ---------- */
const pre = await step('抽之前：预览没有覆盖缺口', () => ev('(()=>{ const S=window.__WB.S; S.sm.n=5; S.sm.coverage=false; S.sm.excludePool=true; window.__WB.render(); const warns=[].map.call(document.querySelectorAll("#stageSample .diag-msg.warn"), function(e){return e.innerText;}).join(" | "); return {warns:warns};})()'));
ok('覆盖够时没有缺口提示（抽之前的预览）', pre && !/还差/.test(pre.warns || '') && !/没有符合条件的凭证/.test(pre.warns || ''), pre);
const run = await step('抽 5 个：5 类覆盖全部命中', () => ev('(async()=>{ const S=window.__WB.S; S.sm.n=5; S.sm.coverage=false; S.sm.excludePool=true; S.sm.seed="t18"; document.querySelector(".tabs button[data-tab=sample]").click(); await new Promise(r=>setTimeout(r,300)); const b=document.querySelector("[data-act=run-sample]"); if(!b) return {noBtn:true}; b.click(); await new Promise(r=>setTimeout(r,900)); const l=S.lists[0]; const names=l.pool.map(function(p){ const v=l._c.byKey.get(p.key); if(!v) return ""; return v.rows.map(function(ri){ return String(l.rows[ri][6]||""); }).join(" "); }); const cnt={}; names.forEach(function(n){ ["业务招待费","广告宣传费","电费","租费","差旅费"].forEach(function(c){ if(n.indexOf(c)>=0) cnt[c]=(cnt[c]||0)+1; }); }); const warns=[].map.call(document.querySelectorAll("#stageSample .diag-msg.warn"), function(e){return e.innerText;}).join(" | "); return {pool:l.pool.length, cnt:cnt, warns:warns};})()', true));
ok('抽 5 个，4 类取值全命中（电费抽到 2 个）', run && run.pool === 5 && run.cnt['业务招待费'] === 1 && run.cnt['广告宣传费'] === 1 && run.cnt['电费'] === 2 && run.cnt['租费'] === 1, run);
ok('抽完之后页面提示的是「下一次抽」的情况（已抽的凭证被跳过），不是这一批没抽到', run && /已跳过 5 个/.test(run.warns || ''), run && run.warns);

/* ---------- 7 抽样集清单常驻在抽凭页 ---------- */
const ui = await step('抽样集清单卡常驻在抽凭页', () => ev('(()=>{ const cards=[].slice.call(document.querySelectorAll("#stageSample .card")); const titles=cards.map(function(c){ const t=c.querySelector(".card-title"); return t?t.innerText:""; }); const card=cards.filter(function(c){ const t=c.querySelector(".card-title"); return t && t.innerText.indexOf("抽样集清单")>=0; })[0]; return {hasCard:!!card, title:card?(card.querySelector(".card-title").innerText):"", items:document.querySelectorAll("#stageSample .pool-item").length, hasOpenBtn:!!document.querySelector("[data-act=pool-open]"), order:titles.map(function(t){return t.slice(0,4);})};})()'));
ok('抽凭页上有「抽样集清单」卡，不用点任何按钮就能看到清单', ui && ui.hasCard && ui.items === 5, ui);
ok('抽样集弹窗入口已取消（没有「查看 / 删除」按钮）', ui && !ui.hasOpenBtn, ui);

/* ---------- 8 数据页手动加样 → 同步进同一张清单 ---------- */
const manual = await step('数据页勾 2 行加入抽样集', () => ev('(()=>{ const S=window.__WB.S; S.tab="data"; window.__WB.render(); const cbs=[].slice.call(document.querySelectorAll("input[data-act=row-check]")); const pick=cbs.filter(function(c){ const ri=+c.getAttribute("data-row"); return ri===4||ri===12; }); pick.forEach(function(c){ if(!c.checked) c.click(); }); const btn=document.querySelector("[data-act=add-pool]"); if(!btn) return {noBtn:true, checked:pick.length}; btn.click(); const l=S.lists[0]; S.tab="sample"; window.__WB.render(); const tags=[].map.call(document.querySelectorAll("#stageSample .pool-item .tag"), function(e){return e.innerText;}); return {pool:l.pool.length, tags:tags, manual:l.pool.filter(function(p){return p.source==="manual";}).length};})()'));
ok('手选的凭证同步进同一张清单（共 7 条：5 抽中 + 2 手选）', manual && manual.pool === 7 && manual.manual === 2, manual);
ok('来源标签分得清：5 条「本次抽中」+ 2 条「手选」', manual && manual.tags.filter(function(x){return x === "本次抽中";}).length === 5 && manual.tags.filter(function(x){return x === "手选";}).length === 2, manual && manual.tags);

/* ---------- 9 在清单里逐条删除 ---------- */
const delOne = await step('在清单里删掉 1 条', () => ev('(()=>{ const S=window.__WB.S; const l=S.lists[0]; const before=l.pool.length; const rowsBefore=document.querySelectorAll("#stageSample .pool-item").length; const btns=[].slice.call(document.querySelectorAll("[data-act=pool-del]")); if(!btns.length) return {noBtn:true}; const k=btns[0].getAttribute("data-k"); btns[0].click(); const l2=S.lists[0]; const card=[].map.call(document.querySelectorAll("#stageSample .card-title"), function(e){return e.innerText;}).filter(function(x){return x.indexOf("抽样集清单")>=0;})[0]; return {before:before, after:l2.pool.length, key:k, rowsBefore:rowsBefore, rowsAfter:document.querySelectorAll("#stageSample .pool-item").length, cardTitle:card||""};})()'));
ok('清单里删 1 条 → 抽样集少 1 条，清单同步少 1 条', delOne && delOne.after === delOne.before - 1 && delOne.rowsAfter === delOne.rowsBefore - 1, delOne);
ok('卡片标题上的凭证数 / 行数跟着变', delOne && /6 个凭证/.test(delOne.cardTitle || ''), delOne && delOne.cardTitle);

/* ---------- 10 导出以抽样集为准 ---------- */
const gone = delOne ? delOne.key : '';
const exp = await step('导出以抽样集为准', () => ev('(()=>{ const l=window.__WB.S.lists[0]; const sh=window.__WB.buildSampleSheets(l); const pick=function(n){ return sh.filter(function(s){return s.name===n;})[0]; }; const r1=pick("样本清单").rows, r2=pick("抽样明细").rows, r3=pick("底稿粘贴").rows, r4=pick("抽样参数").rows; const flat=function(rows){ return rows.map(function(r){ return r.map(function(c){ return String(c==null?"":c); }).join("|"); }).join("#"); }; const list=flat(r1), detail=flat(r2), paste=flat(r3); const gone="' + gone + '"; return {pool:l.pool.length, listRows:r1.length-1, goneInList:list.indexOf(gone)>=0, goneInDetail:detail.indexOf(gone)>=0, goneInPaste:paste.indexOf(gone)>=0, prmCover:(r4.filter(function(r){return r[0]==="类别覆盖";})[0]||[])[1], prmBatch:r4.filter(function(r){return String(r[1]||"").indexOf("个凭证 /")>=0;}).length};})()'));
ok('样本清单 = 抽样集里此刻剩下的（行数一致）', exp && exp.listRows === exp.pool, exp && { listRows: exp && exp.listRows, pool: exp && exp.pool });
ok('删掉的凭证不出现在样本清单 / 抽样明细 / 底稿粘贴里', exp && !exp.goneInList && !exp.goneInDetail && !exp.goneInPaste, exp);
ok('批次记录仍在「抽样参数」页', exp && exp.prmBatch >= 1, exp && exp.prmBatch);
ok('这一批覆盖了哪几类写进「抽样参数」页', exp && /业务招待费/.test(exp.prmCover || '') && /「电费」 至少 2 个/.test(exp.prmCover || ''), exp && exp.prmCover);

/* ---------- 11 覆盖规则持久化 + 旧格式迁移 ---------- */
const persist = await step('刷新后规则与气泡原样恢复', () => ev('(()=>{ const l=window.__WB.S.lists[0]; window.__WB.persistSm(l); const S=window.__WB.S; const fmt=function(ds){ return ds.map(function(d){ return d.col+"|"+d.values.map(function(v){return v.text+"x"+v.min;}).join(","); }).join(";"); }; const before=fmt(S.sm.coverDims); S.sm.coverDims=[]; window.__WB.loadSm(l); const after=fmt(S.sm.coverDims); return {before:before, after:after};})()'));
ok('覆盖规则与气泡持久化，刷新后原样恢复', persist && persist.before === persist.after && /电费x2/.test(persist.after || ''), persist);

const mig = await step('旧格式 {text,min} 自动迁移', () => ev('(()=>{ const l=window.__WB.S.lists[0]; const keep=l.smUI.coverDims; l.smUI.coverDims=[{id:"old1",col:6,text:"旧格式类别",min:3}]; window.__WB.loadSm(l); const d=window.__WB.S.sm.coverDims[0]; const out={n:(d.values||[]).length, text:d.values&&d.values[0].text, min:d.values&&d.values[0].min, col:d.col, units:window.__WB.coverUnitsFor(l).length}; l.smUI.coverDims=keep; window.__WB.loadSm(l); return out;})()'));
ok('旧格式覆盖项自动迁移成一个取值（不丢已配的覆盖项）', mig && mig.n === 1 && mig.text === '旧格式类别' && mig.min === 3 && mig.units === 1, mig);

/* ---------- 12 上限：取值 30 个 / 规则 30 条 ---------- */
const cap = await step('取值最多 30 个', () => ev('(()=>{ const S=window.__WB.S; S.sm.coverDims=[{id:"cap",col:6,values:[]}]; const ta=document.querySelector("#coverText0"); if(!ta) return {noTa:true}; const many=[]; for(let i=1;i<=35;i++) many.push("类别"+i); ta.value=many.join(String.fromCharCode(10)); ta.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})); const n=S.sm.coverDims[0].values.length; const ta2=document.querySelector("#coverText0"); ta2.value="再多一个"; ta2.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})); const toast=(document.querySelector("#toasts")||{innerText:""}).innerText; return {n:n, toast:toast};})()'));
ok('取值第 31 个被拦下（位掩码上限 30）', cap && cap.n === 30 && /最多 30 个/.test(cap.toast || ''), cap);

const ruleCap = await step('规则最多 30 条', () => ev('(()=>{ const S=window.__WB.S; S.sm.coverDims=[]; for(let i=0;i<30;i++) S.sm.coverDims.push({id:"r"+i,col:6,values:[]}); const btn=document.querySelector("[data-act=add-cover]"); if(!btn) return {noBtn:true}; btn.click(); const n=S.sm.coverDims.length; const toast=(document.querySelector("#toasts")||{innerText:""}).innerText; return {n:n, toast:toast};})()'));
ok('覆盖规则第 31 条被拦下（上限 30 条）', ruleCap && ruleCap.n === 30 && /最多 30 条/.test(ruleCap.toast || ''), ruleCap);

if (errs.length) { console.log('\n⚠ 运行期报错：\n' + errs.join('\n')); fail++; }
else console.log('\n✔ 无运行期报错');

console.log('\n通过 ' + pass + ' · 失败 ' + fail);
try { ws.close(); } catch (e) { }
await cleanupEdgeProfile(proc, PROF);
process.exit(fail ? 1 : 0);
