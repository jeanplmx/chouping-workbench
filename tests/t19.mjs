/* t19 · v1.3 验收：一轮制（抽→删→补抽→导出）/ 类别覆盖新填法 / 只看本条件 + 折叠 / 取值行人工指定
 *
 * 用法：node tests/t19.mjs
 * 依赖：dist/抽凭工作台.html 已构建（本用例会开浏览器，需要 Edge）
 */
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { cleanupEdgeProfile } from './lib/edgeprof.mjs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9399;
const PROF = path.join(ROOT, '.tmp', 'prof19') + Date.now();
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

/* ---------- 样本：6 个凭证，摘要里有 5 个公司名 ---------- */
const HDR = '期间,凭证类型,凭证号,记账日期,摘要,科目编码,科目名称,借方,贷方,核算维度';
const LINES = [
  '2026年1期,转账,0001,2026-01-05,支付锦江航运运费,6601.01,管理费用-运费,1000,,客商:甲客商; 状态:未结算',
  '2026年1期,转账,0001,2026-01-05,支付锦江航运运费,1002.01,银行存款,,1000,',
  '2026年1期,转账,0002,2026-01-08,支付海华轮船运费,6601.01,管理费用-运费,2000,,客商:乙客商; 状态:未结算',
  '2026年1期,转账,0002,2026-01-08,支付海华轮船运费,1002.01,银行存款,,2000,',
  '2026年2期,转账,0003,2026-02-03,支付锦航人力运费,6602.01,管理费用-人工,3000,,客商:丙客商; 状态:未结算',
  '2026年2期,转账,0003,2026-02-03,支付锦航人力运费,1002.01,银行存款,,3000,',
  '2026年2期,转账,0004,2026-02-05,支付锦诚国际咨询费,6602.02,管理费用-咨询费,4000,,客商:丁客商; 状态:未结算',
  '2026年2期,转账,0004,2026-02-05,支付锦诚国际咨询费,1002.01,银行存款,,4000,',
  '2026年3期,转账,0005,2026-03-02,支付满强航运运费,6601.01,管理费用-运费,5000,,客商:戊客商; 状态:未结算',
  '2026年3期,转账,0005,2026-03-02,支付满强航运运费,1002.01,银行存款,,5000,',
  '2026年3期,转账,0006,2026-03-04,支付其他零星费用,6602.03,管理费用-其他,600,,客商:己客商; 状态:未结算',
  '2026年3期,转账,0006,2026-03-04,支付其他零星费用,1002.01,银行存款,,600,'
];
const NL = String.fromCharCode(10);
const b64 = () => Buffer.from([HDR].concat(LINES).join(NL), 'utf8').toString('base64');

/* ---------- 1 导入 ---------- */
await ev('(()=>{window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();})()');
const imp = await step('导入 6 凭证 CSV', () => ev('(async()=>{ const b=atob("' + b64() + '");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i); await window.__WB.handleFile(new File([u],"v13.csv",{type:"text/csv"}));await new Promise(r=>setTimeout(r,300)); document.querySelector("#wzOk").click();await new Promise(r=>setTimeout(r,500)); const l=window.__WB.S.lists[0]; return {rows:l.rows.length, vouchers:l._c.stats.voucherCount};})()', true));
ok('导入成功：12 行 / 6 凭证', imp && imp.rows === 12 && imp.vouchers === 6, imp);

/* ---------- 2 凭证级条件组（摘要包含「运费」） ---------- */
const grp = await step('建凭证级条件组：摘要包含「运费」', () => ev('(()=>{ const S=window.__WB.S; const l=S.lists[0]; l.filters.mode="voucher"; l.filters.vgroups=[{id:"g1",name:"运费组",on:true,logic:"AND",only:false,conds:[{col:4,op:"contains",v:"运费",on:true}]}]; window.__WB.render(); const idx=window.__WB.filteredIdx(l); const ks={}; idx.forEach(function(i){ks[l._c.keys[i]]=1;}); return {groups:(l.filters.vgroups||[]).length, hit:Object.keys(ks).length};})()'));
ok('组建好：命中 4 个凭证', grp && grp.groups === 1 && grp.hit === 4, grp);

/* ---------- 3 类别覆盖：默认列 + 实时校验 ---------- */
const cover = await step('新增覆盖规则 → 默认列是摘要', () => ev('(()=>{ const S=window.__WB.S; S.tab="sample"; window.__WB.render(); const btn=document.querySelector("[data-act=add-cover]"); if(!btn) return {noBtn:true}; btn.click(); const d=S.sm.coverDims[0]; const sel=document.querySelector("#coverCol0"); const hint=(document.querySelector(".cover-hint")||{innerText:""}).innerText; return {n:(S.sm.coverDims||[]).length, col:d?d.col:-1, colName:sel&&sel.options[sel.selectedIndex]?sel.options[sel.selectedIndex].text:"", hint:hint};})()'));
ok('新规则默认选「摘要」列', cover && cover.col === 4 && /摘要/.test(cover.colName || ''), cover);
ok('输入框旁写明「当前列：摘要」', cover && /当前列/.test(cover.hint || ''), cover && cover.hint);

const live = await step('边输入边校验', () => ev('(()=>{ const ta=document.querySelector("#coverText0"); if(!ta) return {noTa:true}; ta.value="锦江航运、海华轮船、鑫海港口"; ta.dispatchEvent(new Event("input",{bubbles:true})); const t=(document.querySelector("#coverLive0")||{innerText:""}).innerText; return {live:t};})()'));
ok('输入时提示该取值命中几个凭证', live && /锦江航运 命中 1 个凭证/.test(live.live || ''), live);
ok('不存在的取值当场提示「不存在」', live && /鑫海港口 不存在/.test(live.live || ''), live);

/* ---------- 4 提交成气泡 ---------- */
const chips = await step('回车 → 拆成气泡，每个气泡带命中数', () => ev('(()=>{ const ta=document.querySelector("#coverText0"); if(!ta) return {noTa:true}; ta.value="锦江航运、海华轮船、鑫海港口"; ta.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})); const S=window.__WB.S; const d=S.sm.coverDims[0]; const hits=[].map.call(document.querySelectorAll(".cover-chip .chip-hit"),function(e){return e.innerText;}); return {chips:document.querySelectorAll(".cover-chip").length, texts:(d.values||[]).map(function(v){return v.text;}), hits:hits, miss:document.querySelectorAll(".cover-chip.miss").length};})()'));
ok('顿号一次贴 3 个 → 拆成 3 个气泡', chips && chips.chips === 3, chips);
ok('气泡上带命中凭证数，不存在的那个被标出来', chips && chips.hits.join('|').indexOf('命中 1') >= 0 && chips.miss === 1, chips);

/* ---------- 5 抽 3 个：覆盖都命中 ---------- */
const run = await step('抽 3 个：三类覆盖都抽到', () => ev('(async()=>{ const S=window.__WB.S; S.sm.n=3; S.sm.coverage=false; S.sm.excludePool=true; S.sm.seed="t19"; document.querySelector(".tabs button[data-tab=sample]").click(); await new Promise(r=>setTimeout(r,300)); const b=document.querySelector("[data-act=run-sample]"); if(!b) return {noBtn:true}; b.click(); await new Promise(r=>setTimeout(r,900)); const l=S.lists[0]; const sums=l.pool.map(function(p){ const v=l._c.byKey.get(p.key); return v.rows.map(function(ri){return String(l.rows[ri][4]||"");}).join(" "); }); const hits={}; ["锦江航运","海华轮船","锦航人力"].forEach(function(k){ hits[k]=sums.filter(function(s){return s.indexOf(k)>=0;}).length; }); const warns=[].map.call(document.querySelectorAll("#stageSample .diag-msg.warn"),function(e){return e.innerText;}).join(" | "); return {pool:l.pool.length, hits:hits, warns:warns};})()', true));
ok('抽 3 个，锦江航运 / 海华轮船 / 锦航人力 都抽到', run && run.pool === 3 && run.hits['锦江航运'] === 1 && run.hits['海华轮船'] === 1 && run.hits['锦航人力'] === 1, run);
ok('不存在的取值在抽凭时也会提示', run && /鑫海港口/.test(run.warns || ''), run && run.warns);

/* ---------- 6 结果表行内删除 + 继续补抽 ---------- */
const rowDel = await step('本次抽凭结果每行右侧有删除按钮', () => ev('(()=>{ const l=window.__WB.S.lists[0]; return {dels:document.querySelectorAll("#stageSample [data-act=del-pool-item]").length, pool:(l.pool||[]).length};})()'));
ok('结果表每一行都有删除按钮', rowDel && rowDel.dels === 3, rowDel);

const del1 = await step('删掉一条 → 按钮变「继续补抽」', () => ev('(()=>{ const S=window.__WB.S; const l=S.lists[0]; const b=document.querySelector("#stageSample [data-act=del-pool-item]"); if(!b) return {noBtn:true}; const k=b.getAttribute("data-k"); b.click(); const l2=S.lists[0]; const btn=document.querySelector("[data-act=run-sample]"); return {pool:l2.pool.length, gone:k, label:btn?btn.innerText.trim():""};})()'));
ok('删掉一条 → 样本少 1 个', del1 && del1.pool === 2, del1);
ok('按钮变成「继续补抽（还差 1 个）」', del1 && /继续补抽/.test(del1.label || '') && /还差 1 个/.test(del1.label || ''), del1 && del1.label);

const more = await step('继续补抽 → 补回目标个数', () => ev('(async()=>{ const S=window.__WB.S; const l=S.lists[0]; const before=l.pool.map(function(p){return p.key;}); document.querySelector("[data-act=run-sample]").click(); await new Promise(r=>setTimeout(r,900)); const l2=S.lists[0]; const after=l2.pool.map(function(p){return p.key;}); return {pool:l2.pool.length, added:after.filter(function(k){return before.indexOf(k)<0;}).length};})()', true));
ok('补抽回到 3 个，补进来的是新凭证', more && more.pool === 3 && more.added === 1, more);

/* ---------- 7 导出 = 一轮结束 ---------- */
const exp = await step('导出：写一条记录 + 样本清空', () => ev('(async()=>{ const S=window.__WB.S; const l=S.lists[0]; const exBefore=(l.exports||[]).length; const keysBefore=l.pool.map(function(p){return p.key;}); const btn=document.querySelector("[data-act=export]"); if(!btn) return {noBtn:true}; btn.click(); await new Promise(r=>setTimeout(r,700)); const l2=S.lists[0]; const exs=l2.exports||[]; const rec=exs[exs.length-1]; const titles=[].map.call(document.querySelectorAll("#stageSample .card-title"),function(e){return e.innerText;}); return {pool:l2.pool.length, exN:exs.length, exBefore:exBefore, rec:rec?{n:rec.n, rows:rec.rows, conds:rec.conds, keys:rec.keys, file:rec.file}:null, hasCard:titles.some(function(x){return x.indexOf("导出记录")>=0;}), keysBefore:keysBefore};})()', true));
ok('导出后样本清空（这一轮结束）', exp && exp.pool === 0, exp);
ok('导出记录多一条：凭证数 / 行数 / 条件 / 文件名', exp && exp.exN === exp.exBefore + 1 && exp.rec && exp.rec.n === 3 && exp.rec.keys.length === 3 && /\.xlsx$/.test(exp.rec.file || ''), exp && exp.rec);
ok('页面上有「导出记录」卡', exp && exp.hasCard, exp);

/* ---------- 8 下一轮能再抽到同样的凭证 ---------- */
const again = await step('导出后再抽 → 同样的凭证还能抽到', () => ev('(async()=>{ const S=window.__WB.S; S.sm.seed="t19"; document.querySelector("[data-act=run-sample]").click(); await new Promise(r=>setTimeout(r,900)); const l=S.lists[0]; return {pool:l.pool.length, keys:l.pool.map(function(p){return p.key;})};})()', true));
ok('导出记录不参与排除：上一轮的凭证还能再抽到', again && exp && again.pool === 3 && again.keys.slice().sort().join('|') === exp.keysBefore.slice().sort().join('|'), again && again.keys);

/* ---------- 9 同一批导出凭证号不重复 ---------- */
const uniq = await step('同一批导出里凭证号不重复', () => ev('(()=>{ const l=window.__WB.S.lists[0]; const sh=window.__WB.buildSampleSheets(l); const rows=sh.filter(function(s){return s.name==="样本清单";})[0].rows; const ks=rows.slice(1).map(function(r){return String(r[2]);}); const u={}; ks.forEach(function(k){u[k]=(u[k]||0)+1;}); return {n:ks.length, pool:(l.pool||[]).length, dup:Object.keys(u).filter(function(k){return u[k]>1;})};})()'));
ok('样本清单里凭证号不重复', uniq && uniq.n === uniq.pool && uniq.dup.length === 0, uniq);

/* ---------- 10 只看本条件 + 按凭证折叠 ---------- */
const fold = await step('组打开「只看本条件」→ 按凭证折叠', () => ev('(()=>{ const S=window.__WB.S; const l=S.lists[0]; const g=(l.filters.vgroups||[])[0]; if(!g) return {noGroup:true}; g.only=true; S.tab="data"; window.__WB.render(); const rows=document.querySelectorAll("#tableWrap tbody tr.fold-row"); const toolbar=(document.querySelector("#stageData .toolbar")||{innerText:""}).innerText; return {foldRows:rows.length, subs:document.querySelectorAll("#tableWrap tbody tr.fold-sub").length, toolbar:toolbar};})()'));
ok('表格按凭证折叠（一凭证一行）', fold && fold.foldRows === 4 && fold.subs === 0, fold);
ok('工具栏按凭证计数', fold && /4 个凭证/.test(fold.toolbar || ''), fold && fold.toolbar);

const expand = await step('点开一张凭证 → 看到它的行', () => ev('(()=>{ const tr=document.querySelector("#tableWrap tbody tr.fold-row"); if(!tr) return {noRow:true}; tr.click(); return {subs:document.querySelectorAll("#tableWrap tbody tr.fold-sub").length};})()'));
ok('点开能看到这张凭证命中的分录', expand && expand.subs === 2, expand);

/* ---------- 11 折叠不改口径 ---------- */
const same = await step('折叠视图下抽样池与导出一致', () => ev('(()=>{ const l=window.__WB.S.lists[0]; const pool=l.pool.map(function(p){return p.key;}).sort().join("|"); const sh=window.__WB.buildSampleSheets(l); const rows=sh.filter(function(s){return s.name==="样本清单";})[0].rows; const ks=rows.slice(1).map(function(r){return String(r[2]);}).sort().join("|"); return {pool:pool, sheet:ks, same:pool===ks};})()'));
ok('折叠只是显示方式，导出的凭证集合不变', same && same.same, same);

/* ---------- 12 取值行人工指定 ---------- */
const repOpen = await step('凭证明细里能选一条命中分录作取值行', () => ev('(()=>{ const S=window.__WB.S; const l=S.lists[0]; S.tab="sample"; window.__WB.render(); const btns=[].slice.call(document.querySelectorAll("#stageSample [data-act=view-voucher]")); if(!btns.length) return {noBtn:true}; const key=btns[0].getAttribute("data-k"); btns[0].click(); const rs=[].slice.call(document.querySelectorAll("[data-act=rep-set]")); const candRows=[].slice.call(document.querySelectorAll(".vg-box table tbody tr")); const bad=rs.filter(function(b){ var ri=Number(b.getAttribute("data-r")); return String(l.rows[ri][4]||"").indexOf("运费")<0; }).length; return {key:key, cands:candRows.length, btns:rs.length, bad:bad};})()'));
ok('明细弹窗里列出该组命中的候选分录（除当前取值行外都可选）', repOpen && repOpen.cands >= 1 && repOpen.btns === repOpen.cands - 1, repOpen);
ok('不符合筛选条件的行不能被选', repOpen && repOpen.bad === 0, repOpen);

const repSet = await step('设为取值行 → 快照与参数页都留痕', () => ev('(()=>{ const S=window.__WB.S; const l=S.lists[0]; const rs=[].slice.call(document.querySelectorAll("[data-act=rep-set]")); if(!rs.length) return {noBtn:true}; rs[0].click(); const l2=S.lists[0]; const p=l2.pool[0]; const sh=window.__WB.buildSampleSheets(l2); const rows=sh.filter(function(s){return s.name==="抽样参数";})[0].rows; const note=(rows.filter(function(r){return r[0]==="人工指定取值行";})[0]||[])[1]; return {manual:p&&p.reps&&p.reps[0]?!!p.reps[0].manual:false, row:p&&p.reps&&p.reps[0]?p.reps[0].row:-1, note:note||null};})()'));
ok('取值行被人工指定，导出参数页写明', repSet && repSet.manual === true && /人工指定/.test(repSet.note || ''), repSet);

/* ---------- 13 恢复默认取值行 ---------- */
const repDef = await step('恢复默认取值行 → 人工标记撤销', () => ev('(()=>{ const S=window.__WB.S; const l=S.lists[0]; const b=document.querySelector("[data-act=rep-default]"); if(!b) return {noBtn:true}; b.click(); const l2=S.lists[0]; const p2=l2.pool[0]; const sh=window.__WB.buildSampleSheets(l2); const rows=sh.filter(function(s){return s.name==="抽样参数";})[0].rows; const note=(rows.filter(function(r){return r[0]==="人工指定取值行";})[0]||[])[1]; return {manual:p2&&p2.reps&&p2.reps[0]?!!p2.reps[0].manual:null, note:note||null};})()'));
ok('恢复默认后人工标记消失，参数页不再写人工指定', repDef && repDef.manual === false && !repDef.note, repDef);

if (errs.length) { console.log('\n⚠ 运行期报错：\n' + errs.join('\n')); fail++; }
else console.log('\n✔ 无运行期报错');

console.log('\n通过 ' + pass + ' · 失败 ' + fail);
try { ws.close(); } catch (e) { }
await cleanupEdgeProfile(proc, PROF);
process.exit(fail ? 1 : 0);
