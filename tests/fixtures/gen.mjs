/* 生成测试用的合成 xlsx（不含任何客户数据，可安全提交到公开仓库）
 *
 * 用法：
 *   node tests/fixtures/gen.mjs             生成全部小样本
 *   node tests/fixtures/gen.mjs big 300000  另生成 big.xlsx（30 万次循环 → 60 万行，约 24MB）
 *
 * 产出（都在本目录）：
 *   序时账-样例.xlsx     ~34 行 20 列，4 个凭证，用于 t5 / t6 / shot
 *   合同台账样例.xlsx    ~17 行 18 列，每行一个合同，用于 t7 跨清单
 *   序时账-大.xlsx       1.4 万行 31 列，用于 t7 / t8 / t10 / t12
 *   cover.xlsx           第 1 张是空「说明」表，第 2 张才是序时账，用于 t11
 *   upper.xlsx           部件名写成 xl/worksheets/Sheet1.XML，用于 t11
 *   empty.xlsx           只有表头没有数据行，用于 t11
 *   big.xlsx             大表（需显式指定循环次数）
 */
import fs from 'fs';
import zlib from 'zlib';
import path from 'path';

const OUT = import.meta.dirname;
fs.mkdirSync(OUT, { recursive: true });

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function writeZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const comp = zlib.deflateRawSync(e.data, { level: 6 });
    const crc = crc32(e.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const centralBuf = Buffer.concat(centrals), localBuf = Buffer.concat(locals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12); eocd.writeUInt32LE(localBuf.length, 16);
  return Buffer.concat([localBuf, centralBuf, eocd]);
}

const CT = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>';
const RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
const wbXml = names => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
const wbRels = n => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${Array.from({ length: n }, (_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`;
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const colName = i => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

function rowXml(row, ri) {
  let out = `<row r="${ri + 1}">`;
  for (let ci = 0; ci < row.length; ci++) {
    const v = row[ci];
    if (v == null || v === '') continue;
    const ref = colName(ci) + (ri + 1);
    out += typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
  }
  return out + '</row>';
}

/* 流式生成：不把整张表拼成一个字符串（避开字符串长度上限） */
function bigSheet(n) {
  const chunks = [];
  let buf = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
  const HDR = ['期间', '凭证类型', '凭证号', '记账日期', '摘要', '科目编码', '科目名称', '借方', '贷方', '审核人'];
  buf += rowXml(HDR, 0);
  let ri = 1;
  for (let i = 0; i < n; i++) {
    const m = (i % 12) + 1, vno = String((i % 20000) + 1).padStart(5, '0');
    const day = String((i % 28) + 1).padStart(2, '0');
    const mm = String(m).padStart(2, '0');
    buf += rowXml([`2026年${m}期`, '银付', vno, `2026-${mm}-${day}`, `支付第${i}笔款项给供应商`, '6602.01', '管理费用', 1200 + (i % 500), '', '张三'], ri++);
    buf += rowXml([`2026年${m}期`, '银付', vno, `2026-${mm}-${day}`, `支付第${i}笔款项给供应商`, '1002.01', '银行存款', '', 1200 + (i % 500), '张三'], ri++);
    if (buf.length > 4 * 1024 * 1024) { chunks.push(Buffer.from(buf, 'utf8')); buf = ''; }
  }
  chunks.push(Buffer.from(buf + '</sheetData></worksheet>', 'utf8'));
  return Buffer.concat(chunks);
}

function packXlsx(file, sheets, partNames) {
  const entries = [
    { name: '[Content_Types].xml', data: Buffer.from(CT) },
    { name: '_rels/.rels', data: Buffer.from(RELS) },
    { name: 'xl/workbook.xml', data: Buffer.from(wbXml(sheets.map(s => s.name))) },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(wbRels(sheets.length)) }
  ];
  sheets.forEach((s, i) => entries.push({ name: (partNames && partNames[i]) || `xl/worksheets/sheet${i + 1}.xml`, data: s.data }));
  fs.writeFileSync(file, writeZip(entries));
  console.log(path.basename(file), (fs.statSync(file).size / 1048576).toFixed(2) + ' MB');
}

const sheetXml = rows => Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + rows.map((r, i) => rowXml(r, i)).join('') + '</sheetData></worksheet>', 'utf8');

/* ---------- 序时账-样例：20 列，4 个凭证 ---------- */
const ORGS = ['甲公司（集团）股份有限公司', '乙公司（香港）有限公司'];
const HDR20 = ['序号', '核算组织', '账簿类型', '期间', '凭证类型', '记账日期', '凭证号', '状态', '过账',
  '制单人', '审核人', '过账人', '摘要', '科目编码', '科目名称', '借方', '贷方', '核算维度', '来源系统', '附件数'];
function sampleJournal() {
  const rows = [HDR20];
  const plan = [
    { p: '2026年1期', t: '转账', no: '0753', day: '2026-01-31', n: 12 },
    { p: '2026年1期', t: '银付', no: '0188', day: '2026-01-31', n: 4 },
    { p: '2026年3期', t: '转账', no: '0752', day: '2026-03-31', n: 8 },
    { p: '2026年5期', t: '银收', no: '0042', day: '2026-05-20', n: 6 }
  ];
  let k = 0;
  plan.forEach((v, vi) => {
    for (let i = 0; i < v.n; i++) {
      k++;
      const amt = Number((10000 + k * 137.5).toFixed(2));
      const isDebit = i % 2 === 0;
      rows.push([k, ORGS[vi % 2], '企业会计准则', v.p, v.t, v.day, v.no, '已过账', '是',
        '王会计', '李审核', '1763678625493694464',
        `第${k}笔业务：${['补提港口费', '结转损益', '计提工资', '支付运费', '收回应收款', '摊销保险费'][k % 6]}`,
        isDebit ? '6602.01' : '1002.01', isDebit ? '管理费用' : '银行存款',
        amt, '', '供应商A', 'SAP', String(k % 3)]);
    }
  });
  return rows;
}

/* ---------- 合同台账样例：18 列，17 行 ---------- */
const HDR18 = ['序号', '合同编号', '合同名称', '客户名称', '签订日期', '开始日期', '结束日期', '合同金额',
  '币种', '收入类型', '结算方式', '负责人', '审批状态', '毛利率', '履约进度', '备注', '所属公司', '附件数'];
function contractLedger() {
  const rows = [HDR18];
  for (let i = 1; i <= 17; i++) {
    rows.push([i, 'JH2026HT' + String(i).padStart(3, '0'), `运输服务框架合同-${i}`, `客户${i}公司`,
      `2026-0${(i % 9) + 1}-01`, `2026-0${(i % 9) + 1}-01`, '2026-12-31', 800000 + i * 15000,
      'CNY', '主营业务收入', '月结', '张经理', '已审批', Number((0.18 + i / 200).toFixed(4)),
      Number((i * 6.5).toFixed(2)), '', ORGS[i % 2], String(i % 4)]);
  }
  return rows;
}

/* ---------- 序时账-大：31 列、1.4 万行，用于筛选组 / 抽样 / 截图 ---------- */
const HDR31 = ['序号', '核算组织', '账簿类型', '期间', '凭证类型', '记账日期', '凭证号', '状态', '过账', '制单人',
  '审核人', '过账人', '摘要', '科目编码', '科目名称', '借方', '贷方', '核算维度', '主表项目', '补充资料',
  '来源系统', '来源类型', '参考消息', '原币借方', '原币贷方', '同步状态', '失败原因', '源单共享审核人', '来源单据类型', '附件数', '计量单位'];
function bigJournal() {
  const chunks = [];
  let buf = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
  buf += rowXml(HDR31, 0);
  let ri = 1;
  const TYPES = ['记账', '银付', '银收', '转账'];
  const SUBJ = [['1002.01', '银行存款'], ['1122.01', '应收账款'], ['2202.01', '应付账款'], ['6001.01', '主营业务收入'], ['6602.01', '管理费用']];
  for (let v = 0; v < 5200; v++) {
    const n = 1 + (v % 3);
    const m = (v % 9) + 1;
    const amt = Number((5000 + v * 3.7).toFixed(2));
    for (let i = 0; i < n; i++) {
      const s = SUBJ[(v + i) % SUBJ.length];
      buf += rowXml([ri, ORGS[v % 2], '企业会计准则', `2026年${m}期`, TYPES[v % 4],
        `2026-${String(m).padStart(2, '0')}-${String((v % 28) + 1).padStart(2, '0')}`,
        String((v % 900) + 1).padStart(4, '0'), '已过账', '是', '王会计', '李审核', '1763678625493694464',
        `第${ri}笔：${['运费结算', '费用报销', '计提折旧', '收入确认'][ri % 4]}`, s[0], s[1],
        i === 0 ? amt : '', i === 0 ? '' : amt,
        '', '营业收入', '', 'SAP', '凭证', '', '', '', '已同步', '', '', '', String(ri % 4), '元'], ri++);
      if (buf.length > 4 * 1024 * 1024) { chunks.push(Buffer.from(buf, 'utf8')); buf = ''; }
    }
  }
  chunks.push(Buffer.from(buf + '</sheetData></worksheet>', 'utf8'));
  return Buffer.concat(chunks);
}

/* ---------- 筛选样本：V1~V5，凭证级筛选验收（t13）---------- */
const HDR_F = ['期间', '凭证类型', '凭证号', '记账日期', '摘要', '科目编码', '科目名称', '借方', '贷方', '核算维度'];
function filterSample() {
  const rows = [HDR_F];
  const P = '2026年1期', T = '转账', D = '2026-01-31';
  const add = (no, zy, code, subj, d, c, dim) => rows.push([P, T, no, D, zy, code, subj, d, c, dim || '']);

  // V1：借方应收账款（未结算）+ 贷方主营业务收入 → 唯一应命中的凭证
  add('0001', '确认运输收入', '1122.01', '应收账款', 1000, '', '客商:甲客商; 状态:未结算');
  add('0001', '确认运输收入', '6001.01', '主营业务收入', '', 1000, '');
  add('0001', '确认运输收入', '2221.01', '应交税费—应交增值税（销项税额）', '', 130, '');
  add('0001', '确认运输收入', '1002.01', '银行存款', 870, '', '');

  // V2：只有收入行 → 缺组 1
  add('0002', '确认运输收入', '6001.01', '主营业务收入', '', 500, '');

  // V3：只有应收账款行 → 缺组 2
  add('0003', '应收挂账', '1122.01', '应收账款', 500, '', '客商:乙客商; 状态:未结算');

  // V4：应收账款但核算维度是「已完成」，另有收入行 → 组 1 的维度条件不满足
  add('0004', '应收挂账', '1122.01', '应收账款', 800, '', '客商:丙客商; 状态:已完成');
  add('0004', '应收挂账', '6001.01', '主营业务收入', '', 800, '');

  // V5：应收账款记在贷方（冲销）→ 方向条件应把它排除，不得误判
  add('0005', '应收冲销', '1122.01', '应收账款', '', 300, '客商:丁客商; 状态:未结算');
  add('0005', '应收冲销', '6001.01', '主营业务收入', '', 300, '');

  return rows;
}

/* ---------- 分配样本：8 个月 × 8 凭证，用于 t14（月份分配 / 大金额覆盖 / 分块导出）---------- */
const HDR_A = ['期间', '凭证类型', '凭证号', '记账日期', '摘要', '科目编码', '科目名称', '借方', '贷方', '核算维度'];
function allocSample() {
  const rows = [HDR_A];
  for (let m = 1; m <= 8; m++) {
    const per = '2026年' + m + '期';
    const day = '2026-' + String(m).padStart(2, '0') + '-15';
    for (let v = 1; v <= 8; v++) {
      // 每月第 8 个凭证给一个大额，用来验证分层抽样确实偏向大额池
      const amt = v === 8 ? 500000 + m * 1000 : v * 1000;
      const cr = Math.round(amt * 0.95);
      const no = String(v).padStart(4, '0');
      rows.push([per, '转账', no, day, '确认运输收入', '1122.01', '应收账款', amt, '', '客商:甲客商; 状态:未结算']);
      rows.push([per, '转账', no, day, '确认运输收入', '6001.01', '主营业务收入', '', cr, '']);
    }
  }
  return rows;
}

const mode = process.argv[2] || 'small';
if (mode === 'big') {
  const n = +(process.argv[3] || 200000);
  console.time('build big');
  packXlsx(path.join(OUT, 'big.xlsx'), [{ name: '序时账', data: bigSheet(n) }]);
  console.timeEnd('build big');
} else {
  packXlsx(path.join(OUT, '序时账-样例.xlsx'), [{ name: '序时账', data: sheetXml(sampleJournal()) }]);
  packXlsx(path.join(OUT, '合同台账样例.xlsx'), [{ name: '合同台账', data: sheetXml(contractLedger()) }]);
  packXlsx(path.join(OUT, '序时账-大.xlsx'), [{ name: '序时账', data: bigJournal() }]);
  packXlsx(path.join(OUT, 'cover.xlsx'), [
    { name: '说明', data: sheetXml([]) },
    { name: '序时账', data: sheetXml([HDR20, sampleJournal()[1]]) }
  ]);
  packXlsx(path.join(OUT, 'upper.xlsx'), [{ name: '序时账', data: sheetXml([HDR20, sampleJournal()[1]]) }],
    ['xl/worksheets/Sheet1.XML']);
  packXlsx(path.join(OUT, 'empty.xlsx'), [{ name: '序时账', data: sheetXml([HDR20]) }]);
  packXlsx(path.join(OUT, '筛选样本.xlsx'), [{ name: '序时账', data: sheetXml(filterSample()) }]);
  packXlsx(path.join(OUT, '分配样本.xlsx'), [{ name: '序时账', data: sheetXml(allocSample()) }]);
}
