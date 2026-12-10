/* 使用说明书生成器：Markdown → 单文件 HTML（图片内嵌为 base64，可直接发同事 / 打印成 PDF）
 *
 * 用法：node src/build-manual.mjs [输入.md] [输出.html]
 * 默认：docs/使用说明书-v1.3.md → docs/使用说明书-v1.3.html
 * 零依赖：自己实现 Markdown 子集（标题/段落/列表/表格/引用/代码/图片/行内格式）
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'docs', '使用说明书-v1.3.md');
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : path.join(ROOT, 'docs', '使用说明书-v1.3.html');
const BASE = path.dirname(SRC);

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function dataUri(p) {
  const abs = path.resolve(BASE, p);
  if (!fs.existsSync(abs)) return null;
  const ext = path.extname(abs).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : (ext === '.gif' ? 'image/gif' : 'application/octet-stream'));
  return 'data:' + mime + ';base64,' + fs.readFileSync(abs).toString('base64');
}

/** 行内格式：行内代码 → 加粗 → 链接 */
function inline(s) {
  let out = esc(s);
  const codes = [];
  out = out.replace(/`([^`]+)`/g, function (_, c) { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  out = out.replace(/\u0000(\d+)\u0000/g, function (_, i) { return '<code>' + codes[Number(i)] + '</code>'; });
  return out;
}
/** 列表：按缩进建树，再渲染（子项缩进 3 空格算子列表） */
function buildTree(items) {
  const root = { children: [] };
  const stack = [{ ind: -1, node: root }];
  items.forEach(function (it) {
    while (stack.length > 1 && it.ind <= stack[stack.length - 1].ind) stack.pop();
    const node = { text: it.text, ordered: it.ordered, children: [] };
    stack[stack.length - 1].node.children.push(node);
    stack.push({ ind: it.ind, node: node });
  });
  return root.children;
}

function renderList(nodes) {
  let h = '', i = 0;
  while (i < nodes.length) {
    const ordered = nodes[i].ordered;
    const tag = ordered ? 'ol' : 'ul';
    let j = i;
    while (j < nodes.length && nodes[j].ordered === ordered) j++;
    h += '<' + tag + '>';
    for (let k = i; k < j; k++) {
      h += '<li>' + inline(nodes[k].text);
      if (nodes[k].children.length) h += renderList(nodes[k].children);
      h += '</li>';
    }
    h += '</' + tag + '>';
    i = j;
  }
  return h;
}

const RE_HEAD = /^(#{1,4})\s+(.*)$/;
const RE_HR = /^---+\s*$/;
const RE_IMG = /^!\[([^\]]*)\]\(([^)]+)\)$/;
const RE_QUOTE = /^>\s?(.*)$/;
const RE_LIST = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const RE_TABLE = /^\|/;
const RE_FENCE = /^```/;

function md2html(md) {
  const lines = md.split(/\r?\n/);
  const out = [];
  const toc = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const t = raw.trim();
    if (!t) { i++; continue; }

    if (RE_HR.test(t)) { out.push('<hr>'); i++; continue; }

    const mh = t.match(RE_HEAD);
    if (mh) {
      const lv = mh[1].length;
      const tx = mh[2];
      let id = '';
      if (lv === 2) { id = 'sec-' + toc.length; toc.push({ id: id, text: tx }); }
      out.push('<h' + lv + (id ? ' id="' + id + '"' : '') + '>' + inline(tx) + '</h' + lv + '>');
      i++; continue;
    }

    const mi = t.match(RE_IMG);
    if (mi) {
      const uri = dataUri(mi[2]) || mi[2];
      out.push('<figure><img src="' + uri + '" alt="' + esc(mi[1]) + '"><figcaption>' + inline(mi[1]) + '</figcaption></figure>');
      i++; continue;
    }

    if (RE_FENCE.test(t)) {
      const buf = []; i++;
      while (i < lines.length && !RE_FENCE.test(lines[i].trim())) { buf.push(lines[i]); i++; }
      i++;
      out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
      continue;
    }

    const mq = t.match(RE_QUOTE);
    if (mq) {
      const buf = [];
      while (i < lines.length) {
        const q = lines[i].trim().match(RE_QUOTE);
        if (!q) break;
        buf.push(q[1]); i++;
      }
      out.push('<blockquote>' + inline(buf.join(' ')) + '</blockquote>');
      continue;
    }

    if (RE_TABLE.test(t)) {
      const rows = [];
      while (i < lines.length && RE_TABLE.test(lines[i].trim())) { rows.push(lines[i].trim()); i++; }
      const cells = r => r.replace(/^\|/, '').replace(/\|$/, '').split('|').map(s => s.trim());
      const head = cells(rows[0]);
      const body = rows.slice(1).filter(r => !/^[\s|:-]+$/.test(r)).map(cells);
      let h = '<table><thead><tr>' + head.map(c => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>';
      body.forEach(r => { h += '<tr>' + r.map(c => '<td>' + inline(c) + '</td>').join('') + '</tr>'; });
      out.push(h + '</tbody></table>');
      continue;
    }

    const ml = raw.match(RE_LIST);
    if (ml) {
      const items = [];
      while (i < lines.length) {
        const m2 = lines[i].match(RE_LIST);
        if (!m2) break;
        items.push({ ind: m2[1].length, ordered: /\d/.test(m2[2]), text: m2[3] });
        i++;
      }
      out.push(renderList(buildTree(items)));
      continue;
    }

    const buf = [];
    while (i < lines.length) {
      const x = lines[i].trim();
      if (!x) break;
      if (RE_HEAD.test(x) || RE_HR.test(x) || RE_TABLE.test(x) || RE_LIST.test(x) || RE_QUOTE.test(x) || RE_FENCE.test(x) || RE_IMG.test(x)) break;
      buf.push(x); i++;
    }
    if (buf.length) out.push('<p>' + inline(buf.join(' ')) + '</p>');
  }
  return { html: out.join('\n'), toc: toc };
}
const CSS = [
':root{--ink:#1f2733;--ink2:#4a5563;--ink3:#7d8794;--line:#e4e7ec;--accent:#c2410c;--accent2:#0f766e;--bg:#f6f7f9}',
'*{box-sizing:border-box}',
'body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.85 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei","PingFang SC","Hiragino Sans GB",sans-serif}',
'.wrap{max-width:1000px;margin:0 auto;padding:24px 20px 72px}',
'.doc{background:#fff;border:1px solid var(--line);border-radius:14px;padding:36px 44px;box-shadow:0 2px 18px rgba(16,24,40,.05)}',
'h1{font-size:26px;margin:0 0 6px;letter-spacing:.5px}',
'h2{font-size:20px;margin:32px 0 10px;padding-top:16px;border-top:2px solid var(--ink)}',
'h3{font-size:16px;margin:22px 0 8px}',
'p{margin:9px 0}',
'ul,ol{margin:8px 0;padding-left:24px}',
'li{margin:4px 0}',
'code{background:#f1f3f6;border:1px solid var(--line);border-radius:4px;padding:1px 5px;font-size:13px;font-family:Consolas,Menlo,monospace}',
'pre{background:#1f2733;color:#e7ecf2;padding:12px 14px;border-radius:8px;overflow:auto}',
'table{border-collapse:collapse;width:100%;margin:12px 0;font-size:14px}',
'th,td{border:1px solid var(--line);padding:7px 10px;text-align:left;vertical-align:top}',
'th{background:#f6f8fa;font-weight:600}',
'blockquote{margin:12px 0;padding:10px 14px;background:#fbf7f0;border-left:4px solid var(--accent);border-radius:0 8px 8px 0;color:var(--ink2)}',
'figure{margin:18px 0}',
'figure img{width:100%;border:1px solid var(--line);border-radius:10px;display:block}',
'figcaption{font-size:12.5px;color:var(--ink3);text-align:center;margin-top:6px}',
'hr{border:0;border-top:1px solid var(--line);margin:26px 0}',
'.toc{background:#fbfcfd;border:1px solid var(--line);border-radius:10px;padding:12px 18px;margin:16px 0 4px}',
'.toc b{font-size:13px;color:var(--ink2)}',
'.toc ul{margin:6px 0 0;padding-left:0;list-style:none;font-size:14px}',
'.toc a{color:var(--accent2);text-decoration:none}',
'.toc a:hover{text-decoration:underline}',
'.meta{color:var(--ink3);font-size:13px}',
'.bar{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px;flex-wrap:wrap}',
'.btn{border:1px solid var(--line);background:#fff;border-radius:8px;padding:6px 12px;font-size:13px;color:var(--ink2);cursor:pointer}',
'.btn:hover{border-color:var(--accent2);color:var(--accent2)}',
'@media print{body{background:#fff}.wrap{padding:0;max-width:none}.doc{box-shadow:none;border:0;padding:0;border-radius:0}.noprint{display:none}h2{page-break-after:avoid}figure,table,blockquote{page-break-inside:avoid}}'
].join('');

const md = fs.readFileSync(SRC, 'utf8');
const r = md2html(md);
const title = (md.match(/^#\s+(.*)$/m) || [, '使用说明书'])[1];
const ver = (md.match(/适用版本：\*\*([^*]+)\*\*/) || [, ''])[1];
const tocHtml = r.toc.length
  ? '<div class="toc"><b>目录</b><ul>' + r.toc.map(t => '<li><a href="#' + t.id + '">' + inline(t.text) + '</a></li>').join('') + '</ul></div>'
  : '';
const html = [
'<!DOCTYPE html>',
'<html lang="zh-CN">',
'<head>',
'<meta charset="UTF-8">',
'<meta name="viewport" content="width=device-width, initial-scale=1">',
'<title>' + esc(title) + '</title>',
'<style>' + CSS + '</style>',
'</head>',
'<body>',
'<div class="wrap">',
'<div class="bar noprint">',
'<div class="meta">' + esc(title) + (ver ? ' · ' + esc(ver) : '') + ' · 单文件离线版（图片已内嵌，可直接发同事）</div>',
'<button class="btn noprint" onclick="window.print()">打印 / 另存为 PDF</button>',
'</div>',
'<div class="doc">',
r.html.replace('</h1>', '</h1>\n' + tocHtml),
'</div>',
'</div>',
'</body>',
'</html>',
''
].join('\n');

fs.writeFileSync(OUT, html, 'utf8');
console.log('✔ manual -> ' + path.relative(ROOT, OUT) + '  ' + (Buffer.byteLength(html, 'utf8') / 1024).toFixed(0) + ' KB');
