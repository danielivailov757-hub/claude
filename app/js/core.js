/* core.js — app state, localStorage, formatting and shared UI helpers. */
(function () {
  'use strict';
  const S = window.TradeStats;
  const App = (window.App = window.App || {});
  App.views = {};

  const KEYS = {
    trades: 'ta.trades.v1',
    settings: 'ta.settings.v1',
    filters: 'ta.filters.v1',
    prop: 'ta.prop.v1',
  };

  const DEFAULT_SETTINGS = {
    instruments: JSON.parse(JSON.stringify(S.DEFAULT_INSTRUMENTS)),
    defaultInstrument: 'MNQ',
    defaultContracts: 5,
    beThreshold: 2,
    mfeTarget: 50,
    accountSize: 50000,
    setups: ['ORB', 'Pullback', 'Breakout', 'Reversal', 'VWAP', 'Trend'],
    csvMappings: {},
    csvDefaults: {},
    csvFormat: 'tradovate',
  };

  const DEFAULT_FILTERS = { range: 'all', from: '', to: '', instrument: 'all', setup: 'all', side: 'all' };

  function load(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      App.toast('Storage is full — export a backup and delete old data');
      return false;
    }
  }
  function mergeSettings(s) {
    const out = Object.assign({}, DEFAULT_SETTINGS, s || {});
    if (!out.instruments || !Object.keys(out.instruments).length) out.instruments = DEFAULT_SETTINGS.instruments;
    if (!Array.isArray(out.setups)) out.setups = DEFAULT_SETTINGS.setups.slice();
    out.csvMappings = out.csvMappings || {};
    out.csvDefaults = out.csvDefaults || {};
    if (!out.instruments[out.defaultInstrument]) out.defaultInstrument = Object.keys(out.instruments)[0];
    return out;
  }

  App.state = {
    trades: load(KEYS.trades, []),
    settings: mergeSettings(load(KEYS.settings, null)),
    filters: Object.assign({}, DEFAULT_FILTERS, load(KEYS.filters, {})),
    prop: load(KEYS.prop, null),
  };
  App.DEFAULT_FILTERS = DEFAULT_FILTERS;
  App.mergeSettings = mergeSettings;

  let computedCache = null;
  App.computed = function () {
    if (!computedCache) computedCache = S.computeTrades(App.state.trades, App.state.settings);
    return computedCache;
  };
  App.invalidate = function () {
    computedCache = null;
  };
  App.saveTrades = function () {
    App.invalidate();
    return save(KEYS.trades, App.state.trades);
  };
  App.saveSettings = function () {
    App.invalidate();
    return save(KEYS.settings, App.state.settings);
  };
  App.saveFilters = function () {
    save(KEYS.filters, App.state.filters);
  };
  App.saveProp = function () {
    save(KEYS.prop, App.state.prop);
  };
  App.storageBytes = function () {
    let n = 0;
    for (const k of Object.values(KEYS)) n += (localStorage.getItem(k) || '').length;
    return n * 2;
  };

  /**
   * Number from a text input. Accepts "21054.25", "21,054.25" and the comma-decimal
   * "21054,25" that iOS/Android decimal keypads produce in many locales.
   */
  App.parseNum = function (v) {
    if (v == null) return null;
    let s = String(v).trim().replace(/\s/g, '');
    if (!s) return null;
    if (s.indexOf('.') === -1 && /^-?\d+,\d+$/.test(s) && !/,\d{3}$/.test(s)) s = s.replace(',', '.');
    return S.toNum(s);
  };

  App.uid = function () {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  };

  /* ---------------- Filters ---------------- */

  function isoDate(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  App.isoDate = isoDate;

  App.RANGES = [
    ['all', 'All time'],
    ['today', 'Today'],
    ['7d', 'Last 7 days'],
    ['30d', 'Last 30 days'],
    ['90d', 'Last 90 days'],
    ['ytd', 'Year to date'],
    ['custom', 'Custom…'],
  ];

  App.resolveFilters = function (f) {
    f = f || App.state.filters;
    const out = { instrument: f.instrument, setup: f.setup, side: f.side, from: '', to: '' };
    const now = new Date();
    const back = (days) => isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1));
    switch (f.range) {
      case 'today':
        out.from = isoDate(now);
        break;
      case '7d':
        out.from = back(7);
        break;
      case '30d':
        out.from = back(30);
        break;
      case '90d':
        out.from = back(90);
        break;
      case 'ytd':
        out.from = now.getFullYear() + '-01-01';
        break;
      case 'custom':
        out.from = f.from || '';
        out.to = f.to || '';
        break;
    }
    return out;
  };

  App.filtered = function () {
    return S.filterTrades(App.computed(), App.resolveFilters());
  };

  App.allSetups = function () {
    const set = new Set(App.state.settings.setups);
    for (const t of App.state.trades) if (t.setup) set.add(t.setup);
    return Array.from(set);
  };

  /* ---------------- Formatting ---------------- */

  const MINUS = '−';
  const nf = (d) => new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const NF = [nf(0), nf(1), nf(2)];

  const fmt = {
    num(v, d) {
      if (v == null || !Number.isFinite(v)) return '—';
      d = d == null ? 2 : d;
      const s = NF[d] ? NF[d].format(Math.abs(v)) : Math.abs(v).toFixed(d);
      return (v < 0 && Math.abs(v) >= Math.pow(10, -d) / 2 ? MINUS : '') + s;
    },
    usd(v, opts) {
      opts = opts || {};
      if (v == null || !Number.isFinite(v)) return v === Infinity ? '∞' : '—';
      const d = opts.d != null ? opts.d : Math.abs(v) >= 1000 ? 0 : 2;
      const s = NF[d].format(Math.abs(v));
      const neg = v < 0 && Math.abs(v) >= Math.pow(10, -d) / 2;
      const sign = neg ? MINUS : opts.sign && v > 0 ? '+' : '';
      return sign + '$' + s;
    },
    usdCompact(v) {
      if (v == null || !Number.isFinite(v)) return '—';
      const a = Math.abs(v);
      const sign = v < 0 ? MINUS : '';
      if (a >= 1e6) return sign + '$' + (a / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
      if (a >= 1e3) return sign + '$' + (a / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'k';
      return sign + '$' + Math.round(a);
    },
    signed(v, d) {
      if (v == null || !Number.isFinite(v)) return '—';
      return (v > 0 ? '+' : '') + fmt.num(v, d);
    },
    pts(v, d) {
      if (v == null || !Number.isFinite(v)) return '—';
      return fmt.signed(v, d == null ? 2 : d);
    },
    r(v) {
      if (v == null || !Number.isFinite(v)) return '—';
      return fmt.signed(v, 2) + 'R';
    },
    pct(v, d) {
      if (v == null || !Number.isFinite(v)) return '—';
      return fmt.num(v * 100, d == null ? 1 : d) + '%';
    },
    ratio(v) {
      if (v === Infinity) return '∞';
      if (v == null || !Number.isFinite(v)) return '—';
      return fmt.num(v, 2);
    },
    int(v) {
      if (v == null || !Number.isFinite(v)) return '—';
      return NF[0].format(Math.round(v));
    },
    dateTime(s) {
      if (!s) return '';
      const [d, t] = String(s).split('T');
      const [y, m, dd] = d.split('-');
      const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m - 1] || m;
      return mon + ' ' + +dd + ', ' + y + (t ? ' · ' + t : '');
    },
    dayHead(dateStr) {
      const p = S.parseLocalDateTime(dateStr + 'T00:00');
      if (!p) return dateStr;
      return S.DOW_NAMES[p.dow] + ' ' + fmt.dateTime(dateStr);
    },
  };
  App.fmt = fmt;
  App.cls = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : 'flat');

  App.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  };

  /* ---------------- DOM helpers ---------------- */

  App.$ = (sel, root) => (root || document).querySelector(sel);
  App.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  let toastTimer = null;
  App.toast = function (msg, ms) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2200);
  };

  App.icons = {
    chevron: '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/></svg>',
    target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/></svg>',
    filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18l-7 8v6l-4-2v-4z"/></svg>',
    upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>',
  };
  /** Icon bubble for empty states. */
  App.emptyIcon = (name) => `<div class="empty-icon" aria-hidden="true">${App.icons[name] || ''}</div>`;

  /** Option list HTML. items: [[value,label]] or [value] */
  App.options = function (items, selected) {
    return items
      .map((it) => {
        const v = Array.isArray(it) ? it[0] : it;
        const l = Array.isArray(it) ? it[1] : it;
        return `<option value="${App.esc(v)}"${String(v) === String(selected) ? ' selected' : ''}>${App.esc(l)}</option>`;
      })
      .join('');
  };

  /**
   * Two-way bind inputs with data-k="path.to.key" to an object.
   * data-type: num | int | bool | str (default str). Calls onChange(key) after each update.
   */
  App.bind = function (root, obj, onChange) {
    const getPath = (o, path) => path.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
    const setPath = (o, path, v) => {
      const ks = path.split('.');
      let cur = o;
      for (let i = 0; i < ks.length - 1; i++) cur = cur[ks[i]] = cur[ks[i]] || {};
      cur[ks[ks.length - 1]] = v;
    };
    App.$$('[data-k]', root).forEach((el) => {
      const k = el.dataset.k;
      const type = el.dataset.type || 'str';
      const v = getPath(obj, k);
      if (el.type === 'checkbox') el.checked = !!v;
      else el.value = v == null ? '' : v;
      const handler = () => {
        let val;
        if (el.type === 'checkbox') val = el.checked;
        else if (type === 'num' || type === 'int') {
          const n = App.parseNum(el.value);
          val = n == null ? null : type === 'int' ? Math.round(n) : n;
        } else val = el.value;
        setPath(obj, k, val);
        if (onChange) onChange(k, val, el);
      };
      el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', handler);
    });
  };

  /** Segmented control: <div class="seg" data-seg="key"><button data-v="..."> */
  App.seg = function (root, sel, value, onPick) {
    const el = typeof sel === 'string' ? App.$(sel, root) : sel;
    if (!el) return;
    const btns = App.$$('button', el);
    const paint = (v) => btns.forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
    paint(value);
    btns.forEach((b) =>
      b.addEventListener('click', (e) => {
        e.preventDefault();
        paint(b.dataset.v);
        onPick(b.dataset.v);
      })
    );
  };

  /* ---------------- Filter bar ---------------- */

  App.filtersOpen = false;
  App.filterBar = function (host, onChange, countText) {
    const f = App.state.filters;
    const st = App.state.settings;
    const instruments = Array.from(new Set(Object.keys(st.instruments).concat(App.state.trades.map((t) => t.instrument)))).filter(Boolean);
    const setups = App.allSetups();
    const parts = [];
    if (f.range !== 'all') {
      if (f.range === 'custom') parts.push((f.from || '…') + ' → ' + (f.to || '…'));
      else parts.push((App.RANGES.find((r) => r[0] === f.range) || [, ''])[1]);
    }
    if (f.instrument !== 'all') parts.push(f.instrument);
    if (f.setup !== 'all') parts.push(f.setup);
    if (f.side !== 'all') parts.push(f.side === 'long' ? 'Longs' : 'Shorts');
    const summary = (parts.length ? parts.join(' · ') : 'All trades') + (countText ? ' · ' + countText : '');

    host.innerHTML = `
      <details class="card filters"${App.filtersOpen ? ' open' : ''}>
        <summary><span class="f-title">Filters</span><span class="f-sum">${App.esc(summary)}</span>${App.icons.chevron}</summary>
        <div class="f-body">
          <div class="grid2">
            <label class="field"><span>Date range</span><select data-f="range">${App.options(App.RANGES, f.range)}</select></label>
            <label class="field"><span>Instrument</span><select data-f="instrument">${App.options([['all', 'All']].concat(instruments), f.instrument)}</select></label>
            <label class="field"><span>Setup</span><select data-f="setup">${App.options([['all', 'All']].concat(setups), f.setup)}</select></label>
            <label class="field"><span>Side</span><select data-f="side">${App.options([['all', 'Long & short'], ['long', 'Long'], ['short', 'Short']], f.side)}</select></label>
          </div>
          <div class="grid2 mt"${f.range === 'custom' ? '' : ' hidden'}>
            <label class="field"><span>From</span><input type="date" data-f="from" value="${App.esc(f.from)}"></label>
            <label class="field"><span>To</span><input type="date" data-f="to" value="${App.esc(f.to)}"></label>
          </div>
          <button class="btn btn-ghost btn-sm mt" data-reset ${parts.length ? '' : 'hidden'}>Reset filters</button>
        </div>
      </details>`;
    const det = App.$('details', host);
    det.addEventListener('toggle', () => (App.filtersOpen = det.open));
    App.$$('[data-f]', host).forEach((el) =>
      el.addEventListener('change', () => {
        f[el.dataset.f] = el.value;
        App.saveFilters();
        onChange();
      })
    );
    const reset = App.$('[data-reset]', host);
    reset.addEventListener('click', () => {
      Object.assign(f, DEFAULT_FILTERS);
      App.saveFilters();
      onChange();
    });
  };

  /* ---------------- Background computation ---------------- */

  let worker = null;
  let jobId = 0;
  const pending = new Map();
  function getWorker() {
    if (worker !== null) return worker;
    try {
      worker = new Worker('js/mc-worker.js');
      worker.onmessage = (e) => {
        const p = pending.get(e.data.id);
        if (!p) return;
        pending.delete(e.data.id);
        e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.result);
      };
      worker.onerror = () => {
        // Fall back to the main thread for everything still pending
        worker = false;
        for (const [id, p] of pending) {
          pending.delete(id);
          setTimeout(() => {
            try {
              p.resolve(S.runJob(p.type, p.payload));
            } catch (err) {
              p.reject(err);
            }
          }, 10);
        }
      };
    } catch (e) {
      worker = false;
    }
    return worker;
  }

  /** Run a heavy job (Monte Carlo etc.) off the main thread when possible. */
  App.runJob = function (type, payload) {
    const w = getWorker();
    if (!w) {
      return new Promise((resolve, reject) =>
        setTimeout(() => {
          try {
            resolve(S.runJob(type, payload));
          } catch (err) {
            reject(err);
          }
        }, 30)
      );
    }
    return new Promise((resolve, reject) => {
      const id = ++jobId;
      pending.set(id, { resolve, reject, type, payload });
      w.postMessage({ id, type, payload });
    });
  };

  /** The minimal per-trade fields the simulators need (keeps worker messages small). */
  App.simTrades = function (trades) {
    return trades.map((t) => ({
      instrument: t.instrument,
      pointValue: t.pointValue,
      contracts: t.contracts,
      fees: t.fees,
      resultPts: t.resultPts,
      mfe: t.mfe,
      outcome: t.outcome,
    }));
  };

  /** Button that shows a spinner while an async task runs. */
  App.busy = async function (btn, fn) {
    const html = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Running…';
    try {
      return await fn();
    } catch (e) {
      console.error(e);
      App.toast('Something went wrong: ' + e.message);
    } finally {
      btn.disabled = false;
      btn.innerHTML = html;
    }
  };

  /* ---------------- Backup ---------------- */

  App.download = async function (filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'application/json' });
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    try {
      if (coarse && typeof File !== 'undefined' && navigator.canShare) {
        const file = new File([blob], filename, { type: blob.type });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: filename });
          return;
        }
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  App.exportJSON = function () {
    const data = {
      app: 'futures-trade-analytics',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: App.state.settings,
      prop: App.state.prop,
      trades: App.state.trades,
    };
    const stamp = isoDate(new Date());
    return App.download('trades-backup-' + stamp + '.json', JSON.stringify(data, null, 1), 'application/json');
  };

  /** mode: 'merge' | 'replace'. Returns number of trades after import. */
  App.importJSON = function (data, mode) {
    if (!data || !Array.isArray(data.trades)) throw new Error('Not a backup file (no "trades" list).');
    const clean = data.trades.filter((t) => t && t.datetime && t.entry != null && t.exit != null).map((t) => Object.assign({ id: App.uid() }, t));
    if (mode === 'replace') {
      App.state.trades = clean;
      if (data.settings) App.state.settings = mergeSettings(data.settings);
      if (data.prop) App.state.prop = data.prop;
    } else {
      const byId = new Map(App.state.trades.map((t) => [t.id, t]));
      for (const t of clean) byId.set(t.id, t);
      App.state.trades = Array.from(byId.values());
      if (data.settings) {
        const st = App.state.settings;
        for (const s of data.settings.setups || []) if (!st.setups.includes(s)) st.setups.push(s);
        for (const [k, v] of Object.entries(data.settings.instruments || {})) if (!st.instruments[k]) st.instruments[k] = v;
      }
    }
    App.saveTrades();
    App.saveSettings();
    App.saveProp();
    return App.state.trades.length;
  };
})();
