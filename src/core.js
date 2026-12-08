/* ============================================================
 * 抽凭工作台 · 核心库（无 DOM 依赖，可在 Node 中测试）
 * 职责：xlsx/csv 解析、PwC 编号构建、月份识别、凭证维度抽样、xlsx 导出
 * ============================================================ */
var WBCore = (function () {
  'use strict';

  /* ---------------- 基础工具 ---------------- */

  function hashStr(s) {
    var h = 2166136261 >>> 0;
    s = String(s);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rngFor(seed) { return mulberry32(hashStr(seed)); }

  function seededShuffle(arr, seed) {
    var r = rngFor(seed), a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function ym(y, m) {
    if (!(y >= 1900 && y <= 2999) || !(m >= 1 && m <= 12)) return null;
    return y + '-' + pad2(m);
  }

  var CN_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '十一': 11, '十二': 12 };

  /* Excel 序列号 → UTC 时间戳（1900 日期系统） */
  function serialToDate(n) {
    var ms = Math.round((n - 25569) * 86400000);
    var d = new Date(ms);
    return isNaN(d.getTime()) ? null : d;
  }
  function dateToStr(d) {
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function serialToStr(n) { var d = serialToDate(n); return d ? dateToStr(d) : String(n); }

  /**
   * 月份识别：把各种写法统一成 YYYY-MM，识别不了返回 null。
   * 支持：Excel 序列号、Date、2026年1期、2026年第1期、2026年01月、2026-01、
   *       2026/1/31、2026.1、202601、20260131、01/2026、MM/DD/YYYY、2026Q1、2026年一月
   */
  function parseMonth(v) {
    if (v === null || v === undefined || v === '') return null;
    if (v instanceof Date) return isNaN(v.getTime()) ? null : ym(v.getFullYear(), v.getMonth() + 1);
    if (typeof v === 'number') {
      if (v >= 19000101 && v <= 29991231) { var s0 = String(Math.floor(v)); return ym(+s0.slice(0, 4), +s0.slice(4, 6)); }
      if (v >= 20000 && v <= 80000) { var dd = serialToDate(v); return dd ? ym(dd.getUTCFullYear(), dd.getUTCMonth() + 1) : null; }
      return null;
    }
    var s = String(v).trim();
    if (!s) return null;
    var m;
    m = s.match(/(\d{4})\s*年\s*(?:第)?\s*(\d{1,2})\s*[期月]/); if (m) return ym(+m[1], +m[2]);
    m = s.match(/^(\d{4})\s*年\s*(十[一二]|[一二三四五六七八九十])\s*月/); if (m) return ym(+m[1], CN_NUM[m[2]]);
    m = s.match(/^(\d{4})[-\/\.](\d{1,2})(?:[-\/\.]\d{1,2})?/); if (m) return ym(+m[1], +m[2]);
    m = s.match(/^(\d{4})\s*[Qq]\s*([1-4])/); if (m) return ym(+m[1], (+m[2] - 1) * 3 + 1);
    m = s.match(/^(\d{4})(\d{2})(\d{2})?$/); if (m) return ym(+m[1], +m[2]);
    m = s.match(/^(\d{1,2})\s*[-\/]\s*(\d{4})$/); if (m) return ym(+m[2], +m[1]);
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return ym(+m[3], +m[1]);
    m = s.match(/(\d{4})[-\/年]?(\d{2})[-\/月]?(\d{2})/); if (m) return ym(+m[1], +m[2]);
    return null;
  }

  function monthLabel(k) { return k ? k.replace('-', '年') + '月' : '未识别'; }
  function monthShort(k) { return k ? (+k.slice(5)) + '月' : '未识别'; }

  /* ---------------- 类型识别 ---------------- */

  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function detectType(values) {
    var n = 0, num = 0, date = 0, txt = 0;
    for (var i = 0; i < values.length && n < 500; i++) {
      var v = values[i];
      if (v === null || v === undefined || v === '') continue;
      n++;
      if (typeof v === 'number') { num++; continue; }
      var s = String(v).trim();
      if (DATE_RE.test(s)) { date++; continue; }
      if (/^-?\d+(\.\d+)?$/.test(s)) { num++; continue; }
      txt++;
    }
    if (!n) return 'text';
    if (num / n >= 0.8) return 'number';
    if (date / n >= 0.8) return 'date';
    if (txt === 0 && (num + date) / n > 0.9) return date > num ? 'date' : 'number';
    return 'text';
  }

  /* ---------------- 凭证编号构建 ---------------- */

  /** 全角 → 半角 */
  function toHalfWidth(s) {
    return String(s)
      .replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/\u3000/g, ' ');
  }

  /**
   * @param row   单元格数组
   * @param cols  参与拼接的列下标数组（按顺序）
   * @param opt   {sep, trim, fullwidth, upper, pad, periodCol}
   *              pad: 纯数字补零到 N 位（0 = 关闭）
   *              periodCol: 该列按月份标准化为 YYYY-MM（null = 不处理）
   */
  function buildKey(row, cols, opt) {
    opt = opt || {};
    var sep = opt.sep === undefined ? '&' : opt.sep;
    var parts = [];
    for (var i = 0; i < cols.length; i++) {
      var ci = cols[i];
      var v = row[ci];
      var s = (v === null || v === undefined) ? '' : String(v);
      if (opt.trim !== false) s = s.trim();
      if (opt.fullwidth) s = toHalfWidth(s);
      if (opt.upper) s = s.toUpperCase();
      if (opt.pad && ci === opt.padCol && /^\d+$/.test(s) && s.length < opt.pad) {
        s = new Array(opt.pad - s.length + 1).join('0') + s;
      }
      if (opt.periodCol != null && ci === opt.periodCol) {
        var p = parseMonth(s);
        if (p) s = p;
      }
      parts.push(s);
    }
    return parts.join(sep);
  }

  /* 按列名猜测“期间 / 凭证类型 / 凭证号”列 */
  var PATTERNS = {
    period: ['期间', '会计期间', '所属期间', '月份', '所属月份', '记账期间', '期次'],
    vtype: ['凭证类型', '凭证类别', '凭证字', '单据类型', '凭证种类'],
    vno: ['凭证号', '凭证编号', '凭证号码', '单据号', '单据编号', '传票号'],
    contract: ['合同编号', '合同号', '协议编号'],
    date: ['记账日期', '业务日期', '发生日期', '制单日期', '日期', '过账日期', '审核日期'],
    amountD: ['借方', '借方金额', '借方发生额', '原币借方'],
    amountC: ['贷方', '贷方金额', '贷方发生额', '原币贷方'],
    subject: ['科目名称', '会计科目', '科目'],
    summary: ['摘要', '备注', '说明']
  };

  function findCol(headers, keys) {
    for (var k = 0; k < keys.length; k++) {
      for (var i = 0; i < headers.length; i++) {
        if (String(headers[i]).trim() === keys[k]) return i;
      }
    }
    for (var k2 = 0; k2 < keys.length; k2++) {
      for (var j = 0; j < headers.length; j++) {
        if (String(headers[j]).indexOf(keys[k2]) >= 0) return j;
      }
    }
    return -1;
  }

  /** 推断默认的凭证编号组合 */
  function suggestKey(headers) {
    var p = findCol(headers, PATTERNS.period);
    var t = findCol(headers, PATTERNS.vtype);
    var n = findCol(headers, PATTERNS.vno);
    if (p >= 0 && n >= 0) {
      var cols = t >= 0 ? [p, t, n] : [p, n];
      return { cols: cols, preset: 'voucher', periodCol: p, padCol: n };
    }
    var c = findCol(headers, PATTERNS.contract);
    if (c >= 0) return { cols: [c], preset: 'contract', periodCol: -1, padCol: -1 };
    var code = -1;
    for (var i = 0; i < headers.length; i++) {
      if (/编号|代码|序号/i.test(String(headers[i]))) { code = i; break; }
    }
    return { cols: code >= 0 ? [code] : [0], preset: 'custom', periodCol: -1, padCol: -1 };
  }

  /** 推断月份来源列 */
  function suggestMonthCol(headers) {
    var d = findCol(headers, PATTERNS.date);
    if (d >= 0) return d;
    var p = findCol(headers, PATTERNS.period);
    return p;
  }

  /* ---------------- 凭证分组 & 诊断 ---------------- */

  /**
   * @param rows   行数组
   * @param keyFn  index => key
   * @param monthFn index => 'YYYY-MM' | null
   * @returns {vouchers:[{key, rows:[idx], month}], stats}
   */
  function groupVouchers(rowIdxArr, keyFn, monthFn) {
    var map = new Map(), empty = 0, months = Object.create(null);
    for (var i = 0; i < rowIdxArr.length; i++) {
      var idx = rowIdxArr[i];
      var k = keyFn(idx);
      if (!k) { empty++; k = '（空编号·行' + (idx + 1) + '）'; }
      var v = map.get(k);
      if (!v) { v = { key: k, rows: [], month: null, _emptyKey: !k }; map.set(k, v); }
      v.rows.push(idx);
      if (v.month == null && monthFn) {
        var m = monthFn(idx);
        if (m) { v.month = m; months[m] = (months[m] || 0) + 1; }
      }
    }
    var list = Array.from(map.values());
    var maxRows = 0, oneRow = 0;
    for (var j = 0; j < list.length; j++) {
      if (list[j].rows.length > maxRows) maxRows = list[j].rows.length;
      if (list[j].rows.length === 1) oneRow++;
    }
    var monthKeys = Object.keys(months).sort();
    return {
      vouchers: list,
      stats: {
        rowCount: rowIdxArr.length,
        voucherCount: list.length,
        emptyKeyRows: empty,
        maxRowsPerVoucher: maxRows,
        singleRowVouchers: oneRow,
        months: monthKeys,
        monthCount: monthKeys.length
      }
    };
  }

  /* ---------------- 抽样 ---------------- */

  /**
   * 按月份建桶
   * @returns {buckets:{[m]:[voucher]}, ms:[月份]}
   */
  function monthBuckets(pool) {
    var buckets = Object.create(null);
    for (var i = 0; i < pool.length; i++) {
      var v = pool[i];
      (buckets[v.month] = buckets[v.month] || []).push(v);
    }
    return { buckets: buckets, ms: Object.keys(buckets).sort() };
  }

  /**
   * 纯算法分配：每月先给 minPer，剩余按容量最大余数法
   * @returns {[m]: n}
   */
  function algoAlloc(pops, ms, n, minPer) {
    var alloc = Object.create(null), i;
    ms.forEach(function (m) { alloc[m] = 0; });
    n = Math.max(0, Math.floor(n || 0));
    minPer = Math.max(0, Math.floor(minPer || 0));
    var totalMonths = ms.length;
    if (!totalMonths) return alloc;

    if (n < totalMonths * minPer) {
      // 覆盖不足：按容量从大到小，尽量多的月份各 1 个
      var order = ms.slice().sort(function (a, b) { return pops[b] - pops[a] || (a < b ? -1 : 1); });
      for (var q = 0; q < n; q++) alloc[order[q]] += 1;
      return alloc;
    }

    var assigned = 0;
    ms.forEach(function (m) { var a = Math.min(minPer, pops[m]); alloc[m] = a; assigned += a; });
    var remain = n - assigned;
    if (remain <= 0) return alloc;

    var cap = ms.map(function (m) { return pops[m] - alloc[m]; });
    var totalCap = cap.reduce(function (a, b) { return a + b; }, 0);
    if (totalCap <= remain) {
      ms.forEach(function (m, k) { alloc[m] += cap[k]; });
      return alloc;
    }
    var quotas = ms.map(function (m, k) { return { m: m, q: remain * cap[k] / totalCap, k: k }; });
    var used = 0;
    quotas.forEach(function (o) { var f = Math.floor(o.q); alloc[o.m] += f; used += f; });
    var rest = remain - used;
    quotas.slice().sort(function (a, b) {
      var fa = a.q - Math.floor(a.q), fb = b.q - Math.floor(b.q);
      if (fb !== fa) return fb - fa;
      return a.m < b.m ? -1 : 1;
    }).forEach(function (o) {
      if (rest > 0 && alloc[o.m] < pops[o.m]) { alloc[o.m] += 1; rest--; }
    });
    var guard = 0;
    while (rest > 0 && guard++ < 1000) {
      for (var i2 = 0; i2 < ms.length && rest > 0; i2++) {
        if (alloc[ms[i2]] < pops[ms[i2]]) { alloc[ms[i2]] += 1; rest--; }
      }
    }
    return alloc;
  }

  /**
   * 分层抽样（v0.8 起 / v1.0 改口径）：大额池前 topPct% 里随机取 quotaN 个名额，其余从剩余池随机取
   * @param bucket   候选凭证
   * @param n        本桶名额
   * @param sm       {topPct, quotaN}  quotaN = 用户填的「其中 N 个来自大额池」
   * @param amountFn v => 金额（v1.0：代表行金额）
   * @param seed     种子
   * @param topQuota 分月时由上层用最大余数法分到本桶的大额名额
   * @returns {picked, amtHit, short}
   */
  function stratPick(bucket, n, sm, amountFn, seed, topQuota) {
    n = Math.min(Math.max(0, Math.floor(n)), bucket.length);
    if (!n) return { picked: [], amtHit: 0, short: false };
    var topPct = Math.min(100, Math.max(1, +sm.topPct || 25));
    var arr = bucket.slice();
    arr.sort(function (a, b) {
      var d = (amountFn(b) || 0) - (amountFn(a) || 0);
      if (d) return d;
      return a.key < b.key ? -1 : (a.key > b.key ? 1 : 0);
    });
    var topN = Math.max(1, Math.ceil(arr.length * topPct / 100));
    if (topN > arr.length) topN = arr.length;
    var top = arr.slice(0, topN);
    // 分月时由上层用「最大余数法」统一分配大额名额，避免每月各自四舍五入把 50% 抽成 100%
    var nb = topQuota == null ? Math.min(Math.floor(+sm.quotaN || 0), n) : Math.floor(topQuota);
    var short = false;
    if (nb > top.length) { nb = top.length; short = true; }
    if (nb > n) nb = n;

    var pickedTop = seededShuffle(top, seed + '#amt').slice(0, nb);
    // 剩余的池 = 大额池没被抽走的 + 大额池以外的；再洗一次保证均匀
    var taken = new Set(pickedTop.map(function (v) { return v.key; }));
    var leftover = [];
    for (var i = 0; i < arr.length; i++) if (!taken.has(arr[i].key)) leftover.push(arr[i]);
    var pickedRest = seededShuffle(leftover, seed + '#rest').slice(0, n - nb);
    return { picked: pickedTop.concat(pickedRest), amtHit: pickedTop.length, short: short };
  }

  /**
   * 按凭证维度抽样
   * @param opt {
   *   vouchers, n, months(数组|null), minPerMonth, seed,
   *   excludeKeys(Set),
   *   sm:     {on, topPct, quotaN} | null  金额覆盖（v1.0：quotaN = 大额池名额个数）
   *   amountFn: v => 金额
   * }
   * @returns {picked, byMonth:[{month,pop,alloc,amtHit}], warnings, seed, shortage, total, amtOn}
   */
  function drawVouchers(opt) {
    var all = opt.vouchers || [];
    var warnings = [];
    var exclude = opt.excludeKeys || new Set();
    var pool = all.filter(function (v) { return !exclude.has(v.key); });
    if (pool.length < all.length) {
      warnings.push('已跳过 ' + (all.length - pool.length) + ' 个已在抽样集中的凭证');
    }

    var useMonths = opt.months && opt.months.length ? opt.months.slice().sort() : null;
    if (useMonths) {
      var noMonth = pool.filter(function (v) { return !v.month; }).length;
      pool = pool.filter(function (v) { return v.month && useMonths.indexOf(v.month) >= 0; });
      if (noMonth) warnings.push(noMonth + ' 个凭证无月份信息，未纳入本次抽凭');
    }

    var n = Math.max(0, Math.floor(opt.n || 0));
    var amtOn = !!(opt.sm && opt.sm.on);
    var amountFn = opt.amountFn || function () { return 0; };

    if (!pool.length) {
      return {
        picked: [], byMonth: [], warnings: warnings.concat(['抽样范围为空']),
        seed: opt.seed, shortage: true, total: 0, amtOn: amtOn
      };
    }

    var shortage = n > pool.length;
    if (shortage) { n = pool.length; warnings.push('可抽凭证仅 ' + pool.length + ' 个，已全选'); }

    var picked = [], byMonth = [];
    var minPer = Math.max(0, Math.floor(opt.minPerMonth || 0));

    /* v1.1：覆盖项（类别覆盖）优先，月份配额口径不变 */
    var coverUnits = opt.units || [];
    var coverNeed = coverUnits.map(function (u) { return Math.max(0, Math.floor(u.min || 0)); });

    /* v1.1：覆盖缺口检查。**不分月与分月都要算** —— 只在分月分支算的话，
     * 用户一关掉「月份覆盖」，覆盖没达成就静默了（需求文档验收 67）。 */
    var coverImpossible = [];
    function coverCheck() {
      coverImpossible = [];
      coverUnits.forEach(function (u, ui2) {
        if (coverNeed[ui2] <= 0) return;
        var any = false;
        for (var pi = 0; pi < pool.length; pi++) { if (u.hit(pool[pi])) { any = true; break; } }
        if (!any) {
          coverImpossible.push(ui2);
          warnings.push('覆盖项「' + u.label + '」在抽样范围内没有符合条件的凭证');
        } else {
          warnings.push('覆盖项「' + u.label + '」还差 ' + coverNeed[ui2] + ' 个凭证（把「凭证个数」调大一些）');
        }
      });
    }

    /* 不分月：整体当一个桶 */
    if (!useMonths) {
      var amtHit0 = 0;
      var cf0 = coverFirst(pool, coverUnits, n, String(opt.seed) + '#all', coverNeed);
      var left0 = Math.max(0, n - cf0.picked.length);
      if (amtOn) {
        var r0 = stratPick(cf0.rest, left0, opt.sm, amountFn, String(opt.seed));
        picked = cf0.picked.concat(r0.picked);
        amtHit0 = r0.amtHit;
        if (r0.short) warnings.push('大额凭证不足，已按池内全取');
      } else {
        picked = cf0.picked.concat(seededShuffle(cf0.rest, String(opt.seed)).slice(0, left0));
      }
      var cnt = Object.create(null);
      pool.forEach(function (v) { var m = v.month || '未知'; cnt[m] = (cnt[m] || 0) + 1; });
      var cnt2 = Object.create(null);
      picked.forEach(function (v) { var m = v.month || '未知'; cnt2[m] = (cnt2[m] || 0) + 1; });
      Object.keys(cnt).sort().forEach(function (m) {
        byMonth.push({ month: m, pop: cnt[m], alloc: cnt2[m] || 0, amtHit: 0 });
      });
      coverCheck();
      return {
        picked: picked, byMonth: byMonth, warnings: warnings, seed: opt.seed,
        shortage: shortage, total: picked.length, amtOn: amtOn, amtHitTotal: amtHit0,
        coverMiss: coverNeed, coverImpossible: coverImpossible
      };
    }

    /* 按月份分桶 */
    var mb = monthBuckets(pool);
    var buckets = mb.buckets, ms = mb.ms;
    var pops = Object.create(null);
    ms.forEach(function (m) { pops[m] = buckets[m].length; });

    var alloc = algoAlloc(pops, ms, n, minPer);

    // 大额名额：用户填的是「个数」，上层按各月名额占比用最大余数法分到各月，
    // 每月上限 = min(该月名额, 该月大额池大小)——不这么做的话，只抽 1 个的月份会把名额全给大额
    var nbMap = Object.create(null);
    if (amtOn) {
      var want = Math.max(0, Math.floor(+opt.sm.quotaN || 0));
      var pct = Math.min(100, Math.max(1, +opt.sm.topPct || 25));
      var caps = Object.create(null), capSum = 0, takeSum = 0;
      ms.forEach(function (m) {
        var take0 = Math.min(alloc[m], buckets[m].length);
        var topN = Math.max(1, Math.ceil(buckets[m].length * pct / 100));
        caps[m] = Math.min(take0, topN);
        capSum += caps[m]; takeSum += take0;
      });
      var target = Math.min(want, capSum);
      var fracs = [], baseSum = 0;
      ms.forEach(function (m) {
        var take0 = Math.min(alloc[m], buckets[m].length);
        var raw = takeSum ? take0 * target / takeSum : 0;
        nbMap[m] = Math.min(caps[m], Math.floor(raw));
        baseSum += nbMap[m];
        fracs.push({ m: m, f: raw - Math.floor(raw) });
      });
      var diff = target - baseSum;
      fracs.sort(function (a, b) { return b.f - a.f || (a.m < b.m ? -1 : 1); });
      for (var fi = 0; fi < fracs.length && diff > 0; fi++) {
        var fm = fracs[fi].m;
        if (nbMap[fm] < caps[fm]) { nbMap[fm]++; diff--; }
      }
      // 余数法补完还有剩（某些月份已到上限）→ 按月份升序继续补到容量为止
      for (var gi = 0; gi < ms.length && diff > 0; gi++) {
        var gm = ms[gi];
        while (diff > 0 && nbMap[gm] < caps[gm]) { nbMap[gm]++; diff--; }
      }
    }

    ms.forEach(function (m) {
      var take = Math.min(alloc[m], buckets[m].length);
      var amtHit = 0;
      var got;
      /* v1.1：桶内先抽能覆盖「类别覆盖项」的凭证，剩余名额仍按原来的月份配额 + 大额池补足 */
      var cfm = coverFirst(buckets[m], coverUnits, take, String(opt.seed) + '#' + m, coverNeed);
      var leftM = Math.max(0, take - cfm.picked.length);
      if (amtOn) {
        var r = stratPick(cfm.rest, leftM, opt.sm, amountFn, String(opt.seed) + '#' + m, nbMap[m]);
        got = cfm.picked.concat(r.picked);
        amtHit = r.amtHit;
        if (r.short) warnings.push(monthShort(m) + '大额凭证不足，已按池内全取');
      } else {
        got = cfm.picked.concat(seededShuffle(cfm.rest, String(opt.seed) + '#' + m).slice(0, leftM));
      }
      picked = picked.concat(got);
      byMonth.push({ month: m, pop: buckets[m].length, alloc: got.length, amtHit: amtHit });
    });

    var shortMonths = byMonth.filter(function (b) { return b.alloc < Math.min(minPer, b.pop); });
    if (shortMonths.length) {
      warnings.push(shortMonths.map(function (b) { return monthShort(b.month); }).join('、') + ' 可用凭证不足，未达到每月下限');
    }

    coverCheck();

    var total = byMonth.reduce(function (a, b) { return a + b.alloc; }, 0);
    return {
      picked: picked, byMonth: byMonth, warnings: warnings, seed: opt.seed,
      shortage: shortage, total: total, amtOn: amtOn,
      amtHitTotal: byMonth.reduce(function (a, b) { return a + b.amtHit; }, 0),
      coverMiss: coverNeed, coverImpossible: coverImpossible
    };
  }

  /** 32 位整数里 1 的个数（覆盖阶段打分用） */
  function popcount(x) {
    x = x - ((x >> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >> 2) & 0x33333333);
    x = (x + (x >> 4)) & 0x0f0f0f0f;
    return (x * 0x01010101) >> 24;
  }

  /**
   * 覆盖阶段（v1.1 新增）：优先抽中能覆盖「覆盖项」的凭证
   *
   * 覆盖项 = {min: 至少几个, hit: v => bool, label}，由上层给。
   *   - 月份覆盖**不走这里**：仍按 v1.0 的 algoAlloc（每月最少 + 最大余数）算，口径不变。
   *   - 类别覆盖走这里：如「科目名称包含『业务招待费』至少 1 个」。
   *
   * 做法：先给桶里每个凭证算一遍它能命中哪些覆盖项（位掩码），然后每轮挑
   * 「命中缺口最多」的凭证，直到名额用完或所有覆盖项都够数；同分时按种子打乱的
   * 顺序取，保持随机性。剩下的凭证交回给原来的月份名额 / 大额池逻辑。
   *
   * @param bucket 本桶候选凭证
   * @param units  覆盖项数组（≤30 个，位掩码限制）
   * @param take   本桶最多能抽几个
   * @param seed   种子
   * @param needIn 跨桶共享的「还差几个」数组（传入则接着扣，不重置）
   * @returns {picked, rest, miss}
   */
  function coverFirst(bucket, units, take, seed, needIn) {
    var nu = (units || []).length;
    var picked = [], rest = bucket.slice();
    var need = needIn;
    if (!need) {
      need = [];
      for (var q0 = 0; q0 < nu; q0++) need.push(Math.max(0, Math.floor(units[q0].min || 0)));
    }
    if (!nu || take <= 0) return { picked: picked, rest: rest, miss: need };

    var masks = new Int32Array(bucket.length);
    for (var i = 0; i < bucket.length; i++) {
      var m = 0;
      for (var k = 0; k < nu; k++) if (units[k].hit(bucket[i])) m |= (1 << k);
      masks[i] = m;
    }
    var needMask = 0;
    for (var k0 = 0; k0 < nu; k0++) if (need[k0] > 0) needMask |= (1 << k0);

    var order = seededShuffle(bucket.map(function (_, j) { return j; }), String(seed) + '#cover');
    var taken = new Set();
    var guard = 0;
    while (picked.length < take && needMask && guard++ < 200000) {
      var best = -1, bestScore = 0;
      for (var q = 0; q < order.length; q++) {
        var j = order[q];
        if (taken.has(j)) continue;
        var sc = popcount(masks[j] & needMask);
        if (sc > bestScore) { bestScore = sc; best = j; }
      }
      if (best < 0 || bestScore === 0) break;
      taken.add(best);
      picked.push(bucket[best]);
      var hit = masks[best] & needMask;
      for (var k1 = 0; k1 < nu; k1++) if (hit & (1 << k1)) need[k1]--;
      needMask = 0;
      for (var k2 = 0; k2 < nu; k2++) if (need[k2] > 0) needMask |= (1 << k2);
    }
    var rest2 = [];
    for (var i2 = 0; i2 < bucket.length; i2++) if (!taken.has(i2)) rest2.push(bucket[i2]);
    return { picked: picked, rest: rest2, miss: need };
  }

  /**
   * 金额分布序列（点状图用）
   * @returns {list:[{k:key, a:金额}] 升序, min, max, sum}
   */
  function amountSeries(vouchers, amountFn) {
    var list = vouchers.map(function (v) { return { k: v.key, a: amountFn(v) || 0 }; });
    list.sort(function (a, b) { return a.a - b.a || (a.k < b.k ? -1 : 1); });
    var min = list.length ? list[0].a : 0;
    var max = list.length ? list[list.length - 1].a : 0;
    return { list: list, min: min, max: max };
  }

  /** 最近秩分位数：p ∈ (0,100]，sorted 升序 */
  function pct(sorted, p) {
    if (!sorted.length) return 0;
    var idx = Math.ceil(p / 100 * sorted.length) - 1;
    if (idx < 0) idx = 0;
    if (idx >= sorted.length) idx = sorted.length - 1;
    return sorted[idx];
  }

  /* ---------------- xlsx 读取 ---------------- */

  var _te = new TextDecoder('utf-8');

  function readZip(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var eocd = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 xlsx（未找到 ZIP 目录）。如果是 .xls 老格式，请先另存为 .xlsx。');
    var count = dv.getUint16(eocd + 10, true);
    var off = dv.getUint32(eocd + 16, true);
    var files = {};
    for (var c = 0; c < count; c++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      var method = dv.getUint16(off + 10, true);
      var compSize = dv.getUint32(off + 20, true);
      var uncompSize = dv.getUint32(off + 24, true);
      var nameLen = dv.getUint16(off + 28, true);
      var extraLen = dv.getUint16(off + 30, true);
      var cmtLen = dv.getUint16(off + 32, true);
      var localOff = dv.getUint32(off + 42, true);
      var name = _te.decode(u8.subarray(off + 46, off + 46 + nameLen));
      // ZIP64：尺寸字段为 0xFFFFFFFF 时，真实值在 extra(0x0001) 里
      if (compSize === 0xFFFFFFFF || uncompSize === 0xFFFFFFFF || localOff === 0xFFFFFFFF) {
        var ep = off + 46 + nameLen, eEnd = ep + extraLen;
        while (ep + 4 <= eEnd) {
          var id = dv.getUint16(ep, true), sz = dv.getUint16(ep + 2, true), q = ep + 4;
          if (id === 0x0001) {
            if (uncompSize === 0xFFFFFFFF && q + 8 <= eEnd) { uncompSize = dv.getUint32(q, true) + dv.getUint32(q + 4, true) * 4294967296; q += 8; }
            if (compSize === 0xFFFFFFFF && q + 8 <= eEnd) { compSize = dv.getUint32(q, true) + dv.getUint32(q + 4, true) * 4294967296; q += 8; }
            if (localOff === 0xFFFFFFFF && q + 8 <= eEnd) { localOff = dv.getUint32(q, true) + dv.getUint32(q + 4, true) * 4294967296; q += 8; }
            break;
          }
          ep += 4 + sz;
        }
      }
      var lnl = dv.getUint16(localOff + 26, true);
      var lel = dv.getUint16(localOff + 28, true);
      var start = localOff + 30 + lnl + lel;
      files[name] = { method: method, data: u8.subarray(start, Math.min(start + compSize, u8.length)), size: compSize };
      off += 46 + nameLen + extraLen + cmtLen;
    }
    return files;
  }

  /** 按完整路径找；找不到再按文件名（不区分大小写）兜底 */
  function findEntry(files, path) {
    if (!path) return null;
    if (files[path]) return path;
    var base = String(path).split('/').pop().toLowerCase();
    var keys = Object.keys(files);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].split('/').pop().toLowerCase() === base) return keys[i];
    }
    return null;
  }

  function zipNames(files, n) {
    var keys = Object.keys(files);
    return keys.slice(0, n || 6).join('、') + (keys.length > (n || 6) ? ' 等 ' + keys.length + ' 项' : '');
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持解压，请使用 Chrome / Edge 103 以上版本');
    }
    var ds = new DecompressionStream('deflate-raw');
    var stream = new Blob([bytes]).stream().pipeThrough(ds);
    var ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }

  async function fileBytes(files, name) {
    var key = findEntry(files, name);
    if (!key) return null;
    var f = files[key];
    if (f.method !== 0 && f.method !== 8) throw new Error('压缩方式不支持（method=' + f.method + '）');
    return f.method === 0 ? f.data : await inflateRaw(f.data);
  }

  async function fileText(files, name) {
    var bytes = await fileBytes(files, name);
    if (bytes === null) return null;
    if (!bytes.length) return '';
    return _te.decode(bytes);
  }

  function decodeXml(s) {
    s = String(s);
    // 快速通道：绝大多数单元格既没有实体也没有 _x000D_，7 次 replace 全省
    if (s.indexOf('&') < 0 && s.indexOf('_x000D_') < 0) return s;
    return s
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(+d); })
      .replace(/&amp;/g, '&')
      .replace(/_x000D_/g, '');
  }

  function textOf(xml) {
    // 常见形态 <is><t>纯文本</t></is>：直接切，不走正则
    var a = xml.indexOf('<t'), b;
    if (a >= 0 && (xml.charCodeAt(a + 2) === 62 || xml.charCodeAt(a + 2) === 32)) {
      b = xml.indexOf('</t>', a);
      if (b >= 0 && xml.indexOf('<t', b) < 0) return decodeXml(xml.substring(xml.charCodeAt(a + 2) === 62 ? a + 3 : xml.indexOf('>', a) + 1, b));
    }
    var out = '', re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, m;
    while ((m = re.exec(xml))) out += decodeXml(m[1]);
    return out;
  }

  var BUILTIN_DATE = { 14: 1, 15: 1, 16: 1, 17: 1, 18: 1, 19: 1, 20: 1, 21: 1, 22: 1, 27: 1, 30: 1, 36: 1, 45: 1, 46: 1, 47: 1, 50: 1, 57: 1 };

  function parseStyles(xml) {
    var custom = {}, xfs = [];
    if (!xml) return { custom: custom, xfs: xfs };
    var m, re = /<numFmt[^>]*?numFmtId="(\d+)"[^>]*?formatCode="([^"]*)"/g;
    while ((m = re.exec(xml))) custom[+m[1]] = decodeXml(m[2]);
    var block = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
    if (block) {
      var re2 = /<xf\b([^>]*?)\/?>/g;
      while ((m = re2.exec(block[1]))) {
        var id = /numFmtId="(\d+)"/.exec(m[1]);
        xfs.push(id ? +id[1] : 0);
      }
    }
    return { custom: custom, xfs: xfs };
  }

  function isDateStyle(st, s) {
    if (s == null || !st) return false;
    var id = st.xfs[s];
    if (id == null) return false;
    if (BUILTIN_DATE[id]) return true;
    var fc = st.custom[id];
    if (!fc) return false;
    var clean = fc.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
    return /[ymd]/i.test(clean);
  }

  function colIndex(ref) {
    var s = String(ref).replace(/[^A-Z]/g, ''), n = 0;
    for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }

  /* 单元格解析：用 indexOf 手工扫描，不用正则。
   * 一条 row 里通常 10~30 个 <c>，30 万行就是几百万次调用；
   * 正则版（每条 cell 跑 4 个正则 + 1 个 body 正则）在实测里占了解析时间的 90%。
   */
  function attrStart(str, key, from, to) {
    // 找到 key=" 的位置，且前一个字符必须是空白（避免误匹配到 xr= / tt= 这类）
    var q = from;
    while (q < to) {
      var at = str.indexOf(key, q);
      if (at < 0 || at >= to) return -1;
      var prev = str.charCodeAt(at - 1);
      if (prev === 32 || prev === 9 || prev === 10 || prev === 13 || prev === 60) return at + key.length;
      q = at + 1;
    }
    return -1;
  }
  function parseCells(inner, shared, styles) {
    var cells = [], maxCol = 0, auto = 0;
    var n = inner.length, p = 0;
    while (p < n) {
      var cs = inner.indexOf('<c', p);
      if (cs < 0) break;
      var gt = inner.indexOf('>', cs);
      if (gt < 0) break;
      var selfClose = inner.charCodeAt(gt - 1) === _slash;
      var cEnd = gt, cNext = gt + 1;
      if (!selfClose) {
        cEnd = inner.indexOf('</c>', gt);
        if (cEnd < 0) cEnd = n;
        cNext = cEnd + 4;
      }
      var ci = -1;
      var rq = attrStart(inner, 'r="', cs + 2, gt);
      if (rq > 0) {
        var q2 = rq, col = 0, okRef = false;
        while (q2 < gt) {
          var cc = inner.charCodeAt(q2);
          if (cc < 65 || cc > 90) break;
          col = col * 26 + (cc - 64); q2++; okRef = true;
        }
        if (okRef) ci = col - 1;
      }
      if (ci < 0) ci = auto;
      auto = ci + 1;

      var tq = attrStart(inner, 't="', cs + 2, gt);
      var tType = '';
      if (tq > 0) { var tEnd = inner.indexOf('"', tq); tType = tEnd > tq && tEnd < gt ? inner.slice(tq, tEnd) : ''; }
      var sq = attrStart(inner, 's="', cs + 2, gt);
      var sIdx = -1;
      if (sq > 0) { sIdx = 0; while (sq < gt) { var dg = inner.charCodeAt(sq); if (dg < 48 || dg > 57) break; sIdx = sIdx * 10 + (dg - 48); sq++; } }

      var val = '';
      if (!selfClose) {
        var vp = inner.indexOf('<v>', gt);
        var raw = null;
        if (vp >= 0 && vp < cEnd) {
          var ve = inner.indexOf('</v>', vp + 3);
          if (ve < 0 || ve > cEnd) ve = cEnd;
          raw = inner.slice(vp + 3, ve);
        }
        if (tType === 's') val = raw != null ? (shared[+raw] || '') : '';
        else if (tType === 'inlineStr') val = textOf(inner.slice(gt + 1, cEnd));
        else if (tType === 'str' || tType === 'e') val = raw != null ? decodeXml(raw) : '';
        else if (tType === 'b') val = raw === '1' ? 'TRUE' : 'FALSE';
        else if (raw != null) {
          var num = Number(raw);
          if (isFinite(num)) val = (sIdx >= 0 && isDateStyle(styles, sIdx)) ? serialToStr(num) : num;
          else val = decodeXml(raw);
        }
      }
      cells[ci] = val;
      if (ci + 1 > maxCol) maxCol = ci + 1;
      p = cNext;
    }
    for (var i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = '';
    return { cells: cells, maxCol: maxCol };
  }

  function parseSheetXml(xml, shared, styles) {
    var rows = [], maxCol = 0;
    var dataBlock = /<sheetData[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml);
    if (!dataBlock) return { rows: rows, maxCol: 0 };
    var rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, rm;
    var rowIdxOut = 0;
    while ((rm = rowRe.exec(dataBlock[1]))) {
      var inner = rm[2] || '';
      var rAttr = /(?:^|\s)r="(\d+)"/.exec(rm[1]);
      var rIdx = rAttr ? +rAttr[1] - 1 : rowIdxOut;
      rowIdxOut = rIdx + 1;
      var pc = parseCells(inner, shared, styles);
      if (pc.maxCol > maxCol) maxCol = pc.maxCol;
      rows[rIdx] = pc.cells;
    }
    for (var i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    return { rows: rows, maxCol: maxCol };
  }

  /* ---- 大表解析：不整份解码成字符串（避开 V8 字符串长度上限），
   *      也不逐单元格解码（6M 次 decode 会被拖到 20 秒）。
   * 做法：按字节找「每约 2MB 且正好落在 </row> 处」的切点，把这一小段解码成字符串，
   *      再用与 parseSheetXml 完全相同的正则切行、切单元格。
   */
  var _slash = 47, _gt = 62;
  var _patCache = {};
  function idxOfBytes(b, pat, from) {
    var pc = _patCache[pat];
    if (!pc) {
      pc = _patCache[pat] = [];
      for (var k = 0; k < pat.length; k++) pc.push(pat.charCodeAt(k));
    }
    var n = b.length, m = pc.length, i = from || 0, last = n - m;
    var f0 = pc[0], f1 = m > 1 ? pc[1] : -1;
    if (m === 1) {
      for (; i <= last; i++) if (b[i] === f0) return i;
      return -1;
    }
    for (; i <= last; i++) {
      if (b[i] !== f0 || b[i + 1] !== f1) continue;
      var ok = true;
      for (var j = 2; j < m; j++) { if (b[i + j] !== pc[j]) { ok = false; break; } }
      if (ok) return i;
    }
    return -1;
  }

  async function parseSheetBytes(bytes, shared, styles, onProgress) {
    var rows = [], maxCol = 0, rowIdxOut = 0;
    var s0 = idxOfBytes(bytes, '<sheetData', 0);
    if (s0 < 0) return { rows: rows, maxCol: 0 };
    var g0 = idxOfBytes(bytes, '>', s0);
    if (g0 < 0) return { rows: rows, maxCol: 0 };
    var end = idxOfBytes(bytes, '</sheetData>', g0);
    if (end < 0) end = bytes.length;

    var CHUNK = 2 * 1024 * 1024;
    var pos = g0 + 1, _chunks = 0;
    while (pos < end) {
      var cut = end;
      if (end - pos > CHUNK) {
        var at = idxOfBytes(bytes, '</row>', pos + CHUNK);
        if (at >= 0 && at + 6 <= end) cut = at + 6;
      }
      var str = _te.decode(bytes.subarray(pos, cut));
      var q = str.indexOf('<row');
      while (q >= 0) {
        var gt2 = str.indexOf('>', q);
        if (gt2 < 0) break;
        var inner = '', next2;
        if (str.charCodeAt(gt2 - 1) === _slash) { next2 = gt2 + 1; }
        else {
          var re2 = str.indexOf('</row>', gt2);
          if (re2 < 0) { inner = str.slice(gt2 + 1); next2 = str.length; }
          else { inner = str.slice(gt2 + 1, re2); next2 = re2 + 6; }
        }
        var rq2 = attrStart(str, 'r="', q + 4, gt2);
        var rIdx = rowIdxOut;
        if (rq2 > 0) {
          var rn = 0, qq = rq2;
          while (qq < gt2) { var dc = str.charCodeAt(qq); if (dc < 48 || dc > 57) break; rn = rn * 10 + (dc - 48); qq++; }
          if (rn > 0) rIdx = rn - 1;
        }
        rowIdxOut = rIdx + 1;
        var pc = parseCells(inner, shared, styles);
        if (pc.maxCol > maxCol) maxCol = pc.maxCol;
        rows[rIdx] = pc.cells;
        q = str.indexOf('<row', next2);
      }
      pos = cut;
      if (onProgress) onProgress(rows.length, end - g0 <= 0 ? 0 : (pos - g0) / (end - g0));
      // 每读约 16MB 让出一次主线程，让遮罩上的行数真的刷新出来（否则像卡死）
      if (++_chunks % 8 === 0) await new Promise(function (r) { setTimeout(r, 0); });
    }
    for (var i2 = 0; i2 < rows.length; i2++) if (!rows[i2]) rows[i2] = [];
    return { rows: rows, maxCol: maxCol };
  }

  /**
   * 打开 xlsx，返回工作表列表与按需读取函数
   */
  async function openXlsx(buffer) {
    var u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    var files = readZip(u8);
    var wbXml = await fileText(files, 'xl/workbook.xml');
    if (!wbXml) throw new Error('文件缺少 workbook.xml，可能不是 xlsx');
    var relsXml = await fileText(files, 'xl/_rels/workbook.xml.rels') || '';
    var relMap = {};
    var rre = /<Relationship\b([^>]*?)\/?>/g, rm;
    while ((rm = rre.exec(relsXml))) {
      var id = /Id="([^"]+)"/.exec(rm[1]);
      var tg = /Target="([^"]+)"/.exec(rm[1]);
      if (id && tg) relMap[id[1]] = tg[1];
    }
    var sheets = [];
    var sre = /<sheet\b([^>]*?)\/?>/g, sm;
    while ((sm = sre.exec(wbXml))) {
      var nm = /name="([^"]*)"/.exec(sm[1]);
      var rid = /r:id="([^"]+)"/.exec(sm[1]);
      var target = rid ? relMap[rid[1]] : null;
      var path = target ? (target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target) : null;
      sheets.push({ name: nm ? decodeXml(nm[1]) : 'Sheet' + (sheets.length + 1), path: path });
    }
    var date1904 = /date1904="(1|true)"/.test(wbXml);
    var shared = [];
    var ssXml = await fileText(files, 'xl/sharedStrings.xml');
    if (ssXml) {
      var siRe = /<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g, sim;
      while ((sim = siRe.exec(ssXml))) shared.push(sim[1] ? textOf(sim[1]) : '');
    }
    var styles = parseStyles(await fileText(files, 'xl/styles.xml'));

    return {
      sheetNames: sheets.map(function (s) { return s.name; }),
      date1904: date1904,
      async readSheet(name, onProgress) {
        var target = sheets.filter(function (s) { return s.name === name; })[0] || sheets[0];
        if (!target) throw new Error('工作簿里没有工作表');
        var idx = sheets.indexOf(target) + 1;
        var cands = [];
        if (target.path) cands.push(target.path);
        cands.push('xl/worksheets/sheet' + idx + '.xml');
        var bytes = null, tried = [];
        for (var i = 0; i < cands.length && bytes === null; i++) {
          tried.push(cands[i]);
          bytes = await fileBytes(files, cands[i]);
        }
        if (bytes === null) {
          throw new Error('压缩包里找不到工作表文件（找过：' + tried.join('、') + '；实际含：' + zipNames(files) + '）');
        }
        if (!bytes.length) throw new Error('工作表「' + name + '」内容为 0 字节');
        return parseSheetBytes(bytes, shared, styles, onProgress);
      },
      /** 依次试每张表，返回第一张有数据（≥1 表头 + ≥1 数据行）的 */
      async bestSheet(onProgress) {
        var first = null, firstErr = null, allErr = true;
        for (var i = 0; i < sheets.length; i++) {
          try {
            var r = await this.readSheet(sheets[i].name, onProgress);
            allErr = false;
            if (!first) first = { name: sheets[i].name, parsed: r };
            if (r.rows.length >= 2) return { name: sheets[i].name, parsed: r, skipped: i };
          } catch (e) {
            if (!firstErr) firstErr = { name: sheets[i].name, msg: e.message };
            if (!first) first = { name: sheets[i].name, parsed: { rows: [], maxCol: 0 }, error: e.message };
          }
        }
        // 每张表都读失败：把真实原因抛出去，别伪装成"没有数据行"
        if (allErr && firstErr) throw new Error('「' + firstErr.name + '」读取失败：' + firstErr.msg);
        return first || { name: null, parsed: { rows: [], maxCol: 0 } };
      }
    };
  }

  /* ---------------- csv ---------------- */

  function parseCsv(text) {
    text = text.replace(/^\uFEFF/, '');
    var firstLine = text.split(/\r?\n/)[0] || '';
    var counts = { ',': (firstLine.match(/,/g) || []).length, ';': (firstLine.match(/;/g) || []).length, '\t': (firstLine.match(/\t/g) || []).length };
    var delim = ',';
    if (counts['\t'] > counts[','] && counts['\t'] >= counts[';']) delim = '\t';
    else if (counts[';'] > counts[',']) delim = ';';

    var rows = [], row = [], cur = '', inQ = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cur += '"'; i++; }
          else inQ = false;
        } else cur += ch;
      } else {
        if (ch === '"') inQ = true;
        else if (ch === delim) { row.push(cur); cur = ''; }
        else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
        else if (ch === '\r') { }
        else cur += ch;
      }
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.map(function (r) {
      return r.map(function (c) {
        var s = c.trim();
        if (s === '') return '';
        if (/^-?\d+(\.\d+)?$/.test(s) && s.length < 16) return Number(s);
        return s;
      });
    });
  }

  /* ---------------- 数值显示 ---------------- */

  function fmtCell(v, type) {
    if (v === null || v === undefined || v === '') return '';
    if (typeof v === 'number') {
      if (Number.isInteger(v) && Math.abs(v) < 1e15) return v.toLocaleString('zh-CN');
      return v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    return String(v);
  }

  function fmtAmount(v) {
    if (typeof v !== 'number') return '';
    return v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /* ---------------- xlsx 导出 ---------------- */

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function zipStore(files) {
    // files: [{name, data(Uint8Array)}]
    var chunks = [], central = [], offset = 0;
    var enc = new TextEncoder();
    files.forEach(function (f) {
      var nameB = enc.encode(f.name), data = f.data, crc = crc32(data);
      var lh = new Uint8Array(30 + nameB.length);
      var dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true); dv.setUint16(6, 0, true); dv.setUint16(8, 0, true);
      dv.setUint16(10, 0, true); dv.setUint16(12, 0x21, true);
      dv.setUint32(14, crc, true); dv.setUint32(18, data.length, true); dv.setUint32(22, data.length, true);
      dv.setUint16(26, nameB.length, true); dv.setUint16(28, 0, true);
      lh.set(nameB, 30);
      chunks.push(lh, data);
      var ch = new Uint8Array(46 + nameB.length);
      var dv2 = new DataView(ch.buffer);
      dv2.setUint32(0, 0x02014b50, true);
      dv2.setUint16(4, 20, true); dv2.setUint16(6, 20, true);
      dv2.setUint16(8, 0, true); dv2.setUint16(10, 0, true);
      dv2.setUint16(12, 0, true); dv2.setUint16(14, 0x21, true);
      dv2.setUint32(16, crc, true); dv2.setUint32(20, data.length, true); dv2.setUint32(24, data.length, true);
      dv2.setUint16(28, nameB.length, true);
      dv2.setUint32(42, offset, true);
      ch.set(nameB, 46);
      central.push(ch);
      offset += lh.length + data.length;
    });
    var cdSize = central.reduce(function (a, c) { return a + c.length; }, 0);
    var end = new Uint8Array(22);
    var dve = new DataView(end.buffer);
    dve.setUint32(0, 0x06054b50, true);
    dve.setUint16(8, files.length, true); dve.setUint16(10, files.length, true);
    dve.setUint32(12, cdSize, true); dve.setUint32(16, offset, true);
    var total = offset + cdSize + 22;
    var out = new Uint8Array(total), pos = 0;
    chunks.forEach(function (c) { out.set(c, pos); pos += c.length; });
    central.forEach(function (c) { out.set(c, pos); pos += c.length; });
    out.set(end, pos);
    return out;
  }

  function escXml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function colName(n) {
    var s = '';
    n = n + 1;
    while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }

  /** 生成 sheet xml：rows = [[cell...]]，第一行为表头（加粗）
   *  sheet.titleRows = {行号(0基): true} 用块标题样式；sheet.merges = [{r, c1, c2}] 合并单元格
   */
  function sheetXml(sheet) {
    var rows = sheet.rows, widths = sheet.widths || [];
    var titleRows = sheet.titleRows || {};
    var cols = widths.length ? '<cols>' + widths.map(function (w, i) {
      return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
    }).join('') + '</cols>' : '';
    var body = rows.map(function (r, ri) {
      var cells = r.map(function (v, ci) {
        var ref = colName(ci) + (ri + 1);
        if (v === null || v === undefined || v === '') return '';
        var style = ri === 0 ? ' s="1"' : (titleRows[ri] ? ' s="2"' : '');
        if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + style + '><v>' + v + '</v></c>';
        return '<c r="' + ref + '"' + style + ' t="inlineStr"><is><t xml:space="preserve">' + escXml(v) + '</t></is></c>';
      }).join('');
      return '<row r="' + (ri + 1) + '"' + (ri === 0 ? ' ht="20" customHeight="1"' : '') + '>' + cells + '</row>';
    }).join('');
    var merges = (sheet.merges || []).map(function (m) {
      return '<mergeCell ref="' + colName(m.c1) + (m.r + 1) + ':' + colName(m.c2) + (m.r + 1) + '"/>';
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"' + (sheet.freeze === false ? '' : '') + '>' +
      (sheet.freeze === false ? '' : '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>') +
      '</sheetView></sheetViews>' +
      cols + '<sheetData>' + body + '</sheetData>' +
      (merges ? '<mergeCells count="' + (sheet.merges || []).length + '">' + merges + '</mergeCells>' : '') +
      '</worksheet>';
  }

  /**
   * 导出多工作表 xlsx
   * @param sheets [{name, rows, widths, freeze}]
   * @returns Uint8Array
   */
  function buildXlsx(sheets) {
    var enc = new TextEncoder();
    var n = sheets.length;
    var files = [];
    var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets.map(function (s, i) {
        return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
      }).join('') + '</Types>';
    files.push({ name: '[Content_Types].xml', data: enc.encode(ct) });
    files.push({
      name: '_rels/.rels', data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>')
    });
    files.push({
      name: 'xl/workbook.xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets>' + sheets.map(function (s, i) {
          return '<sheet name="' + escXml(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
        }).join('') + '</sheets></workbook>')
    });
    files.push({
      name: 'xl/_rels/workbook.xml.rels', data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets.map(function (s, i) {
          return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
        }).join('') +
        '<Relationship Id="rId' + (n + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>')
    });
    files.push({
      name: 'xl/styles.xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="2"><font><sz val="11"/><name val="微软雅黑"/></font>' +
        '<font><b/><sz val="11"/><name val="微软雅黑"/></font></fonts>' +
        '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFF2F4F7"/><bgColor indexed="64"/></patternFill></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>' +
        '</styleSheet>')
    });
    sheets.forEach(function (s, i) {
      files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: enc.encode(sheetXml(s)) });
    });
    return zipStore(files);
  }

  return {
    hashStr: hashStr,
    mulberry32: mulberry32,
    rngFor: rngFor,
    seededShuffle: seededShuffle,
    parseMonth: parseMonth,
    monthLabel: monthLabel,
    monthShort: monthShort,
    serialToStr: serialToStr,
    detectType: detectType,
    toHalfWidth: toHalfWidth,
    buildKey: buildKey,
    findCol: findCol,
    suggestKey: suggestKey,
    suggestMonthCol: suggestMonthCol,
    groupVouchers: groupVouchers,
    drawVouchers: drawVouchers,
    monthBuckets: monthBuckets,
    algoAlloc: algoAlloc,
    stratPick: stratPick,
    amountSeries: amountSeries,
    pct: pct,
    openXlsx: openXlsx,
    parseCsv: parseCsv,
    fmtCell: fmtCell,
    fmtAmount: fmtAmount,
    buildXlsx: buildXlsx,
    colName: colName,
    PATTERNS: PATTERNS
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = WBCore;
