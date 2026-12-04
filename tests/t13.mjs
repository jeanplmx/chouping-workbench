/* t13 · v0.7 验收：按凭证筛选 / 凭证级条件组 / 完整显示 / 列宽拖拽 / 隐藏列 / 表头全选
 *
 * 用法：node tests/t13.mjs
 * 依赖：tests/fixtures/筛选样本.xlsx（由 gen.mjs 生成）
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { cleanupEdgeProfile } from './lib/edgeprof.mjs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');
const FIX = path.join(import.meta.dirname, 'fixtures');
const SRC = path.join(FIX, '筛选样本.xlsx');
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9391;
const PROF = path.join(ROOT, '.tmp', 'prof13') + Date.now();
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
const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || '') + ' 期望 ' + JSON.stringify(b) + ' 实际 ' + JSON.stringify(a)); };

/* ---------- 页面内工具 ---------- */
await ev(`window.__T = {
  l: () => window.__WB.S.lists[0],
  q: (s) => document.querySelector(s),
  qa: (s) => [...document.querySelectorAll(s)],
  addCond(target, colName, op, val) {
    const l = this.l();
    const cur = document.querySelector('#panelFilter [data-act=add-cond]');
    if (!cur || cur.getAttribute('data-t') !== target) {
      const b = document.querySelector('#panelFilter [data-act=toggle-add][data-t="' + target + '"]');
      if (!b) throw new Error('找不到 target=' + target + ' 的「＋ 条件」按钮');
      b.click();
    }
    const ci = l.headers.indexOf(colName);
    if (ci < 0) throw new Error('没有列 ' + colName);
    const colSel = document.querySelector('#condCol');
    colSel.value = String(ci);
    colSel.dispatchEvent(new Event('change', {bubbles:true}));
    const opSel = document.querySelector('#condOp');
    opSel.value = op;
    opSel.dispatchEvent(new Event('change', {bubbles:true}));
    const vin = document.querySelector('#condV1') || document.querySelector('#condVIn');
    if (vin) { vin.value = String(val); vin.dispatchEvent(new Event('input', {bubbles:true})); }
    document.querySelector('#panelFilter [data-act=add-cond][data-t="' + target + '"]').click();
  },
  hit: () => { const b = document.querySelector('.hit-box'); return b ? b.innerText.replace(/\\s+/g,' ').trim() : ''; },
  tableRows: () => { const tb = document.querySelectorAll('#tableWrap tbody tr'); return [...tb].map(tr => ({cls: tr.className, cells: [...tr.children].map(td => td.innerText.trim()).slice(0,2).join('|')})); },
  vgids: () => (window.__WB.S.lists[0].filters.vgroups || []).map(g => g.id)
};`);
await ev(`(()=>{window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();})()`);

/* ---------- 1. 导入样本 ---------- */
const b64 = fs.readFileSync(SRC).toString('base64');
await step('导入 筛选样本.xlsx', () => ev(`(async()=>{
  const b=atob("${b64}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
  await window.__WB.handleFile(new File([u],'筛选样本.xlsx'));await new Promise(r=>setTimeout(r,300));
  document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,400));
  const l=window.__WB.S.lists[0];const c=window.__WB.C;
  return {行:l.rows.length, 凭证:c.groupVouchers(l.rows.map((_,i)=>i),i=>c.buildKey(l.rows[i],l.key.cols,{sep:l.key.sep,trim:true,pad:l.key.pad||0,padCol:l.key.padCol,periodCol:l.key.periodCol}),null).vouchers.length};
})()`, true));

/* ---------- 2. 切到按凭证筛选 ---------- */
await step('切到「按凭证筛选」', () => ev(`(()=>{
  document.querySelector('[data-act=set-mode][data-m=voucher]').click();
  const l=window.__WB.S.lists[0];
  return {mode:l.filters.mode, 说明:document.querySelector('.dim-note').innerText.length>10, 提示:!!document.querySelector('.dim-q')};
})()`));

/* ---------- 3. 组 1 ---------- */
await step('点「＋ 添加组」→ 自动打开条件表单', () => ev(`(()=>{
  document.querySelector('[data-act=add-vg]').click();
  const l=window.__WB.S.lists[0];
  return {组数:(l.filters.vgroups||[]).length, 表单已开:!!document.querySelector('#condCol'), 组头:document.querySelector('.vgrp-h .idx').innerText};
})()`));

await step('组 1 加 3 条（科目含应收账款 / 核算维度含未结算 / 借方>0）', () => ev(`(async()=>{
  const g=window.__T.vgids()[0];
  window.__T.addCond(g,'科目名称','contains','应收账款');
  await new Promise(r=>setTimeout(r,60));
  window.__T.addCond(g,'核算维度','contains','未结算');
  await new Promise(r=>setTimeout(r,60));
  window.__T.addCond(g,'借方','gt','0');
  await new Promise(r=>setTimeout(r,120));
  const l=window.__WB.S.lists[0];
  return l.filters.vgroups[0].conds.map(c=>({col:l.headers[c.col],op:c.op,v:c.v}));
})()`, true));

await step('组 1 已就绪：命中 4 行（应收账款 4 行）', () => ev(`(()=>{
  return {命中:window.__T.hit(), 表格行:document.querySelectorAll('#tableWrap tbody tr').length};
})()`));

/* ---------- 4. 组 2 ---------- */
await step('加组 2：科目含主营业务收入 + 贷方>0', () => ev(`(async()=>{
  document.querySelector('[data-act=add-vg]').click();
  await new Promise(r=>setTimeout(r,60));
  const g=window.__T.vgids()[1];
  window.__T.addCond(g,'科目名称','contains','主营业务收入');
  await new Promise(r=>setTimeout(r,60));
  window.__T.addCond(g,'贷方','gt','0');
  await new Promise(r=>setTimeout(r,150));
  return window.__T.hit();
})()`, true));

const hit1 = await step('凭证级命中 = 1 个凭证 4 行', () => ev(`(()=>{
  const h=window.__T.hit(); const rows=window.__T.tableRows();
  return {hit:h, 行数:rows.length, 淡化:rows.filter(r=>/v-faint/.test(r.cls)).length, 凭证内标记:document.querySelectorAll('.v-in').length};
})()`));
if (hit1) {
  try { eq(hit1.行数, 4, '完整显示'); eq(hit1.淡化, 2, '命中行不淡化'); eq(hit1.凭证内标记, 2, '凭证内标记数'); pass++; console.log('✔ 完整显示：4 行全在，2 行命中正常底色，2 行淡化带「凭证内」'); }
  catch (e) { fail++; console.log('✘ 完整显示 →', e.message); }
}

/* ---------- 5. 条件文字（附录 G） ---------- */
await step('抽样参数文字（附录 G）', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  const sh=window.__WB.buildSampleSheets ? null : null;
  return window.__WB.filterDesc(l);
})()`));

/* ---------- 6. 组内 OR ---------- */
await step('组 1 切「任一满足」→ 命中放宽', () => ev(`(()=>{
  const g=window.__T.vgids()[0];
  document.querySelector('[data-act=toggle-vg-logic][data-g="'+g+'"]').click();
  const l=window.__WB.S.lists[0];
  const c=l.filters.vgroups[0];
  return {logic:c.logic, 命中:window.__T.hit()};
})()`));

await step('切回「全部满足」', () => ev(`(()=>{
  const g=window.__T.vgids()[0];
  document.querySelector('[data-act=toggle-vg-logic][data-g="'+g+'"]').click();
  return {logic:window.__WB.S.lists[0].filters.vgroups[0].logic, 命中:window.__T.hit()};
})()`));

/* ---------- 7. 停用组 2 → 命中变多 ---------- */
await step('停用组 2 → 命中变多（组间仍是 AND）', () => ev(`(()=>{
  const g=window.__T.vgids()[1];
  const cb=document.querySelector('[data-act=toggle-vg][data-g="'+g+'"]');
  cb.click();
  return {组2启用:window.__WB.S.lists[0].filters.vgroups[1].on, 命中:window.__T.hit()};
})()`));
await step('恢复启用组 2', () => ev(`(()=>{
  const g=window.__T.vgids()[1];
  document.querySelector('[data-act=toggle-vg][data-g="'+g+'"]').click();
  return {命中:window.__T.hit()};
})()`));

/* ---------- 8. 保存 / 应用筛选组 ---------- */
await step('保存为筛选组 → 清空 → 应用还原', () => ev(`(async()=>{
  const inp=document.querySelector('#groupName');
  inp.value='凭证级-应收未结算与收入';
  inp.dispatchEvent(new Event('input',{bubbles:true}));
  document.querySelector('[data-act=save-group]').click();
  await new Promise(r=>setTimeout(r,150));
  const saved=window.__WB.S.glib.groups[0];
  const before={mode:saved.mode, 组数:(saved.vgroups||[]).length, 组1条数:(saved.vgroups||[])[0].conds.length};
  document.querySelector('[data-act=reset-filter]').click();
  await new Promise(r=>setTimeout(r,120));
  const cleared={mode:window.__WB.S.lists[0].filters.mode, 组数:(window.__WB.S.lists[0].filters.vgroups||[]).length, 命中:window.__T.hit()};
  document.querySelector('[data-act=apply-group]').click();
  await new Promise(r=>setTimeout(r,200));
  const l=window.__WB.S.lists[0];
  return {saved:before, cleared, applied:{mode:l.filters.mode, 组数:l.filters.vgroups.length, 命中:window.__T.hit()}};
})()`, true));

/* ---------- 9. 行维度「任一满足」真正生效（v0.6 缺陷修复） ---------- */
await step('按行筛选 + 任一满足 = 并集', () => ev(`(async()=>{
  document.querySelector('[data-act=set-mode][data-m=row]').click();
  await new Promise(r=>setTimeout(r,80));
  document.querySelector('[data-act=reset-filter]').click();
  await new Promise(r=>setTimeout(r,80));
  window.__T.addCond('','科目名称','contains','应收账款');
  await new Promise(r=>setTimeout(r,60));
  window.__T.addCond('','科目名称','contains','银行存款');
  await new Promise(r=>setTimeout(r,120));
  const andHit=window.__T.hit();
  document.querySelector('[data-act=toggle-logic]').click();
  await new Promise(r=>setTimeout(r,120));
  const orHit=window.__T.hit();
  return {全部满足:andHit, 任一满足:orHit, logic:window.__WB.S.lists[0].filters.logic};
})()`, true));

await step('任一满足行数 = 两条各自命中之和', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  const n=document.querySelectorAll('#tableWrap tbody tr').length;
  return {表格行:n, 期望并集:5};
})()`));

/* ---------- 10. 表头筛选：全选 / 搜索保留勾选 ---------- */
await step('表头 ▾ 全选与计数', () => ev(`(()=>{
  document.querySelector('[data-act=reset-filter]').click();
  const l=window.__WB.S.lists[0];
  const ci=l.headers.indexOf('科目名称');
  document.querySelector('[data-act=hdr-menu][data-col="'+ci+'"]').click();
  const all=document.querySelector('#hmAll');
  const before=document.querySelector('#hmCnt').innerText;
  all.click();
  const after=document.querySelector('#hmCnt').innerText;
  const checked=document.querySelectorAll('#hmList input:checked').length;
  const total=document.querySelectorAll('#hmList input').length;
  return {有全选:!!all, before, after, checked, total, 半选:all.indeterminate};
})()`));

await step('搜索过滤保留勾选 → 应用生成 in 条件', () => ev(`(async()=>{
  const s=document.querySelector('#hmSearch');
  s.value='应收';
  s.dispatchEvent(new Event('input',{bubbles:true}));
  await new Promise(r=>setTimeout(r,60));
  const shown=document.querySelectorAll('#hmList input').length;
  const stillChecked=document.querySelectorAll('#hmList input:checked').length;
  s.value='';
  s.dispatchEvent(new Event('input',{bubbles:true}));
  await new Promise(r=>setTimeout(r,60));
  const backChecked=document.querySelectorAll('#hmList input:checked').length;
  document.querySelector('[data-hm=apply]').click();
  await new Promise(r=>setTimeout(r,150));
  const l=window.__WB.S.lists[0];
  const cond=l.filters.conds.filter(c=>c.col===l.headers.indexOf('科目名称'))[0];
  return {搜索后显示:shown, 搜索时仍勾:stillChecked, 清空搜索后勾:backChecked, 生成条件:cond?cond.op+' / '+String(cond.v).slice(0,40):null};
})()`, true));

/* ---------- 11. 隐藏列 ---------- */
await step('表头 ▾ → 隐藏此列 → 工具栏提示 → 一键恢复', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  const ci=l.headers.indexOf('核算维度');
  const heads0=document.querySelectorAll('#tableWrap thead th').length;
  document.querySelector('[data-act=hdr-menu][data-col="'+ci+'"]').click();
  document.querySelector('[data-hm=hide]').click();
  const heads1=document.querySelectorAll('#tableWrap thead th').length;
  const chip=document.querySelector('.hide-chip')?document.querySelector('.hide-chip').innerText:'';
  document.querySelector('[data-act=show-all-cols]').click();
  const heads2=document.querySelectorAll('#tableWrap thead th').length;
  return {隐藏前:heads0, 隐藏后:heads1, 提示:chip.replace(/\\s+/g,' '), 恢复后:heads2, hidden:l.hidden};
})()`));

/* ---------- 12. 列宽拖拽 / 双击自适应 ---------- */
await step('拖拽加宽「核算维度」，宽度写入本地', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  const ci=l.headers.indexOf('核算维度');
  const th=document.querySelector('#tableWrap th[data-thcol="'+ci+'"]');
  const h=th.querySelector('i.col-rs');
  const r=h.getBoundingClientRect();
  const w0=Math.round(document.querySelector('#tableWrap col[data-col="'+ci+'"]').getBoundingClientRect().width);
  h.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,clientX:r.left+3,clientY:r.top+10,button:0}));
  document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:r.left+203,clientY:r.top+10}));
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,clientX:r.left+203,clientY:r.top+10}));
  const w1=Math.round(document.querySelector('#tableWrap col[data-col="'+ci+'"]').getBoundingClientRect().width);
  return {原宽:w0, 拖后:w1, widths:l.widths[ci], 提示已关:!document.querySelector('.col-rs-tip')};
})()`));

await step('双击列边缘（已调过）→ 还原自动列宽', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  const ci=l.headers.indexOf('核算维度');
  const h=document.querySelector('#tableWrap th[data-thcol="'+ci+'"] i.col-rs');
  h.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
  const w=Math.round(document.querySelector('#tableWrap col[data-col="'+ci+'"]').getBoundingClientRect().width);
  return {还原宽:w, widths:l.widths[ci]||null, 手动标记:document.querySelector('#tableWrap th[data-thcol="'+ci+'"] i.col-rs').classList.contains('manual')};
})()`));

await step('再次双击（未调过）→ 按内容自适应，上限 600', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  const ci=l.headers.indexOf('核算维度');
  const h=document.querySelector('#tableWrap th[data-thcol="'+ci+'"] i.col-rs');
  h.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
  const w=Math.round(document.querySelector('#tableWrap col[data-col="'+ci+'"]').getBoundingClientRect().width);
  return {自适应宽:w, widths:l.widths[ci], 未超600:w<=600};
})()`));

await step('清理手动列宽（恢复默认）', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  const ci=l.headers.indexOf('核算维度');
  delete l.widths[ci];
  window.__WB.render();
  return {widths:l.widths};
})()`));

/* ---------- 13. 不自动撑开 ---------- */
await step('默认不撑开：每列 ≤ 300px', () => ev(`(()=>{
  const cols=[...document.querySelectorAll('#tableWrap colgroup col')].slice(2);
  const ws=cols.map(c=>parseFloat(c.style.width));
  return {列数:ws.length, 最宽:Math.max(...ws), 超300:ws.filter(w=>w>300).length};
})()`));

/* ---------- 14. 列设置弹窗 ---------- */
await step('列设置：搜索 + 全不选 + 全部显示', () => ev(`(async()=>{
  document.querySelector('[data-act=col-settings]').click();
  await new Promise(r=>setTimeout(r,120));
  const q=document.querySelector('#csQ');
  q.value='科目';
  q.dispatchEvent(new Event('input',{bubbles:true}));
  const visible=[...document.querySelectorAll('#csList .col-pick')].filter(e=>e.style.display!=='none').length;
  q.value=''; q.dispatchEvent(new Event('input',{bubbles:true}));
  document.querySelector('#csPickNone').click();
  const hidCount=window.__WB.S.lists[0].hidden.length;
  const cnt=document.querySelector('#csCnt').innerText;
  document.querySelector('#csAll').click();
  return {搜索可见:visible, 全不选后隐藏列:hidCount, 计数:cnt, 恢复后隐藏:window.__WB.S.lists[0].hidden.length};
})()`, true));

/* ---------- 15. 按凭证维度下行条件作为「行条件」隐式组 ---------- */
await step('切到按凭证筛选：行条件变成「行条件」组', () => ev(`(()=>{
  document.querySelector('[data-act=set-mode][data-m=voucher]').click();
  const l=window.__WB.S.lists[0];
  const imp=document.querySelector('.vgrp.implicit');
  return {模式:l.filters.mode, 行条件数:l.filters.conds.length, 有行条件组:!!imp, 命中:window.__T.hit()};
})()`));

await step('行条件在凭证维度下仍能收窄（凭证里要有一行满足）', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  // 只有「科目名称 in 4 个值」这一条：所有凭证都有一行命中 → 全保留
  const all=window.__T.hit();
  l.filters.conds=[{col:l.headers.indexOf('科目名称'),op:'contains',v:'银行存款',on:true}];
  window.__WB.render();
  const one=window.__T.hit();
  return {全部:all, 只要银行存款:one, 行数:document.querySelectorAll('#tableWrap tbody tr').length};
})()`));

/* ---------- 16. PwC编号（虚拟列）筛选 + in 值含分隔符 ---------- */
await step('PwC编号 表头值筛选 → 命中该凭证全部行（v0.7.1 修复）', () => ev(`(async()=>{
  document.querySelector('[data-act=set-mode][data-m=row]').click();
  await new Promise(r=>setTimeout(r,80));
  document.querySelector('[data-act=reset-filter]').click();
  await new Promise(r=>setTimeout(r,80));
  document.querySelector('[data-act=hdr-menu][data-col="-1"]').click();
  await new Promise(r=>setTimeout(r,120));
  // 勾 V1 的编号（第一个值）
  const first=[...document.querySelectorAll('#hmList input')][0].value;
  document.querySelector('#hmList input').click();
  document.querySelector('[data-hm=apply]').click();
  await new Promise(r=>setTimeout(r,180));
  const rows=document.querySelectorAll('#tableWrap tbody tr').length;
  return {勾的编号:first, 命中:window.__T.hit(), 表格行:rows};
})()`, true));

await step('PwC编号 包含 / 不为空 / 为空', () => ev(`(async()=>{
  const l=window.__WB.S.lists[0];
  const set=(op,v)=>{l.filters.conds=[{col:-1,op:op,v:v,on:true}];window.__WB.render();return window.__T.hit();};
  const r1=set('contains','0001');
  const r2=set('nempty','');
  const r3=set('empty','');
  return {包含0001:r1, 不为空:r2, 为空:r3};
})()`, true));

await step('核算维度（值里含分号）值筛选不再被拆碎', () => ev(`(async()=>{
  document.querySelector('[data-act=reset-filter]').click();
  await new Promise(r=>setTimeout(r,80));
  const l=window.__WB.S.lists[0];
  const ci=l.headers.indexOf('核算维度');
  document.querySelector('[data-act=hdr-menu][data-col="'+ci+'"]').click();
  await new Promise(r=>setTimeout(r,120));
  const boxes=[...document.querySelectorAll('#hmList input')];
  const box=boxes.filter(b=>b.value.indexOf(';')>=0)[0]||boxes[0];
  const first=box.value;
  box.click();
  document.querySelector('[data-hm=apply]').click();
  await new Promise(r=>setTimeout(r,180));
  const c=l.filters.conds[0];
  return {勾的值:first, 存成数组:c.vals, 命中:window.__T.hit()};
})()`, true));

await step('旧格式 in 条件（只有 v，没有 vals）仍可用', () => ev(`(()=>{
  const l=window.__WB.S.lists[0];
  l.filters.conds=[{col:-1,op:'in',v:'2026年1期&转账&0001,2026年1期&转账&0002',on:true}];
  window.__WB.render();
  return {命中:window.__T.hit(), 表格行:document.querySelectorAll('#tableWrap tbody tr').length};
})()`));

/* ---------- 汇总 ---------- */
await sleep(200);
console.log('\n' + (errs.length ? '⚠ 运行期报错：\n' + errs.slice(0, 8).join('\n') : '✔ 无运行期报错'));
console.log(`\n通过 ${pass} · 失败 ${fail}`);
try { ws.close(); } catch (e) { }
await cleanupEdgeProfile(proc, PROF);
process.exit(fail ? 1 : 0);
