/* ============================================================
 * 抽凭工作台 · 界面逻辑
 * ============================================================ */
(function () {
  'use strict';
  var C = WBCore;

  /* ---------------- 小工具 ---------------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function nf(n) { return (n || 0).toLocaleString('zh-CN'); }
  function uid() { return Math.random().toString(36).slice(2, 9); }
  function pad3(n) { return ('00' + n).slice(-3); }
  function p2(n) { return ('0' + n).slice(-2); }
  function stamp() {
    var d = new Date();
    function p(n) { return ('0' + n).slice(-2); }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
  }
  function timeLabel(ts) {
    var d = new Date(ts);
    function p(n) { return ('0' + n).slice(-2); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function debounce(fn, ms) {
    var t;
    return function () {
      var a = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, a); }, ms);
    };
  }
  function toast(msg, kind, ms) {
    var box = $('#toasts');
    var d = document.createElement('div');
    d.className = 'toast ' + (kind || '');
    d.textContent = msg;
    box.appendChild(d);
    setTimeout(function () {
      d.style.transition = 'opacity .2s, transform .2s';
      d.style.opacity = 0; d.style.transform = 'translateY(6px)';
      setTimeout(function () { d.remove(); }, 220);
    }, ms || 2600);
  }
  function withFocus(cb) {
    var a = document.activeElement, id = a && a.id, ss = null, se = null;
    if (a && 'selectionStart' in a) { ss = a.selectionStart; se = a.selectionEnd; }
    cb();
    if (id) {
      var el = document.getElementById(id);
      if (el) {
        el.focus();
        try { if (ss != null) el.setSelectionRange(ss, se); } catch (e) { }
      }
    }
  }

  /* ---------------- 状态 ---------------- */
  var S = {
    tab: 'data',
    lists: [],
    activeId: null,
    loaded: false,
    // 全局筛选组库：跨清单共用，组条件按「列名」存，换清单按名匹配
    glib: { groups: [], cats: [] },
    ui: {
      page: 1, pageSize: 100, sortCol: null, sortDir: 1,
      search: '', sel: new Set(), poolOpen: {}, poolQuery: '', expOpen: {},
      draftCond: { col: -1, op: '', v1: '', v2: '', vIn: '' },
      groupName: '', groupCat: null, addOpen: false, addTo: '',
      glibQuery: '', glibCat: '', glibFold: {}
    },
    sm: {
      scope: 'filtered', n: 10, coverage: false, months: null,
      minPerMonth: 1, seed: '', excludePool: true,
      amtOn: false, amtTopPct: 25, amtQuotaN: 0, amtGroup: 'row',   // v1.0 大金额覆盖：名额填个数；金额按哪一组
      coverDims: []   // v1.2 类别覆盖：[{id, col, values:[{id, text, min}]}]
    },
    lastRun: {},
    popover: null
  };

  function active() {
    for (var i = 0; i < S.lists.length; i++) if (S.lists[i].id === S.activeId) return S.lists[i];
    return null;
  }
  function lstate(l) {
    if (!l.ui) l.ui = { page: 1, pageSize: 100, sortCol: null, sortDir: 1, search: '', sel: [] };
    return l.ui;
  }

  /* ---------------- 派生数据 ---------------- */
  function rebuildDerived(l) {
    var rows = l.rows, n = rows.length, i;
    var keys = new Array(n), months = new Array(n);
    var kc = l.key.cols || [];
    var opt = {
      sep: l.key.sep, trim: l.key.trim !== false, fullwidth: !!l.key.fullwidth,
      upper: !!l.key.upper, pad: l.key.pad || 0, padCol: l.key.padCol,
      periodCol: l.key.periodCol
    };
    for (i = 0; i < n; i++) keys[i] = C.buildKey(rows[i], kc, opt);
    var mc = l.monthCol;
    if (mc != null && mc >= 0) {
      var map = l.monthMap || {};
      for (i = 0; i < n; i++) {
        var raw = rows[i][mc];
        var m = C.parseMonth(raw);
        if (!m && map[String(raw)]) {
          var mv = map[String(raw)];
          if (mv !== '__skip__') m = mv;
        }
        months[i] = m || null;
      }
    } else {
      for (i = 0; i < n; i++) months[i] = null;
    }
    var idx = [];
    for (i = 0; i < n; i++) idx.push(i);
    var g = C.groupVouchers(idx, function (i2) { return keys[i2]; }, function (i2) { return months[i2]; });
    var byKey = new Map();
    g.vouchers.forEach(function (v) { byKey.set(v.key, v); });
    // 月份凭证数
    var mc2 = {};
    g.vouchers.forEach(function (v) {
      var k = v.month || '__none__';
      mc2[k] = (mc2[k] || 0) + 1;
    });
    l._c = {
      keys: keys, months: months, byKey: byKey,
      voucherList: g.vouchers, stats: g.stats, monthCounts: mc2,
      _sig: sigKey(l), _fsig: null, _fidx: null, _fv: null
    };
  }

  function sigKey(l) {
    return JSON.stringify([l.key, l.monthCol, l.monthMap || {}]);
  }

  function ensureDerived(l) {
    if (!l._c || l._c._sig !== sigKey(l)) rebuildDerived(l);
    return l._c;
  }

  /* ---------------- 筛选 ---------------- */
  var OPS = {
    text: [['contains', '包含'], ['ncontains', '不包含'], ['eq', '等于'], ['ne', '不等于'], ['starts', '开头是'], ['ends', '结尾是'], ['in', '在列表中'], ['empty', '为空'], ['nempty', '不为空']],
    number: [['eq', '='], ['ne', '≠'], ['gt', '>'], ['gte', '≥'], ['lt', '<'], ['lte', '≤'], ['between', '介于'], ['empty', '为空'], ['nempty', '不为空']],
    date: [['eq', '='], ['before', '早于'], ['after', '晚于'], ['between', '介于'], ['empty', '为空'], ['nempty', '不为空']]
  };
  var NIL_OPS = { empty: 1, nempty: 1 };
  var OPLABEL = {};
  Object.keys(OPS).forEach(function (t) { OPS[t].forEach(function (p) { OPLABEL[p[0]] = p[1]; }); });

  function opsFor(type) { return OPS[type] || OPS.text; }

  function isEmptyVal(v) { return v === null || v === undefined || String(v).trim() === ''; }

  /* 「在列表中」的值：优先用数组（值本身可能含逗号/分号，如核算维度 "客商:A; 状态:未结算"） */
  function inVals(c) {
    if (c.vals && c.vals.length) return c.vals;
    return String(c.v || '').split(/[,，;；\n]/).map(function (s) { return s.trim(); }).filter(function (s) { return s !== ''; });
  }

  /* col = -1 是 PwC编号（虚拟列）：值不在 row 里，由 keyVal 传入（keys[行号]） */
  function condMatch(row, cond, l, keyVal) {
    var v = cond.col === -1 ? keyVal : row[cond.col];
    var type = l.types[cond.col] || 'text';
    var op = cond.op;
    if (op === 'empty') return isEmptyVal(v);
    if (op === 'nempty') return !isEmptyVal(v);
    if (op === 'in' || op === 'nin') {
      var arr = inVals(cond);
      if (!arr.length) return true;
      var hit = arr.some(function (a) { return String(v).trim() === a; });
      return op === 'in' ? hit : !hit;
    }
    if (type === 'number') {
      var a = Number(v);
      if (isEmptyVal(v) || !isFinite(a)) return false;
      var b = Number(cond.v), c2 = Number(cond.v2);
      switch (op) {
        case 'eq': return a === b;
        case 'ne': return a !== b;
        case 'gt': return a > b;
        case 'gte': return a >= b;
        case 'lt': return a < b;
        case 'lte': return a <= b;
        case 'between': return a >= b && a <= c2;
      }
      return true;
    }
    var s = String(v == null ? '' : v).toLowerCase();
    var t = String(cond.v == null ? '' : cond.v).toLowerCase();
    switch (op) {
      case 'eq': return s === t;
      case 'ne': return s !== t;
      case 'contains': return s.indexOf(t) >= 0;
      case 'ncontains': return s.indexOf(t) < 0;
      case 'starts': return s.indexOf(t) === 0;
      case 'ends': return s.lastIndexOf(t) === s.length - t.length && t.length > 0;
      case 'before': return s !== '' && s < t;
      case 'after': return s !== '' && s > t;
      case 'between': return s !== '' && s >= t && s <= String(cond.v2 || '').toLowerCase();
    }
    return true;
  }

  function fsig(l) {
    var u = lstate(l);
    return JSON.stringify([l.filters, u.search]);
  }

  /* ---- 条件组合（v0.7）---- */
  function actConds(list) {
    return (list || []).filter(function (c) { return c.on !== false; });
  }
  /* 一组条件对「一行」判定：AND = 全中，OR = 中其一；空组视为不约束 */
  function condsHit(row, conds, logic, l, keyVal) {
    if (!conds.length) return true;
    var j;
    if (logic === 'OR') {
      for (j = 0; j < conds.length; j++) if (condMatch(row, conds[j], l, keyVal)) return true;
      return false;
    }
    for (j = 0; j < conds.length; j++) if (!condMatch(row, conds[j], l, keyVal)) return false;
    return true;
  }
  function rowHasText(row, q) {
    for (var k = 0; k < row.length; k++) {
      if (row[k] != null && String(row[k]).toLowerCase().indexOf(q) >= 0) return true;
    }
    return false;
  }
  /* 当前生效的凭证级组：用户组 + 隐式的行条件组（表头筛选产出的条件在这里仍要收窄范围） */
  function vgroupsActive(l) {
    var out = [];
    (l.filters.vgroups || []).forEach(function (g) {
      if (g.on === false) return;
      var cs = actConds(g.conds);
      if (!cs.length) return;
      out.push({ id: g.id, name: g.name, logic: g.logic === 'OR' ? 'OR' : 'AND', conds: cs });
    });
    var rc = actConds(l.filters.conds);
    if (rc.length) out.push({ id: '__row__', logic: l.filters.logic === 'OR' ? 'OR' : 'AND', conds: rc, implicit: true });
    return out;
  }
  function filterMode(l) { return l.filters.mode === 'voucher' ? 'voucher' : 'row'; }

  function filteredIdx(l) {
    var c = ensureDerived(l);
    var u = lstate(l);
    var sig = fsig(l);
    if (c._fsig === sig && c._fidx) return c._fidx;
    var rows = l.rows, n = rows.length, i;
    var months = l.filters.months || [];
    var q = (u.search || '').trim().toLowerCase();
    var mode = filterMode(l);
    var out = [], hits = null;

    function monthOk(ri) { return !months.length || months.indexOf(c.months[ri]) >= 0; }

    if (mode === 'voucher') {
      /* 按凭证：命中后保留该凭证全部行（月份/搜索只用来圈定候选凭证） */
      var groups = vgroupsActive(l);
      if (groups.length) hits = new Set();
      for (var vi = 0; vi < c.voucherList.length; vi++) {
        var vrows = c.voucherList[vi].rows, keep = [], a, ri;
        for (a = 0; a < vrows.length; a++) { ri = vrows[a]; if (monthOk(ri)) keep.push(ri); }
        if (!keep.length) continue;
        if (q) {
          var got = false;
          for (a = 0; a < keep.length; a++) { if (rowHasText(rows[keep[a]], q)) { got = true; break; } }
          if (!got) continue;
        }
        var all = true;
        for (var gi = 0; gi < groups.length; gi++) {
          var g = groups[gi], found = false;
          for (a = 0; a < keep.length; a++) {
            if (condsHit(rows[keep[a]], g.conds, g.logic, l, c.keys[keep[a]])) { hits.add(keep[a]); found = true; }
          }
          if (!found) { all = false; break; }
        }
        if (!all) continue;
        for (a = 0; a < keep.length; a++) out.push(keep[a]);
      }
    } else {
      var rconds = actConds(l.filters.conds);
      var rlogic = l.filters.logic === 'OR' ? 'OR' : 'AND';
      for (i = 0; i < n; i++) {
        if (!monthOk(i)) continue;
        if (!condsHit(rows[i], rconds, rlogic, l, c.keys[i])) continue;
        if (q && !rowHasText(rows[i], q)) continue;
        out.push(i);
      }
    }
    c._fidx = out; c._fsig = sig; c._fv = null; c._vhits = hits;
    return out;
  }

  function filteredSorted(l) {
    var idx = filteredIdx(l).slice();
    var u = lstate(l);
    if (u.sortCol != null && u.sortCol !== -2) {
      var col = u.sortCol, dir = u.sortDir, type = col >= 0 ? l.types[col] : 'text';
      idx.sort(function (a, b) {
        var va = col >= 0 ? l.rows[a][col] : l._c.keys[a];
        var vb = col >= 0 ? l.rows[b][col] : l._c.keys[b];
        var r;
        if (type === 'number') {
          var na = Number(va), nb = Number(vb);
          var ia = isFinite(na), ib = isFinite(nb);
          if (!ia && !ib) r = 0; else if (!ia) r = 1; else if (!ib) r = -1; else r = na - nb;
        } else {
          r = String(va == null ? '' : va).localeCompare(String(vb == null ? '' : vb), 'zh-CN');
        }
        return r * dir;
      });
    }
    return idx;
  }

  function filteredVouchers(l) {
    var c = ensureDerived(l);
    var sig = fsig(l);
    if (c._fv && c._fv._sig === sig) return c._fv;
    var idx = filteredIdx(l);
    var g = C.groupVouchers(idx, function (i) { return c.keys[i]; }, function (i) { return c.months[i]; });
    g._sig = sig;
    c._fv = g;
    return g;
  }

  /* ---------------- 抽样集 ---------------- */
  function poolSet(l) {
    if (!l._poolSet) l._poolSet = new Set((l.pool || []).map(function (p) { return p.key; }));
    return l._poolSet;
  }
  function invalidatePool(l) { l._poolSet = null; }

  function addVouchers(l, keys, source, batchId, repsMap) {
    var ps = poolSet(l);
    var added = 0;
    keys.forEach(function (k) {
      if (ps.has(k)) return;
      l.pool.push({
        key: k, source: source, batchId: batchId || null, at: Date.now(),
        reps: (repsMap && repsMap[k]) || []
      });
      ps.add(k);
      added++;
    });
    return added;
  }

  function removeVoucher(l, key) {
    l.pool = l.pool.filter(function (p) { return p.key !== key; });
    invalidatePool(l);
  }

  function poolRows(l) {
    var c = ensureDerived(l), sum = 0;
    (l.pool || []).forEach(function (p) {
      var v = c.byKey.get(p.key);
      if (v) sum += v.rows.length;
    });
    return sum;
  }

  /* ---------------- 持久化 ---------------- */
  var DB = (function () {
    var p = null;
    function open() {
      if (p) return p;
      p = new Promise(function (res, rej) {
        var rq = indexedDB.open('sampling-workbench', 1);
        rq.onupgradeneeded = function () {
          if (!rq.result.objectStoreNames.contains('kv')) rq.result.createObjectStore('kv');
        };
        rq.onsuccess = function () { res(rq.result); };
        rq.onerror = function () { rej(rq.error); };
      });
      return p;
    }
    return {
      set: function (k, v) {
        return open().then(function (db) {
          return new Promise(function (res, rej) {
            var tx = db.transaction('kv', 'readwrite');
            tx.objectStore('kv').put(v, k);
            tx.oncomplete = res;
            tx.onerror = function () { rej(tx.error); };
          });
        });
      },
      get: function (k) {
        return open().then(function (db) {
          return new Promise(function (res, rej) {
            var tx = db.transaction('kv', 'readonly');
            var rq = tx.objectStore('kv').get(k);
            rq.onsuccess = function () { res(rq.result); };
            rq.onerror = function () { rej(rq.error); };
          });
        });
      },
      del: function (k) {
        return open().then(function (db) {
          return new Promise(function (res, rej) {
            var tx = db.transaction('kv', 'readwrite');
            tx.objectStore('kv').delete(k);
            tx.oncomplete = res;
            tx.onerror = function () { rej(tx.error); };
          });
        });
      }
    };
  })();

  // 元数据（筛选/抽样集/批次）与行数据分开存：改筛选不必重写整份数据
  async function persist() {
    try {
      var metas = S.lists.map(function (l) {
        var o = {};
        Object.keys(l).forEach(function (k) {
          if (k.charAt(0) !== '_' && k !== 'rows') o[k] = l[k];
        });
        o.rowCount = l.rows.length;
        return o;
      });
      await DB.set('meta', metas);
      await DB.set('glib', { groups: S.glib.groups, cats: S.glib.cats, at: Date.now() });
      for (var i = 0; i < S.lists.length; i++) {
        var l = S.lists[i];
        if (l._rowsDirty) { await DB.set('rows:' + l.id, l.rows); l._rowsDirty = false; }
      }
    } catch (e) { console.warn('保存失败', e); }
  }
  var saveSoon = debounce(persist, 700);

  /* ============================================================
   * 渲染：顶栏 / 侧栏
   * ============================================================ */
  function renderTop() {
    var l = active();
    var meta = $('#topMeta');
    if (!l) {
      meta.innerHTML = '<span>未选择清单</span>';
      var eb = $('#btnExport');
      if (eb) eb.disabled = true;
      return;
    }
    var c = ensureDerived(l);
    var fv = filteredVouchers(l);
    meta.innerHTML =
      '<span>' + esc(l.name) + '</span><i class="sep"></i>' +
      '<span>行 <b>' + nf(l.rows.length) + '</b></span>' +
      '<span>凭证 <b>' + nf(c.stats.voucherCount) + '</b></span><i class="sep"></i>' +
      '<span>筛选后 <b>' + nf(fv.stats.rowCount) + '</b> 行 / <b>' + nf(fv.stats.voucherCount) + '</b> 凭证</span>';
    $('#btnExport').disabled = !(l.pool && l.pool.length);
  }

  /* v1.0：清单固定按名称升序——英文 / 数字开头的排在前，中文按拼音首字母。
   * 不能只靠 localeCompare('zh-Hans-CN')：实测 ICU 下拉丁字母会排到汉字之后，
   * 与需求文档 §7 第 57 项「英文 / 数字在前」不符，所以先把首字符分类再比。 */
  function listNameAsc(a, b) {
    var x = String(a.name || ''), y = String(b.name || '');
    var kx = /^[A-Za-z0-9]/.test(x) ? 0 : 1, ky = /^[A-Za-z0-9]/.test(y) ? 0 : 1;
    if (kx !== ky) return kx - ky;
    var c = x.localeCompare(y, 'zh-Hans-CN');
    if (c) return c;
    return x < y ? -1 : (x > y ? 1 : 0);   /* 排序等价时按码位兜底，保证顺序稳定 */
  }

  function renderSidebar() {
    var box = $('#listItems');
    if (!S.lists.length) {
      box.innerHTML = '<div class="empty-hint">还没有清单。<br>点击右上角 <b>＋</b> 上传合同台账或序时账。</div>';
      return;
    }
    var sorted = S.lists.slice().sort(listNameAsc);
    box.innerHTML = sorted.map(function (l) {
      var c = ensureDerived(l);
      var np = (l.pool || []).length;
      return '<div class="list-item' + (l.id === S.activeId ? ' active' : '') + '" data-act="pick-list" data-id="' + l.id + '">' +
        '<div class="list-name">' + esc(l.name) + '</div>' +
        '<div class="list-sub"><span>' + nf(l.rows.length) + ' 行</span><span>' + nf(c.stats.voucherCount) + ' 凭证</span>' +
        (np ? '<span class="b">样本 ' + nf(np) + '</span>' : '') + '</div>' +
        '<div class="list-tools">' +
        '<button class="icon-btn" data-act="append-data" data-id="' + l.id + '" title="追加数据（合并同表头文件）">⊕</button>' +
        '<button class="icon-btn" data-act="rename-list" data-id="' + l.id + '" title="重命名">✎</button>' +
        '<button class="icon-btn" data-act="del-list" data-id="' + l.id + '" title="删除清单">🗑</button>' +
        '</div></div>';
    }).join('');
  }

  /* ============================================================
   * 渲染：数据表
   * ============================================================ */
  function typeDot(t) { return t === 'number' ? '数' : t === 'date' ? '日' : '文'; }

  function visibleCols(l) {
    var hid = l.hidden || [];
    var out = [];
    for (var i = 0; i < l.headers.length; i++) if (hid.indexOf(i) < 0) out.push(i);
    return out;
  }

  function colFilterCount(l, ci) {
    return (l.filters.conds || []).filter(function (c) { return c.col === ci && c.on !== false; }).length;
  }

  var _mc = null;
  function measureText(str, bold) {
    if (!_mc) _mc = document.createElement('canvas').getContext('2d');
    _mc.font = (bold ? '600 ' : '') + '12px "Microsoft YaHei","PingFang SC",system-ui,sans-serif';
    return _mc.measureText(String(str == null ? '' : str)).width;
  }

  /* 自动测宽：表头 + 前 120 行取样；文本列 300px、数值列 150px 封顶（默认不撑开） */
  function autoWidths(l, cols, sampleIdx) {
    var key = cols.join(',') + '|' + l.rows.length + '|' + l.types.join(',');
    if (l._cw && l._cw.k === key) return l._cw.w;
    var widths = [], rows = l.rows;
    var sample = sampleIdx && sampleIdx.length ? sampleIdx.slice(0, 120) : [];
    if (!sample.length) for (var k = 0; k < Math.min(rows.length, 120); k++) sample.push(k);
    cols.forEach(function (ci) {
      var t = l.types[ci];
      var w = measureText(l.headers[ci], true) + 60;
      var cap = t === 'number' ? 150 : 300;
      for (var i = 0; i < sample.length; i++) {
        var v = rows[sample[i]][ci];
        if (v == null || v === '') continue;
        var disp = t === 'number' ? C.fmtCell(v, t) : String(v);
        var tw = measureText(disp.length > 60 ? disp.slice(0, 60) : disp) + 18;
        if (tw > w) w = tw;
        if (w >= cap) { w = cap; break; }
      }
      widths.push(Math.round(Math.min(Math.max(w, 58), cap)));
    });
    l._cw = { k: key, w: widths };
    return widths;
  }
  /* 生效列宽 = 手动值优先（v0.7 可拖拽），否则自动值 */
  function colWidths(l, cols, sampleIdx) {
    var aw = autoWidths(l, cols, sampleIdx);
    var mw = l.widths || {};
    return aw.map(function (w, i) {
      var m = mw[cols[i]];
      return m ? m : w;
    });
  }
  function autofitWidth(l, ci) {
    var rows = l.rows, t = l.types[ci], n = rows.length;
    var w = measureText(l.headers[ci], true) + 60;
    var cap = 600, step = Math.max(1, Math.floor(n / 500));
    for (var i = 0; i < n && i < 500 * step; i += step) {
      var v = rows[i][ci];
      if (v == null || v === '') continue;
      var disp = t === 'number' ? C.fmtCell(v, t) : String(v);
      var tw = measureText(disp.length > 90 ? disp.slice(0, 90) : disp) + 20;
      if (tw > w) w = tw;
      if (w >= cap) { w = cap; break; }
    }
    return Math.round(Math.min(Math.max(w, 58), cap));
  }

  /** v1.3：一行的单元格 HTML（数据表与折叠视图共用） */
  function dataCellsHTML(l, row, cols) {
    return cols.map(function (ci) {
      var v = row[ci];
      var t = l.types[ci];
      var cls = t === 'number' ? 'num' : (ci === 0 ? 'mono' : '');
      var disp = t === 'number' ? C.fmtCell(v, t) : (v == null ? '' : String(v));
      return '<td class="' + cls + '" title="' + esc(disp) + '">' + esc(disp) + '</td>';
    }).join('');
  }

  /** v1.3：这几行里金额最大的那一行（并列取原表行号小的） */
  function repRowOfRows(l, rows) {
    if (!rows.length) return -1;
    var best = rows[0], bestAmt = -Infinity;
    rows.forEach(function (ri) {
      var a = rowAmount(l, ri);
      if (a > bestAmt) { bestAmt = a; best = ri; }
    });
    return best;
  }

  /** v1.3：这张凭证在指定的几组里命中的行（只看本条件用） */
  function foldRowsOf(l, v, onlyGs) {
    var c = ensureDerived(l);
    var out = [];
    onlyGs.forEach(function (g) {
      var conds = actConds(g.conds);
      v.rows.forEach(function (ri) {
        if (out.indexOf(ri) >= 0) return;
        if (condsHit(l.rows[ri], conds, g.logic, l, c.keys[ri])) out.push(ri);
      });
    });
    return out;
  }

  function selBarHTML(sel) {
    if (!sel.length) return '<span class="chip">勾选行后可按凭证加入抽样集</span>';
    return '<button class="btn sm" data-act="clear-sel">取消选择</button>' +
      '<button class="btn sm primary" data-act="add-pool">加入抽样集（' + sel.length + ' 行）</button>';
  }
  function syncSelBar(l) {
    var box = document.getElementById('selActions');
    if (box) box.innerHTML = selBarHTML(lstate(l).sel);
  }

  function renderStageData() {
    var l = active();
    var stage = $('#stageData');
    if (!l) {
      stage.innerHTML = '<div class="blank"><div class="ico">▤</div><b>先上传一份清单</b>' +
        '<div class="steps">支持 xlsx / csv<br>上传后可设置 PwC 编号、筛选、抽凭</div>' +
        '<button class="btn primary lg" data-act="add-list">上传清单</button></div>';
      return;
    }
    var c = ensureDerived(l);
    var u = lstate(l);
    var fv = filteredVouchers(l);
    var idx = filteredSorted(l);
    var cols = visibleCols(l);
    var ps = poolSet(l);
    var sel = u.sel || [];
    var hidN = (l.hidden || []).length;
    var vmode = filterMode(l) === 'voucher';
    var vhits = vmode ? c._vhits : null;
    /* v1.3：任一组打开「只看本条件」→ 只显示这些组命中的分录，并按凭证折叠（一凭证一行） */
    var allGs = l.filters.vgroups || [];
    var onlyGs = vmode ? allGs.filter(function (g) {
      return g.on !== false && g.only && actConds(g.conds).length;
    }) : [];
    var foldMode = onlyGs.length > 0;
    var total, pages, pageIdx;
    if (foldMode) {
      var vlist = fv.vouchers.slice();
      if (u.sortCol != null && u.sortCol !== -2) {
        var scol = u.sortCol, sdir = u.sortDir;
        vlist.sort(function (a, b) {
          var ra = a.rows[0], rb = b.rows[0];
          var va = scol === -1 ? c.keys[ra] : l.rows[ra][scol];
          var vb = scol === -1 ? c.keys[rb] : l.rows[rb][scol];
          var rr;
          if (typeof va === 'number' && typeof vb === 'number') rr = va - vb;
          else rr = String(va == null ? '' : va).localeCompare(String(vb == null ? '' : vb), 'zh-CN');
          if (rr === 0) rr = a.key < b.key ? -1 : (a.key > b.key ? 1 : 0);
          return sdir > 0 ? rr : -rr;
        });
      }
      total = vlist.length;
      pages = Math.max(1, Math.ceil(total / u.pageSize));
      if (u.page > pages) u.page = pages;
      var fstart = (u.page - 1) * u.pageSize;
      pageIdx = vlist.slice(fstart, fstart + u.pageSize);
    } else {
      total = idx.length;
      pages = Math.max(1, Math.ceil(total / u.pageSize));
      if (u.page > pages) u.page = pages;
      var start = (u.page - 1) * u.pageSize;
      pageIdx = idx.slice(start, start + u.pageSize);
    }

    var html = '';
    html += '<div class="toolbar">' +
      '<span class="chip acc">筛选后 <b>' + nf(total) + '</b>' + (foldMode ? ' 个凭证' : ' 行') + '</span>' +
      (foldMode ? '' : '<span class="chip">凭证 <b>' + nf(fv.stats.voucherCount) + '</b></span>') +
      ((l.pool || []).length ? '<button class="chip" data-act="goto-pool" style="cursor:pointer">样本 <b>' + nf(l.pool.length) + '</b> 凭证 ›</button>' : '') +
      (total !== l.rows.length ? '<span class="chip warn">总 ' + nf(l.rows.length) + ' 行</span>' : '') +
      (hidN ? '<button class="chip hide-chip" data-act="show-all-cols" title="点击全部显示">已隐藏 ' + hidN + ' 列 · 全部显示</button>' : '') +
      '<div class="search-box"><input id="searchInput" placeholder="全文搜索：任意列包含…" value="' + esc(u.search) + '">' +
      (u.search ? '<button class="icon-btn clr" data-act="clear-search">×</button>' : '') + '</div>' +
      '<div class="spacer"></div>' +
      '<span id="selActions">' + selBarHTML(sel) + '</span>' +
      '<button class="btn sm" data-act="col-settings">列设置' + (hidN ? '（' + (l.headers.length - hidN) + '/' + l.headers.length + '）' : '') + '</button>' +
      '</div>';

    var widths = colWidths(l, cols, idx);
    var keyW = l.keyW || (function () {
      var w = measureText('PwC编号', true) + 34;
      for (var q = 0; q < Math.min(30, idx.length); q++) {
        var kw = measureText(c.keys[idx[q]]) + 34;
        if (kw > w) w = kw;
        if (w > 300) { w = 300; break; }
      }
      return Math.round(Math.min(Math.max(w, 130), 300));
    })();
    var totalW = 34 + keyW + widths.reduce(function (a, b) { return a + b; }, 0);
    html += '<div class="table-wrap" id="tableWrap"><table class="grid" data-base="' + totalW + '" style="table-layout:fixed;width:max(100%,' + totalW + 'px)">' +
      '<colgroup><col style="width:34px"><col id="colKey" style="width:' + keyW + 'px">' +
      widths.map(function (w, i) { return '<col data-col="' + cols[i] + '" style="width:' + w + 'px">'; }).join('') + '</colgroup><thead><tr>';
    html += '<th class="c-check"><input type="checkbox" id="checkPage"' + (pageIdx.length && pageIdx.every(function (i) { return sel.indexOf(i) >= 0; }) ? ' checked' : '') + '></th>';
    html += '<th class="c-key" data-thcol="-1"><div class="th-in"><span class="th-name">PwC编号</span>' +
      '<span class="type-dot">键</span>' +
      '<button class="funnel' + (u.sortCol === -1 ? ' on' : '') + '" data-act="hdr-menu" data-col="-1">▾</button></div>' +
      '<i class="col-rs" data-rs="key" title="拖动调整列宽，双击自适应"></i></th>';
    cols.forEach(function (ci) {
      var fc = colFilterCount(l, ci);
      var sorted = u.sortCol === ci ? (u.sortDir > 0 ? ' ↑' : ' ↓') : '';
      var manual = !!(l.widths && l.widths[ci]);
      html += '<th data-thcol="' + ci + '"><div class="th-in"><span class="th-name" title="' + esc(l.headers[ci]) + '">' + esc(l.headers[ci]) + sorted + '</span>' +
        '<span class="type-dot">' + typeDot(l.types[ci]) + '</span>' +
        '<button class="funnel' + (fc ? ' on' : '') + '" data-act="hdr-menu" data-col="' + ci + '">▾</button></div>' +
        '<i class="col-rs' + (manual ? ' manual' : '') + '" data-rs="' + ci + '" title="拖动调整列宽，双击自适应"></i></th>';
    });
    html += '</tr></thead><tbody>';

    if (!pageIdx.length) {
      html += '<tr><td colspan="' + (cols.length + 2) + '" style="text-align:center;color:#7d8794;height:120px;white-space:normal">当前条件下没有数据，请在右侧调整筛选条件</td></tr>';
    }
    if (foldMode) {
      /* v1.3：折叠视图——一凭证一行，点开看这张凭证命中的行 */
      var foldState = u.fold || {};
      pageIdx.forEach(function (v) {
        var rows = foldRowsOf(l, v, onlyGs);
        var open = !!foldState[v.key];
        var rep = repRowOfRows(l, rows);
        var key = v.key;
        var inPool = ps.has(key);
        var isSel = rep >= 0 && sel.indexOf(rep) >= 0;
        html += '<tr class="fold-row' + (open ? ' open' : '') + (inPool ? ' in-pool' : '') + '" data-act="fold-toggle" data-k="' + esc(key) + '">';
        html += '<td class="c-check"><input type="checkbox" data-act="row-check" data-row="' + rep + '"' + (isSel ? ' checked' : '') + '></td>';
        html += '<td class="c-key"><div class="key-cell">' +
          '<span class="fold-ar">' + (open ? '▾' : '▸') + '</span>' +
          (inPool ? '<i class="pool-flag" title="已在抽样集">✓</i>' : '') +
          '<span title="' + esc(key) + '">' + esc(key) + '</span>' +
          '<i class="fold-tag" title="这几组命中的分录数">' + rows.length + ' 行</i>' +
          onlyGs.map(function (g) { return '<i class="fold-tag" title="' + esc(vgroupName(l, g)) + '">组 ' + (allGs.indexOf(g) + 1) + '</i>'; }).join('') +
          '</div></td>';
        html += dataCellsHTML(l, l.rows[rep], cols);
        html += '</tr>';
        if (open) {
          rows.forEach(function (ri) {
            var isSel2 = sel.indexOf(ri) >= 0;
            html += '<tr class="fold-sub' + (isSel2 ? ' sel' : '') + '" data-row="' + ri + '">';
            html += '<td class="c-check"><input type="checkbox" data-act="row-check" data-row="' + ri + '"' + (isSel2 ? ' checked' : '') + '></td>';
            html += '<td class="c-key"><div class="key-cell"><span class="fold-ar">↳</span></div></td>';
            html += dataCellsHTML(l, l.rows[ri], cols);
            html += '</tr>';
          });
        }
      });
    } else {
      pageIdx.forEach(function (ri) {
        var row = l.rows[ri];
        var key = c.keys[ri];
        var inPool = ps.has(key);
        var isSel = sel.indexOf(ri) >= 0;
        var faint = vhits && !vhits.has(ri);
        html += '<tr class="' + (isSel ? 'sel ' : '') + (inPool ? 'in-pool' : '') + (faint ? 'v-faint' : '') + '" data-row="' + ri + '">';
        html += '<td class="c-check"><input type="checkbox" data-act="row-check" data-row="' + ri + '"' + (isSel ? ' checked' : '') + '></td>';
        html += '<td class="c-key"><div class="key-cell">' +
          (inPool ? '<i class="pool-flag" title="已在抽样集">✓</i>' : '') +
          '<span title="' + esc(key) + '">' + esc(key) + '</span>' +
          (faint ? '<i class="v-in" title="同一凭证内的其他分录">凭证内</i>' : '') +
          '</div></td>';
        html += dataCellsHTML(l, row, cols);
        html += '</tr>';
      });
    }
    html += '</tbody></table></div>';

    html += '<div class="pager">' +
      '<span>共 <b>' + nf(total) + '</b>' + (foldMode ? ' 个凭证' : ' 行') + ' · 第 ' + u.page + '/' + pages + ' 页</span>' +
      '<button class="btn sm" data-act="page" data-p="' + (u.page - 1) + '"' + (u.page <= 1 ? ' disabled' : '') + '>上一页</button>' +
      '<button class="btn sm" data-act="page" data-p="' + (u.page + 1) + '"' + (u.page >= pages ? ' disabled' : '') + '>下一页</button>' +
      '<div class="spacer"></div>' +
      '<span>每页</span><select id="pageSize">' +
      [50, 100, 200, 500].map(function (n) { return '<option value="' + n + '"' + (n === u.pageSize ? ' selected' : '') + '>' + n + '</option>'; }).join('') +
      '</select>' +
      '</div>';

    /* v1.1：横向位置也要接住——此前只接纵向，改一条筛选条件后表格就弹回最左边 */
    var sc0 = $('#tableWrap');
    var keepTop = sc0 ? sc0.scrollTop : 0;
    var keepLeft = sc0 ? sc0.scrollLeft : 0;
    stage.innerHTML = html;
    var sc = $('#tableWrap');
    if (sc) {
      sc.scrollTop = keepTop;
      sc.scrollLeft = keepLeft;
      if ((keepTop > 0 && sc.scrollTop !== keepTop) || (keepLeft > 0 && sc.scrollLeft !== keepLeft)) {
        requestAnimationFrame(function () {
          var s2 = $('#tableWrap');
          if (s2) { s2.scrollTop = keepTop; s2.scrollLeft = keepLeft; }
        });
      }
    }
  }

  /* ============================================================
   * 列宽拖拽（v0.7）
   * ============================================================ */
  var _rsDrag = null;

  function colElOf(table, key) {
    return key === 'key' ? table.querySelector('#colKey') : table.querySelector('col[data-col="' + key + '"]');
  }
  function tableReflow(table) {
    var sum = 0;
    Array.prototype.forEach.call(table.querySelectorAll('colgroup col'), function (c2) {
      sum += parseFloat(c2.style.width) || 0;
    });
    table.style.width = 'max(100%,' + Math.round(sum) + 'px)';
    return Math.round(sum);
  }

  function beginColResize(e, handle) {
    var l = active();
    if (!l) return;
    var table = handle.closest('table');
    if (!table) return;
    var key = handle.getAttribute('data-rs');
    var colEl = colElOf(table, key);
    if (!colEl) return;
    var w0 = Math.round(colEl.getBoundingClientRect().width);
    var x0 = e.clientX, cur = w0;
    var tip = document.createElement('div');
    tip.className = 'col-rs-tip';
    tip.textContent = w0 + 'px';
    document.body.appendChild(tip);
    document.body.classList.add('col-resizing');

    function paint(ev) {
      tip.style.left = (ev.clientX + 14) + 'px';
      tip.style.top = Math.max(8, ev.clientY - 26) + 'px';
      tip.textContent = cur + 'px';
    }
    paint(e);

    function move(ev) {
      cur = Math.round(Math.max(40, Math.min(600, w0 + ev.clientX - x0)));
      colEl.style.width = cur + 'px';
      tableReflow(table);
      paint(ev);
      ev.preventDefault();
    }
    function up() {
      document.removeEventListener('mousemove', move, true);
      document.removeEventListener('mouseup', up, true);
      document.body.classList.remove('col-resizing');
      tip.remove();
      _rsDrag = null;
      if (cur === w0) return;
      if (cur < 44) {
        colEl.style.width = w0 + 'px';
        tableReflow(table);
        return toast('太窄了。想收起这一列，请用表头的 ▾ → 「隐藏此列」', 'warn');
      }
      if (key === 'key') l.keyW = cur;
      else { if (!l.widths) l.widths = {}; l.widths[key] = cur; }
      var h = table.querySelector('i.col-rs[data-rs="' + key + '"]');
      if (h) h.classList.add('manual');
      saveSoon();
    }
    document.addEventListener('mousemove', move, true);
    document.addEventListener('mouseup', up, true);
  }

  function installColResize() {
    document.addEventListener('mousedown', function (e) {
      var h = e.target.closest ? e.target.closest('i.col-rs') : null;
      if (!h || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      _rsDrag = { at: Date.now() };
      beginColResize(e, h);
    }, true);
    document.addEventListener('dblclick', function (e) {
      var h = e.target.closest ? e.target.closest('i.col-rs') : null;
      if (!h) return;
      e.preventDefault();
      e.stopPropagation();
      var l = active();
      if (!l) return;
      var key = h.getAttribute('data-rs');
      var table = h.closest('table');
      var colEl = colElOf(table, key);
      if (!colEl) return;
      if (key === 'key') {
        l.keyW = null;
        render();
        return toast('PwC编号列宽已还原');
      }
      if (l.widths && l.widths[key]) {
        delete l.widths[key];
        h.classList.remove('manual');
        saveSoon(); render();
        toast('已还原为自动列宽');
      } else {
        if (!l.widths) l.widths = {};
        l.widths[key] = autofitWidth(l, +key);
        saveSoon(); render();
        toast('已按内容自适应：' + l.widths[key] + 'px');
      }
    }, true);
  }

  /* ============================================================
   * 渲染：筛选面板
   * ============================================================ */
  function condText(l, c) {
    var name = c.col === -1 ? 'PwC编号' : l.headers[c.col];
    if (NIL_OPS[c.op]) return '<span class="col">' + esc(name) + '</span> <span class="op">' + (OPLABEL[c.op]) + '</span>';
    if (c.op === 'between') {
      return '<span class="col">' + esc(name) + '</span> <span class="op">介于</span> <span class="val">' + esc(c.v) + ' ~ ' + esc(c.v2) + '</span>';
    }
    if (c.op === 'in' || c.op === 'nin') {
      var vs = inVals(c);
      var show = vs.length > 3 ? vs.slice(0, 3).join('、') + ' 等 ' + vs.length + ' 个' : vs.join('、');
      return '<span class="col">' + esc(name) + '</span> <span class="op">' + (OPLABEL[c.op] || c.op) + '</span> <span class="val">' + esc(show) + '</span>';
    }
    return '<span class="col">' + esc(name) + '</span> <span class="op">' + (OPLABEL[c.op] || c.op) + '</span> <span class="val">' + esc(c.v) + '</span>';
  }

  function autoGroupName(l) {
    if (filterMode(l) === 'voucher') {
      var vs = (l.filters.vgroups || []).filter(function (g) { return g.on !== false && actConds(g.conds).length; });
      if (!vs.length) return '';
      return vs.map(function (g) { return vgroupName(l, g); }).join(' + ').slice(0, 40);
    }
    var cs = (l.filters.conds || []).filter(function (c) { return c.on !== false; });
    if (!cs.length) return '';
    return cs.map(function (c) {
      var nm = c.col === -1 ? 'PwC编号' : l.headers[c.col];
      if (NIL_OPS[c.op]) return nm + OPLABEL[c.op];
      if (c.op === 'between') return nm + ' ' + c.v + '~' + c.v2;
      return nm + OPLABEL[c.op] + String(c.v).slice(0, 12);
    }).join(' + ').slice(0, 28);
  }

  /* ---- 条件存取：target = '' / '__row__' 表示行条件，否则是凭证级组 id ---- */
  function condsOf(l, target) {
    if (!target || target === '__row__') {
      if (!l.filters.conds) l.filters.conds = [];
      return l.filters.conds;
    }
    var g = vgOf(l, target);
    return g ? g.conds : null;
  }
  function vgOf(l, id) {
    return (l.filters.vgroups || []).filter(function (x) { return x.id === id; })[0] || null;
  }

  function condRowsHTML(l, conds, target) {
    return conds.map(function (cd, i) {
      return '<div class="cond' + (cd.on === false ? ' off' : '') + '">' +
        '<input class="cbox" type="checkbox" data-act="toggle-cond" data-i="' + i + '" data-g="' + esc(target) + '"' + (cd.on === false ? '' : ' checked') + '>' +
        '<div class="txt">' + condText(l, cd) + '</div>' +
        '<button class="del" data-act="del-cond" data-i="' + i + '" data-g="' + esc(target) + '" title="删除">×</button></div>';
    }).join('');
  }

  function draftFormHTML(l, target) {
    var d = S.ui.draftCond;
    if (d.col == null) d.col = -1;
    var colOpts = '<option value="-1"' + (d.col === -1 ? ' selected' : '') + '>PwC编号</option>' +
      l.headers.map(function (h, i) { return '<option value="' + i + '"' + (d.col === i ? ' selected' : '') + '>' + esc(h) + '</option>'; }).join('');
    var type = d.col === -1 ? 'text' : l.types[d.col];
    var ops = opsFor(type);
    if (!d.op || !ops.some(function (o) { return o[0] === d.op; })) d.op = ops[0][0];
    var opOpts = ops.map(function (o) { return '<option value="' + o[0] + '"' + (d.op === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('');
    return '<div class="cond-add">' +
      '<select id="condCol" data-act="draft-col">' + colOpts + '</select>' +
      '<div class="row2"><select id="condOp" data-act="draft-op" style="flex:1">' + opOpts + '</select></div>' +
      '<div id="condValWrap">' + condValInputs(type, d) + '</div>' +
      '<div class="row2"><button class="btn sm" data-act="add-cond" data-t="' + esc(target) + '" style="flex:1">添加</button>' +
      '<button class="btn sm ghost" data-act="toggle-add" data-t="' + esc(target) + '">收起</button></div></div>';
  }

  function dimBarHTML(l) {
    var m = filterMode(l);
    var tip = m === 'row'
      ? '按行筛选：每条条件只判当前这一行；命中的行显示在表里，同一凭证的其他行不显示。条件之间按「全部满足 / 任一满足」组合。抽样仍以凭证为单位。'
      : '按凭证筛选：条件描述的是"这张凭证里要有这样的行"。同一凭证的不同行可以分别满足不同的组；命中后整张凭证的所有行都会显示。组内是"同一行要同时满足"，组与组之间是"都要存在"。';
    var note = m === 'row'
      ? '逐行判定：条件命中哪一行，就显示哪一行。'
      : '凭证内判定：每组是一次"这样的分录要在这张凭证里出现"，组与组必须同时满足。';
    return '<div class="dim-bar">' +
      '<div class="seg seg-mode">' +
      '<button class="' + (m === 'row' ? 'on' : '') + '" data-act="set-mode" data-m="row" title="逐行判定">按行筛选</button>' +
      '<button class="' + (m === 'voucher' ? 'on' : '') + '" data-act="set-mode" data-m="voucher" title="凭证内判定">按凭证筛选</button>' +
      '</div>' +
      '<span class="dim-q" title="' + esc(tip) + '">?</span>' +
      '</div>' +
      '<div class="dim-note">' + esc(note) + '</div>';
  }

  function vgroupHTML(l, g, idx) {
    var cs = g.conds || [];
    var open = S.ui.addOpen && S.ui.addTo === g.id;
    return '<div class="vgrp' + (g.on === false ? ' off' : '') + '">' +
      '<div class="vgrp-h">' +
      '<input class="cbox" type="checkbox" data-act="toggle-vg" data-g="' + esc(g.id) + '" title="启用/停用这组"' + (g.on === false ? '' : ' checked') + '>' +
      '<span class="idx">组 ' + (idx + 1) + '</span>' +
      '<span class="vgrp-sum">' + esc(vgroupName(l, g)) + '</span>' +
      '<button class="btn sm ghost' + (g.only ? ' on' : '') + '" data-act="toggle-vg-only" data-g="' + esc(g.id) + '" title="只显示这一组命中的分录（表格会按凭证折叠成一凭证一行）">' + (g.only ? '只看本条件 ✓' : '只看本条件') + '</button>' +
      '<button class="btn sm ghost" data-act="toggle-vg-logic" data-g="' + esc(g.id) + '" title="组内条件如何组合">' +
      (g.logic === 'OR' ? '任一满足' : '全部满足') + '</button>' +
      '<button class="del" data-act="del-vg" data-g="' + esc(g.id) + '" title="删除这组">×</button>' +
      '</div>' +
      '<div class="cond-list">' + (cs.length ? condRowsHTML(l, cs, g.id) : '<div class="cond-empty sm">这组还没有条件</div>') + '</div>' +
      (open ? draftFormHTML(l, g.id) : '<button class="add-toggle sm" data-act="toggle-add" data-t="' + esc(g.id) + '">＋ 条件</button>') +
      '</div>';
  }

  function vgroupName(l, g) {
    var cs = actConds(g.conds);
    if (!cs.length) return '（空组）';
    return cs.map(function (c) {
      var nm = c.col === -1 ? 'PwC编号' : (l.headers[c.col] || '');
      if (NIL_OPS[c.op]) return nm + OPLABEL[c.op];
      if (c.op === 'between') return nm + ' ' + c.v + '~' + c.v2;
      if (c.op === 'in') return nm + '=' + inVals(c).slice(0, 2).join('/');
      return nm + OPLABEL[c.op] + String(c.v).slice(0, 10);
    }).join(' + ').slice(0, 40);
  }

  function renderPanelFilter() {
    var l = active();
    var panel = $('#panelFilter');
    if (!l) { panel.innerHTML = '<div class="panel-head">筛选与筛选组</div><div class="panel-body"><div class="empty-hint">选择清单后可筛选。</div></div>'; return; }
    var fv = filteredVouchers(l);
    var conds = l.filters.conds || [];
    var glib = S.glib;
    if (!glib.groups) glib.groups = [];
    if (!glib.cats) glib.cats = [];

    var html = '<div class="panel-head">筛选与筛选组<button class="btn sm ghost" data-act="reset-filter" title="清空全部筛选条件（行条件、凭证级条件组、月份）">清除全部筛选</button></div>';
    html += '<div class="panel-body flexcol">';

    /* ---- 条件卡：维度 + 条件 + 添加 + 保存条，一体 ---- */
    var mode = filterMode(l);
    html += '<div class="fcard"><div class="fcard-head">当前筛选条件</div>';
    html += '<div class="fcard-body">';
    html += dimBarHTML(l);

    if (mode === 'row') {
      html += '<div class="logic-row"><span class="lbl">条件之间</span>' +
        '<button class="btn sm ghost" data-act="toggle-logic">' + (l.filters.logic === 'OR' ? '任一满足 ▾' : '全部满足 ▾') + '</button></div>';
      if (!conds.length) {
        html += '<div class="cond-empty">还没有条件。可点表头的 <b>▾</b> 选择值，或点下方「添加条件」。</div>';
      } else {
        html += '<div class="cond-list">' + condRowsHTML(l, conds, '') + '</div>';
      }
      html += (S.ui.addOpen && !S.ui.addTo)
        ? draftFormHTML(l, '')
        : '<button class="add-toggle" data-act="toggle-add" data-t="">＋ 添加条件</button>';
    } else {
      var vgs = l.filters.vgroups || (l.filters.vgroups = []);
      if (!vgs.length && !conds.length) {
        html += '<div class="cond-empty">还没有组。一张凭证要"同时具备"几种分录，就加几组。<br>' +
          '如 组 1 = 借方科目含「应收账款」；组 2 = 贷方科目含「主营业务收入」。</div>';
      }
      vgs.forEach(function (g, gi) { html += vgroupHTML(l, g, gi); });
      if (conds.length) {
        html += '<div class="vgrp implicit"><div class="vgrp-h">' +
          '<span class="idx">行条件</span>' +
          '<span class="vgrp-sum">来自表头筛选；凭证里要有一行同时满足</span>' +
          '<button class="btn sm ghost" data-act="toggle-logic" title="这些条件如何组合">' + (l.filters.logic === 'OR' ? '任一满足' : '全部满足') + '</button></div>' +
          '<div class="cond-list">' + condRowsHTML(l, conds, '__row__') + '</div></div>';
      }
      html += '<button class="add-toggle" data-act="add-vg">＋ 添加组</button>';
    }
    html += '</div>';

    /* 保存条：贴在条件卡底部 */
    var cats = glib.cats.slice();
    var curCat = S.ui.groupCat === null ? (cats[0] || '') : S.ui.groupCat;
    var catOpts = cats.map(function (c2) { return '<option value="' + esc(c2) + '"' + (curCat === c2 ? ' selected' : '') + '>' + esc(c2) + '</option>'; }).join('') +
      '<option value="__new__"' + (curCat === '__new__' ? ' selected' : '') + '>＋ 新建分组…</option>' +
      '<option value=""' + (!curCat ? ' selected' : '') + '>（未分组）</option>';
    var auto = autoGroupName(l);
    html += '<div class="savebar"><div class="lbl">存为筛选组 <span style="font-weight:400;color:#a08a63">（全局，所有清单可用）</span></div>' +
      '<div class="srow2"><input id="groupName" placeholder="' + esc(auto || '命名，如 应收账款-银付') + '" value="' + esc(S.ui.groupName) + '">' +
      '<select id="groupCat" data-act="pick-cat">' + catOpts + '</select></div>' +
      '<div class="srow2" style="margin-bottom:0"><button class="btn primary" style="flex:1" data-act="save-group">保存为新组</button>' +
      '<select id="groupOver" data-act="overwrite-group" title="用当前条件覆盖某个已有组"><option value="">覆盖已有组…</option>' +
      glib.groups.map(function (g) { return '<option value="' + g.id + '">' + esc((g.cat ? g.cat + ' / ' : '') + g.name) + '</option>'; }).join('') +
      '</select></div></div>';
    html += '</div>';

    /* 命中 */
    var pct = l.rows.length ? (fv.stats.rowCount / l.rows.length * 100) : 0;
    var hitTxt = mode === 'voucher'
      ? '命中 <b>' + nf(fv.stats.voucherCount) + '</b> 个凭证 · <b>' + nf(fv.stats.rowCount) + '</b> 行'
      : '命中 <b>' + nf(fv.stats.rowCount) + '</b> 行 · <b>' + nf(fv.stats.voucherCount) + '</b> 凭证';
    html += '<div class="hit-box" style="margin-top:9px;flex:0 0 auto"><span>' + hitTxt + '</span>' +
      '<span style="font-size:11.5px;opacity:.8">' + pct.toFixed(1) + '%</span></div>';

    /* 筛选组库：占下半屏，自己滚 */
    var q = (S.ui.glibQuery || '').toLowerCase();
    var list = glib.groups.filter(function (g) {
      if (!q) return true;
      var hay = (g.name + ' ' + (g.cat || '') + ' ' + glibDesc(g)).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    var byCat = {};
    list.forEach(function (g) {
      var c2 = g.cat || '';
      (byCat[c2] = byCat[c2] || []).push(g);
    });
    var catOrder = cats.filter(function (c2) { return byCat[c2]; });
    if (byCat['']) catOrder.push('');
    Object.keys(byCat).forEach(function (c2) { if (catOrder.indexOf(c2) < 0) catOrder.push(c2); });

    html += '<div class="lib-wrap"><div class="pblock-title">筛选组库' +
      '<span class="hint">' + (q ? list.length + ' / ' + glib.groups.length : '全局 ' + glib.groups.length) + ' 个</span>' +
      '<span class="right"><button class="btn sm ghost" data-act="new-cat">＋ 分组</button></span></div>';
    html += '<div class="lib-search"><input id="glibQ" placeholder="搜索组名 / 分组 / 列名" value="' + esc(S.ui.glibQuery) + '">' +
      (q ? '<button class="btn sm ghost" data-act="glib-clear">清除</button>' : '') + '</div>';
    html += '<div class="lib-scroll">';
    if (!glib.groups.length) {
      html += '<div class="cond-empty">还没有筛选组。把当前条件命名后点「保存为新组」，之后在任何清单下都能直接套用。</div>';
    } else if (!list.length) {
      html += '<div class="cond-empty">没有匹配「' + esc(S.ui.glibQuery) + '」的组。</div>';
    } else {
      catOrder.forEach(function (c2) {
        var arr = byCat[c2];
        var fold = !!S.ui.glibFold[c2 || '__none__'];
        html += '<div class="grp"><div class="grp-h" data-act="glib-fold" data-c="' + esc(c2 || '__none__') + '">' +
          (fold ? '▸ ' : '▾ ') + esc(c2 || '未分组') + ' <span class="cnt">' + arr.length + '</span>' +
          '<span class="right">' + (c2 ? '<button class="icon-btn" data-act="del-cat" data-c="' + esc(c2) + '" title="删除分组（组会移到未分组）">×</button>' : '') + '</span></div>';
        if (fold) return;
        arr.forEach(function (g) {
          var desc = glibDesc(g);
          var missN = glibMiss(g, l);
          html += '<div class="gi"><div class="gi-t"><span class="nm" title="' + esc(g.name) + '">' + esc(g.name) + '</span>' +
            (missN ? '<span class="tag warn" title="当前清单没有这些列，应用时会被跳过">缺 ' + missN + ' 列</span>' : '') +
            (g.mode === 'voucher' ? '<span class="tag vmode">按凭证</span>' : (g.logic === 'OR' ? '<span class="tag">OR</span>' : '')) +
            '<button class="btn sm ghost" data-act="apply-group" data-id="' + g.id + '" title="应用这组条件">应用</button>' +
            '<button class="icon-btn" data-act="del-group" data-id="' + g.id + '" title="删除">×</button></div>' +
            '<div class="gi-d">' + esc(desc.slice(0, 78)) + '</div></div>';
        });
        html += '</div>';
      });
    }
    html += '</div></div>';

    html += '</div>';
    /* v1.1：右栏只有一个滚动容器（.panel-body.flexcol），整块重画后要把它接回来——
       否则点任何按钮右栏都跳回最上面（条件卡很长，组库在下面） */
    var pb = panel.querySelector('.panel-body.flexcol');
    var pTop = pb ? pb.scrollTop : 0;
    panel.innerHTML = html;
    var pb2 = panel.querySelector('.panel-body.flexcol');
    if (pb2) {
      pb2.scrollTop = pTop;
      if (pTop > 0 && pb2.scrollTop !== pTop) {
        requestAnimationFrame(function () {
          var p3 = panel.querySelector('.panel-body.flexcol');
          if (p3) p3.scrollTop = pTop;
        });
      }
    }
  }

  function condPlainPlain(l, c) {
    var nm = c.col === -1 ? 'PwC编号' : (l.headers[c.col] || c.colName || '');
    if (NIL_OPS[c.op]) return nm + OPLABEL[c.op];
    if (c.op === 'between') return nm + ' ' + c.v + '~' + c.v2;
    return nm + ' ' + (OPLABEL[c.op] || c.op) + ' ' + c.v;
  }

  /* 库里存的是列名（没有下标），摘要用这份 */
  function condNamedText(n) {
    var nm = n.colName || 'PwC编号';
    if (NIL_OPS[n.op]) return nm + OPLABEL[n.op];
    if (n.op === 'between') return nm + ' ' + n.v + '~' + n.v2;
    if (n.op === 'in' || n.op === 'nin') return nm + (OPLABEL[n.op] || n.op) + inVals(n).join('、');
    return nm + ' ' + (OPLABEL[n.op] || n.op) + ' ' + n.v;
  }
  function glibDesc(g) {
    var parts = [];
    (g.conds || []).forEach(function (n) { parts.push(condNamedText(n)); });
    (g.vgroups || []).forEach(function (vg) {
      var inner = (vg.conds || []).map(condNamedText).join(vg.logic === 'OR' ? ' 或 ' : ' 且 ');
      parts.push('凭证内存在「' + (inner || '空') + '」');
    });
    return parts.join('；');
  }
  function glibMiss(g, l) {
    var n = 0;
    function chk(x) { if (x.colName && l.headers.indexOf(x.colName) < 0) n++; }
    (g.conds || []).forEach(chk);
    (g.vgroups || []).forEach(function (vg) { (vg.conds || []).forEach(chk); });
    return n;
  }

  /* ---- 筛选组：条件按列名存取，跨清单可用 ---- */
  function condsNamed(l) {
    return (l.filters.conds || []).map(function (cd) {
      return {
        colName: cd.col === -1 ? '' : (l.headers[cd.col] || ''),
        op: cd.op, v: cd.v, v2: cd.v2, vals: cd.vals, on: cd.on !== false
      };
    });
  }

  function condsApply(l, named) {
    var out = [], miss = [];
    (named || []).forEach(function (n) {
      var ci = -1;
      if (n.colName) {
        ci = l.headers.indexOf(n.colName);
        if (ci < 0) { miss.push(n.colName); return; }
      }
      out.push({ col: ci, op: n.op, v: n.v, v2: n.v2, vals: n.vals, on: n.on !== false });
    });
    return { conds: out, miss: miss };
  }

  /* ---- 凭证级组：同样按列名存取（v0.7）---- */
  function vgroupsNamed(l) {
    return (l.filters.vgroups || []).map(function (g) {
      return {
        name: g.name || '', on: g.on !== false, logic: g.logic === 'OR' ? 'OR' : 'AND',
        conds: (g.conds || []).map(function (cd) {
          return {
            colName: cd.col === -1 ? '' : (l.headers[cd.col] || ''),
            op: cd.op, v: cd.v, v2: cd.v2, vals: cd.vals, on: cd.on !== false
          };
        })
      };
    });
  }
  function vgroupsApply(l, named) {
    var out = [], miss = [];
    (named || []).forEach(function (g) {
      var cs = [];
      (g.conds || []).forEach(function (n) {
        var ci = -1;
        if (n.colName) {
          ci = l.headers.indexOf(n.colName);
          if (ci < 0) { miss.push(n.colName); return; }
        }
        cs.push({ col: ci, op: n.op, v: n.v, v2: n.v2, vals: n.vals, on: n.on !== false });
      });
      out.push({
        id: uid(), name: g.name || '', on: g.on !== false,
        logic: g.logic === 'OR' ? 'OR' : 'AND', conds: cs
      });
    });
    return { groups: out, miss: miss };
  }

  function condValInputs(type, d) {
    if (NIL_OPS[d.op]) return '<div style="font-size:11.5px;color:#7d8794;padding:2px 2px 6px">无需填值</div>';
    if (d.op === 'between') {
      var t2 = type === 'number' ? 'number' : 'text';
      return '<div class="row2"><input id="condV1" type="' + t2 + '" placeholder="下限" value="' + esc(d.v1) + '">' +
        '<input id="condV2" type="' + t2 + '" placeholder="上限" value="' + esc(d.v2) + '"></div>';
    }
    if (d.op === 'in' || d.op === 'nin') {
      return '<input id="condVIn" placeholder="多个值用逗号分隔" value="' + esc(d.vIn) + '">';
    }
    var t3 = type === 'number' ? 'number' : (type === 'date' ? 'text' : 'text');
    return '<input id="condV1" type="' + t3 + '" placeholder="' + (type === 'date' ? 'YYYY-MM-DD' : '值') + '" value="' + esc(d.v1) + '">';
  }

  /* ============================================================
   * 渲染：抽凭页
   * ============================================================ */

  /* ---- 金额口径（v0.8）---- */
  /** 每个凭证的借方/贷方合计（一次遍历，按派生缓存） */
  function voucherSums(l) {
    var c = ensureDerived(l);
    if (c._sums) return c._sums;
    var dCol = C.findCol(l.headers, C.PATTERNS.amountD);
    var cCol = C.findCol(l.headers, C.PATTERNS.amountC);
    var dm = new Map(), cm = new Map();
    for (var i = 0; i < l.rows.length; i++) {
      var k = c.keys[i];
      if (dCol >= 0) { var a = Number(l.rows[i][dCol]); if (isFinite(a)) dm.set(k, (dm.get(k) || 0) + a); }
      if (cCol >= 0) { var b = Number(l.rows[i][cCol]); if (isFinite(b)) cm.set(k, (cm.get(k) || 0) + b); }
    }
    c._sums = { dCol: dCol, cCol: cCol, dm: dm, cm: cm, any: dCol >= 0 || cCol >= 0 };
    return c._sums;
  }

  /** 行金额（v1.0）：max(该行借方, 该行贷方)——一行只可能一方有值 */
  function rowAmount(l, ri) {
    var s = voucherSums(l);
    var d = s.dCol >= 0 ? Number(l.rows[ri][s.dCol]) : NaN;
    var c2 = s.cCol >= 0 ? Number(l.rows[ri][s.cCol]) : NaN;
    var a = Math.max(isFinite(d) ? d : 0, isFinite(c2) ? c2 : 0);
    return isFinite(a) ? a : 0;
  }

  /** 金额口径用的「命中行」：范围=筛选结果时先与筛选命中行取交，再按所选组条件过滤 */
  function hitRowsOf(l, v, gid) {
    var rows = v.rows;
    if (S.sm.scope !== 'all') {
      var inF = new Set(filteredIdx(l));
      rows = rows.filter(function (ri) { return inF.has(ri); });
    }
    if (gid && gid !== 'row') {
      var g = (l.filters.vgroups || []).filter(function (x) { return x.id === gid && x.on !== false; })[0];
      if (g) {
        var c = ensureDerived(l);
        var conds = actConds(g.conds);
        if (conds.length) {
          rows = rows.filter(function (ri) { return condsHit(l.rows[ri], conds, g.logic, l, c.keys[ri]); });
        }
      }
    }
    return rows;
  }

  /** 代表行（v1.0）：命中行中金额最大的一行；并列取原表行号小者；无命中 → 凭证内金额最大的一行 */
  function repRowOf(l, v, gid) {
    var hits = hitRowsOf(l, v, gid);
    var pool = hits.length ? hits : v.rows;
    var best = pool[0], bestAmt = -Infinity;
    for (var i = 0; i < pool.length; i++) {
      var a = rowAmount(l, pool[i]);
      if (a > bestAmt || (a === bestAmt && pool[i] < best)) { bestAmt = a; best = pool[i]; }
    }
    return { row: best, amt: isFinite(bestAmt) ? bestAmt : 0, hits: hits.length, fallback: !hits.length };
  }

  /** 金额取值函数（v1.0）：v => 代表行金额。抽凭、点状图、导出共用这一套，不允许各自实现 */
  function amountFn(l, gid) {
    var cache = new Map();
    return function (v) {
      if (cache.has(v.key)) return cache.get(v.key);
      var r = repRowOf(l, v, gid);
      cache.set(v.key, r.amt);
      return r.amt;
    };
  }

  /** 「金额按哪一组」的可选项：按凭证筛选且有条件组时列组，否则固定「当前筛选命中的行」 */
  function amtGroupOptions(l) {
    var gs = exportGroups(l);
    if (!gs.length) return [{ id: 'row', label: '当前筛选命中的行' }];
    return gs.map(function (g, i) {
      return { id: g.id, label: '组 ' + (i + 1) + ' · ' + groupSentence(l, actConds(g.conds), g.logic) };
    });
  }

  /** 当前生效的金额口径组 id：组被删 / 不存在 → 回退到第一项（有组时即组 1） */
  function ensureAmtGroup(l) {
    var opts = amtGroupOptions(l);
    var hit = opts.filter(function (o) { return o.id === S.sm.amtGroup; })[0];
    if (!hit) S.sm.amtGroup = opts[0].id;
    return S.sm.amtGroup;
  }

  /* ---- 代表行快照（v0.8）---- */
  /** 导出用的块：只认用户建的条件组（含行条件那个隐式组时太长，不拆块） */
  function exportGroups(l) {
    if (filterMode(l) !== 'voucher') return [];
    return (l.filters.vgroups || []).filter(function (g) {
      return g.on !== false && actConds(g.conds).length > 0;
    });
  }

  /** 一个凭证在每组里的代表行（v1.0：命中行中金额最大的一行）+ 命中条数 + 该行金额 */
  function buildReps(l, v) {
    var gs = exportGroups(l);
    if (!gs.length) return [];
    var c = ensureDerived(l);
    return gs.map(function (g) {
      var conds = actConds(g.conds);
      var hits = [];
      v.rows.forEach(function (ri) {
        if (condsHit(l.rows[ri], conds, g.logic, l, c.keys[ri])) hits.push(ri);
      });
      var pool = hits.length ? hits : v.rows;
      var best = pool[0], bestAmt = -Infinity;
      pool.forEach(function (ri) {
        var a = rowAmount(l, ri);
        if (a > bestAmt || (a === bestAmt && ri < best)) { bestAmt = a; best = ri; }
      });
      return {
        gid: g.id,
        title: groupSentence(l, conds, g.logic),
        row: best,
        hits: hits.length,
        amt: isFinite(bestAmt) ? bestAmt : 0
      };
    });
  }

  /** 抽样集条目的块结构：按首次出现的顺序收集 reps 里的组 */
  function poolBlocks(l) {
    var seen = Object.create(null), out = [];
    (l.pool || []).forEach(function (p) {
      (p.reps || []).forEach(function (r) {
        if (seen[r.gid]) return;
        seen[r.gid] = 1;
        out.push({ gid: r.gid, title: r.title || '条件组' });
      });
    });
    // 老数据没有快照 → 用当前生效的组补标题，行回退首行
    if (!out.length) {
      exportGroups(l).forEach(function (g) {
        out.push({ gid: g.id, title: groupSentence(l, actConds(g.conds), g.logic) });
      });
      if (out.length) out.legacy = true;
    }
    return out;
  }

  function repOf(it, gid, idx) {
    var reps = it.p && it.p.reps;
    if (reps && reps.length) {
      var hit = null;
      reps.forEach(function (r) { if (r.gid === gid) hit = r; });
      if (hit) return { row: hit.row, hits: hit.hits, amt: hit.amt, manual: hit.manual };
      return { row: reps[idx] ? reps[idx].row : it.rep, hits: reps[idx] ? reps[idx].hits : 0, amt: reps[idx] ? reps[idx].amt : null, manual: reps[idx] ? reps[idx].manual : false };
    }
    return { row: it.rep, hits: 0, amt: null };
  }

  function population(l) {
    var c = ensureDerived(l);
    if (S.sm.scope === 'all') {
      return { vouchers: c.voucherList, rows: l.rows.length, stats: c.stats };
    }
    var fv = filteredVouchers(l);
    return { vouchers: fv.vouchers, rows: fv.stats.rowCount, stats: fv.stats };
  }

  function coverageMonths() {
    return S.sm.months;
  }

  /** v1.3：这一轮还差几个（目标个数 − 当前样本数）；0 = 已达目标 */
  function drawTarget(l) {
    return Math.max(0, S.sm.n - ((l.pool || []).length));
  }

  function currentDraw(l) {
    var pop = population(l);
    var months = S.sm.coverage ? coverageMonths() : null;
    var ex = S.sm.excludePool ? poolSet(l) : new Set();
    var seed = S.sm.seed || '__preview__';
    return C.drawVouchers({
      vouchers: pop.vouchers,
      n: drawTarget(l),
      months: months,
      minPerMonth: S.sm.minPerMonth,
      seed: seed,
      excludeKeys: ex,
      sm: S.sm.amtOn ? { on: true, topPct: S.sm.amtTopPct, quotaN: S.sm.amtQuotaN } : null,
      amountFn: amountFn(l, ensureAmtGroup(l)),
      units: coverUnitsFor(l)
    });
  }

  /** 可用作金额口径的列是否存在 */
  function hasAmount(l) { return voucherSums(l).any; }

  /** 本次范围里、已剔除已抽的候选凭证（点状图与抽凭用同一份池） */
  function candidates(l) {
    var pop = population(l);
    var ex = S.sm.excludePool ? poolSet(l) : new Set();
    var ms = S.sm.coverage ? (S.sm.months || []) : null;
    return pop.vouchers.filter(function (v) {
      if (ex.has(v.key)) return false;
      if (ms && ms.length && (!v.month || ms.indexOf(v.month) < 0)) return false;
      return true;
    });
  }

  function renderStageSample() {
    var l = active();
    var stage = $('#stageSample');
    if (!l) {
      stage.innerHTML = '<div class="blank"><div class="ico">◈</div><b>还没有可抽凭的清单</b><div class="steps">请先在「数据与筛选」上传清单</div>' +
        '<button class="btn primary" data-act="add-list">上传清单</button></div>';
      return;
    }
    var pop = population(l);
    var c = ensureDerived(l);
    if (S.sm._listId !== l.id) { loadSm(l); S.sm._listId = l.id; S.sm.months = null; }
    if (S.sm.amtOn && !voucherSums(l).any) {
      S.sm.amtOn = false;
      if (S.sm._noAmtWarned !== l.id) {
        S.sm._noAmtWarned = l.id;
        toast('当前清单没有可用的借方/贷方列，已关闭大金额覆盖', 'warn');
      }
      persistSm(l);
    }
    var ex = poolSet(l);
    var avail = pop.vouchers.filter(function (v) { return !(S.sm.excludePool && ex.has(v.key)); });
    if (S.sm.months == null) S.sm.months = pop.stats.months.slice();
    var dr = currentDraw(l);
    var willDraw = dr.picked.length;
    /* v1.3：一轮制——目标个数 = 界面上的「凭证个数」，删掉几个就补几个 */
    var need = drawTarget(l);
    var poolN = (l.pool || []).length;
    var drewRound = !!S.lastRun[l.id];
    var btnLabel = need <= 0 ? '已达目标个数' : (drewRound ? ('继续补抽（还差 ' + need + ' 个）') : '确认抽凭');

    var html = '<div class="sample-scroll">';

    /* v1.1：右栏「抽样集」面板取消 → 抽样集的管理入口挪到抽凭页顶部 */
    var poolN = (l.pool || []).length;
    html += '<div class="card" style="padding:10px 14px"><div class="field" style="margin:0;align-items:center">' +
      '<span class="chip acc">已抽中 <b>' + nf(poolN) + '</b> 个凭证</span>' +
      '<span class="chip">' + nf(poolRows(l)) + ' 行</span>' +
      '<div class="spacer" style="flex:1"></div>' +
      '<span class="note">清单在下方「抽样集清单」卡里，可以逐条看着删</span>' +
      '</div></div>';

    // 1 范围
    html += '<div class="card"><div class="card-title"><span class="step">1</span>抽样范围<span class="right">抽凭以 PwC 编号为单位，一个凭证的全部行一起进入样本</span></div>';
    html += '<div class="radio-row">' +
      '<div class="radio-card' + (S.sm.scope === 'filtered' ? ' on' : '') + '" data-act="scope" data-v="filtered">' +
      '<div><div class="big">' + nf(pop.stats.voucherCount) + '</div><div class="sub">当前筛选结果的凭证</div></div></div>' +
      '<div class="radio-card' + (S.sm.scope === 'all' ? ' on' : '') + '" data-act="scope" data-v="all">' +
      '<div><div class="big">' + nf(c.stats.voucherCount) + '</div><div class="sub">全部数据的凭证</div></div></div>' +
      '</div>';
    html += '<div class="field" style="margin-top:10px;margin-bottom:0"><span class="note">' +
      (S.sm.scope === 'filtered' ? '使用「数据与筛选」页当前的筛选结果（' + nf(pop.rows) + ' 行）。改完筛选再回来即可。' : '忽略筛选，从整份清单抽。') +
      (S.sm.excludePool && (pop.vouchers.length - avail.length) > 0 ? ' · 已排除抽样集中已有的 ' + nf(pop.vouchers.length - avail.length) + ' 个凭证' : '') +
      '</span></div></div>';

    // 2 数量
    html += '<div class="card"><div class="card-title"><span class="step">2</span>抽凭数量<span class="right">可抽 ' + nf(avail.length) + ' 个凭证</span></div>';
    html += '<div class="field"><label>凭证个数</label>' +
      '<input type="number" id="smN" min="1" step="1" value="' + S.sm.n + '">' +
      '<div class="n-chips">' + [5, 10, 15, 20, 30, 50].map(function (n) {
        return '<button class="btn sm" data-act="quick-n" data-n="' + n + '">' + n + '</button>';
      }).join('') + '</div></div>';

    // 3 覆盖策略：月份 → 大金额（v0.8）
    var months = pop.stats.months;
    html += '<div class="card"><div class="card-title"><span class="step">3</span>覆盖策略' +
      '<span class="right">先按月分名额，再在月内偏向大额</span></div>';

    /* 3.1 月份覆盖（v1.0 回退到 v0.7：开关 + 月份 chip + 每月最少 + 全选月份；分配只读预览） */
    html += '<div class="ov-sec"><div class="ov-h"><label class="switch"><input type="checkbox" id="smCover"' + (S.sm.coverage ? ' checked' : '') + ' data-act="toggle-cover">' +
      '<span class="track"></span><span class="ov-t">尽量覆盖所有月份</span></label>' +
      '<span class="note">勾选后可指定月份，并在每月之间分配名额</span></div>';
    if (S.sm.coverage) {
      if (!months.length) {
        html += '<div class="diag-msg warn">当前清单没有可识别的月份（序号无法定位月份）。请在清单设置里指定「月份来源」列。</div>';
      } else {
        html += '<div class="chips" style="margin:8px 0 6px">' + months.map(function (m) {
          var on = (S.sm.months || []).indexOf(m) >= 0;
          var cnt = 0;
          pop.vouchers.forEach(function (v) { if (v.month === m) cnt++; });
          return '<button class="mchip' + (on ? ' on' : '') + (cnt ? '' : ' empty') + '" data-act="cover-month" data-m="' + m + '">' +
            C.monthShort(m) + '<em>' + cnt + '</em></button>';
        }).join('') + '</div>';
        html += '<div class="field" style="margin-bottom:6px"><label>每月最少</label>' +
          '<input type="number" id="smMin" min="0" step="1" value="' + S.sm.minPerMonth + '"><span class="unit">个凭证</span>' +
          '<button class="btn sm" data-act="cover-month-all">全选月份</button></div>';
        html += '<div class="alloc-line">' + allocPreviewText(dr) + allocPreviewBars(dr) + '</div>';
      }
    }
    html += '</div>';

    /* 3.2 类别覆盖（v1.1） */
    html += coverDimsHTML(l);

    /* 3.3 大金额覆盖 */
    html += '<div class="ov-sec ov-amt">' + amtBlockHTML(l, dr) + '</div>';
    html += '</div>';

    // 4 抽样明细字段
    var fields = ensureFields(l);
    var si = sampleItems(l);
    html += '<div class="card"><div class="card-title"><span class="step">4</span>抽样明细字段' +
      '<span class="right">导出「底稿粘贴」页按这个顺序出列</span></div>';
    html += '<div class="fld-list">' + fields.map(function (fi, k) {
      return '<span class="fld"><b>' + (k + 1) + '</b>' + esc(fieldName(l, fi)) +
        '<button class="fbtn" data-act="fld-up" data-i="' + k + '" title="前移"' + (k === 0 ? ' disabled' : '') + '>‹</button>' +
        '<button class="fbtn" data-act="fld-down" data-i="' + k + '" title="后移"' + (k === fields.length - 1 ? ' disabled' : '') + '>›</button>' +
        '<button class="fbtn fdel" data-act="fld-del" data-i="' + k + '" title="移除">×</button></span>';
    }).join('') + '</div>';

    var cands = [{ i: -1, n: 'PwC编号' }, { i: -2, n: '序号' }]
      .filter(function (o) { return fields.indexOf(o.i) < 0; })
      .concat(l.headers.map(function (h, i) { return { i: i, n: h }; }).filter(function (o) { return fields.indexOf(o.i) < 0; }));
    html += '<div class="fld-add"><select id="fldSel">' +
      (cands.length ? cands.map(function (o) { return '<option value="' + o.i + '">' + esc(o.n) + '</option>'; }).join('') : '<option value="">（已全部添加）</option>') +
      '</select><button class="btn sm" data-act="fld-add"' + (cands.length ? '' : ' disabled') + '>＋ 添加字段</button>' +
      '<button class="btn sm ghost" data-act="fld-default">常用组合</button></div>';

    if (si.items.length) {
      var pv = si.items.slice(0, 3);
      html += '<div class="fld-preview"><table><thead><tr>' +
        fields.map(function (fi) { return '<th>' + esc(fieldName(l, fi)) + '</th>'; }).join('') +
        '</tr></thead><tbody>' + pv.map(function (it) {
          return '<tr>' + fields.map(function (fi) {
            var v = fieldValue(l, it, fi, si.dCol, si.cCol);
            var num = typeof v === 'number';
            var disp = num ? C.fmtCell(v, 'number') : String(v == null ? '' : v);
            return '<td class="' + (num ? 'num' : '') + '" title="' + esc(disp) + '">' + esc(disp) + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table></div>';
      html += '<div class="field" style="margin:6px 0 0"><span class="note">预览前 3 条 · 借方/贷方与其余字段均取代表行 · 数量 ' + si.items.length + ' 条</span></div>';
    } else {
      html += '<div class="cond-empty" style="margin-top:2px">抽样集为空，抽凭后可在这里预览。</div>';
    }
    html += '</div>';

    // 5 高级
    html += '<div class="card"><div class="card-title"><span class="step">5</span>其他设置</div>';
    html += '<div class="field" style="margin-bottom:8px"><label>随机种子</label>' +
      '<input type="text" id="smSeed" placeholder="留空＝每次不同" value="' + esc(S.sm.seed) + '" style="width:130px">' +
      '<button class="btn sm" data-act="seed-fill">用当前时间</button><span class="note">填同样的种子可复现同一结果</span></div>';
    html += '<div class="field" style="margin-bottom:0"><label class="switch"><input type="checkbox" id="smExclude"' + (S.sm.excludePool ? ' checked' : '') + ' data-act="toggle-exclude">' +
      '<span class="track"></span><span style="font-size:12px">跳过抽样集中已有的凭证</span></label>' +
      '<span class="note">分批补充抽样时保持开启</span></div>';
    html += '</div>';

    // 5 执行
    var emptyTip = '';
    if (!pop.vouchers.length) {
      emptyTip = '<div class="diag-msg err">当前抽样范围没有凭证。请回到「数据与筛选」放宽条件，或把抽样范围切换为「全部数据」。</div>';
    } else if (!avail.length) {
      emptyTip = '<div class="diag-msg warn">范围内 ' + nf(pop.vouchers.length) + ' 个凭证都已在抽样集中。可以关闭下方「跳过抽样集中已有的凭证」，或切换抽样范围后再抽。</div>';
    }
    html += '<div class="card" style="padding:12px 14px">' + emptyTip +
      '<div class="run-bar">' +
      '<button class="btn primary lg" data-act="run-sample"' + (avail.length && need > 0 ? '' : ' disabled') + '>' + btnLabel + '</button>' +
      '<div class="tip">' + (avail.length ?
        ('将从 <b>' + nf(avail.length) + '</b> 个可抽凭证中抽取 <b>' + nf(willDraw) + '</b> 个' +
          (S.sm.coverage && months.length ? '，覆盖 ' + (S.sm.months || []).length + ' 个月份' : '') +
          (S.sm.amtOn ? '，其中 <b>' + nf(dr.amtHitTotal || 0) + '</b> 个来自大额池' : '') +
          (need > 0 && poolN > 0 ? '，补进下方样本清单（当前 ' + poolN + ' / ' + nf(S.sm.n) + ' 个）。' : '，结果加进下方样本清单。')) : '当前没有可抽的凭证。') +
      '</div></div>' +
      (avail.length && dr.warnings.length ? '<div class="diag-msg warn" style="margin-top:10px">' + dr.warnings.map(esc).join('<br>') + '</div>' : '') +
      '</div>';

    // 本次抽凭结果（v1.3：以抽样集为准——抽中的与手选的都在这里，每一行都能删）
    if (poolN) {
      html += '<div class="card"><div class="card-title"><span class="step">✓</span>本次抽凭结果' +
        '<span class="right">目标 ' + nf(S.sm.n) + ' 个 · 已抽 <b>' + nf(poolN) + '</b> 个 · ' + nf(poolRows(l)) + ' 行' +
        (need > 0 ? ' · 还差 ' + need + ' 个' : '') + '</span></div>';
      html += '<div class="field" style="margin-bottom:8px"><span class="note">每一行右侧的 × = 删掉这张凭证；删完点上面的「继续补抽」补回目标个数。导出导的就是这里剩下的。</span></div>';
      html += resultFieldsTable(l);
      html += '<div class="field" style="margin:8px 0 0"><span class="note">列 = 第 4 步「抽样明细字段」，与导出「底稿粘贴」页一致 · 借方/贷方与其余字段均取代表行（导出时按条件组各取该组命中行中金额最大的一行）</span></div>';
      html += '</div>';
    }

    // 抽样集清单（v1.2：常驻在页面上，看着自己删；导出的就是这里剩下的）
    html += '<div class="card"><div class="card-title"><span class="step">✓</span>抽样集清单' +
      '<span class="right">' + nf((l.pool || []).length) + ' 个凭证 · ' + nf(poolRows(l)) + ' 行 · 导出导的就是这里剩下的</span></div>' +
      poolListHTML(l) + '</div>';

    // 导出记录（v1.3：抽凭批次历史不展示；导出一次写一条，导出即这一轮结束）
    var exs = (l.exports || []).slice().reverse();
    html += '<div class="card"><div class="card-title">导出记录<span class="right">' +
      ((l.pool || []).length ? '<button class="btn sm" data-act="export" title="导出样本 xlsx（与顶栏同一个按钮）">导出样本 xlsx</button> · ' : '') +
      exs.length + ' 次</span></div>';
    if (!exs.length) html += '<div class="cond-empty">还没有导出记录。导出会写一条记录（用了哪些条件、导出了多少凭证），并结束这一轮。</div>';
    else {
      html += '<div class="batch-list">' + exs.slice(0, 12).map(function (x) {
        var open = !!S.ui.expOpen[x.id];
        var c1 = (x.conds && x.conds[0]) ? x.conds[0] : '（未设筛选条件）';
        var more = (x.conds && x.conds.length > 1) ? (' 等 ' + x.conds.length + ' 组条件') : '';
        return '<div class="batch-item">' +
          '<div class="bt-main">' +
          '<div class="bt-t">' + esc(c1.slice(0, 40)) + more + ' · ' + x.n + ' 凭证 / ' + nf(x.rows) + ' 行</div>' +
          '<div class="bt-s">' + timeLabel(x.at) + ' · ' + esc(x.file || '') + '</div>' +
          '</div>' +
          '<button class="btn sm ghost" data-act="toggle-export" data-id="' + x.id + '">' + (open ? '收起' : '详情') + '</button>' +
          (open ? ('<div class="exp-detail">' +
            (x.conds && x.conds.length ? x.conds.map(function (t, i) { return '<div>条件' + (i + 1) + '：' + esc(t) + '</div>'; }).join('') : '<div>（未设筛选条件）</div>') +
            '<div>样本：' + x.n + ' 个凭证 / ' + nf(x.rows) + ' 行 · 目标 ' + nf(x.nTarget || 0) + ' 个</div>' +
            (x.covers && x.covers.length ? ('<div>覆盖：' + x.covers.map(esc).join('；') + '</div>') : '') +
            '<div>范围：' + (x.scope === 'all' ? '全部数据' : '当前筛选结果') + ' · 种子 ' + esc(x.seed || '（随机）') + '</div>' +
            '<div>文件：' + esc(x.file || '') + '</div>' +
            '</div>') : '') +
          '</div>';
      }).join('') + '</div>';
    }
    html += '</div>';

    html += '</div>';
    /* v1.0：重渲染前记下滚动位置与焦点，重建后原样恢复（否则每次操作都会跳回页面顶部） */
    var sc0 = stage.querySelector('.sample-scroll');
    var keepTop = sc0 ? sc0.scrollTop : 0;
    var ae = document.activeElement, focusId = ae && ae.id, ss = null, se = null;
    if (ae && 'selectionStart' in ae) { ss = ae.selectionStart; se = ae.selectionEnd; }
    stage.innerHTML = html;
    var sc = stage.querySelector('.sample-scroll');
    if (sc) sc.scrollTop = keepTop;
    mountAmtPlot(l);
    if (focusId) {
      var el = document.getElementById(focusId);
      if (el) {
        el.focus();
        try { if (ss != null) el.setSelectionRange(ss, se); } catch (e) { }
      }
    }
  }

  /* ---- 类别覆盖（v1.1）：自己指定要覆盖的取值，每个至少抽到 N 个 ---- */

  /** v1.2：旧格式 {text,min} → 新格式 values:[{id,text,min}] */
  function coverValuesOf(d) {
    var src = (d.values && d.values.length) ? d.values : (d.text ? [{ text: d.text, min: d.min }] : []);
    var out = [];
    src.forEach(function (v) {
      var t = String(v.text == null ? '' : v.text).trim();
      if (!t) return;
      out.push({ id: v.id || uid(), text: t, min: Math.max(1, Math.floor(+v.min || 1)) });
    });
    return out;
  }

  /** v1.2：一次贴多个取值 —— 中文/英文逗号、顿号、分号、换行都算分隔符 */
  function parseCoverValues(text) {
    return String(text || '').split(/[,，、;；\r\n]+/)
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return !!s; });
  }

  /** v1.2：把输入框里的文本提交成气泡（回车或失焦都算） */
  function commitCoverText(l, ci, text) {
    if (!l) return;
    var d = (S.sm.coverDims || [])[ci];
    if (!d) return;
    var list = parseCoverValues(text);
    if (!list.length) return;
    if (!d.values) d.values = [];
    var total = coverValueCount();
    var added = 0;
    list.forEach(function (t) {
      if (total + added >= 30) return;          /* 位掩码上限 30 个取值 */
      if (d.values.some(function (v) { return v.text === t; })) return;
      d.values.push({ id: uid(), text: t, min: 1 });
      added++;
    });
    if (added) { persistSm(l); renderStageSample(); }
    else if (total >= 30) toast('覆盖取值最多 30 个', 'warn');
  }

  function coverValueCount() {
    return (S.sm.coverDims || []).reduce(function (a, d) { return a + ((d.values || []).length); }, 0);
  }

  /** 覆盖项的界面（v1.2：一条规则 = 一列 + 多个取值，取值显示成气泡格子） */
  function coverDimsHTML(l) {
    var dims = S.sm.coverDims || [];
    var cols = l.headers.map(function (x, i) { return { i: i, n: x }; });
    var h = '<div class="ov-sec ov-cover"><div class="ov-h"><span class="ov-t">每类至少抽到 N 个</span>' +
      '<span class="note">在某一列里圈定要覆盖的类别，抽样时每个类别至少抽到 N 个凭证</span></div>';
    if (!dims.length) {
      h += '<div class="note" style="margin-top:6px">还没有覆盖项。例：<b>科目名称 包含「业务招待费」至少 1 个</b> —— ' +
        '一次贴多个也行（用顿号、逗号或换行隔开），回车后变成一排气泡，每个气泡上写着这一类命中几个凭证。</div>';
    } else {
      h += '<div class="cover-list">' + dims.map(function (d, di) {
        var vals = d.values || [];
        return '<div class="cover-rule">' +
          '<div class="cover-row">' +
            '<select class="cover-col" id="coverCol' + di + '" data-ci="' + di + '" title="选哪一列">' +
            cols.map(function (c) { return '<option value="' + c.i + '"' + (d.col === c.i ? ' selected' : '') + '>' + esc(c.n) + '</option>'; }).join('') +
            '</select>' +
            '<textarea class="cover-text" id="coverText' + di + '" data-ci="' + di + '" rows="1" placeholder="如：锦江航运、海华轮船、锦航人力"></textarea>' +
            '<button class="fbtn fdel" data-act="del-cover" data-i="' + di + '" title="删除这条规则">×</button>' +
          '</div>' +
          '<div class="cover-hint">当前列：<b>' + esc(l.headers[d.col] || ('第 ' + (d.col + 1) + ' 列')) + '</b> · 用顿号、逗号或换行隔开，一次可以贴多个，回车生效</div>' +
          '<div class="cover-live" id="coverLive' + di + '"></div>' +
          (vals.length ? '<div class="cover-chips">' + vals.map(function (v, vi) {
            var hitN = coverHitCount(l, d.col, v.text);
            return '<span class="cover-chip' + (hitN ? '' : ' miss') + '">' +
              '<input class="chip-text" data-ci="' + di + '" data-vi="' + vi + '" value="' + esc(v.text) + '" title="改这个取值">' +
              '<input class="chip-min" data-ci="' + di + '" data-vi="' + vi + '" type="number" min="1" step="1" value="' + (v.min || 1) + '" title="这个取值至少抽到几个">' +
              '<span class="chip-hit" title="当前抽样范围内命中的凭证数">' + (hitN ? ('命中 ' + hitN) : '不存在') + '</span>' +
              '<button class="fbtn fdel" data-act="del-cover-value" data-ci="' + di + '" data-vi="' + vi + '" title="删掉这个取值">×</button>' +
              '</span>';
          }).join('') + '</div>' : '') +
          '</div>';
      }).join('') + '</div>';
    }
    h += '<button class="add-toggle" data-act="add-cover">＋ 添加覆盖项</button>';
    h += '</div>';
    return h;
  }

  /** v1.3：这个取值在当前抽样范围内命中几个凭证（0 = 不存在） */
  function coverHitCount(l, col, text) {
    var t = String(text == null ? '' : text).trim();
    if (!t) return 0;
    var pop = population(l), n = 0;
    pop.vouchers.forEach(function (v) {
      for (var i = 0; i < v.rows.length; i++) {
        var row = l.rows[v.rows[i]];
        if (!row) continue;
        var val = row[col];
        if (val != null && String(val).indexOf(t) >= 0) { n++; return; }
      }
    });
    return n;
  }

  /** v1.3：边输入边校验——不重渲染（重渲染会丢焦点），只改提示区 */
  function updateCoverLive(l, ci, text) {
    var box = document.getElementById('coverLive' + ci);
    if (!box) return;
    var d = (S.sm.coverDims || [])[ci];
    if (!d) return;
    var list = parseCoverValues(text);
    if (!list.length) { box.innerHTML = ''; return; }
    box.innerHTML = list.map(function (t) {
      var n = coverHitCount(l, d.col, t);
      return n ? ('<span class="cv-ok">' + esc(t) + ' 命中 ' + n + ' 个凭证</span>')
        : ('<span class="cv-bad">' + esc(t) + ' 不存在</span>');
    }).join('　');
  }

  /** 覆盖项 → 抽样算法用的覆盖单元（hit 由本清单的行值算） */
  function coverUnitsFor(l) {
    var units = [];
    (S.sm.coverDims || []).forEach(function (d) {
      (d.values || []).forEach(function (v) {
        var text = String(v.text || '').trim();
        if (!text) return;
        var col = d.col;
        units.push({
          min: Math.max(1, Math.floor(+v.min || 1)),
          label: (l.headers[col] || ('列 ' + (col + 1))) + ' 包含「' + text + '」',
          hit: function (v) {
            var rows = v.rows || [];
            for (var i = 0; i < rows.length; i++) {
              var val = l.rows[rows[i]] ? l.rows[rows[i]][col] : null;
              if (val != null && String(val).indexOf(text) >= 0) return true;
            }
            return false;
          }
        });
      });
    });
    return units;
  }

  /* ---- 覆盖策略参数的存取（v1.0：月份分配只读，不再有手改 / 锁定 / 凑不出）---- */
  function loadSm(l) {
    var u = l.smUI || {};
    S.sm.amtOn = !!u.amtOn;
    S.sm.amtTopPct = u.amtTopPct || 25;
    S.sm.amtQuotaN = u.amtQuotaN == null ? 0 : Math.max(0, Math.floor(u.amtQuotaN));
    S.sm.amtGroup = u.amtGroup || 'row';
    /* v1.2：覆盖规则改成「一条规则 = 一列 + 多个取值」，旧的 {text,min} 自动迁移，不丢用户已配的覆盖项 */
    S.sm.coverDims = (u.coverDims || []).map(function (d) {
      return { id: d.id || uid(), col: +d.col || 0, values: coverValuesOf(d) };
    });
    if (l.monthAlloc) delete l.monthAlloc;      // v0.8 的手改分配不再使用
  }

  function persistSm(l) {
    l.smUI = {
      amtOn: S.sm.amtOn, amtTopPct: S.sm.amtTopPct,
      amtQuotaN: S.sm.amtQuotaN, amtGroup: S.sm.amtGroup,
      coverDims: S.sm.coverDims || []
    };
    saveSoon();
  }

  /** 月份分配只读预览（v1.0）：文字 + 柱状条，数字不可编辑 */
  function allocPreviewText(dr) {
    if (!dr.byMonth.length) return '没有可分配的月份（未勾选月份或没有月份信息）。';
    return dr.byMonth.map(function (b) {
      return C.monthShort(b.month) + ' <b>' + b.alloc + '</b>/' + b.pop +
        (S.sm.amtOn ? '（大额 ' + (b.amtHit || 0) + '）' : '');
    }).join('　') + '　合计 <b>' + dr.total + '</b> 个';
  }

  function allocPreviewBars(dr) {
    if (!dr.byMonth.length) return '';
    var maxPop = dr.byMonth.reduce(function (a, b) { return Math.max(a, b.pop); }, 0) || 1;
    return '<div class="alloc-bars">' + dr.byMonth.map(function (b) {
      var h = Math.round(b.alloc / maxPop * 100);
      var full = b.pop > 0 && b.alloc >= b.pop;
      return '<div class="alloc-bar' + (full ? ' full' : '') + '" title="' + b.month + '：' + b.alloc + ' / ' + b.pop + '"><i style="height:' + h + '%"></i></div>';
    }).join('') + '</div>';
  }

  /* ---- 金额分布（v0.8）---- */
  function fmtAmtShort(v) {
    var a = Math.abs(v);
    if (!isFinite(v)) return '0';
    if (a >= 1e8) return (v / 1e8).toFixed(2).replace(/\.?0+$/, '') + ' 亿';
    if (a >= 1e4) return (v / 1e4).toFixed(1).replace(/\.0$/, '') + ' 万';
    return Math.round(v).toLocaleString('zh-CN');
  }

  function amtSeriesFor(l) {
    var gid = ensureAmtGroup(l);
    var key = [S.activeId, gid, S.sm.scope, (S.sm.months || []).join(','), S.sm.excludePool ? 1 : 0,
      l.rows.length, (l.pool || []).length, S.sm.coverage ? 1 : 0, fsig(l)].join('|');
    if (S._amtCache && S._amtCache.key === key) return S._amtCache.val;
    var val = C.amountSeries(candidates(l), amountFn(l, gid));
    S._amtCache = { key: key, val: val };
    return val;
  }

  function amtThreshold(ser, pctTop) {
    var n = ser.list.length;
    if (!n) return { thr: 0, cnt: 0, topN: 0 };
    var topN = Math.max(1, Math.ceil(n * Math.min(100, Math.max(1, pctTop)) / 100));
    if (topN > n) topN = n;
    return { thr: ser.list[n - topN].a, cnt: topN, topN: topN };
  }

  function amtBlockHTML(l, dr) {
    var ok = hasAmount(l);
    var on = S.sm.amtOn && ok;
    var h = '<div class="ov-h"><label class="switch"><input type="checkbox" id="amtOn"' +
      (on ? ' checked' : '') + (ok ? '' : ' disabled') + ' data-act="toggle-amt">' +
      '<span class="track"></span><span class="ov-t">大金额覆盖</span></label>' +
      '<span class="note">大额池里随机取一部分名额，其余从剩下的池里随机取</span></div>';
    if (!ok) {
      return h + '<div class="diag-msg warn" style="margin-top:8px">当前清单没有可用的借方/贷方列，金额覆盖不可用。</div>';
    }
    if (!on) {
      return h + '<div class="note" style="margin-top:7px;color:#8b939e">打开后可选择「金额按哪一组」，自定义大额池比例与名额个数，并看金额分布图拖阈值。</div>';
    }
    var gid = ensureAmtGroup(l);
    var opts = amtGroupOptions(l);
    var ser = amtSeriesFor(l);
    var t = amtThreshold(ser, S.sm.amtTopPct);
    var vals = ser.list.map(function (x) { return x.a; });
    var med = C.pct(vals, 50);
    var dots = ser.list.length > 3000 ? '显示 3000 / ' + nf(ser.list.length) + ' 个点' : nf(ser.list.length) + ' 个点';
    var total = dr.total || 0;
    var cap = Math.max(0, Math.min(t.topN, total));
    var quotaN = Math.max(0, Math.min(Math.floor(S.sm.amtQuotaN || 0), cap));
    var pctTxt = total ? Math.round(quotaN / total * 100) + '%' : '—';

    h += '<div class="amt-params"><span class="mlabel">金额按</span><select id="amtGroup">' +
      opts.map(function (o) {
        return '<option value="' + esc(o.id) + '"' + (o.id === gid ? ' selected' : '') + '>' + esc(o.label) + '</option>';
      }).join('') + '</select><span class="dots">' + dots + '</span></div>';

    h += '<div class="amt-params">' +
      '<label>大额池前</label><input type="number" id="amtTop" min="1" max="100" step="1" value="' + S.sm.amtTopPct + '">' +
      '<span class="unit">%</span>' +
      '<label>其中</label><input type="number" id="amtQuotaN" min="0" max="' + cap + '" step="1" value="' + quotaN + '">' +
      '<span class="unit">个来自大额池</span><span class="pctnote">占比 ' + pctTxt + '</span>' +
      '</div>';

    h += '<div class="amt-plot-wrap"><canvas id="amtPlot" height="104"></canvas>' +
      '<div class="amt-tip" id="amtTip"></div>' +
      '<div class="amt-track"><div class="tk-rail" id="amtRail">' +
      '<i class="tk-fill" id="amtFill"></i>' +
      '<button class="tk-handle" id="amtHandle" type="button" title="拖动改阈值；双击复位 25%" aria-label="大额池阈值"></button>' +
      '</div></div></div>';

    h += '<div class="amt-ro">' +
      '<span>最小 <b>¥' + esc(fmtAmtShort(ser.min)) + '</b></span>' +
      '<span>中位 <b>¥' + esc(fmtAmtShort(med)) + '</b></span>' +
      '<span>最大 <b>¥' + esc(fmtAmtShort(ser.max)) + '</b></span>' +
      '<span class="thr">阈值（前 ' + S.sm.amtTopPct + '%）<b>¥' + esc(fmtAmtShort(t.thr)) + '</b> · 及以上 <b>' + nf(t.cnt) + '</b> 个</span>' +
      ((ser.min > 0 && ser.max / ser.min > 20) ? '<span>对数轴</span>' : '') +
      '</div>';

    var split = S.sm.coverage
      ? dr.byMonth.reduce(function (a, b) { return a + (b.amtHit || 0); }, 0)
      : (dr.amtHitTotal || 0);
    h += '<div class="amt-hint">本次预演：抽 <b>' + nf(total) + '</b> 个，其中 <b>' + nf(split) + '</b> 个来自大额池' +
      '（大额池共 ' + nf(t.topN) + ' 个）· 拖下方滑轨改阈值</div>';
    return h;
  }

  /** 画点状图 + 阈值滑轨（v1.0：图上不再拖虚线，改拖图下方的手柄） */
  function mountAmtPlot(l) {
    var cv = document.getElementById('amtPlot');
    if (!cv || !S.sm.amtOn) return;
    var ser = amtSeriesFor(l);
    var list = ser.list;
    if (!list.length) return;
    var tip = document.getElementById('amtTip');
    var rail = document.getElementById('amtRail');
    var handle = document.getElementById('amtHandle');
    var fill = document.getElementById('amtFill');
    var topIn = document.getElementById('amtTop');
    var W = Math.max(240, cv.clientWidth || 300), H = 104;
    var dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    cv.style.height = H + 'px';
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    var L = 8, R = 8, T = 10, B = 10;
    var min = ser.min, max = ser.max;
    var useLog = min > 0 && max / min > 20;
    var tmin = useLog ? Math.log10(min) : min;
    var tmax = useLog ? Math.log10(max) : max;
    var span = (tmax - tmin) || 1;
    function tx(v) { return useLog ? Math.log10(Math.max(v, min)) : v; }
    function X(v) { return max === min ? (W / 2) : (L + (tx(v) - tmin) / span * (W - L - R)); }
    function invX(x) {
      if (max === min) return min;
      var t = tmin + (x - L) / (W - L - R) * span;
      return useLog ? Math.pow(10, t) : t;
    }
    var step = Math.ceil(list.length / 3000);

    function paint() {
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(28,36,48,.035)';
      ctx.fillRect(L, T, W - L - R, H - T - B);
      var t = amtThreshold(ser, S.sm.amtTopPct);
      var thrX = X(t.thr);
      ctx.fillStyle = 'rgba(196,110,60,.07)';
      ctx.fillRect(thrX, T, Math.max(0, W - R - thrX), H - T - B);
      ctx.fillStyle = 'rgba(52,72,96,.72)';
      for (var i = 0; i < list.length; i += step) {
        var x = X(list[i].a);
        var y = T + 2 + (C.hashStr(list[i].k) % 997) / 997 * (H - T - B - 6);
        ctx.fillRect(x - .7, y, 2, 2);
      }
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = 'rgba(196,110,60,.9)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(thrX + .5, T - 4);
      ctx.lineTo(thrX + .5, H - B);
      ctx.stroke();
      ctx.restore();
      var label = '前 ' + S.sm.amtTopPct + '%';
      ctx.fillStyle = 'rgba(150,78,36,.95)';
      ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
      var tw = ctx.measureText(label).width;
      var lx = Math.min(W - R - tw - 2, Math.max(L + 2, thrX + 4));
      ctx.fillText(label, lx, T + 8);
      ctx.fillStyle = 'rgba(90,100,115,.75)';
      ctx.fillText('¥' + fmtAmtShort(min), L, H - 1);
      var rt = '¥' + fmtAmtShort(max);
      ctx.fillText(rt, W - R - ctx.measureText(rt).width, H - 1);
    }

    function lowerBound(v) {
      var lo = 0, hi = list.length;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (list[mid].a < v) lo = mid + 1; else hi = mid; }
      return lo;
    }
    function countGE(v) { return list.length - lowerBound(v); }

    /** 手柄像素 → X%：invX → 金额 → lowerBound 反查名次。禁止用像素比例直接当百分比（v0.8 坑 #12） */
    function pctFromX(x) {
      var v0 = invX(x);
      var idx = lowerBound(v0);
      idx = Math.max(0, Math.min(list.length - 1, idx));
      return Math.max(1, Math.min(100, Math.round((list.length - idx) / list.length * 100)));
    }

    function syncHandle() {
      var t = amtThreshold(ser, S.sm.amtTopPct);
      var x = X(t.thr);
      if (handle) { handle.style.left = x + 'px'; handle.setAttribute('data-label', '前 ' + S.sm.amtTopPct + '%'); }
      if (fill) fill.style.left = x + 'px';
      if (topIn && +topIn.value !== S.sm.amtTopPct) topIn.value = S.sm.amtTopPct;
    }

    paint();
    syncHandle();

    cv.onmousemove = function (e) {
      var x = e.clientX - cv.getBoundingClientRect().left;
      if (tip) {
        tip.style.display = 'block';
        tip.style.left = Math.min(W - 150, Math.max(0, x + 8)) + 'px';
        tip.textContent = '¥' + fmtAmtShort(invX(x)) + ' · 及以上 ' + countGE(invX(x)) + ' 个';
      }
    };
    cv.onmouseleave = function () { if (tip) tip.style.display = 'none'; };

    if (rail && handle) {
      var dragging = false;
      var localX = function (e) { return e.clientX - rail.getBoundingClientRect().left; };
      var apply = function (x) { S.sm.amtTopPct = pctFromX(x); paint(); syncHandle(); };
      handle.onmousedown = function (e) { dragging = true; e.preventDefault(); e.stopPropagation(); };
      rail.onmousedown = function (e) { dragging = true; apply(localX(e)); e.preventDefault(); };
      var mv = function (e) { if (dragging) apply(localX(e)); };
      var up = function () {
        if (!dragging) return;
        dragging = false;
        window.removeEventListener('mousemove', mv);
        window.removeEventListener('mouseup', up);
        persistSm(l); render();
      };
      window.addEventListener('mousemove', mv);
      window.addEventListener('mouseup', up);
      handle.ondblclick = function () { S.sm.amtTopPct = 25; persistSm(l); render(); };
      handle.onkeydown = function (e) {
        var st = e.shiftKey ? 10 : 1;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') S.sm.amtTopPct = Math.max(1, S.sm.amtTopPct - st);
        else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') S.sm.amtTopPct = Math.min(100, S.sm.amtTopPct + st);
        else return;
        e.preventDefault();
        persistSm(l); render();
      };
    }
  }

  /** 本次抽凭结果表：列由「抽样明细字段」决定 */
  function resultFieldsTable(l) {
    var res = sampleItems(l);
    var flds = ensureFields(l);
    var hasNo = flds.indexOf(-2) >= 0;
    var list = res.items.slice(0, 30);
    var html = '<div class="res-scroll"><table class="res-table"><thead><tr>';
    if (!hasNo) html += '<th style="width:34px">#</th>';
    html += flds.map(function (fi) {
      var num = (fi >= 0 && l.types[fi] === 'number') || fi === res.dCol || fi === res.cCol;
      return '<th' + (num ? ' class="num"' : '') + '>' + esc(fieldName(l, fi)) + '</th>';
    }).join('');
    html += '<th style="width:44px"></th><th style="width:30px"></th></tr></thead><tbody>';
    list.forEach(function (it, i) {
      html += '<tr>';
      if (!hasNo) html += '<td>' + (i + 1) + '</td>';
      html += flds.map(function (fi) {
        var v = fieldValue(l, it, fi, res.dCol, res.cCol);
        var isNum = typeof v === 'number';
        var disp = isNum ? C.fmtCell(v, 'number') : String(v == null ? '' : v);
        if (isNum) return '<td class="num" title="' + esc(disp) + '">' + esc(disp) + '</td>';
        return '<td title="' + esc(disp) + '"><span class="ell' + (fi === -1 ? ' ell-k' : '') + '">' + esc(disp) + '</span></td>';
      }).join('');
      var manRep = (it.p.reps || []).some(function (r) { return r.manual; });
      html += '<td><span class="exp" data-act="view-voucher" data-k="' + esc(it.p.key) + '">明细</span>' +
        (manRep ? '<span class="vg-flag" title="这条凭证的取值行由人工指定">人工取值行</span>' : '') + '</td>' +
        '<td><button class="x-del" data-act="del-pool-item" data-k="' + esc(it.p.key) + '" title="从样本里删掉这张凭证">×</button></td></tr>';
    });
    if (res.items.length > 30) {
      html += '<tr><td colspan="' + (flds.length + (hasNo ? 1 : 3)) + '" style="color:#7d8794;text-align:center">另有 ' + (res.items.length - 30) + ' 个凭证，见下方抽样集清单</td></tr>';
    }
    return html + '</tbody></table></div>';
  }

  /* ============================================================
   * 渲染：抽样集
   * ============================================================ */
  function previewInfo(l) {
    if (l._pv && l._pv.sig === l.headers.join('|')) return l._pv;
    var s = C.findCol(l.headers, C.PATTERNS.summary);
    if (s < 0) s = C.findCol(l.headers, C.PATTERNS.subject);
    if (s < 0) s = 1;
    var d = C.findCol(l.headers, C.PATTERNS.amountD);
    var c = C.findCol(l.headers, C.PATTERNS.amountC);
    if (d < 0 && c < 0) d = C.findCol(l.headers, C.PATTERNS.contract);
    var info = { summary: s, dr: d, cr: c, sig: l.headers.join('|') };
    l._pv = info;
    return info;
  }

  /* v1.2：抽样集清单 —— 常驻在抽凭页上，不用点任何按钮就能看着自己删 */
  function poolListHTML(l) {
    if (!l) return '<div class="empty-hint">选择清单后显示。</div>';
    var c = ensureDerived(l);
    var pool = l.pool || [];
    var q = (S.ui.poolQuery || '').toLowerCase();
    var items = pool.map(function (p) {
      var v = c.byKey.get(p.key);
      return { p: p, v: v };
    }).filter(function (it) { return it.v; });
    if (q) items = items.filter(function (it) { return it.p.key.toLowerCase().indexOf(q) >= 0; });

    var byMonth = {};
    items.forEach(function (it) {
      var m = it.v.month || '__none__';
      (byMonth[m] = byMonth[m] || []).push(it);
    });
    var monthKeys = Object.keys(byMonth).sort();
    var maxM = Math.max.apply(null, [1].concat(monthKeys.map(function (m) { return byMonth[m].length; })));
    var pv = previewInfo(l);
    var lastId = ((l.batches || []).slice(-1)[0] || {}).id || null;

    var html = '';
    html += '<div class="pool-search"><input id="poolQ" placeholder="搜索 PwC编号…" value="' + esc(S.ui.poolQuery) + '">' +
      '<button class="btn sm danger" data-act="clear-pool"' + (pool.length ? '' : ' disabled') + '>清空抽样集</button></div>';

    if (!pool.length) {
      html += '<div class="cond-empty">抽样集是空的。<br>在「数据与筛选」勾选行加入，或在「抽凭」页执行抽凭。</div>';
    } else if (!items.length) {
      html += '<div class="cond-empty">没有匹配的凭证。</div>';
    } else {
      monthKeys.forEach(function (m) {
        var arr = byMonth[m];
        html += '<div class="pool-group"><div class="pool-group-head"><span>' + (m === '__none__' ? '未识别月份' : C.monthLabel(m)) + '</span>' +
          '<span>' + arr.length + '</span><span class="bar"><i style="width:' + Math.round(arr.length / maxM * 100) + '%"></i></span></div>';
        arr.forEach(function (it) {
          var open = !!S.ui.poolOpen[it.p.key];
          var isManual = it.p.source === 'manual';
          var isLast = !isManual && lastId && it.p.batchId === lastId;
          var srcTxt = isManual ? '手选' : (isLast ? '本次抽中' : '之前抽中');
          var srcCls = isManual ? 'manual' : (isLast ? 'rand' : 'old');
          html += '<div class="pool-item' + (open ? ' open' : '') + '">' +
            '<div class="pi-top"><button class="pi-x" data-act="pool-toggle" data-k="' + esc(it.p.key) + '" style="width:12px">' + (open ? '▾' : '▸') + '</button>' +
            '<span class="pi-k" title="' + esc(it.p.key) + '">' + esc(it.p.key) + '</span>' +
            '<span class="tag ' + srcCls + '">' + srcTxt + '</span>' +
            '<span class="pi-n">' + it.v.rows.length + ' 行</span>' +
            '<button class="pi-x" data-act="pool-del" data-k="' + esc(it.p.key) + '" title="移出抽样集">×</button></div>';
          if (open) {
            var body = it.v.rows.slice(0, 12).map(function (ri) {
              var row = l.rows[ri];
              var sum = row[pv.summary];
              var amt = '', side = '';
              if (pv.dr >= 0 && row[pv.dr] !== '' && row[pv.dr] != null) { amt = row[pv.dr]; side = '借'; }
              else if (pv.cr >= 0 && row[pv.cr] !== '' && row[pv.cr] != null) { amt = row[pv.cr]; side = '贷'; }
              return '<tr><td class="sm" title="' + esc(String(sum == null ? '' : sum)) + '">' + esc(String(sum == null ? '' : sum)) + '</td>' +
                '<td class="num" title="' + side + '">' + (side ? '<i>' + side + '</i>' : '') + esc(C.fmtAmount(typeof amt === 'number' ? amt : Number(amt)) || (amt === '' ? '' : String(amt))) + '</td></tr>';
            }).join('');
            html += '<div class="pi-rows"><table class="mini-table"><thead><tr><th>摘要</th><th style="text-align:right">金额</th></tr></thead><tbody>' + body +
              (it.v.rows.length > 12 ? '<tr><td colspan="2" style="color:#7d8794">… 共 ' + it.v.rows.length + ' 行</td></tr>' : '') +
              '</tbody></table><div class="pi-more" data-act="view-voucher" data-k="' + esc(it.p.key) + '">查看完整凭证明细 →</div></div>';
          }
          html += '</div>';
        });
        html += '</div>';
      });
    }
    html += '</div>';
    return html;
  }

  /* ============================================================
   * 汇总渲染
   * ============================================================ */
  function render() {
    var app = $('#app');
    app.setAttribute('data-tab', S.tab);
    $$('.tabs button').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-tab') === S.tab); });
    renderTop();
    renderSidebar();
    renderStageData();
    renderPanelFilter();
    renderStageSample();
    closePopover();
  }
  var renderSoon = debounce(render, 16);

  /* ============================================================
   * 表头筛选浮层
   * ============================================================ */
  function closePopover() {
    if (S.popover) { S.popover.remove(); S.popover = null; }
  }

  function openHeaderMenu(btn, ci) {
    closePopover();
    var l = active();
    if (!l) return;
    var u = lstate(l);
    var col = ci;
    var name = ci === -1 ? 'PwC编号' : l.headers[ci];
    var type = ci === -1 ? 'text' : l.types[ci];

    // 当前列已有的值筛选（in 条件）
    var existing = (l.filters.conds || []).filter(function (c) { return c.col === ci && c.op === 'in'; })[0];
    var selectedVals = existing ? inVals(existing) : null;

    // 统计当前(其他条件过滤后)的值分布
    var baseIdx = filteredIdx(l);
    var counts = {}, maxShow = 400;
    for (var i = 0; i < baseIdx.length; i++) {
      var ri = baseIdx[i];
      var v = ci === -1 ? l._c.keys[ri] : l.rows[ri][ci];
      var s = (v == null ? '' : String(v));
      if (s === '') s = '(空白)';
      counts[s] = (counts[s] || 0) + 1;
    }
    var keys = Object.keys(counts).sort(function (a, b) {
      if (type === 'number') return Number(a) - Number(b);
      return a.localeCompare(b, 'zh-CN');
    });
    var hidN = (l.hidden || []).length;

    /* 勾选状态记在内存里：搜索过滤不丢（v0.7） */
    var picked = {};
    if (selectedVals) selectedVals.forEach(function (k) { if (k !== '') picked[k] = 1; });

    var pop = document.createElement('div');
    pop.className = 'popover';
    pop.innerHTML =
      '<div class="pop-head">' + esc(name) + '<span class="ty">' + (type === 'number' ? '数值' : type === 'date' ? '日期' : '文本') + ' · ' + nf(keys.length) + ' 个值</span></div>' +
      '<div class="pop-sec"><div class="lbl">排序</div><div class="sort-btns">' +
      '<button class="btn" data-hm="sort-asc">升序 ↑</button><button class="btn" data-hm="sort-desc">降序 ↓</button>' +
      '<button class="btn" data-hm="sort-clear">清除</button></div></div>' +
      '<div class="pop-sec"><div class="lbl">按值筛选<span class="sel-cnt" id="hmCnt"></span></div>' +
      '<input class="val-search" id="hmSearch" placeholder="搜索值…">' +
      '<div class="val-tools">' +
      '<label class="allbox"><input type="checkbox" id="hmAll"><span>全选</span></label>' +
      '<button class="btn sm ghost" data-hm="none">全不选</button>' +
      '<button class="btn sm ghost" data-hm="inv">反选</button>' +
      '</div>' +
      '<div class="val-list" id="hmList"></div>' +
      (keys.length > maxShow ? '<div style="font-size:10.5px;color:#9aa3ae;margin-top:3px">仅显示前 ' + maxShow + ' 个值，可用搜索定位</div>' : '') +
      '</div>' +
      '<div class="pop-sec"><div class="lbl">按条件筛选</div>' +
      '<div style="display:flex;gap:4px"><select id="hmOp" style="flex:1;border:1px solid #cfd4dc;border-radius:4px;padding:3px;font-size:11.5px">' +
      opsFor(type).map(function (o) { return '<option value="' + o[0] + '">' + o[1] + '</option>'; }).join('') + '</select>' +
      '<input id="hmVal" placeholder="值" style="flex:1;width:70px;border:1px solid #cfd4dc;border-radius:4px;padding:3px 5px;font-size:11.5px"></div>' +
      '</div>' +
      '<div class="pop-sec"><div class="lbl">列</div><div class="col-acts">' +
      (ci === -1 ? '' : '<button class="btn sm ghost" data-hm="hide">隐藏此列</button>') +
      '<button class="btn sm ghost" data-hm="settings">列设置…</button>' +
      (hidN ? '<button class="btn sm ghost" data-hm="showall">显示全部列</button>' : '') +
      '</div></div>' +
      '<div class="pop-foot"><button class="btn" data-hm="clear">清除本列</button><button class="btn primary" data-hm="apply">应用</button></div>';

    document.body.appendChild(pop);
    S.popover = pop;
    var r = btn.getBoundingClientRect();
    var left = Math.min(r.left - 6, window.innerWidth - 270);
    var top = r.bottom + 4;
    if (top + pop.offsetHeight > window.innerHeight - 10) top = Math.max(8, r.top - pop.offsetHeight - 4);
    pop.style.left = Math.max(8, left) + 'px';
    pop.style.top = top + 'px';

    /* ---- 值列表：渲染 / 全选同步 ---- */
    var listEl = $('#hmList', pop);
    var searchEl = $('#hmSearch', pop);
    var allEl = $('#hmAll', pop);
    var cntEl = $('#hmCnt', pop);

    function curKeys() {
      var q2 = searchEl.value.trim().toLowerCase();
      return keys.filter(function (k) { return !q2 || k.toLowerCase().indexOf(q2) >= 0; }).slice(0, maxShow);
    }
    function syncTools() {
      var ks = curKeys();
      var n = 0;
      for (var x = 0; x < ks.length; x++) if (picked[ks[x]]) n++;
      allEl.checked = ks.length > 0 && n === ks.length;
      allEl.indeterminate = n > 0 && n < ks.length;
      cntEl.textContent = '已选 ' + Object.keys(picked).length + ' / ' + keys.length;
    }
    function renderList() {
      var ks = curKeys();
      listEl.innerHTML = ks.length ? ks.map(function (k) {
        return '<label class="val-item"><input type="checkbox" value="' + esc(k) + '"' + (picked[k] ? ' checked' : '') + '>' +
          '<span class="nm" title="' + esc(k) + '">' + esc(k) + '</span><span class="ct">' + nf(counts[k]) + '</span></label>';
      }).join('') : '<div class="val-empty">没有匹配的值</div>';
      syncTools();
    }
    renderList();

    listEl.addEventListener('change', function (e) {
      var cb = e.target;
      if (!cb || cb.type !== 'checkbox') return;
      if (cb.checked) picked[cb.value] = 1; else delete picked[cb.value];
      syncTools();
    });
    searchEl.addEventListener('input', renderList);
    allEl.addEventListener('change', function () {
      var ks = curKeys();
      if (allEl.checked) ks.forEach(function (k) { picked[k] = 1; });
      else ks.forEach(function (k) { delete picked[k]; });
      renderList();
    });

    pop.addEventListener('click', function (e) {
      var b = e.target.closest('[data-hm]');
      if (!b) return;
      var act = b.getAttribute('data-hm');

      if (act === 'none' || act === 'inv') {
        var ks2 = curKeys();
        ks2.forEach(function (k) {
          if (act === 'none') delete picked[k];
          else if (picked[k]) delete picked[k]; else picked[k] = 1;
        });
        renderList(); return;
      }
      if (act === 'hide') { hideColumn(l, ci); closePopover(); return; }
      if (act === 'settings') { closePopover(); openColumnSettings(); return; }
      if (act === 'showall') { l.hidden = []; closePopover(); render(); saveSoon(); return; }

      if (act === 'sort-asc' || act === 'sort-desc' || act === 'sort-clear') {
        u.sortCol = act === 'sort-clear' ? null : ci;
        u.sortDir = act === 'sort-desc' ? -1 : 1;
        u.page = 1; closePopover(); render(); saveSoon(); return;
      }
      if (act === 'clear') {
        l.filters.conds = (l.filters.conds || []).filter(function (c) { return c.col !== ci; });
        u.page = 1; closePopover(); render(); saveSoon(); return;
      }
      if (act === 'apply') {
        var op = $('#hmOp', pop).value;
        var raw = $('#hmVal', pop).value;
        var vals = Object.keys(picked);
        // 移除本列旧条件
        l.filters.conds = (l.filters.conds || []).filter(function (c) { return c.col !== ci; });
        if (vals.length) {
          var realVals = vals.map(function (v) { return v === '(空白)' ? '' : v; });
          l.filters.conds.push({ col: ci, colName: name, op: 'in', v: realVals.join(','), vals: realVals, on: true });
        }
        if (raw !== '' && op) {
          if (op === 'between') {
            var parts = raw.split(/[,，~]/);
            l.filters.conds.push({ col: ci, colName: name, op: 'between', v: (parts[0] || '').trim(), v2: (parts[1] || '').trim(), on: true });
          } else {
            l.filters.conds.push({ col: ci, colName: name, op: op, v: raw, on: true });
          }
        }
        u.page = 1;
        closePopover(); render(); saveSoon();
      }
    });
  }

  /* 隐藏列（v0.7） */
  function hideColumn(l, ci) {
    if (ci === -1) return;
    if (!l.hidden) l.hidden = [];
    if (l.hidden.indexOf(ci) < 0) l.hidden.push(ci);
    lstate(l).page = 1;
    render(); saveSoon();
  }

  document.addEventListener('click', function (e) {
    if (S.popover && !S.popover.contains(e.target)) closePopover();
  }, true);
  document.addEventListener('scroll', function (e) {
    if (S.popover && e.target && e.target.id === 'tableWrap') closePopover();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closePopover(); var ov = $('.overlay'); if (ov) ov.remove(); }
    /* v1.2：覆盖取值的输入框回车 = 提交成气泡格子 */
    if (e.key === 'Enter' && e.target && e.target.classList && e.target.classList.contains('cover-text')) {
      var lck = active();
      var inpk = e.target;
      commitCoverText(lck, +inpk.getAttribute('data-ci'), inpk.value);
      inpk.value = '';
      e.preventDefault();
    }
  });

  /* ============================================================
   * 弹窗
   * ============================================================ */
  function modal(opts) {
    var ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = '<div class="modal" style="width:' + (opts.width || 720) + 'px">' +
      '<div class="modal-head"><h3>' + esc(opts.title) + '</h3>' +
      (opts.sub ? '<span class="sub">' + esc(opts.sub) + '</span>' : '') +
      '<button class="icon-btn" data-close>✕</button></div>' +
      '<div class="modal-body">' + opts.body + '</div>' +
      (opts.footer ? '<div class="modal-foot">' + opts.footer + '</div>' : '') +
      '</div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', function (e) {
      if (e.target === ov || e.target.closest('[data-close]')) ov.remove();
    });
    return ov;
  }

  function prompt2(title, label, value, cb) {
    var ov = modal({
      title: title, width: 420,
      body: '<div class="form-row"><label>' + esc(label) + '</label><input type="text" id="p2v" value="' + esc(value || '') + '"></div>',
      footer: '<div class="spacer"></div><button class="btn" data-close>取消</button><button class="btn primary" id="p2ok">确定</button>'
    });
    var inp = $('#p2v', ov);
    inp.focus(); inp.select();
    function ok() { var v = inp.value.trim(); if (!v) return; ov.remove(); cb(v); }
    $('#p2ok', ov).addEventListener('click', ok);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') ok(); });
  }

  function confirm2(title, msg, cb, danger) {
    var ov = modal({
      title: title, width: 440,
      body: '<div style="font-size:13px;line-height:1.8">' + msg + '</div>',
      footer: '<div class="spacer"></div><button class="btn" data-close>取消</button>' +
        '<button class="btn ' + (danger ? 'danger' : 'primary') + '" id="c2ok">确定</button>'
    });
    $('#c2ok', ov).addEventListener('click', function () { ov.remove(); cb(); });
  }

  function loading(msg) {
    var d = document.createElement('div');
    d.className = 'loading-mask';
    d.id = 'loadingMask';
    d.innerHTML = '<div class="spinner"></div><div>' + esc(msg || '处理中…') + '</div>';
    document.body.appendChild(d);
    return function () { var m = $('#loadingMask'); if (m) m.remove(); };
  }

  /* ============================================================
   * 导入向导
   * ============================================================ */
  async function pickFile() {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.xlsx,.csv';
    inp.onchange = function () {
      var f = inp.files[0];
      if (f) handleFile(f);
    };
    inp.click();
  }

  async function handleFile(file) {
    if (/\.xls$/i.test(file.name)) {
      return toast('不支持 .xls 老格式，请先在 Excel 中另存为 .xlsx', 'err', 4200);
    }
    parseAndWizard(file);
  }

  async function parseAndWizard(file) {
    var _t0 = (window.performance || Date).now();
    var done = loading('正在读取 ' + file.name + '…');
    try {
      var w = { file: file, name: file.name.replace(/\.[^.]+$/, ''), headerRow: 0, monthMap: {}, key: { cols: [], sep: '&', trim: true, pad: 0, padCol: -1, periodCol: -1 }, monthCol: null };
      if (/\.csv$/i.test(file.name)) {
        var text = await file.text();
        var rows = C.parseCsv(text);
        w.rawRows = rows;
        w.sheetNames = ['（CSV）'];
        w.sheetName = '（CSV）';
        w.isCsv = true;
      } else {
        var buf = await file.arrayBuffer();
        var wb = await C.openXlsx(buf);
        w.wb = wb;
        w.sheetNames = wb.sheetNames;
        var mask = document.getElementById('loadingMask');
        var lastPaint = 0;
        var prog = function (n, ratio) {
          if (!mask || !mask.lastElementChild) return;
          // 大表要读十几秒，必须让人看见它在动（每 8 万行刷一次，避免刷太勤）
          if (n - lastPaint < 80000) return;
          lastPaint = n;
          mask.lastElementChild.textContent = '正在解析工作表…  已读 ' + nf(n) + ' 行' +
            (ratio ? '（' + Math.round(ratio * 100) + '%）' : '');
        };
        var best = await wb.bestSheet(prog);
        w.sheetName = best.name || wb.sheetNames[0];
        w.rawRows = best.parsed.rows;
        if (best.skipped) toast('前 ' + best.skipped + ' 张表没有数据，已自动使用「' + best.name + '」', 'warn', 3400);
      }
      done();
      S.lastParse = { file: file.name, ms: Math.round((window.performance || Date).now() - _t0), rows: w.rawRows ? w.rawRows.length : 0, sheet: w.sheetName };
      if (!w.rawRows || w.rawRows.length < 2) {
        return toast('「' + (w.sheetName || '工作表') + '」里没有数据行（只有表头或全空）', 'err', 4000);
      }
      openWizard(w);
    } catch (err) {
      done();
      console.error(err);
      var msg = err && err.message ? err.message : String(err);
      if (/Invalid string length|out of memory|Array buffer allocation|too large/i.test(msg) || err instanceof RangeError) {
        msg = '文件太大，浏览器一次性解析失败。<br>办法：在 Excel 里按行拆成几份（<b>每份保留同一行表头</b>），先导第一份，再点清单上的 <b>⊕</b> 逐个追加，最后合并成一个清单。';
        return modal({
          title: '文件过大，解析失败', width: 520,
          body: '<div style="font-size:12.5px;line-height:1.9">' + msg + '</div>',
          footer: '<div class="spacer"></div><button class="btn primary" data-close>知道了</button>'
        });
      }
      toast('读取失败：' + msg, 'err', 6000);
    }
  }

  function wizardRows(w) {
    var raw = w.rawRows.slice(w.headerRow);
    var headers = (raw[0] || []).map(function (h, i) { return String(h == null || h === '' ? '列' + (i + 1) : h).trim(); });
    var rows = [], rn = [];
    for (var i = 1; i < raw.length; i++) {
      var r = raw[i];
      if (!r || !r.some(function (v) { return v !== '' && v != null; })) continue;
      rows.push(r);
      rn.push(i + w.headerRow + 1);
    }
    var cols = Math.max(headers.length, 1);
    return { headers: headers, rows: rows, cols: cols, rn: rn };
  }

  /* ============================================================
   * 追加数据（大文件拆分后合并：表头一致才允许）
   * ============================================================ */
  function readRawTable(file) {
    return (async function () {
      if (/\.csv$/i.test(file.name)) {
        return { raw: C.parseCsv(await file.text()), sheet: 'CSV' };
      }
      var wb = await C.openXlsx(await file.arrayBuffer());
      var best = await wb.bestSheet();          // 与新建导入同一套挑表逻辑：跳过封面/说明页
      return { raw: best.parsed.rows, sheet: best.name };
    })();
  }

  function tableFromRaw(raw) {
    var headers = (raw[0] || []).map(function (h, i) { return String(h == null || h === '' ? '列' + (i + 1) : h).trim(); });
    var rows = [], rn = [];
    for (var i = 1; i < raw.length; i++) {
      var r = raw[i];
      if (!r || !r.some(function (v) { return v !== '' && v != null; })) continue;
      rows.push(r); rn.push(i + 1);
    }
    return { headers: headers, rows: rows, rn: rn };
  }

  function headerDiff(t, g) {
    var miss = t.filter(function (h) { return g.indexOf(h) < 0; });
    var extra = g.filter(function (h) { return t.indexOf(h) < 0; });
    var ok = t.length === g.length && t.every(function (h, i) { return h === g[i]; });
    if (ok) return { ok: true };
    var html = '<div><b>当前清单</b> ' + t.length + ' 列　·　<b>待合并文件</b> ' + g.length + ' 列</div>';
    if (miss.length) html += '<div style="margin-top:6px;color:#b32222">缺列：' + miss.slice(0, 8).map(esc).join('、') + (miss.length > 8 ? ' 等 ' + miss.length + ' 列' : '') + '</div>';
    if (extra.length) html += '<div style="margin-top:6px;color:#b32222">多列：' + extra.slice(0, 8).map(esc).join('、') + (extra.length > 8 ? ' 等 ' + extra.length + ' 列' : '') + '</div>';
    if (!miss.length && !extra.length) html += '<div style="margin-top:6px;color:#b32222">列名相同，但顺序不一致</div>';
    return { ok: false, html: html };
  }

  function appendData(l, fileIn) {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.xlsx,.csv';
    inp.onchange = function () {
      var f = inp.files[0]; if (!f) return;
      handleAppendFile(l, f);
    };
    if (fileIn) return handleAppendFile(l, fileIn);
    inp.click();
  }

  function handleAppendFile(l, f) {
    {
      if (/\.xls$/i.test(f.name)) return toast('不支持 .xls 老格式，请先另存为 .xlsx', 'err', 4200);
      var go = function () {
        var done = loading('正在读取 ' + f.name + '…');
        readRawTable(f).then(function (r) {
          done();
          var d = tableFromRaw(r.raw);
          if (!d.rows.length) return toast('「' + (r.sheet || '工作表') + '」里没有数据行，无法合并', 'err', 4200);
          var diff = headerDiff(l.headers, d.headers);
          if (!diff.ok) {
            modal({
              title: '表头不一致，无法合并', width: 560,
              body: '<div style="font-size:12.5px;line-height:1.9">' + diff.html +
                '<div style="margin-top:12px;color:#7d8794">合并要求：列数相同、列名相同、顺序相同（列名首尾空格忽略）。<br>请把文件整理成与「' + esc(l.name) + '」相同的表头后再试。</div></div>',
              footer: '<div class="spacer"></div><button class="btn primary" data-close>知道了</button>'
            });
            return;
          }
          confirm2('合并 ' + nf(d.rows.length) + ' 行？',
            '文件：' + esc(f.name) + '<br>表头：' + d.headers.length + ' 列，与「' + esc(l.name) + '」一致 ✓<br>' +
            '行数：' + nf(l.rows.length) + ' + ' + nf(d.rows.length) + ' = <b>' + nf(l.rows.length + d.rows.length) + '</b> 行<br>' +
            '<span style="color:#7d8794">编号规则、月份映射、筛选条件、抽样集都沿用当前清单，不重算。</span>',
            function () { doMerge(l, f, d); });
        }).catch(function (e) {
          done(); console.error(e);
          toast('读取失败：' + (e.message || e), 'err', 5000);
        });
      };
      go();
    }
  }

  function doMerge(l, file, d) {
    var n = l.headers.length;
    var add = d.rows.map(function (r) { var o = r.slice(0, n); while (o.length < n) o.push(''); return o; });
    if (!l.sources || !l.sources.length) {
      l.sources = [{ name: l.fileName || l.name, at: l.importedAt || Date.now(), rows: l.rows.length }];
    }
    var si = l.sources.length;
    l.sources.push({ name: file.name, at: Date.now(), rows: add.length });
    if (!l.rowSrc || l.rowSrc.length !== l.rows.length) {
      l.rowSrc = l.rows.map(function () { return 0; });
    }
    for (var j = 0; j < add.length; j++) l.rowSrc.push(si);
    l.rows = l.rows.concat(add);
    l.rowNos = (l.rowNos || []).concat(d.rn);
    l._rowsDirty = true;
    l._poolSet = null;
    rebuildDerived(l);
    S.lastRun[l.id] = null;
    saveSoon();
    render();
    var st = ensureDerived(l).stats;
    toast('已合并 ' + nf(add.length) + ' 行，「' + l.name + '」现有 ' + nf(l.rows.length) + ' 行 / ' + nf(st.voucherCount) + ' 个凭证（来源 ' + l.sources.length + ' 个文件）', 'ok', 3800);
  }

  function openWizard(w) {
    var ov = modal({
      title: '导入清单',
      sub: w.file.name + ' · ' + (w.file.size / 1024).toFixed(0) + ' KB',
      width: 940,
      body: '<div id="wzBody"></div>',
      footer: '<div class="note" id="wzFootNote"></div><div class="spacer"></div>' +
        '<button class="btn" data-close>取消</button><button class="btn primary lg" id="wzOk">导入</button>'
    });

    function paint() {
      var d = wizardRows(w);
      if (!w.key.cols.length) {
        var sg = C.suggestKey(d.headers);
        w.key.cols = sg.cols.slice();
        w.key.padCol = sg.padCol;
        w.key.periodCol = -1;
        w.preset = sg.preset;
      }
      if (w.monthCol === null) w.monthCol = C.suggestMonthCol(d.headers);

      var html = '<div style="display:grid;grid-template-columns:1.05fr .95fr;gap:18px">';

      /* 左列 */
      html += '<div>';
      html += '<div class="form-row"><label>清单名称</label><input type="text" id="wzName" value="' + esc(w.name) + '">' +
        '<div class="help">上传后左侧列表显示这个名称，后续抽凭记录挂在它名下。</div></div>';
      html += '<div class="form-2">';
      html += '<div class="form-row"><label>工作表</label>' + (w.isCsv ? '<input type="text" value="CSV" disabled>' :
        '<select id="wzSheet">' + w.sheetNames.map(function (s) { return '<option' + (s === w.sheetName ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</select>') + '</div>';
      html += '<div class="form-row"><label>表头所在行</label><input type="number" id="wzHeader" min="1" value="' + (w.headerRow + 1) + '">' +
        '<div class="help">默认第 1 行。</div></div>';
      html += '</div>';

      html += '<div class="form-row" style="margin-top:4px"><label>PwC 编号（唯一键）</label>' +
        '<div class="preset-chips" style="margin-bottom:8px">' +
        '<button class="preset-chip' + (w.preset === 'voucher' ? ' on' : '') + '" data-wz="preset" data-p="voucher">期间＋凭证类型＋凭证号</button>' +
        '<button class="preset-chip' + (w.preset === 'contract' ? ' on' : '') + '" data-wz="preset" data-p="contract">合同编号</button>' +
        '<button class="preset-chip' + (w.preset === 'custom' ? ' on' : '') + '" data-wz="preset" data-p="custom">自定义</button>' +
        '</div>' +
        '<div class="col-picker" id="wzCols">' + d.headers.map(function (h, i) {
          var oi = w.key.cols.indexOf(i);
          return '<label class="col-pick' + (oi >= 0 ? ' on' : '') + '"><input type="checkbox" data-col="' + i + '"' + (oi >= 0 ? ' checked' : '') + '>' +
            '<span class="ord' + (oi >= 0 ? '' : ' none') + '">' + (oi >= 0 ? oi + 1 : '·') + '</span>' +
            '<span class="nm">' + esc(h) + '</span><span class="ty">' + typeName(C.detectType(d.rows.slice(0, 300).map(function (r) { return r[i]; }))) + '</span></label>';
        }).join('') + '</div>' +
        (function () {
          var order = w.key.cols.map(function (ci) { return d.headers[ci]; });
          if (!order.length) return '<div class="keysum bad">尚未选择列</div>';
          return '<div class="keysum">拼接顺序：' + order.map(function (h, i) {
            return '<b>' + (i + 1) + '</b> ' + esc(h);
          }).join(' <span>→</span> ') + '</div>';
        })() +
        '<div class="help">按勾选顺序用「' + (w.key.sep === '' ? '无分隔' : esc(w.key.sep)) + '」连接。一个编号对应一个凭证，凭证下可以有多行。</div>' +
        '</div>';

      html += '<div class="form-2" style="margin-top:-4px">' +
        '<div class="form-row"><label>分隔符</label><select id="wzSep">' +
        ['&', '-', '_', '|', '/', ''].map(function (s) { return '<option value="' + s + '"' + (w.key.sep === s ? ' selected' : '') + '>' + (s === '' ? '（不分隔）' : s) + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="form-row"><label>凭证号补零位数</label><input type="number" id="wzPad" min="0" max="12" value="' + (w.key.pad || 0) + '">' +
        '<div class="help">0 = 不处理。CSV / 数值列会丢掉 0001 的前导零，填 4 可补回。</div></div>' +
        '</div>';

      html += '<div class="form-row"><label style="font-weight:400">' +
        '<label style="display:inline-flex;gap:6px;align-items:center;font-size:12px"><input type="checkbox" id="wzTrim"' + (w.key.trim !== false ? ' checked' : '') + '>去掉首尾空格</label>' +
        ' &nbsp;&nbsp;<label style="display:inline-flex;gap:6px;align-items:center;font-size:12px"><input type="checkbox" id="wzHalf"' + (w.key.fullwidth ? ' checked' : '') + '>全角转半角</label>' +
        '</label></div>';

      html += '<div class="form-row"><label>期间列标准化</label><select id="wzPeriod">' +
        '<option value="-1"' + (w.key.periodCol == null || w.key.periodCol < 0 ? ' selected' : '') + '>不处理（保留原样）</option>' +
        d.headers.map(function (h, i) { return '<option value="' + i + '"' + (w.key.periodCol === i ? ' selected' : '') + '>' + esc(h) + ' → 2026-01</option>'; }).join('') +
        '</select><div class="help">同一期间有多种写法（2026年1期 / 202601）时，统一后可避免同一凭证被拆成两个编号。</div></div>';
      html += '</div>';

      /* 右列 */
      html += '<div>';
      html += '<div class="form-row"><label>编码诊断</label><div class="diag" id="wzDiag"></div></div>';
      html += '<div class="form-row"><label>月份来源</label><select id="wzMonth">' +
        '<option value="-1"' + (w.monthCol == null || w.monthCol < 0 ? ' selected' : '') + '>不设置（不能用月份覆盖）</option>' +
        d.headers.map(function (h, i) { return '<option value="' + i + '"' + (w.monthCol === i ? ' selected' : '') + '>' + esc(h) + '</option>'; }).join('') +
        '</select><div class="help">用于按月份筛选与「尽量覆盖所有月份」。优先选记账日期，其次期间。</div></div>';
      html += '<div id="wzMonthBox"></div>';
      html += '<div class="wz-next"><b>导入之后</b>' +
        '<div>① 中间表格按表头 <span class="kbd">▾</span> 选值筛选，右侧可保存为筛选组；</div>' +
        '<div>② 抽凭页输入凭证个数直接抽，勾选「尽量覆盖所有月份」可按月分配；</div>' +
        '<div>③ 抽中的凭证进右侧抽样集，可再手动加样或移除。</div></div>';
      html += '</div>';

      html += '</div>';
      $('#wzBody', ov).innerHTML = html;
      paintDiag(w, d);
      paintMonth(w, d);
      $('#wzFootNote', ov).textContent = nf(d.rows.length) + ' 行 · ' + d.headers.length + ' 列';
    }

    function typeName(t) { return t === 'number' ? '数值' : t === 'date' ? '日期' : '文本'; }

    function paintDiag(w, d) {
      var box = $('#wzDiag', ov);
      if (!w.key.cols.length) { box.innerHTML = '<div class="diag-msg err">请至少勾选一列作为编号</div>'; return; }
      var opt = { sep: w.key.sep, trim: w.key.trim !== false, fullwidth: !!w.key.fullwidth, upper: false, pad: w.key.pad || 0, padCol: w.key.padCol, periodCol: w.key.periodCol };
      var keys = d.rows.map(function (r) { return C.buildKey(r, w.key.cols, opt); });
      var map = {}, empty = 0, maxRows = 0, one = 0;
      keys.forEach(function (k) {
        if (!k || !k.replace(/[&\-_|/ ]/g, '')) { empty++; }
        var e = map[k] || (map[k] = { n: 0 });
        e.n++;
      });
      var list = Object.keys(map).map(function (k) { return { k: k, n: map[k].n }; });
      list.forEach(function (x) { if (x.n > maxRows) maxRows = x.n; if (x.n === 1) one++; });

      // 期间写法混用检测
      var shapes = {};
      var shapeOf = function (v) {
        var x = String(v == null ? '' : v).trim();
        if (!x) return null;
        if (/\d{4}\s*年.*[期月]/.test(x)) return '中文年月';
        if (/^\d{8}$/.test(x)) return '8位数字';
        if (/^\d{6}$/.test(x)) return '6位数字';
        if (/^\d{4}[-\/.]\d{1,2}/.test(x)) return '带分隔符';
        return null;
      };
      w.key.cols.forEach(function (ci) {
        var local = {};
        d.rows.slice(0, 400).forEach(function (r) {
          var sh = shapeOf(r[ci]);
          if (sh) local[sh] = 1;
        });
        var cnt = Object.keys(local).length;
        if (cnt > 1) shapes[d.headers[ci]] = Object.keys(local);
      });

      var msg = '';
      if (empty) msg += '<div class="diag-msg err">' + nf(empty) + ' 行生成的编号为空，这些行会被当作单独凭证，建议检查列选择。</div>';
      if (list.length === d.rows.length && d.rows.length > 1) {
        msg += '<div class="diag-msg warn">每个编号只有 1 行：当前组合下「按凭证抽」等于「按行抽」。如果这份清单本来就是一行一条记录（如合同台账），可以忽略；否则请再勾选凭证类型、凭证号等列。</div>';
      }
      Object.keys(shapes).forEach(function (colName) {
        msg += '<div class="diag-msg warn">「' + esc(colName) + '」出现 ' + shapes[colName].length + ' 种写法（' + shapes[colName].join(' / ') +
          '）。同一凭证若写法不同会被拆成两个编号，建议在下方「期间列标准化」里选中该列。</div>';
      });
      if (maxRows > 1) {
        msg += '<div class="diag-msg ok">' + nf(list.length) + ' 个凭证覆盖 ' + nf(d.rows.length) + ' 行，平均 ' + (d.rows.length / list.length).toFixed(1) + ' 行/凭证，最多 ' + maxRows + ' 行。抽凭时整张凭证的行会一起进入样本。</div>';
      }
      var monthsSeen = {};
      list.slice(0, 60).forEach(function () { });
      box.innerHTML = '<div class="diag-grid">' +
        '<div class="d"><span>数据行</span><b>' + nf(d.rows.length) + '</b></div>' +
        '<div class="d"><span>唯一编号</span><b>' + nf(list.length) + '</b></div>' +
        '<div class="d"><span>平均行/凭证</span><b>' + (list.length ? (d.rows.length / list.length).toFixed(1) : '—') + '</b></div>' +
        '<div class="d"><span>最大行/凭证</span><b>' + maxRows + '</b></div>' +
        '</div>' + msg +
        '<div class="preview-keys"><div style="font-size:10.5px;color:#7d8794;margin-bottom:3px">编码样例</div><table>' +
        list.slice(0, 4).map(function (x) {
          return '<tr><td class="k">' + esc(x.k.length > 46 ? x.k.slice(0, 46) + '…' : x.k) + '</td><td class="n">' + x.n + ' 行</td></tr>';
        }).join('') + '</table></div>';
      w._diag = { list: list.length, empty: empty, maxRows: maxRows };
    }

    function paintMonth(w, d) {
      var box = $('#wzMonthBox', ov);
      if (w.monthCol == null || w.monthCol < 0) { box.innerHTML = '<div class="help">未设置月份来源，抽凭时无法「尽量覆盖所有月份」。</div>'; return; }
      var ci = w.monthCol;
      var okCount = 0, bad = {}, mcount = {};
      d.rows.forEach(function (r) {
        var m = C.parseMonth(r[ci]);
        if (!m) {
          var s = String(r[ci] == null ? '' : r[ci]).trim();
          if (s) bad[s] = (bad[s] || 0) + 1;
          return;
        }
        okCount++;
        mcount[m] = (mcount[m] || 0) + 1;
      });
      var rate = d.rows.length ? (okCount / d.rows.length * 100) : 0;
      var ms = Object.keys(mcount).sort();
      var badList = Object.keys(bad).sort(function (a, b) { return bad[b] - bad[a]; }).slice(0, 8);
      var html = '<div class="diag-grid" style="margin-bottom:6px">' +
        '<div class="d"><span>识别成功</span><b>' + nf(okCount) + ' 行</b></div>' +
        '<div class="d"><span>识别率</span><b>' + rate.toFixed(1) + '%</b></div>' +
        '<div class="d"><span>月份数</span><b>' + ms.length + '</b></div>' +
        '<div class="d"><span>未识别</span><b>' + nf(d.rows.length - okCount) + ' 行</b></div>' +
        '</div>';
      html += '<div class="chips" style="margin-bottom:6px">' + (ms.length ? ms.map(function (m) {
        return '<span class="mchip">' + C.monthShort(m) + '<em>' + mcount[m] + '</em></span>';
      }).join('') : '<span class="hint" style="font-size:11px;color:#7d8794">这一列没有可识别的月份</span>') + '</div>';
      if (badList.length) {
        html += '<div style="font-size:10.5px;color:#7d8794;margin:6px 0 3px">识别不了的值（可手动指定月份）</div><div class="month-map">' +
          badList.map(function (v) {
            var cur = (w.monthMap || {})[v] || '';
            return '<div class="mm-row"><span class="v" title="' + esc(v) + '">' + esc(v.length > 18 ? v.slice(0, 18) + '…' : v) + '</span>' +
              '<select data-mm="' + esc(v) + '"><option value="">忽略</option>' +
              ms.map(function (m) { return '<option value="' + m + '"' + (cur === m ? ' selected' : '') + '>' + C.monthLabel(m) + '</option>'; }).join('') +
              '</select></div>';
          }).join('') + '</div>';
      }
      box.innerHTML = html;
    }

    // 事件
    var body = $('#wzBody', ov);
    body.addEventListener('input', function (e) {
      var t = e.target;
      if (t.id === 'wzName') w.name = t.value;
      if (t.id === 'wzPad') { w.key.pad = +t.value || 0; paintDiag(w, wizardRows(w)); }
      if (t.id === 'wzPad') { }
    });
    body.addEventListener('change', function (e) {
      var t = e.target;
      if (t.id === 'wzSheet') {
        w.sheetName = t.value;
        (async function () {
          var done = loading('读取工作表…');
          try {
            var sh = await w.wb.readSheet(w.sheetName);
            w.rawRows = sh.rows; w.headerRow = 0; w.monthMap = {};
            w.key = { cols: [], sep: w.key.sep, trim: true, pad: 0, padCol: -1, periodCol: -1 };
            w.monthCol = null; w.preset = null;
            done(); paint();
          } catch (err) { done(); toast('读取失败：' + err.message, 'err'); }
        })();
      }
      if (t.id === 'wzHeader') {
        w.headerRow = Math.max(0, (+t.value || 1) - 1);
        w.key.cols = []; w.monthCol = null; w.monthMap = {}; w.preset = null;
        paint();
      }
      if (t.id === 'wzSep') { w.key.sep = t.value; w.preset = 'custom'; paintDiag(w, wizardRows(w)); }
      if (t.id === 'wzTrim') { w.key.trim = t.checked; paintDiag(w, wizardRows(w)); }
      if (t.id === 'wzHalf') { w.key.fullwidth = t.checked; paintDiag(w, wizardRows(w)); }
      if (t.id === 'wzPeriod') {
        var v = +t.value;
        w.key.periodCol = v < 0 ? -1 : v;
        w.preset = 'custom';
        paintDiag(w, wizardRows(w));
      }
      if (t.dataset.wz === 'preset') {
        var d = wizardRows(w);
        var p = t.getAttribute('data-p');
        var sg = C.suggestKey(d.headers);
        if (p === 'voucher') { w.key.cols = sg.cols.slice(); w.key.padCol = sg.padCol; w.key.periodCol = -1; w.key.pad = 0; }
        else if (p === 'contract') {
          var ci = C.findCol(d.headers, C.PATTERNS.contract);
          w.key.cols = [ci >= 0 ? ci : 0]; w.key.padCol = -1; w.key.periodCol = -1; w.key.pad = 0;
        } else { w.key.cols = w.key.cols.slice(); }
        w.preset = p;
        paint();
      }
      if (t.dataset.col != null) {
        var i = +t.dataset.col;
        var pos = w.key.cols.indexOf(i);
        if (pos >= 0) w.key.cols.splice(pos, 1);
        else { w.key.cols.push(i); if (w.key.padCol === i) { } }
        w.preset = 'custom';
        paint();
      }
      if (t.id === 'wzMonth') {
        var mv = +t.value;
        w.monthCol = mv < 0 ? null : mv;
        w.monthMap = {};
        paintMonth(w, wizardRows(w));
      }
      if (t.dataset.mm != null) {
        w.monthMap = w.monthMap || {};
        var raw = t.dataset.mm;
        if (t.value) w.monthMap[raw] = t.value; else delete w.monthMap[raw];
      }
    });

    $('#wzOk', ov).addEventListener('click', function () {
      var d = wizardRows(w);
      if (!w.name.trim()) return toast('请填写清单名称', 'err');
      if (!w.key.cols.length) return toast('请至少勾选一列作为 PwC 编号', 'err');
      var opt = { sep: w.key.sep, trim: w.key.trim !== false, fullwidth: !!w.key.fullwidth, upper: false, pad: w.key.pad || 0, padCol: w.key.padCol, periodCol: w.key.periodCol };
      var emptyCount = 0;
      d.rows.forEach(function (r) { if (!C.buildKey(r, w.key.cols, opt).replace(/[&\-_|/ ]/g, '')) emptyCount++; });
      if (emptyCount) {
        confirm2('有 ' + emptyCount + ' 行编号为空', '这些行会被当作独立凭证参与抽样。建议先检查编号列。<br><br>仍然导入吗？', function () {
          finish(); ov.remove();
        }, true);
        return;
      }
      finish(); ov.remove();
    });

    function finish() {
      var d = wizardRows(w);
      var types = d.headers.map(function (h, i) {
        return C.detectType(d.rows.slice(0, 600).map(function (r) { return r[i]; }));
      });
      var l = {
        id: uid(),
        name: w.name.trim(),
        fileName: w.file.name,
        sheetName: w.isCsv ? 'CSV' : w.sheetName,
        importedAt: Date.now(),
        headers: d.headers,
        rows: d.rows.map(function (r) { var o = r.slice(0, d.headers.length); while (o.length < d.headers.length) o.push(''); return o; }),
        rowNos: d.rn,
        types: types,
        key: { cols: w.key.cols.slice(), sep: w.key.sep, trim: w.key.trim !== false, fullwidth: !!w.key.fullwidth, upper: false, pad: w.key.pad || 0, padCol: w.key.padCol, periodCol: w.key.periodCol },
        monthCol: w.monthCol,
        monthMap: w.monthMap || {},
        hidden: [],
        filters: { logic: 'AND', conds: [], months: [] },
        groups: [],
        pool: [],
        batches: [],
        ui: { page: 1, pageSize: 100, sortCol: null, sortDir: 1, search: '', sel: [] }
      };
      l._rowsDirty = true;
      rebuildDerived(l);
      S.lists.push(l);
      S.activeId = l.id;
      S.sm = { scope: 'filtered', n: 10, coverage: false, months: null, minPerMonth: 1, seed: '', excludePool: true,
      amtOn: false, amtTopPct: 25, amtQuotaN: 0, amtGroup: 'row' };
      saveSoon();
      render();
      toast('已导入「' + l.name + '」：' + nf(l.rows.length) + ' 行 / ' + nf(l._c.stats.voucherCount) + ' 个凭证', 'ok', 3200);
    }

    paint();
  }

  /* ============================================================
   * 列设置
   * ============================================================ */
  function openColumnSettings() {
    var l = active();
    if (!l) return;
    var hid = l.hidden || [];
    var ov = modal({
      title: '列设置', sub: '勾选要显示的列 · 隐藏只影响显示，不影响筛选与导出',
      width: 560,
      body: '<div class="cs-tools">' +
        '<input id="csQ" placeholder="搜索列名…">' +
        '<button class="btn sm ghost" id="csPickAll">全选</button>' +
        '<button class="btn sm ghost" id="csPickNone">全不选</button>' +
        '<span class="cs-cnt" id="csCnt"></span>' +
        '</div>' +
        '<div class="col-picker" id="csList" style="max-height:400px">' + l.headers.map(function (h, i) {
          return '<label class="col-pick' + (hid.indexOf(i) < 0 ? ' on' : '') + '" data-h="' + esc(String(h).toLowerCase()) + '"><input type="checkbox" data-cs="' + i + '"' + (hid.indexOf(i) < 0 ? ' checked' : '') + '>' +
            '<span class="nm">' + esc(h) + '</span><span class="ty">' + typeName2(l.types[i]) + '</span></label>';
        }).join('') + '</div>' +
        '<div class="form-row" style="margin-top:12px"><label>列类型修正（影响筛选下拉与数字对齐）</label>' +
        '<div style="display:flex;gap:6px"><select id="csCol" style="flex:1">' + l.headers.map(function (h, i) { return '<option value="' + i + '">' + esc(h) + '</option>'; }).join('') + '</select>' +
        '<select id="csType" style="width:110px"><option value="text">文本</option><option value="number">数值</option><option value="date">日期</option></select>' +
        '<button class="btn" id="csApply">应用</button></div></div>',
      footer: '<div class="spacer"></div><button class="btn" data-close>关闭</button><button class="btn primary" id="csAll">全部显示</button>'
    });

    function syncCount() {
      var shown = l.headers.length - (l.hidden || []).length;
      var el = $('#csCnt', ov);
      if (el) el.textContent = '显示 ' + shown + ' / ' + l.headers.length;
    }
    syncCount();

    ov.addEventListener('change', function (e) {
      var t = e.target;
      if (t.dataset.cs == null) return;
      var i = +t.dataset.cs;
      l.hidden = (l.hidden || []).filter(function (x) { return x !== i; });
      if (!t.checked) l.hidden.push(i);
      var lab = t.closest('.col-pick');
      if (lab) lab.classList.toggle('on', t.checked);
      syncCount();
      saveSoon(); renderSoon();
    });

    var qEl = $('#csQ', ov);
    qEl.addEventListener('input', function () {
      var q = qEl.value.trim().toLowerCase();
      $$('#csList .col-pick', ov).forEach(function (lab) {
        lab.style.display = (!q || lab.getAttribute('data-h').indexOf(q) >= 0) ? '' : 'none';
      });
    });

    function pickVisible(on) {
      $$('#csList .col-pick', ov).forEach(function (lab) {
        if (lab.style.display === 'none') return;
        var cb = $('input', lab);
        if (!cb || cb.checked === on) return;
        cb.checked = on;
        var i = +cb.dataset.cs;
        l.hidden = (l.hidden || []).filter(function (x) { return x !== i; });
        if (!on) l.hidden.push(i);
        lab.classList.toggle('on', on);
      });
      syncCount();
      saveSoon(); renderSoon();
    }
    $('#csPickAll', ov).addEventListener('click', function () { pickVisible(true); });
    $('#csPickNone', ov).addEventListener('click', function () { pickVisible(false); });

    $('#csAll', ov).addEventListener('click', function () { l.hidden = []; saveSoon(); renderSoon(); ov.remove(); });
    $('#csApply', ov).addEventListener('click', function () {
      var i = +$('#csCol', ov).value;
      l.types[i] = $('#csType', ov).value;
      l._cw = null;
      rebuildDerived(l);
      saveSoon(); render(); toast('列类型已更新', 'ok');
    });
  }
  function typeName2(t) { return t === 'number' ? '数值' : t === 'date' ? '日期' : '文本'; }

  /* ============================================================
   * 导出
   * ============================================================ */
  /* ---------------- 抽样明细字段（底稿粘贴用） ---------------- */
  function fieldName(l, i) {
    if (i === -1) return 'PwC编号';
    if (i === -2) return '序号';
    return l.headers[i] == null ? '' : l.headers[i];
  }

  function defaultFields(l) {
    var out = [-1];
    var seen = { '-1': 1 };
    var add = function (i) {
      if (i == null || i < 0 || seen[i] || out.length >= 7) return;
      seen[i] = 1; out.push(i);
    };
    add(C.findCol(l.headers, C.PATTERNS.date));
    add(C.findCol(l.headers, C.PATTERNS.summary));
    add(C.findCol(l.headers, C.PATTERNS.amountD));
    add(C.findCol(l.headers, C.PATTERNS.amountC));
    add(C.findCol(l.headers, ['审核人', '过账人', '制单人', '源单共享审核人', '记账人', '记账凭证审核人']));
    if (out.length < 4) {
      ['合同名称', '对方单位', '合同金额', '金额', '合同类型', '责任部门及经办人'].forEach(function (n) { add(l.headers.indexOf(n)); });
    }
    if (out.length < 3) for (var i = 0; i < l.headers.length && out.length < 4; i++) add(i);
    return out;
  }

  function ensureFields(l) {
    if (!l.exportFields || !l.exportFields.length) l.exportFields = defaultFields(l);
    l.exportFields = l.exportFields.filter(function (i) {
      return i === -1 || i === -2 || (i >= 0 && i < l.headers.length);
    });
    if (!l.exportFields.length) l.exportFields = defaultFields(l);
    return l.exportFields;
  }

  /** 抽样集（或指定的一批编号）展开成"一行一个凭证"的结构 */
  function sampleItems(l, keys) {
    var c = ensureDerived(l);
    var dCol = C.findCol(l.headers, C.PATTERNS.amountD);
    var cCol = C.findCol(l.headers, C.PATTERNS.amountC);
    var poolByKey = {};
    (l.pool || []).forEach(function (p) { poolByKey[p.key] = p; });
    var src = keys ? keys.map(function (k) { return poolByKey[k] || { key: k, at: 0, source: 'random' }; }) : (l.pool || []);
    var items = [];
    src.forEach(function (p) {
      var v = c.byKey.get(p.key);
      if (!v) return;
      var dSum = 0, cSum = 0;
      v.rows.forEach(function (ri) {
        if (dCol >= 0) { var a = Number(l.rows[ri][dCol]); if (isFinite(a)) dSum += a; }
        if (cCol >= 0) { var b = Number(l.rows[ri][cCol]); if (isFinite(b)) cSum += b; }
      });
      items.push({
        p: p, v: v, rep: repRowOf(l, v, 'row').row, total: v.rows.length,
        dSum: Math.round(dSum * 100) / 100, cSum: Math.round(cSum * 100) / 100,
        no: items.length + 1
      });
    });
    return { items: items, dCol: dCol, cCol: cCol };
  }

  /** 字段取值（v1.0）：全部取代表行——借方/贷方也不再取凭证合计 */
  function fieldValue(l, it, fi, dCol, cCol, repRow) {
    if (fi === -1) return it.p.key;
    if (fi === -2) return it.no;
    var ri = repRow == null ? it.rep : repRow;
    var v = l.rows[ri][fi];
    return v === undefined || v === null ? '' : v;
  }

  function buildSampleSheets(l) {
    var c = ensureDerived(l);
    var res = sampleItems(l);
    var items = res.items, dCol = res.dCol, cCol = res.cCol;
    var hasRowNo = !!(l.rowNos && l.rowNos.length === l.rows.length);
    var multiSrc = !!(l.sources && l.sources.length > 1);
    var srcOf = function (ri) {
      if (!multiSrc) return '';
      var s = l.sources[(l.rowSrc || [])[ri] || 0];
      return s ? s.name : '';
    };
    var fields = ensureFields(l);

    /* 1 样本清单：凭证级汇总 */
    var head1 = ['序号', '样本编号', 'PwC编号', '月份', '凭证行数'];
    if (dCol >= 0) head1.push('借方合计');
    if (cCol >= 0) head1.push('贷方合计');
    head1.push('来源', '加入时间');
    var rows1 = [head1];
    items.forEach(function (it, i) {
      var r = [i + 1, 'S-' + pad3(i + 1), it.p.key, it.v.month || '', it.total];
      if (dCol >= 0) r.push(it.dSum);
      if (cCol >= 0) r.push(it.cSum);
      r.push(it.p.source === 'manual' ? '手动加入' : '随机抽中', timeLabel(it.p.at));
      rows1.push(r);
    });
    var w1 = [6, 10, 32, 10, 10];
    if (dCol >= 0) w1.push(15);
    if (cCol >= 0) w1.push(15);
    w1.push(10, 18);

    /* 2 抽样明细 / 3 底稿粘贴：按条件组分块（v0.8） */
    var blocks = poolBlocks(l);
    var multi = blocks.length > 1;
    var blank = function (n) { var a = []; for (var i = 0; i < n; i++) a.push(''); return a; };

    var head2 = ['样本编号', 'PwC编号', '月份', '凭证行数'];
    if (dCol >= 0) head2.push('借方');
    if (cCol >= 0) head2.push('贷方');
    if (dCol >= 0) head2.push('借方合计');
    if (cCol >= 0) head2.push('贷方合计');
    if (multi) head2.push('组内命中行');
    if (hasRowNo) head2.push('原表行号');
    if (multiSrc) head2.push('来源文件');
    head2 = head2.concat(l.headers);

    var w2 = [10, 32, 10, 10];
    if (dCol >= 0) w2.push(13);
    if (cCol >= 0) w2.push(13);
    if (dCol >= 0) w2.push(15);
    if (cCol >= 0) w2.push(15);
    if (multi) w2.push(11);
    if (hasRowNo) w2.push(9);
    if (multiSrc) w2.push(10);
    w2 = w2.concat(l.headers.map(function (h) { return Math.min(24, Math.max(9, String(h).length * 2.2)); }));

    function detailRow(it, rep, hits) {
      var r = ['S-' + pad3(it.no), it.p.key, it.v.month || '', it.total];
      if (dCol >= 0) r.push(l.rows[rep][dCol] == null ? '' : l.rows[rep][dCol]);
      if (cCol >= 0) r.push(l.rows[rep][cCol] == null ? '' : l.rows[rep][cCol]);
      if (dCol >= 0) r.push(it.dSum);
      if (cCol >= 0) r.push(it.cSum);
      if (multi) r.push(hits);
      if (hasRowNo) r.push(l.rowNos[rep]);
      if (multiSrc) r.push(srcOf(rep));
      l.headers.forEach(function (h, ci) { var v = l.rows[rep][ci]; r.push(v == null ? '' : v); });
      return r;
    }

    var rows2 = [], title2 = {}, merges2 = [];
    if (!multi) {
      rows2 = [head2];
      items.forEach(function (it, i) { rows2.push(detailRow(it, it.rep, 0)); });
    } else {
      blocks.forEach(function (bk, bi) {
        if (rows2.length) rows2.push(blank(head2.length));
        title2[rows2.length] = true;
        var tr = blank(head2.length);
        tr[0] = (bi + 1) + ' · ' + (bk.title || ('条件组 ' + (bi + 1)));
        rows2.push(tr);
        merges2.push({ r: rows2.length - 1, c1: 0, c2: head2.length - 1 });
        rows2.push(head2.slice());
        items.forEach(function (it) {
          var rp = repOf(it, bk.gid, bi);
          rows2.push(detailRow(it, rp.row, rp.hits));
        });
      });
    }

    var head3 = fields.map(function (fi) { return fieldName(l, fi); });
    var rows3 = [], title3 = {}, merges3 = [];
    if (!multi) {
      rows3 = [head3];
      items.forEach(function (it) {
        rows3.push(fields.map(function (fi) { return fieldValue(l, it, fi, dCol, cCol); }));
      });
    } else {
      blocks.forEach(function (bk, bi) {
        if (rows3.length) rows3.push(blank(head3.length));
        title3[rows3.length] = true;
        var tr = blank(head3.length);
        tr[0] = (bi + 1) + ' · ' + (bk.title || ('条件组 ' + (bi + 1)));
        rows3.push(tr);
        merges3.push({ r: rows3.length - 1, c1: 0, c2: Math.max(0, head3.length - 1) });
        rows3.push(head3.slice());
        items.forEach(function (it) {
          var rp = repOf(it, bk.gid, bi);
          rows3.push(fields.map(function (fi) { return fieldValue(l, it, fi, dCol, cCol, rp.row); }));
        });
      });
    }
    var w3 = fields.map(function (fi) {
      if (fi === -1) return 32;
      if (fi === -2) return 6;
      if (fi === dCol || fi === cCol) return 15;
      return Math.min(40, Math.max(10, String(fieldName(l, fi)).length * 2.6));
    });

    /* 4 抽样参数（v1.1 重排：顶部是底稿要抄的几行，下面「文件信息」「筛选设置」两段） */
    var fdesc = filterDesc(l);
    var fv4 = filteredVouchers(l);
    var grps4 = exportGroups(l) || [];
    var grpTitles4 = grps4.map(function (g) { return groupSentence(l, actConds(g.conds), g.logic); });
    var conds4 = actConds(l.filters.conds || []);
    var rows4 = [['项目', '值']];
    if (grpTitles4.length) {
      grpTitles4.forEach(function (t4, gi) { rows4.push(['条件' + (gi + 1) + '：', t4]); });
    } else if (conds4.length) {
      rows4.push(['条件1：', groupSentence(l, conds4, l.filters.logic)]);
    }
    /* v1.1：总量口径跟着**这一批的抽样范围**走 —— 范围是「全部数据」时写全部数据的总量，
       否则写当前筛选命中的凭证数（需求文档 §0.0.2 / 验收 69）。 */
    var lb4 = (l.batches || []).slice(-1)[0];
    if (lb4 && lb4.scope === 'all') rows4.push(['全部数据的凭证总量：', c.stats.voucherCount]);
    else rows4.push(['符合条件的凭证总量：', fv4.stats.voucherCount]);
    rows4.push(['', '']);
    rows4.push(['文件信息', '']);
    rows4.push(['清单名称', l.name]);
    rows4.push(['来源文件', l.fileName + ' / ' + l.sheetName]);
    if (multiSrc) rows4.push(['数据来源', l.sources.map(function (s) { return s.name + '（' + nf(s.rows) + ' 行）'; }).join(' + ')]);
    rows4.push(['导入时间', timeLabel(l.importedAt)]);
    rows4.push(['数据行数', l.rows.length]);
    rows4.push(['凭证数', c.stats.voucherCount]);
    rows4.push(['PwC编号规则', keyDesc(l)]);
    rows4.push(['月份来源', l.monthCol >= 0 ? l.headers[l.monthCol] : '未设置']);
    rows4.push(['', '']);
    rows4.push(['筛选设置', '']);
    rows4.push(['筛选维度', filterMode(l) === 'voucher' ? '按凭证筛选' : '按行筛选']);
    rows4.push(['条件组之间', l.filters.logic === 'OR' ? '任一满足（OR）' : '全部满足（AND）']);
    if (grpTitles4.length) {
      grpTitles4.forEach(function (t4, gi) { rows4.push(['组 ' + (gi + 1), t4]); });
    } else if (conds4.length) {
      rows4.push(['行条件', groupSentence(l, conds4, l.filters.logic)]);
    } else {
      rows4.push(['筛选条件', fdesc || '（无）']);
    }
    rows4.push(['样本凭证数', items.length]);
    rows4.push(['样本覆盖行数', items.reduce(function (a, it) { return a + it.total; }, 0)]);
    var legacyReps = (l.pool || []).some(function (p) {
      return (p.reps || []).some(function (r) { return r.amt == null; });
    });
    rows4.push(['抽样明细口径', (multi
      ? '一行一个抽样凭证 × 一个条件组：代表行取该凭证在该组命中行中金额最大的那一行；借方/贷方取代表行，合计列另列'
      : '一行一个抽样凭证：代表行取该凭证在当前筛选命中行中金额最大的那一行；借方/贷方取代表行') +
      (legacyReps ? '；本批为 v1.0 前抽取，代表行为组内第一行' : '')]);
    if (multi) {
      rows4.push(['分块说明', '按凭证筛选的 ' + blocks.length + ' 个条件组，每块一张表；块内凭证顺序与「样本清单」一致']);
      blocks.forEach(function (bk, bi) {
        var zero = 0;
        items.forEach(function (it) {
          var rp = repOf(it, bk.gid, bi);
          if (!rp.hits) zero++;
        });
        rows4.push(['块 ' + (bi + 1), bk.title + (zero ? '（' + zero + ' 个凭证在该组无命中，已回退凭证内最大行）' : '')]);
      });
    }
    var lastBatch = (l.batches || [])[l.batches.length - 1];
    if (lastBatch && lastBatch.coverage) {
      rows4.push(['覆盖月份', (lastBatch.months || []).map(function (m) { return C.monthShort(m); }).join(' / ')]);
      rows4.push(['每月最少', lastBatch.minPer == null ? '（v1.0 前批次）' : lastBatch.minPer]);
    }
    if (lastBatch && lastBatch.monthAlloc && Object.keys(lastBatch.monthAlloc).length) {
      rows4.push(['月份分配（v0.8 批次）', Object.keys(lastBatch.monthAlloc).sort().map(function (m) {
        return C.monthShort(m) + ' ' + lastBatch.monthAlloc[m];
      }).join(' / ')]);
    }
    /* v1.1：类别覆盖也要写进参数页（底稿要能自证这一批覆盖了哪几类） */
    if (lastBatch && lastBatch.sm && lastBatch.sm.covers && lastBatch.sm.covers.length) {
      rows4.push(['类别覆盖', lastBatch.sm.covers.map(function (c) {
        return c.label + ' 至少 ' + c.min + ' 个';
      }).join('；')]);
    } else {
      rows4.push(['类别覆盖', '关']);
    }
    if (lastBatch && lastBatch.sm && lastBatch.sm.amtOn) {
      var ah = lastBatch.sm.amtHit || {};
      var ahTxt = Object.keys(ah).sort().map(function (m) { return C.monthShort(m) + ' ' + ah[m]; }).join(' / ');
      var qn = lastBatch.sm.amtQuotaN;
      var qTxt = qn == null
        ? '名额占比 ' + lastBatch.sm.amtQuota + '%（v0.8 口径）'
        : '大额池名额 ' + qn + ' 个' + (lastBatch.n ? '（占比 ' + Math.round(qn / lastBatch.n * 100) + '%）' : '');
      rows4.push(['大金额覆盖', '开 · 金额按 ' + (lastBatch.sm.amtGroupLabel || '当前筛选命中的行') +
        ' · 大额池前 ' + lastBatch.sm.amtTopPct + '% · ' + qTxt + (ahTxt ? ' · 大额命中 ' + ahTxt : '')]);
    } else {
      rows4.push(['大金额覆盖', '关']);
    }
    rows4.push(['底稿粘贴字段', fields.map(function (fi) { return fieldName(l, fi); }).join(' → ')]);
    rows4.push(['导出时间', timeLabel(Date.now())]);
    rows4.push(['', '']);
    /* v1.3：一轮制——只记本轮；历史去「导出记录」里查 */
    var lastB = (l.batches || [])[l.batches.length - 1];
    rows4.push(['本轮抽样记录', lastB ? (lastB.keys.length + ' 个凭证 / ' + nf(lastB.rows) + ' 行 · 种子 ' + lastB.seed +
      (lastB.coverage ? ' · 覆盖 ' + (lastB.months || []).length + ' 月' : '') +
      (lastB.sm && lastB.amtOn ? ' · 大额覆盖 ' + lastB.sm.amtTopPct + '%/' + (lastB.sm.amtQuotaN == null ? lastB.sm.amtQuota + '%' : lastB.sm.amtQuotaN + ' 个') : '')) : '（本轮无抽凭记录）']);
    rows4.push(['导出记录', ((l.exports || []).length) + ' 条（含本次导出）']);
    var manualN = (l.pool || []).filter(function (p) { return p.source === 'manual'; }).length;
    if (manualN) rows4.push(['手选加入', manualN + ' 个凭证由人工勾选加入（非随机抽中）']);
    var manN = countManualReps(l);
    if (manN) rows4.push(['人工指定取值行', manN + ' 个凭证的取值行由人工指定（非「组内金额最大的命中行」）']);

    /* 5 月份分布 */
    var mstat = {};
    items.forEach(function (it) {
      var m = it.v.month || '未识别';
      mstat[m] = mstat[m] || { v: 0, r: 0 };
      mstat[m].v++; mstat[m].r += it.total;
    });
    var rows5 = [['月份', '样本凭证数', '样本行数']];
    Object.keys(mstat).sort().forEach(function (m) {
      rows5.push([m === '未识别' ? m : C.monthLabel(m), mstat[m].v, mstat[m].r]);
    });

    return [
      { name: '样本清单', rows: rows1, widths: w1 },
      { name: '抽样明细', rows: rows2, widths: w2, titleRows: title2, merges: merges2 },
      { name: '底稿粘贴', rows: rows3, widths: w3, titleRows: title3, merges: merges3 },
      { name: '抽样参数', rows: rows4, widths: [22, 88] },
      { name: '月份分布', rows: rows5, widths: [14, 14, 14] }
    ];
  }

  function exportSamples() {
    var l = active();
    if (!l || !l.pool.length) return toast('抽样集为空', 'warn');
    var sheets = buildSampleSheets(l);
    var n = sheets[0].rows.length - 1;
    var filename = l.name + '_抽样样本_' + stamp() + '.xlsx';
    /* v1.3：先写导出记录，再清空——导出即这一轮结束，下一轮能再抽到同样的凭证 */
    if (!l.exports) l.exports = [];
    var gs = vgroupsActive(l);
    var sents = gs.map(function (g) { return groupSentence(l, g.conds, g.logic); }).filter(function (x) { return !!x; });
    l.exports.push({
      id: uid(), at: Date.now(), n: n, rows: poolRows(l),
      keys: (l.pool || []).map(function (p) { return p.key; }),
      conds: sents, condText: filterDesc(l),
      scope: S.sm.scope, seed: S.sm.seed, nTarget: S.sm.n,
      covers: coverUnitsFor(l).map(function (u) { return u.label + ' 至少 ' + u.min + ' 个'; }),
      file: filename
    });
    download(C.buildXlsx(sheets), filename);
    l.pool = [];
    invalidatePool(l);
    delete S.lastRun[l.id];
    saveSoon();
    render();
    toast('已导出 ' + n + ' 个凭证（抽样明细 ' + n + ' 条 / 底稿 ' + sheets[2].rows[0].length + ' 列），这一轮结束，样本已清空', 'ok');
  }

  /** v1.3：人工指定取值行的凭证数（导出参数页留痕用） */
  function countManualReps(l) {
    var n = 0;
    (l.pool || []).forEach(function (p) {
      (p.reps || []).forEach(function (r) { if (r.manual) n++; });
    });
    return n;
  }

  function keyDesc(l) {
    var k = l.key;
    var names = k.cols.map(function (ci) { return l.headers[ci]; });
    var s = names.join(' ' + (k.sep === '' ? '' : k.sep) + ' ');
    var opt = [];
    if (k.trim !== false) opt.push('去空格');
    if (k.fullwidth) opt.push('全角转半角');
    if (k.pad) opt.push('纯数字补零至 ' + k.pad + ' 位');
    if (k.periodCol != null && k.periodCol >= 0) opt.push(l.headers[k.periodCol] + ' 标准化为 YYYY-MM');
    return s + (opt.length ? '（' + opt.join('、') + '）' : '');
  }

  /* ---- 条件文字（v0.7 按附录 G：写给人看的句子）---- */
  function condColName(l, c) {
    return c.col === -1 ? 'PwC编号' : (l.headers[c.col] || c.colName || '');
  }
  function isDirCol(l, c) {
    var nm = condColName(l, c);
    return /^借方/.test(nm) || /^贷方/.test(nm);
  }
  function isDirOp(op) { return op === 'gt' || op === 'gte' || op === 'ne' || op === 'nempty'; }

  function plainCond(l, c) {
    var nm = condColName(l, c);
    switch (c.op) {
      case 'contains': return nm + '包含「' + c.v + '」';
      case 'ncontains': return nm + '不包含「' + c.v + '」';
      case 'eq': return nm + '等于「' + c.v + '」';
      case 'ne': return nm + '不等于「' + c.v + '」';
      case 'starts': return nm + '开头是「' + c.v + '」';
      case 'ends': return nm + '结尾是「' + c.v + '」';
      case 'in': return nm + '在列表中「' + inVals(c).map(function (x) { return x === '' ? '(空白)' : x; }).join('、') + '」';
      case 'empty': return nm + '为空';
      case 'nempty': return nm + '不为空';
      case 'between': return nm + '介于「' + c.v + ' ~ ' + c.v2 + '」';
      default: return nm + ' ' + (OPLABEL[c.op] || c.op) + '「' + c.v + '」';
    }
  }

  /* 一组条件读成一句话：方向条件（借方>0 / 贷方不为空）改写成「借方科目包含…」 */
  function groupSentence(l, conds, logic) {
    var dir = '';
    conds.forEach(function (c) {
      if (!isDirCol(l, c) || !isDirOp(c.op)) return;
      var d = /^借方/.test(condColName(l, c)) ? '借' : '贷';
      dir = dir ? (dir === d ? d : '-') : d;
    });
    if (dir === '-') dir = '';
    var parts = [];
    conds.forEach(function (c) {
      if (dir && isDirCol(l, c) && isDirOp(c.op)) return;           // 被方向吸收
      if (dir && isDirCol(l, c)) return;                             // 同组的其余借/贷列条件也不重复出现
      if (dir && /科目/.test(condColName(l, c)) && c.op === 'contains') {
        parts.push(dir + '方科目包含「' + c.v + '」');
        return;
      }
      parts.push(plainCond(l, c));
    });
    return parts.join(logic === 'OR' ? '，或' : '，且');
  }

  function filterDesc(l) {
    var parts = [];
    if (filterMode(l) === 'voucher') {
      var gs = vgroupsActive(l);
      var sents = gs.map(function (g) { return groupSentence(l, g.conds, g.logic); }).filter(function (x) { return !!x; });
      if (sents.length) {
        var marks = '①②③④⑤⑥⑦⑧⑨';
        parts.push('凭证内同时存在：' + sents.map(function (t, i) {
          return (marks.charAt(i) || '(' + (i + 1) + ')') + ' ' + t;
        }).join('；'));
      }
    } else {
      var cs = actConds(l.filters.conds);
      if (cs.length) parts.push(groupSentence(l, cs, l.filters.logic));
    }
    if ((l.filters.months || []).length) parts.push('月份 ∈ ' + l.filters.months.map(C.monthShort).join('、'));
    if (l.ui && l.ui.search) parts.push('全文包含「' + l.ui.search + '」');
    return parts.join('；');
  }

  function download(u8, filename) {
    var blob = new Blob([u8], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
  }

  function downloadJson(obj, filename) {
    var blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
  }

  /* ============================================================
   * 凭证明细弹窗
   * ============================================================ */
  /** v1.3：把这条凭证在这一组的取值行改成人工指定的一行；rowIdx < 0 = 恢复默认 */
  function setRepRow(l, key, gid, rowIdx) {
    var p = (l.pool || []).filter(function (x) { return x.key === key; })[0];
    if (!p) return false;
    if (!p.reps) p.reps = [];
    var c = ensureDerived(l);
    var v = c.byKey.get(key);
    var rep = null;
    p.reps.forEach(function (r) { if (r.gid === gid) rep = r; });
    if (!rep || !v) return false;
    if (rowIdx < 0) {
      var gs = exportGroups(l), g = null;
      gs.forEach(function (x) { if (x.id === gid) g = x; });
      if (!g) return false;
      var conds = actConds(g.conds);
      var hits = [];
      v.rows.forEach(function (ri) { if (condsHit(l.rows[ri], conds, g.logic, l, c.keys[ri])) hits.push(ri); });
      var best = -1, bestAmt = -Infinity;
      var cand = hits.length ? hits : v.rows;
      cand.forEach(function (ri) { var a = rowAmount(l, ri); if (a > bestAmt) { bestAmt = a; best = ri; } });
      rep.row = best;
      rep.hits = hits.length;
      rep.manual = false;
    } else {
      rep.row = rowIdx;
      rep.manual = true;
    }
    rep.amt = rowAmount(l, rep.row);
    return true;
  }

  function viewVoucher(key) {
    var l = active();
    var c = ensureDerived(l);
    var v = c.byKey.get(key);
    if (!v) return;
    var cols = l.headers.map(function (h, i) { return i; });
    /* v1.3：按条件组列出候选分录，可把其中一条「设为取值行」（默认是组内金额最大的命中行） */
    var gs = exportGroups(l);
    var pit = (l.pool || []).filter(function (p) { return p.key === key; })[0];
    var body = '<div class="voucher-groups">';
    if (!gs.length) {
      body += '<div class="note">没有生效的条件组，这条凭证的取值行由算法定（金额最大的一行）。</div>';
    } else {
      gs.forEach(function (g, gi) {
        var conds = actConds(g.conds);
        var hits = [];
        v.rows.forEach(function (ri) { if (condsHit(l.rows[ri], conds, g.logic, l, c.keys[ri])) hits.push(ri); });
        var cur = pit ? repOf({ p: pit }, g.id, gi) : null;
        body += '<div class="vg-box"><div class="vg-h">组 ' + (gi + 1) + ' · ' + esc(g.name || vgroupName(l, g)) + '</div>';
        body += '<div class="vg-cur">当前取值行：' + (cur ? ('第 ' + ((cur.row || 0) + 1) + ' 行' + (cur.amt != null ? (' · ' + C.fmtAmount(cur.amt)) : '') + (cur.manual ? ' · <b>人工指定</b>' : '')) : '（这一组在这张凭证里没有命中）');
        if (cur && cur.manual) body += ' <button class="btn sm ghost" data-act="rep-default" data-k="' + esc(key) + '" data-g="' + esc(g.id) + '">恢复默认取值行</button>';
        body += '</div>';
        if (!hits.length) body += '<div class="note">这一组在这张凭证里没有命中的分录，取值行回退为凭证内金额最大的一行。</div>';
        else {
          body += '<table class="mini-table"><thead><tr><th style="width:56px">原表行</th>' +
            cols.slice(0, 5).map(function (ci) { return '<th>' + esc(l.headers[ci]) + '</th>'; }).join('') +
            '<th style="width:92px">金额</th><th style="width:96px">操作</th></tr></thead><tbody>';
          hits.forEach(function (ri) {
            var isCur = cur && cur.row === ri;
            body += '<tr' + (isCur ? ' class="cur"' : '') + '>';
            body += '<td class="sm">' + (ri + 1) + '</td>';
            cols.slice(0, 5).forEach(function (ci) {
              var val = l.rows[ri][ci], t = l.types[ci];
              body += '<td class="' + (t === 'number' ? 'num' : '') + '">' + esc(t === 'number' ? C.fmtCell(val, t) : (val == null ? '' : val)) + '</td>';
            });
            body += '<td class="num">' + esc(C.fmtAmount(rowAmount(l, ri))) + '</td>';
            body += '<td>' + (isCur ? '<span class="vg-flag">当前取值行</span>' : ('<button class="btn sm" data-act="rep-set" data-k="' + esc(key) + '" data-g="' + esc(g.id) + '" data-r="' + ri + '">设为取值行</button>')) + '</td>';
            body += '</tr>';
          });
          body += '</tbody></table>';
        }
        body += '</div>';
      });
    }
    body += '<details class="voucher-all"><summary>整张凭证的全部 ' + v.rows.length + ' 行</summary>' +
      '<div class="table-wrap" style="max-height:40vh;margin-top:8px"><table class="grid"><thead><tr>' +
      cols.map(function (ci) { return '<th><div class="th-in"><span class="th-name">' + esc(l.headers[ci]) + '</span></div></th>'; }).join('') +
      '</tr></thead><tbody>' + v.rows.map(function (ri) {
        return '<tr>' + cols.map(function (ci) {
          var val = l.rows[ri][ci], t = l.types[ci];
          return '<td class="' + (t === 'number' ? 'num' : '') + '">' + esc(t === 'number' ? C.fmtCell(val, t) : val) + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table></div></details></div>';
    var ov = modal({
      title: '凭证明细', sub: key + ' · ' + v.rows.length + ' 行', width: 1000,
      body: body
    });
  }

  function viewBatch(id) {
    var l = active();
    var b = (l.batches || []).filter(function (x) { return x.id === id; })[0];
    if (!b) return;
    var c = ensureDerived(l);
    var ov = modal({
      title: b.name || '抽凭批次', sub: timeLabel(b.at) + ' · 种子 ' + b.seed, width: 760,
      body: '<div style="margin-bottom:8px;font-size:12px;color:#4a5563">' + b.keys.length + ' 个凭证 · ' + nf(b.rows) + ' 行' +
        (b.coverage ? ' · 覆盖 ' + (b.months || []).length + ' 个月' : ' · 随机') + '</div>' +
        '<table class="res-table"><thead><tr><th style="width:40px">#</th><th>PwC编号</th><th style="width:70px">月份</th><th style="width:60px">行数</th></tr></thead><tbody>' +
        b.keys.map(function (k, i) {
          var v = c.byKey.get(k);
          return '<tr><td>' + (i + 1) + '</td><td class="k">' + esc(k) + '</td><td>' + (v && v.month ? C.monthShort(v.month) : '—') + '</td>' +
            '<td class="num">' + (v ? v.rows.length : 0) + '</td></tr>';
        }).join('') + '</tbody></table>'
    });
  }

  /* ============================================================
   * 事件
   * ============================================================ */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t) return;
    var act = t.getAttribute('data-act');
    var l = active();

    switch (act) {
      case 'pick-list':
        S.activeId = t.getAttribute('data-id');
        S.sm.months = null;
        render(); saveSoon(); break;

      case 'add-list': pickFile(); break;

      case 'append-data': {
        var aid = t.getAttribute('data-id');
        var al = S.lists.filter(function (x) { return x.id === aid; })[0];
        if (!al) return;
        if (al.id !== S.activeId) { S.activeId = al.id; render(); }
        appendData(al);
        break;
      }

      case 'rename-list': {
        var id = t.getAttribute('data-id');
        var li = S.lists.filter(function (x) { return x.id === id; })[0];
        prompt2('重命名清单', '清单名称', li.name, function (v) { li.name = v; render(); saveSoon(); });
        break;
      }

      case 'del-list': {
        var id2 = t.getAttribute('data-id');
        var li2 = S.lists.filter(function (x) { return x.id === id2; })[0];
        confirm2('删除清单', '将删除「' + esc(li2.name) + '」及其筛选组、抽样集、抽凭记录，无法恢复。', function () {
          DB.del('rows:' + id2).catch(function () { });
          S.lists = S.lists.filter(function (x) { return x.id !== id2; });
          if (S.activeId === id2) S.activeId = S.lists.length ? S.lists[0].id : null;
          render(); saveSoon();
        }, true);
        break;
      }

      case 'save-ws':
        downloadJson({
          v: 2, at: Date.now(),
          glib: { groups: S.glib.groups, cats: S.glib.cats },
          lists: S.lists.map(function (x) { var o = {}; Object.keys(x).forEach(function (k) { if (k.charAt(0) !== '_') o[k] = x[k]; }); return o; })
        }, '抽凭工作区_' + stamp() + '.json');
        toast('工作区已保存为文件（含 ' + S.glib.groups.length + ' 个筛选组）', 'ok'); break;

      case 'load-ws': {
        var inp = document.createElement('input');
        inp.type = 'file'; inp.accept = '.json';
        inp.onchange = function () {
          var f = inp.files[0]; if (!f) return;
          f.text().then(function (tx) {
            try {
              var o = JSON.parse(tx);
              if (!o.lists) throw new Error('格式不对');
              var act = function () {
                S.lists.forEach(function (x) { DB.del('rows:' + x.id).catch(function () { }); });
                S.lists = o.lists;
                S.lists.forEach(function (x) { x._poolSet = null; x._rowsDirty = true; rebuildDerived(x); });
                if (o.glib && o.glib.groups) {
                  S.glib.groups = o.glib.groups; S.glib.cats = o.glib.cats || [];
                }
                S.activeId = S.lists.length ? S.lists[0].id : null;
                S.tab = 'data';
                render(); saveSoon();
                toast('已载入 ' + S.lists.length + ' 个清单', 'ok');
              };
              if (S.lists.length) confirm2('载入工作区', '当前 ' + S.lists.length + ' 个清单会被替换，确定继续？', act);
              else act();
            } catch (err) { toast('载入失败：' + err.message, 'err'); }
          });
        };
        inp.click();
        break;
      }

      case 'export': exportSamples(); break;

      case 'col-settings': openColumnSettings(); break;

      case 'show-all-cols':
        l.hidden = []; render(); saveSoon(); break;

      case 'row-check': {
        var ri = +t.getAttribute('data-row');
        var u = lstate(l);
        var pos = u.sel.indexOf(ri);
        if (t.checked && pos < 0) u.sel.push(ri);
        if (!t.checked && pos >= 0) u.sel.splice(pos, 1);
        var tr = t.closest('tr');
        if (tr) tr.classList.toggle('sel', t.checked);
        syncSelBar(l);
        break;
      }

      case 'clear-sel':
        lstate(l).sel = []; render(); break;

      case 'add-pool': {
        var u2 = lstate(l);
        if (!u2.sel.length) return;
        var keys = [], seen = {};
        u2.sel.forEach(function (ri) {
          var k = l._c.keys[ri];
          if (!seen[k]) { seen[k] = 1; keys.push(k); }
        });
        var repsMap = {};
        keys.forEach(function (k) {
          var v = ensureDerived(l).byKey.get(k);
          if (v) repsMap[k] = buildReps(l, v);
        });
        var added = addVouchers(l, keys, 'manual', null, repsMap);
        lstate(l).sel = [];
        invalidatePool(l);
        saveSoon(); render();
        toast('已加入 ' + added + ' 个凭证（勾选的 ' + keys.length + ' 行均在其中）' + (added < keys.length ? '，' + (keys.length - added) + ' 个已在抽样集中' : ''), 'ok');
        break;
      }

      case 'goto-pool':
        S.tab = 'sample'; render(); break;

      case 'hdr-menu':
        openHeaderMenu(t, +t.getAttribute('data-col'));
        break;

      case 'page':
        lstate(l).page = Math.max(1, +t.getAttribute('data-p'));
        render();
        var tw = $('#tableWrap'); if (tw) tw.scrollTop = 0;
        break;

      case 'clear-search':
        lstate(l).search = ''; lstate(l).page = 1; render(); break;

      case 'month-chip': {
        var m = t.getAttribute('data-m');
        var fm = l.filters.months || [];
        var i2 = fm.indexOf(m);
        if (i2 >= 0) fm.splice(i2, 1); else fm.push(m);
        l.filters.months = fm;
        lstate(l).page = 1;
        render(); saveSoon(); break;
      }

      case 'month-all':
        l.filters.months = []; render(); saveSoon(); break;

      case 'set-mode': {
        var mm = t.getAttribute('data-m') === 'voucher' ? 'voucher' : 'row';
        if (filterMode(l) === mm) break;
        l.filters.mode = mm;
        S.ui.addOpen = false; S.ui.addTo = '';
        S.ui.draftCond = { col: -1, op: '', v1: '', v2: '', vIn: '' };
        lstate(l).page = 1;
        render(); saveSoon(); break;
      }

      case 'add-vg': {
        if (!l.filters.vgroups) l.filters.vgroups = [];
        var ng = { id: uid(), name: '', on: true, logic: 'AND', conds: [] };
        l.filters.vgroups.push(ng);
        S.ui.addOpen = true; S.ui.addTo = ng.id;
        renderPanelFilter(); break;
      }

      case 'toggle-vg': {
        var g1 = vgOf(l, t.getAttribute('data-g'));
        if (!g1) return;
        g1.on = t.checked;
        lstate(l).page = 1;
        render(); saveSoon(); break;
      }

      case 'toggle-vg-only': {
        /* v1.3：只看本条件——只显示这一组命中的分录，表格按凭证折叠 */
        var go = vgOf(l, t.getAttribute('data-g'));
        if (!go) return;
        go.only = !go.only;
        lstate(l).page = 1;
        render(); saveSoon(); break;
      }

      case 'toggle-vg-logic': {
        var g2 = vgOf(l, t.getAttribute('data-g'));
        if (!g2) return;
        g2.logic = g2.logic === 'OR' ? 'AND' : 'OR';
        render(); saveSoon(); break;
      }

      case 'del-vg': {
        var gid = t.getAttribute('data-g');
        l.filters.vgroups = (l.filters.vgroups || []).filter(function (x) { return x.id !== gid; });
        if (S.ui.addTo === gid) { S.ui.addOpen = false; S.ui.addTo = ''; }
        lstate(l).page = 1;
        render(); saveSoon(); break;
      }

      case 'toggle-logic':
        l.filters.logic = l.filters.logic === 'OR' ? 'AND' : 'OR';
        lstate(l).page = 1;
        render(); saveSoon(); break;

      case 'toggle-cond': {
        var arr3 = condsOf(l, t.getAttribute('data-g'));
        if (!arr3) return;
        var cd3 = arr3[+t.getAttribute('data-i')];
        if (!cd3) return;
        cd3.on = t.checked;
        lstate(l).page = 1;
        render(); saveSoon(); break;
      }

      case 'del-cond': {
        var arr4 = condsOf(l, t.getAttribute('data-g'));
        if (!arr4) return;
        arr4.splice(+t.getAttribute('data-i'), 1);
        lstate(l).page = 1;
        render(); saveSoon(); break;
      }

      case 'add-cond': {
        var target = t.getAttribute('data-t') || '';
        var arr5 = condsOf(l, target);
        if (!arr5) return;
        var d = S.ui.draftCond;
        var col = d.col == null ? -1 : d.col;
        var op = d.op;
        if (!op) return toast('请选择条件', 'warn');
        var name = col === -1 ? 'PwC编号' : l.headers[col];
        var cond = { col: col, colName: name, op: op, on: true };
        if (!NIL_OPS[op]) {
          if (op === 'between') {
            if (d.v1 === '' || d.v2 === '') return toast('请填写区间上下限', 'warn');
            cond.v = d.v1; cond.v2 = d.v2;
          } else if (op === 'in' || op === 'nin') {
            if (!d.vIn.trim()) return toast('请填写值列表', 'warn');
            cond.v = d.vIn;
          } else {
            if (d.v1 === '') return toast('请填写筛选值', 'warn');
            cond.v = d.v1;
          }
        }
        arr5.push(cond);
        S.ui.draftCond = { col: -1, op: '', v1: '', v2: '', vIn: '' };
        lstate(l).page = 1;
        render(); saveSoon(); break;
      }

      case 'reset-filter':
        l.filters.conds = [];
        l.filters.vgroups = [];
        l.filters.months = [];
        l.filters.logic = 'AND';
        S.ui.addOpen = false; S.ui.addTo = '';
        lstate(l).search = ''; lstate(l).page = 1;
        render(); saveSoon(); break;

      case 'toggle-add': {
        var tg = t.getAttribute('data-t') || '';
        if (S.ui.addOpen && (S.ui.addTo || '') === tg) { S.ui.addOpen = false; S.ui.addTo = ''; }
        else { S.ui.addOpen = true; S.ui.addTo = tg; }
        renderPanelFilter(); break;
      }

      case 'save-group': {
        var nm = (S.ui.groupName || '').trim() || autoGroupName(l);
        if (!nm) return toast('请填写筛选组名称', 'warn');
        var named = condsNamed(l);
        var namedV = vgroupsNamed(l);
        if (!named.length && !namedV.length) return toast('当前没有筛选条件', 'warn');
        var cat = S.ui.groupCat === null ? (S.glib.cats[0] || '') : S.ui.groupCat;
        if (cat === '__new__') cat = '';
        if (cat && S.glib.cats.indexOf(cat) < 0) S.glib.cats.push(cat);
        var dup = S.glib.groups.filter(function (x) { return x.name === nm && (x.cat || '') === cat; })[0];
        if (dup) S.glib.groups = S.glib.groups.filter(function (x) { return x !== dup; });
        S.glib.groups.unshift({
          id: uid(), name: nm, cat: cat, mode: filterMode(l),
          conds: named, vgroups: namedV,
          logic: l.filters.logic, at: Date.now(), src: l.name
        });
        S.ui.groupName = ''; S.ui.addOpen = false; S.ui.addTo = '';
        render(); saveSoon();
        toast('已保存「' + (cat ? cat + ' / ' : '') + nm + '」，所有清单可用', 'ok');
        break;
      }

      case 'apply-group': {
        var gg = S.glib.groups.filter(function (x) { return x.id === t.getAttribute('data-id'); })[0];
        if (!gg) return;
        var ap = condsApply(l, gg.conds || []);
        var av = vgroupsApply(l, gg.vgroups || []);
        l.filters.mode = gg.mode === 'voucher' ? 'voucher' : 'row';
        l.filters.conds = ap.conds;
        l.filters.vgroups = av.groups;
        l.filters.logic = gg.logic || 'AND';
        l.filters.months = [];
        S.ui.addOpen = false; S.ui.addTo = '';
        lstate(l).page = 1;
        render(); saveSoon();
        var missAll = ap.miss.concat(av.miss);
        toast('已应用「' + gg.name + '」' + (l.filters.mode === 'voucher' ? '（按凭证）' : '') +
          ' · ' + (ap.conds.length + av.groups.reduce(function (a, x) { return a + x.conds.length; }, 0)) + ' 条条件' +
          (missAll.length ? '（当前清单缺列：' + missAll.join('、') + '，已跳过）' : ''), missAll.length ? 'warn' : 'ok');
        break;
      }

      case 'del-group': {
        var dg = S.glib.groups.filter(function (x) { return x.id === t.getAttribute('data-id'); })[0];
        if (!dg) return;
        confirm2('删除筛选组', '删除「' + dg.name + '」？当前已应用的筛选条件不受影响。', function () {
          S.glib.groups = S.glib.groups.filter(function (x) { return x.id !== dg.id; });
          render(); saveSoon();
          toast('已删除筛选组', 'ok');
        }, true);
        break;
      }

      case 'new-cat':
        prompt2('新建分组', '分组名称（公司 / 控制点）', '', function (v2) {
          v2 = (v2 || '').trim(); if (!v2) return;
          if (S.glib.cats.indexOf(v2) < 0) S.glib.cats.push(v2);
          S.ui.groupCat = v2; render(); saveSoon();
        });
        break;

      case 'del-cat': {
        var dc = t.getAttribute('data-c');
        var inner = S.glib.groups.filter(function (x) { return x.cat === dc; }).length;
        confirm2('删除分组', '删除分组「' + dc + '」？组内 ' + inner + ' 个筛选组会移到「未分组」。', function () {
          S.glib.cats = S.glib.cats.filter(function (x) { return x !== dc; });
          S.glib.groups.forEach(function (x) { if (x.cat === dc) x.cat = ''; });
          if (S.ui.groupCat === dc) S.ui.groupCat = '';
          render(); saveSoon();
        }, true);
        break;
      }

      case 'glib-fold': {
        var ck = t.getAttribute('data-c');
        S.ui.glibFold[ck] = !S.ui.glibFold[ck];
        renderPanelFilter(); break;
      }

      case 'glib-clear':
        S.ui.glibQuery = ''; renderPanelFilter(); break;

      /* --- 抽凭页 --- */
      case 'scope':
        S.sm.scope = t.getAttribute('data-v');
        S.sm.months = null;
        render(); break;

      case 'quick-n':
        S.sm.n = Math.max(0, +t.getAttribute('data-n') || 0);
        render(); break;

      case 'toggle-amt':
        S.sm.amtOn = !!t.checked;
        persistSm(l); render(); break;

      case 'cover-month': {
        var mm = t.getAttribute('data-m');
        var arr = (S.sm.months || []).slice();
        var pi = arr.indexOf(mm);
        if (pi >= 0) arr.splice(pi, 1); else arr.push(mm);
        S.sm.months = arr;
        render(); break;
      }

      case 'cover-month-all':
        S.sm.months = population(l).stats.months.slice();
        render(); break;

      case 'seed-fill':
        S.sm.seed = String(Date.now()).slice(-8);
        render(); break;

      case 'run-sample': {
        if (!l) return;
        var seed = S.sm.seed || String(Date.now()).slice(-9);
        var res = C.drawVouchers({
          vouchers: population(l).vouchers,
          n: drawTarget(l),
          months: S.sm.coverage ? (S.sm.months || []) : null,
          minPerMonth: S.sm.minPerMonth,
          seed: seed,
          excludeKeys: S.sm.excludePool ? poolSet(l) : new Set(),
          sm: S.sm.amtOn ? { on: true, topPct: S.sm.amtTopPct, quotaN: S.sm.amtQuotaN } : null,
          amountFn: amountFn(l, ensureAmtGroup(l)),
          units: coverUnitsFor(l)
        });
        if (!res.picked.length) return toast('没有可抽的凭证', 'warn');
        var keys2 = res.picked.map(function (v) { return v.key; });
        var rowsN = res.picked.reduce(function (a, v) { return a + v.rows.length; }, 0);
        var repsMap = {};
        res.picked.forEach(function (v) { repsMap[v.key] = buildReps(l, v); });
        var amtMap = {};
        res.byMonth.forEach(function (b) { if (b.amtHit) amtMap[b.month] = b.amtHit; });
        var batch = {
          id: uid(),
          name: '抽凭 ' + ((l.batches || []).length + 1),
          at: Date.now(),
          keys: keys2,
          rows: rowsN,
          seed: String(seed),
          coverage: !!S.sm.coverage,
          months: S.sm.coverage ? (S.sm.months || []).slice() : [],
          scope: S.sm.scope,
          n: keys2.length,
          minPer: S.sm.minPerMonth,
          sm: {
            amtOn: !!S.sm.amtOn, amtTopPct: S.sm.amtTopPct,
            amtQuotaN: S.sm.amtQuotaN, amtGroup: ensureAmtGroup(l),
            amtGroupLabel: (amtGroupOptions(l).filter(function (o) { return o.id === ensureAmtGroup(l); })[0] || {}).label,
            amtHit: amtMap,
            /* v1.1：类别覆盖项记进批次 —— 导出的参数页要能自证这一批覆盖了哪几类 */
            covers: coverUnitsFor(l).map(function (u) { return { label: u.label, min: u.min }; })
          },
          groups: (exportGroups(l) || []).map(function (g) {
            return { gid: g.id, title: groupSentence(l, actConds(g.conds), g.logic) };
          })
        };
        l.batches = l.batches || [];
        l.batches.push(batch);
        addVouchers(l, keys2, 'random', batch.id, repsMap);
        invalidatePool(l);
        S.lastRun[l.id] = { batchId: batch.id };
        S.sm.seed = '';
        saveSoon(); render();
        toast('已抽中 ' + keys2.length + ' 个凭证 / ' + nf(rowsN) + ' 行，已加入抽样集', 'ok', 3200);
        break;
      }

      case 'undo-batch': {
        var bid = t.getAttribute('data-id');
        var b = (l.batches || []).filter(function (x) { return x.id === bid; })[0];
        if (!b) return;
        confirm2('撤销批次', '将从抽样集中移除该批次抽中的 ' + b.keys.length + ' 个凭证（手动加入的不会移除），并删除这条批次记录。', function () {
          var set = new Set(b.keys);
          l.pool = l.pool.filter(function (p) { return !(p.batchId === bid && set.has(p.key)); });
          l.batches = l.batches.filter(function (x) { return x.id !== bid; });
          if (S.lastRun[l.id] && S.lastRun[l.id].batchId === bid) delete S.lastRun[l.id];
          invalidatePool(l);
          saveSoon(); render();
          toast('已撤销', 'ok');
        }, true);
        break;
      }

      case 'view-batch':
        viewBatch(t.getAttribute('data-id')); break;

      case 'view-voucher':
        viewVoucher(t.getAttribute('data-k')); break;

      case 'rep-set': {
        /* v1.3：人工指定取值行（只允许命中该条件的分录） */
        var rk = t.getAttribute('data-k');
        if (setRepRow(l, rk, t.getAttribute('data-g'), +t.getAttribute('data-r'))) { saveSoon(); render(); }
        var ovo = document.querySelector('.overlay'); if (ovo) ovo.remove();
        viewVoucher(rk);
        break;
      }

      case 'rep-default': {
        var dk = t.getAttribute('data-k');
        if (setRepRow(l, dk, t.getAttribute('data-g'), -1)) { saveSoon(); render(); }
        var ovo2 = document.querySelector('.overlay'); if (ovo2) ovo2.remove();
        viewVoucher(dk);
        break;
      }

      /* --- 类别覆盖（v1.2：一条规则 = 一列 + 多个取值）--- */
      case 'add-cover': {
        var lcv = active();
        if (!lcv) break;
        if (!S.sm.coverDims) S.sm.coverDims = [];
        /* v1.2：规则上限与取值上限同一个数（30）——位掩码卡的是取值个数，规则不再额外设更小的限制 */
        if (S.sm.coverDims.length >= 30) { toast('覆盖规则最多 30 条', 'warn'); break; }
        /* v1.3：默认选摘要列（识别不到就退回第 1 列），输入框旁会显示当前列 */
        var sc = C.findCol(lcv.headers, C.PATTERNS.summary);
        S.sm.coverDims.push({ id: uid(), col: sc >= 0 ? sc : 0, values: [] });
        persistSm(lcv);
        renderStageSample();
        break;
      }

      case 'del-cover': {
        var ldv = active();
        var dvi = +t.getAttribute('data-i');
        if (ldv && S.sm.coverDims && S.sm.coverDims[dvi]) { S.sm.coverDims.splice(dvi, 1); persistSm(ldv); renderStageSample(); }
        break;
      }

      case 'del-cover-value': {
        var ldv2 = active();
        var dcvi = +t.getAttribute('data-ci'), dcvv = +t.getAttribute('data-vi');
        var dcd = (S.sm.coverDims || [])[dcvi];
        if (ldv2 && dcd && dcd.values) { dcd.values.splice(dcvv, 1); persistSm(ldv2); renderStageSample(); }
        break;
      }

      /* --- 抽样集（v1.2：清单常驻在抽凭页上）--- */
      case 'fold-toggle': {
        /* v1.3：按凭证折叠（一凭证一行，点开看这张凭证的行） */
        var fk = t.getAttribute('data-k');
        var fu = lstate(l);
        if (!fu.fold) fu.fold = {};
        fu.fold[fk] = !fu.fold[fk];
        render(); saveSoon(); break;
      }

      case 'pool-toggle': {
        var k = t.getAttribute('data-k');
        S.ui.poolOpen[k] = !S.ui.poolOpen[k];
        render(); break;
      }

      case 'del-pool-item': {
        /* v1.3：本次抽凭结果表里逐条删除（删掉的是这张凭证） */
        var kx = t.getAttribute('data-k');
        removeVoucher(l, kx);
        saveSoon(); render();
        break;
      }

      case 'toggle-export': {
        var eid = t.getAttribute('data-id');
        S.ui.expOpen[eid] = !S.ui.expOpen[eid];
        renderStageSample();
        break;
      }

      case 'pool-del': {
        var k2 = t.getAttribute('data-k');
        removeVoucher(l, k2);
        saveSoon(); render();
        break;
      }

      case 'clear-pool':
        confirm2('清空抽样集', '将移除全部 ' + l.pool.length + ' 个凭证，抽凭批次记录保留。', function () {
          l.pool = []; invalidatePool(l); saveSoon(); render();
          var ov = $('.overlay'); if (ov) ov.remove();
        }, true);
        break;

      case 'fld-up':
      case 'fld-down': {
        var fi = +t.getAttribute('data-i');
        var fd = ensureFields(l);
        var to = act === 'fld-up' ? fi - 1 : fi + 1;
        if (to < 0 || to >= fd.length) return;
        var tmp = fd[fi]; fd[fi] = fd[to]; fd[to] = tmp;
        S.tab = 'sample'; render(); saveSoon(); break;
      }

      case 'fld-del': {
        var di = +t.getAttribute('data-i');
        var fd2 = ensureFields(l);
        if (fd2.length <= 1) return toast('至少保留一个字段', 'warn');
        fd2.splice(di, 1);
        S.tab = 'sample'; render(); saveSoon(); break;
      }

      case 'fld-add': {
        var sel = document.querySelector('#fldSel');
        if (!sel || sel.value === '') return;
        ensureFields(l).push(+sel.value);
        S.tab = 'sample'; render(); saveSoon(); break;
      }

      case 'fld-default':
        l.exportFields = defaultFields(l);
        S.tab = 'sample'; render(); saveSoon();
        toast('已恢复常用字段组合', 'ok');
        break;

      case 'toggle-cover':
        S.sm.coverage = t.checked;
        if (t.checked && !S.sm.months) S.sm.months = population(l).stats.months.slice();
        render(); break;

      case 'toggle-exclude':
        S.sm.excludePool = t.checked;
        render(); break;
    }
  });

  // 输入事件
  document.addEventListener('input', function (e) {
    var t = e.target;
    var l = active();
    if (t.id === 'searchInput') {
      var u = lstate(l);
      u.search = t.value; u.page = 1;
      debounceSearch();
      return;
    }
    if (t.id === 'poolQ') {
      S.ui.poolQuery = t.value;
      debouncePool();
      return;
    }
    if (t.id === 'groupName') { S.ui.groupName = t.value; return; }
    if (t.id === 'glibQ') { S.ui.glibQuery = t.value; debounceGlib(); return; }
    if (t.id === 'smN') { S.sm.n = Math.max(0, +t.value || 0); return; }
    /* v1.2：cover-text 是"草稿框"，回车或失焦才提交成气泡（不在输入过程中改模型） */
    /* v1.3：输入过程中只更新提示区（实时校验「xxx 不存在」），不动模型、不重渲染 */
    if (t.classList && t.classList.contains('cover-text')) {
      updateCoverLive(l, +t.getAttribute('data-ci'), t.value);
      return;
    }
    if (t.id === 'smMin') { S.sm.minPerMonth = Math.max(0, +t.value || 0); debounceSample(); return; }
    if (t.id === 'smSeed') { S.sm.seed = t.value; return; }
    if (t.id === 'condV1') { S.ui.draftCond.v1 = t.value; return; }
    if (t.id === 'condV2') { S.ui.draftCond.v2 = t.value; return; }
    if (t.id === 'condVIn') { S.ui.draftCond.vIn = t.value; return; }
  });

  var debounceSearch = debounce(function () {
    withFocus(function () { renderStageData(); renderPanelFilter(); renderTop(); });
  }, 260);
  var debouncePool = debounce(function () {
    withFocus(function () { renderStageSample(); });
  }, 200);
  var debounceSample = debounce(function () {
    withFocus(function () { renderStageSample(); });
  }, 300);
  var debounceGlib = debounce(function () {
    withFocus(function () { renderPanelFilter(); });
  }, 200);

  document.addEventListener('change', function (e) {
    var t = e.target;
    var l = active();
    if (!l) return;
    if (t.id === 'pageSize') { lstate(l).pageSize = +t.value; lstate(l).page = 1; render(); return; }
    if (t.id === 'smN') { S.sm.n = Math.max(0, +t.value || 0); render(); return; }
    if (t.id === 'amtTop') { S.sm.amtTopPct = Math.max(1, Math.min(100, +t.value || 25)); persistSm(l); render(); return; }
    if (t.id === 'amtQuotaN') { S.sm.amtQuotaN = Math.max(0, Math.floor(+t.value || 0)); persistSm(l); render(); return; }
    if (t.id === 'amtGroup') { S.sm.amtGroup = t.value || 'row'; persistSm(l); render(); return; }
    /* v1.2 类别覆盖：换列 / 提交取值 / 改取值文本 / 改取值个数 */
    if (t.classList && t.classList.contains('cover-col')) {
      var cci = +t.getAttribute('data-ci');
      if (S.sm.coverDims && S.sm.coverDims[cci]) { S.sm.coverDims[cci].col = +t.value; persistSm(l); renderStageSample(); }
      return;
    }
    if (t.classList && t.classList.contains('cover-text')) {
      commitCoverText(l, +t.getAttribute('data-ci'), t.value);
      return;
    }
    if (t.classList && t.classList.contains('chip-text')) {
      var cti2 = +t.getAttribute('data-ci'), cvi2 = +t.getAttribute('data-vi');
      var d2 = (S.sm.coverDims || [])[cti2], v2 = d2 && (d2.values || [])[cvi2];
      if (v2) { v2.text = String(t.value || '').trim(); persistSm(l); renderStageSample(); }
      return;
    }
    if (t.classList && t.classList.contains('chip-min')) {
      var cti3 = +t.getAttribute('data-ci'), cvi3 = +t.getAttribute('data-vi');
      var d3 = (S.sm.coverDims || [])[cti3], v3 = d3 && (d3.values || [])[cvi3];
      if (v3) { v3.min = Math.max(1, Math.floor(+t.value || 1)); persistSm(l); renderStageSample(); }
      return;
    }
    if (t.id === 'condCol') {
      S.ui.draftCond.col = +t.value;
      var type = S.ui.draftCond.col === -1 ? 'text' : l.types[S.ui.draftCond.col];
      S.ui.draftCond.op = opsFor(type)[0][0];
      S.ui.draftCond.v1 = ''; S.ui.draftCond.v2 = ''; S.ui.draftCond.vIn = '';
      renderPanelFilter();
      return;
    }
    if (t.id === 'condOp') {
      S.ui.draftCond.op = t.value;
      renderPanelFilter();
      return;
    }
    if (t.id === 'groupCat') {
      var gcv = t.value;
      if (gcv === '__new__') {
        prompt2('新建分组', '分组名称（公司 / 控制点）', '', function (v3) {
          v3 = (v3 || '').trim();
          if (!v3) { S.ui.groupCat = ''; renderPanelFilter(); return; }
          if (S.glib.cats.indexOf(v3) < 0) S.glib.cats.push(v3);
          S.ui.groupCat = v3; render(); saveSoon();
        });
        return;
      }
      S.ui.groupCat = gcv; renderPanelFilter(); return;
    }
    if (t.id === 'groupOver') {
      var ogid = t.value; t.value = '';
      if (!ogid) return;
      var og = S.glib.groups.filter(function (x) { return x.id === ogid; })[0];
      if (!og) return;
      var namedNow = condsNamed(l);
      var namedVNow = vgroupsNamed(l);
      if (!namedNow.length && !namedVNow.length) { toast('当前没有筛选条件', 'warn'); return; }
      var cnt = namedNow.length + namedVNow.reduce(function (a, x) { return a + x.conds.length; }, 0);
      confirm2('覆盖筛选组', '用当前 ' + cnt + ' 条条件覆盖「' + (og.cat ? og.cat + ' / ' : '') + og.name + '」？', function () {
        og.conds = namedNow; og.vgroups = namedVNow; og.mode = filterMode(l);
        og.logic = l.filters.logic; og.at = Date.now(); og.src = l.name;
        render(); saveSoon();
        toast('已覆盖「' + og.name + '」', 'ok');
      });
      return;
    }
    if (t.id === 'checkPage') {
      var u = lstate(l);
      var idx = filteredSorted(l);
      var start = (u.page - 1) * u.pageSize;
      var pg = idx.slice(start, start + u.pageSize);
      if (t.checked) pg.forEach(function (ri) { if (u.sel.indexOf(ri) < 0) u.sel.push(ri); });
      else u.sel = u.sel.filter(function (ri) { return pg.indexOf(ri) < 0; });
      render(); return;
    }
  });

  // 表头排序：点击列名
  document.addEventListener('click', function (e) {
    var th = e.target.closest('th');
    if (!th || e.target.closest('.funnel')) return;
    var wrap = th.closest('.grid');
    if (!wrap || !wrap.closest('#stageData')) return;
    var colAttr = th.getAttribute('data-thcol');
    if (colAttr == null) return;
    var l = active(); if (!l) return;
    var u = lstate(l);
    var ci = +colAttr;
    if (u.sortCol === ci) u.sortDir = -u.sortDir;
    else { u.sortCol = ci; u.sortDir = 1; }
    render();
  });

  // 首屏
  async function boot() {
    installColResize();
    try {
      var data = await DB.get('meta');
      if (!data || !data.length) data = await DB.get('lists');   // 兼容旧版本
      if (data && data.length) {
        for (var q = 0; q < data.length; q++) {
          if (!data[q].rows) data[q].rows = (await DB.get('rows:' + data[q].id)) || [];
        }
        S.lists = data.filter(function (x) { return x.rows && x.rows.length; });
        S.lists.forEach(function (x) {
          x._poolSet = null;
          if (!x.filters) x.filters = { logic: 'AND', conds: [], months: [] };
          if (!x.filters.mode) x.filters.mode = 'row';
          if (!x.filters.vgroups) x.filters.vgroups = [];
          if (!x.widths) x.widths = {};
          if (!x.hidden) x.hidden = [];
          if (!x.pool) x.pool = [];
          if (!x.batches) x.batches = [];
          if (!x.groups) x.groups = [];
          if (x.monthMap == null) x.monthMap = {};
          rebuildDerived(x);
        });
        S.activeId = S.lists[0].id;
      }
    } catch (e) { console.warn(e); }
    // 全局筛选组库 + 旧版（按清单存的组）迁移
    try {
      var gl = await DB.get('glib');
      if (gl && gl.groups) { S.glib.groups = gl.groups; S.glib.cats = gl.cats || []; }
    } catch (e) { }
    if (!S.glib.groups) S.glib.groups = [];
    if (!S.glib.cats) S.glib.cats = [];
    var seen = {};
    S.glib.groups.forEach(function (g) { seen[(g.cat || '') + '|' + g.name] = 1; });
    S.lists.forEach(function (x) {
      if (!x.groups || !x.groups.length) return;
      x.groups.forEach(function (g) {
        var key = '|' + g.name;
        if (seen[key]) return;
        seen[key] = 1;
        S.glib.groups.push({
          id: g.id || uid(), name: g.name, cat: '',
          conds: (g.conds || []).map(function (cd) {
            return { colName: cd.col === -1 ? '' : (x.headers[cd.col] || ''), op: cd.op, v: cd.v, v2: cd.v2, on: cd.on !== false };
          }),
          logic: g.logic || 'AND', at: g.at || Date.now(), src: x.name
        });
      });
      x.groups = [];
    });
    S.loaded = true;
    $$('.tabs button').forEach(function (b) {
      b.addEventListener('click', function () {
        S.tab = b.getAttribute('data-tab');
        render();
      });
    });
    render();
  }

  var booted = false;
  function bootOnce() { if (booted) return; booted = true; boot(); }
  document.addEventListener('DOMContentLoaded', bootOnce);
  if (document.readyState !== 'loading') bootOnce();

  // 暴露给调试
  window.__WB = { S: S, render: render, rebuildDerived: rebuildDerived, handleFile: handleFile, exportSamples: exportSamples, drawVouchers: C.drawVouchers, buildSampleSheets: buildSampleSheets, defaultFields: defaultFields, appendData: appendData, doMerge: doMerge, tableFromRaw: tableFromRaw, headerDiff: headerDiff, C: C, filterDesc: filterDesc, filteredIdx: filteredIdx, filterMode: filterMode, vgroupsActive: vgroupsActive, colWidths: colWidths, autofitWidth: autofitWidth, loadSm: loadSm, persistSm: persistSm, coverUnitsFor: coverUnitsFor, poolListHTML: poolListHTML };

})();
