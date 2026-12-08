/* t16 · 端到端脚本卫生回归：跑完不留浏览器临时配置目录 + 没有「退出后还留着代码」的死代码
 *
 * 用法：node tests/t16.mjs
 * 依赖：dist/抽凭工作台.html 已构建（本用例会跑 t14 / t15，所以需要 Edge）
 *
 * 复现的缺陷：v1.0.1 之前，t13 / t14 / t15 跑完各留下一个约 25MB 的 Edge 配置目录
 * （它们只 kill 进程、不删目录；其余脚本是 kill + sleep + rmSync，删不掉时被 catch 吃掉），
 * 累积后占掉开发机 1.79GB。
 */
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { cleanupEdgeProfile } from './lib/edgeprof.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const TMP = path.join(ROOT, '.tmp');
const EDGE_SCRIPTS = ['t5.mjs', 't6.mjs', 't7.mjs', 't8.mjs', 't9.mjs', 't10.mjs', 't11.mjs',
  't12.mjs', 't13.mjs', 't14.mjs', 't15.mjs', 'shot.mjs', 'shot-mock.mjs', 'shot-v07.mjs', 'shot-v08.mjs'];

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('✔ ' + name); }
  else { fail++; console.log('✘ ' + name + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); }
}
function tmpDirs() {
  try { return fs.readdirSync(TMP, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); }
  catch (e) { return []; }
}
function runScript(file) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(import.meta.dirname, file)], { stdio: 'ignore' });
    p.on('exit', (code) => resolve(code));
  });
}

/* 1. helper 能删掉嵌套目录 */
const probe = path.join(TMP, 't16-probe', 'a', 'b');
fs.mkdirSync(probe, { recursive: true });
fs.writeFileSync(path.join(probe, 'x.txt'), 'x');
const removed = await cleanupEdgeProfile(null, path.join(TMP, 't16-probe'));
ok('helper 能删掉嵌套目录', removed === true && !fs.existsSync(path.join(TMP, 't16-probe')));

/* 2. helper 对不存在的目录安全返回 */
const missing = await cleanupEdgeProfile(null, path.join(TMP, 't16-not-exist'));
ok('helper 对不存在的目录不报错', missing === true);

/* 3. 静态：每个起浏览器的脚本都调用了 helper */
const noHelper = EDGE_SCRIPTS.filter((f) => {
  const t = fs.readFileSync(path.join(import.meta.dirname, f), 'utf8');
  return t.indexOf('--user-data-dir') >= 0 && t.indexOf('cleanupEdgeProfile(proc, PROF)') < 0;
});
ok('所有起浏览器的脚本都调用了 cleanupEdgeProfile', noHelper.length === 0, noHelper);

/* 4. 静态：t13 / t14 / t15 都调用了 helper */
const trio = ['t13.mjs', 't14.mjs', 't15.mjs'].filter((f) =>
  fs.readFileSync(path.join(import.meta.dirname, f), 'utf8').indexOf('cleanupEdgeProfile(proc, PROF)') < 0);
ok('t13 / t14 / t15 都调用了 cleanupEdgeProfile', trio.length === 0, trio);

/* 清场：把 .tmp 里的目录都删掉，后面断言「没有新增」 */
for (const d of tmpDirs()) {
  try { fs.rmSync(path.join(TMP, d), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  catch (e) { }
}

/* 5. t14 跑通，且跑完 .tmp 没有新增目录 */
const code14 = await runScript('t14.mjs');
const after14 = tmpDirs();
ok('t14 跑通且跑完 .tmp 无新增目录', code14 === 0 && after14.length === 0, { code: code14, dirs: after14 });

/* 6. t15 跑通，且跑完 .tmp 没有新增目录 */
const code15 = await runScript('t15.mjs');
const after15 = tmpDirs();
ok('t15 跑通且跑完 .tmp 无新增目录', code15 === 0 && after15.length === 0, { code: code15, dirs: after15 });

/* 7. 连跑两次不累积 */
const code15b = await runScript('t15.mjs');
const after15b = tmpDirs();
ok('连跑两次 t15 仍不累积目录', code15b === 0 && after15b.length === 0, { code: code15b, dirs: after15b });

/* 8. t16 自己跑完也不留垃圾 */
ok('t16 跑完 .tmp 仍然为空', tmpDirs().length === 0, tmpDirs());

/* 9. 静态：没有脚本在 process.exit 之后还留着代码（旧死代码）
 *    t9 曾在文件中段 process.exit(0)，后面那一整段重复副本从来没跑过（2026-12 修）
 *    判定：先把字符串与注释抹掉，再看 process.exit(...) 之后还剩不剩代码 */
const BLK_OPEN = '/' + '*';
const BLK_CLOSE = '*' + '/';
const DEAD = [];
for (const f of fs.readdirSync(import.meta.dirname)) {
  if (!/\.mjs$/.test(f)) continue;
  const lines = fs.readFileSync(path.join(import.meta.dirname, f), 'utf8').split(/\r?\n/);
  let inBlock = false;
  lines.forEach((ln, i) => {
    let w = ln.replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
    if (inBlock) {
      const e = w.indexOf(BLK_CLOSE);
      if (e < 0) return;
      w = w.slice(e + 2); inBlock = false;
    }
    const b = w.indexOf(BLK_OPEN);
    if (b >= 0) {
      const e2 = w.indexOf(BLK_CLOSE, b + 2);
      if (e2 < 0) { w = w.slice(0, b); inBlock = true; }
      else w = w.slice(0, b) + ' ' + w.slice(e2 + 2);
    }
    w = w.replace(/\/\/.*$/, '');
    const re = /process\.exit\(([^()]*)\)/g;
    let m;
    while ((m = re.exec(w))) {
      const rest = w.slice(m.index + m[0].length).replace(/[\s;})]+$/, '');
      if (rest) DEAD.push(f + ':' + (i + 1) + ' → ' + rest.slice(0, 40));
    }
  });
}
ok('没有脚本在 process.exit 之后还留着代码（死代码）', DEAD.length === 0, DEAD);

/* 10. 静态：按步骤计数的脚本，失败要让退出码非 0（以前 t9 恒为 0） */
const BAD_EXIT = ['t9.mjs'].filter((f) => {
  const t = fs.readFileSync(path.join(import.meta.dirname, f), 'utf8');
  return t.indexOf('process.exit(fail ? 1 : 0)') < 0;
});
ok('按步骤计数的脚本按 fail 决定退出码', BAD_EXIT.length === 0, BAD_EXIT);

console.log('\n通过 ' + pass + ' · 失败 ' + fail);
process.exit(fail ? 1 : 0);
