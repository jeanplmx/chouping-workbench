import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(import.meta.dirname, '..').replace(/\\/g, '/');   // file:/// 需要正斜杠
const FIX = path.join(import.meta.dirname, 'fixtures');
const OUTDIR = path.join(import.meta.dirname, '_out');
fs.mkdirSync(OUTDIR, { recursive: true });
const PAGE = 'file:///' + encodeURI(ROOT + '/dist/抽凭工作台.html');
const PORT = 9371;
const PROF = path.join(ROOT, '.tmp', 'prof') + Date.now();
fs.mkdirSync(path.dirname(PROF), { recursive: true });
const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1366,1400',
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
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
  return r.result.value;
}
await send('Runtime.enable'); await send('Page.enable');
for (let i = 0; i < 60; i++) { if (await ev('typeof window.__WB') === 'object') break; await sleep(200); }
const step = async (n, f) => { try { const v = await f(); console.log('✔', n, '→', JSON.stringify(v)); } catch (e) { console.log('✘', n, '→', e.message); } };

await ev(`(()=>{window.__WB.S.lists=[];window.__WB.S.activeId=null;window.__WB.render();})()`);
const SRC = process.argv[2] || path.join(FIX, '序时账-样例.xlsx');
const b64 = fs.readFileSync(SRC).toString('base64');
await step('导入+抽凭 20', () => ev(`(async()=>{const b=atob("${b64}");const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
 await window.__WB.handleFile(new File([u],'${SRC.split(/[\\/]/).pop()}'));await new Promise(r=>setTimeout(r,300));
 document.querySelector('#wzOk').click();await new Promise(r=>setTimeout(r,400));
 document.querySelector('.tabs button[data-tab=sample]').click();await new Promise(r=>setTimeout(r,200));
 const n=document.querySelector('#smN');n.value='20';n.dispatchEvent(new Event('input',{bubbles:true}));
 document.querySelector('#smCover').click();await new Promise(r=>setTimeout(r,250));
 document.querySelector('[data-act=run-sample]').click();await new Promise(r=>setTimeout(r,300));
 return {pool:window.__WB.S.lists[0].pool.length};})()`, true));

await step('卡片顺序(4 字段 / 5 其他设置)', () => ev(`(()=>{
 const cards=[...document.querySelectorAll('#stageSample .card')].map(c=>c.querySelector('.card-title')?c.querySelector('.card-title').innerText.replace(/\\s+/g,' ').trim():'');
 return cards;})()`));

await step('字段卡片渲染', () => ev(`(()=>{const c=[...document.querySelectorAll('#stageSample .card')].find(x=>x.innerText.includes('抽样明细字段'));
 return {exists:!!c, chips:[...c.querySelectorAll('.fld')].map(e=>e.innerText.replace(/[‹›×\\n]/g,'').trim()), previewRows:c.querySelectorAll('.fld-preview tbody tr').length, head:[...c.querySelectorAll('.fld-preview th')].map(e=>e.innerText)};})()`));

await step('本次结果表头 = 所选字段', () => ev(`(()=>{const c=[...document.querySelectorAll('#stageSample .card')].find(x=>x.innerText.includes('本次抽凭结果'));
 if(!c) return 'no card';
 const th=[...c.querySelectorAll('table.res-table th')].map(e=>e.innerText.trim());
 const tr=[...c.querySelectorAll('table.res-table tbody tr')][0];
 return {th, firstRow: tr?[...tr.children].map(td=>td.innerText.trim()):null, rows:c.querySelectorAll('table.res-table tbody tr').length};})()`));

await step('sheet 结构', () => ev(`(()=>{const l=window.__WB.S.lists[0];const sh=window.__WB.buildSampleSheets(l);
 return sh.map(s=>({name:s.name, rows:s.rows.length-1, cols:s.rows[0].length}));})()`));

await step('抽样明细内容', () => ev(`(()=>{const l=window.__WB.S.lists[0];const sh=window.__WB.buildSampleSheets(l);
 const d=sh[1]; const all=window.__WB.S.lists[0].pool.length;
 return {每凭证一行:d.rows.length-1, 抽样集凭证数:all, head:d.rows[0].slice(0,8), first:d.rows[1].slice(0,8)};})()`));

await step('底稿粘贴', () => ev(`(()=>{const l=window.__WB.S.lists[0];const sh=window.__WB.buildSampleSheets(l);
 const d=sh[2]; return {head:d.rows[0], first:d.rows[1]};})()`));

await step('调序：第一个字段后移', () => ev(`(async()=>{
 const btn=document.querySelector('[data-act=fld-down]'); btn.click(); await new Promise(r=>setTimeout(r,200));
 const sh=window.__WB.buildSampleSheets(window.__WB.S.lists[0]);
 return sh[2].rows[0];})()`, true));

await step('调序后结果表头同步', () => ev(`(()=>{const c=[...document.querySelectorAll('#stageSample .card')].find(x=>x.innerText.includes('本次抽凭结果'));
 return [...c.querySelectorAll('table.res-table th')].map(e=>e.innerText.trim());})()`));

await step('删除一个字段', () => ev(`(async()=>{
 document.querySelector('[data-act=fld-del]').click(); await new Promise(r=>setTimeout(r,200));
 const sh=window.__WB.buildSampleSheets(window.__WB.S.lists[0]);
 const c=[...document.querySelectorAll('#stageSample .card')].find(x=>x.innerText.includes('本次抽凭结果'));
 return {sheet:sh[2].rows[0], ui:[...c.querySelectorAll('table.res-table th')].map(e=>e.innerText.trim())};})()`, true));

await step('加字段：贷方/审核人', () => ev(`(async()=>{
 const add=async(name)=>{const sel=document.querySelector('#fldSel');const opt=[...sel.options].find(o=>o.text===name);
  if(!opt) return 'missing '+name; sel.value=opt.value; document.querySelector('[data-act=fld-add]').click(); await new Promise(r=>setTimeout(r,180));};
 await add('贷方'); await add('审核人');
 const sh=window.__WB.buildSampleSheets(window.__WB.S.lists[0]);
 return {head:sh[2].rows[0], first:sh[2].rows[1]};})()`, true));

await step('常用组合复位', () => ev(`(async()=>{
 document.querySelector('[data-act=fld-default]').click(); await new Promise(r=>setTimeout(r,200));
 return window.__WB.buildSampleSheets(window.__WB.S.lists[0])[2].rows[0];})()`, true));

await step('导出不抛错', () => ev(`(()=>{try{window.__WB.exportSamples();return 'ok'}catch(e){return 'ERR '+e.message}})()`));
console.log('错误:', errs.length ? errs.join('\n') : '无');
ws.close(); proc.kill();
await sleep(300);
try { fs.rmSync(PROF, { recursive: true, force: true }); console.log('临时配置已清理'); } catch (e) { console.log('临时配置清理失败', e.message); }
process.exit(0);
