/* 不开浏览器的冒烟测试：直接在 Node 里跑 core.js，验证 xlsx 读取链路。
 * 依赖 tests/fixtures/gen.mjs 生成的合成样本（CI 里先跑一次 gen）。
 *   node tests/smoke.mjs
 */
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const require = createRequire(import.meta.url);
const C = require('../src/core.js');
const FIX = path.join(import.meta.dirname, 'fixtures');

let fail = 0;
const ok = (name, cond, detail) => {
  console.log((cond ? '✔ ' : '✘ ') + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : ''));
  if (!cond) fail++;
};

// 样本缺失就现生成
const need = ['序时账-样例.xlsx', 'cover.xlsx', 'upper.xlsx', 'empty.xlsx'];
if (!need.every(f => fs.existsSync(path.join(FIX, f)))) {
  execFileSync(process.execPath, [path.join(FIX, 'gen.mjs')], { stdio: 'ignore' });
}

const open = async f => C.openXlsx(fs.readFileSync(path.join(FIX, f)));

// 1. 正常表
{
  const wb = await open('序时账-样例.xlsx');
  const r = await wb.readSheet('序时账');
  ok('序时账-样例：行数', r.rows.length >= 30, r.rows.length);
  ok('序时账-样例：表头', r.rows[0][3] === '期间' && r.rows[0][6] === '凭证号', r.rows[0].slice(3, 7));
  ok('序时账-样例：数值列是 number', typeof r.rows[1][15] === 'number', r.rows[1][15]);
}

// 2. 首张是空封面页 → 自动跳到「序时账」
{
  const wb = await open('cover.xlsx');
  const best = await wb.bestSheet();
  ok('cover：跳过空封面页', best.name === '序时账' && best.parsed.rows.length >= 2, best.name);
}

// 3. 部件名大小写不同
{
  const wb = await open('upper.xlsx');
  const r = await wb.readSheet('序时账');
  ok('upper：Sheet1.XML 也能读', r.rows.length >= 2, r.rows.length);
}

// 4. 只有表头
{
  const wb = await open('empty.xlsx');
  const best = await wb.bestSheet();
  ok('empty：只有表头，不报错但不认为有数据', best.parsed.rows.length <= 1, best.parsed.rows.length);
}

// 5. 编号构建 + 分组（纯逻辑）
{
  const wb = await open('序时账-样例.xlsx');
  const r = await wb.readSheet('序时账');
  const headers = r.rows[0];
  const data = r.rows.slice(1);
  const cols = ['期间', '凭证类型', '凭证号'].map(n => headers.indexOf(n));
  const keyOf = i => C.buildKey(data[i], cols, { sep: '&', trim: true });
  ok('编号：样例', keyOf(0) === '2026年1期&转账&0753', keyOf(0));
  const res = C.groupVouchers(data.map((_, i) => i), keyOf, null);
  ok('编号：4 个凭证', res.vouchers.length === 4, res.vouchers.length);
  ok('编号：行数守恒', res.stats.rowCount === data.length, res.stats.rowCount);
}

console.log(fail ? '\n✘ ' + fail + ' 项未通过' : '\n✔ 全部通过');
process.exit(fail ? 1 : 0);
