/* 把 src/ 下的四个源文件拼成单文件 dist/抽凭工作台.html
 * 用法：node src/build.mjs
 * 产物必须能双击直接打开（无 CDN、无外链、无网络请求）。
 */
import fs from 'fs';
import path from 'path';

const dir = import.meta.dirname;
const root = path.resolve(dir, '..');
// CRLF 归一：无论谁在什么系统上构建，产物字节都一致（CI 会校验 dist 与源码同步）
const read = f => fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n');
const out = path.join(root, 'dist', '抽凭工作台.html');

let html = read('index.template.html');

const parts = [
  ['/*__CSS__*/', 'style.css'],
  ['/*__CORE__*/', 'core.js'],
  ['/*__UI__*/', 'ui.js']
];
for (const [marker, file] of parts) {
  if (html.indexOf(marker) < 0) throw new Error('模板里缺少占位符 ' + marker);
  html = html.replace(marker, () => read(file));
}

// 对外链做一次体检：单文件版不允许任何 http(s) 资源引用（OOXML 命名空间除外）
const external = (html.match(/(?:src|href)\s*=\s*["']https?:\/\/[^"']+/g) || []);
if (external.length) {
  console.error('✘ 产物里仍有外链：\n' + external.join('\n'));
  process.exit(1);
}

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html, 'utf8');
const kb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
console.log('✔ built -> dist/抽凭工作台.html  ' + kb + ' KB');
