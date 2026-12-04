/*
 * csv.js — CSV parsing and broker-format mapping (pure functions).
 * Browser: window.TradeCSV. Node: module.exports.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TradeCSV = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** RFC-4180-ish parser. Handles quotes, escaped quotes, CRLF, BOM; auto-detects , ; or tab. */
  function parseCSV(text) {
    if (!text) return [];
    text = String(text).replace(/^﻿/, '');
    const firstLine = text.split(/\r?\n/, 1)[0] || '';
    const counts = { ',': 0, ';': 0, '\t': 0 };
    let inQ = false;
    for (const ch of firstLine) {
      if (ch === '"') inQ = !inQ;
      else if (!inQ && ch in counts) counts[ch]++;
    }
    const delim = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || ',';

    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else quoted = false;
        } else field += c;
      } else if (c === '"') {
        quoted = true;
      } else if (c === delim) {
        row.push(field);
        field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field);
        field = '';
        if (row.some((x) => x.trim() !== '')) rows.push(row);
        row = [];
      } else field += c;
    }
    row.push(field);
    if (row.some((x) => x.trim() !== '')) rows.push(row);
    return rows;
  }

  /** Rows -> { headers, records: [{header: value}] } */
  function toRecords(rows) {
    if (!rows.length) return { headers: [], records: [] };
    const headers = rows[0].map((h) => h.trim());
    const records = rows.slice(1).map((r) => {
      const o = {};
      headers.forEach((h, i) => (o[h] = r[i] != null ? r[i].trim() : ''));
      return o;
    });
    return { headers: headers, records: records };
  }

  function norm(h) {
    return String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  /** "$1,234.50" -> 1234.5, "$(25.00)" or "(25)" -> -25, "-$25" -> -25 */
  function parseNumber(v) {
    if (v == null) return null;
    let s = String(v).trim();
    if (!s) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s) || /^\$\(.*\)$/.test(s)) {
      neg = true;
      s = s.replace(/[()]/g, '');
    }
    s = s.replace(/[$€£\s,]/g, '');
    if (s.startsWith('-')) {
      neg = !neg;
      s = s.slice(1);
    }
    const n = parseFloat(s);
    if (!Number.isFinite(n)) return null;
    return neg ? -n : n;
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function fmt(y, mo, d, h, mi) {
    return y + '-' + pad2(mo) + '-' + pad2(d) + 'T' + pad2(h) + ':' + pad2(mi);
  }

  /**
   * Parse many date/time shapes into local 'YYYY-MM-DDTHH:mm'.
   * Supports ISO (with or without zone), US M/D/YYYY h:mm[:ss] [AM|PM], and D.M.YYYY.
   * timeStr: optional separate time column.
   */
  function parseDateTime(dateStr, timeStr) {
    let s = String(dateStr || '').trim();
    if (timeStr) s += ' ' + String(timeStr).trim();
    if (!s) return null;

    // ISO with explicit zone -> convert to local
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
      const d = new Date(s);
      if (!isNaN(d)) return fmt(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes());
    }
    let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(AM|PM)?)?/i.exec(s);
    if (m) return withAmPm(+m[1], +m[2], +m[3], m[4], m[5], m[6]);
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:[,\s]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(AM|PM)?)?/i.exec(s);
    if (m) {
      let y = +m[3];
      if (y < 100) y += 2000;
      return withAmPm(y, +m[1], +m[2], m[4], m[5], m[6]);
    }
    m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[,\s]+(\d{1,2}):(\d{2}))?/.exec(s);
    if (m) return withAmPm(+m[3], +m[2], +m[1], m[4], m[5], null);
    const d = new Date(s);
    if (!isNaN(d)) return fmt(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes());
    return null;
  }

  function withAmPm(y, mo, d, h, mi, ampm) {
    let hh = h != null ? +h : 0;
    const mm = mi != null ? +mi : 0;
    if (ampm) {
      const pm = /pm/i.test(ampm);
      if (pm && hh < 12) hh += 12;
      if (!pm && hh === 12) hh = 0;
    }
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59) return null;
    return fmt(y, mo, d, hh, mm);
  }

  function parseSide(v) {
    const s = String(v || '').trim().toLowerCase();
    if (/^(l|long|buy|b|bot|bought)\b/.test(s) || s === 'long') return 'long';
    if (/^(s|short|sell|sld|sold)\b/.test(s) || s === 'short') return 'short';
    return null;
  }

  /** "MNQZ4", "MNQ 12-24", "/MNQ", "CME_MINI:MNQ1!" -> "MNQ" (longest known prefix). */
  function normalizeInstrument(sym, known) {
    let s = String(sym || '').toUpperCase().trim();
    s = s.replace(/^.*:/, '').replace(/^\//, '');
    const keys = (known || []).slice().sort((a, b) => b.length - a.length);
    for (const k of keys) if (s.startsWith(k.toUpperCase())) return k;
    const m = /^[A-Z0-9]+?(?=[FGHJKMNQUVXZ]\d{1,2}$|\s|\d|!|$)/.exec(s);
    return m && m[0] ? m[0] : s || null;
  }

  /* ------------------------------------------------------------------ */
  /* Formats                                                             */
  /* ------------------------------------------------------------------ */

  const FORMATS = {
    tradovate: {
      label: 'Tradovate (Performance CSV)',
      hint: 'Account Reports → Performance → Download. One row per closed position.',
      fields: [
        { key: 'symbol', label: 'Symbol', required: true, aliases: ['symbol', 'contract', 'instrument'] },
        { key: 'qty', label: 'Qty', required: true, aliases: ['qty', 'quantity', 'filledqty'] },
        { key: 'buyPrice', label: 'Buy price', required: true, aliases: ['buyprice', 'avgbuy', 'buyfillprice'] },
        { key: 'sellPrice', label: 'Sell price', required: true, aliases: ['sellprice', 'avgsell', 'sellfillprice'] },
        { key: 'boughtTimestamp', label: 'Bought time', required: true, aliases: ['boughttimestamp', 'buytime', 'boughttime'] },
        { key: 'soldTimestamp', label: 'Sold time', required: true, aliases: ['soldtimestamp', 'selltime', 'soldtime'] },
        { key: 'fees', label: 'Fees/commission $ (optional)', aliases: ['commission', 'commissions', 'fees', 'fee'] },
      ],
    },
    ninjatrader: {
      label: 'NinjaTrader (Trade Performance → Trades)',
      hint: 'Trade Performance → Trades grid → right-click → Export (CSV).',
      fields: [
        { key: 'instrument', label: 'Instrument', required: true, aliases: ['instrument', 'symbol'] },
        { key: 'side', label: 'Market pos.', required: true, aliases: ['marketpos', 'marketposition', 'position', 'side'] },
        { key: 'qty', label: 'Qty', required: true, aliases: ['qty', 'quantity'] },
        { key: 'entry', label: 'Entry price', required: true, aliases: ['entryprice', 'entry'] },
        { key: 'exit', label: 'Exit price', required: true, aliases: ['exitprice', 'exit'] },
        { key: 'datetime', label: 'Entry time', required: true, aliases: ['entrytime', 'entrydate', 'time'] },
        { key: 'fees', label: 'Commission $ (optional)', aliases: ['commission', 'commissions', 'fees'] },
        { key: 'mfe', label: 'MFE in $ (optional, converted to pts)', aliases: ['mfe'] },
        { key: 'setup', label: 'Strategy → setup (optional)', aliases: ['strategy', 'entryname'] },
      ],
    },
    generic: {
      label: 'Generic CSV',
      hint: 'Any CSV with one row per trade. Map the columns you have.',
      fields: [
        { key: 'datetime', label: 'Date (or date+time)', required: true, aliases: ['datetime', 'date', 'entrytime', 'opentime', 'timestamp', 'tradedate', 'entrydate', 'opendate'] },
        { key: 'time', label: 'Time (if separate column)', aliases: ['time', 'entrytimeonly', 'clock'] },
        { key: 'instrument', label: 'Instrument', aliases: ['instrument', 'symbol', 'contract', 'ticker', 'market'] },
        { key: 'side', label: 'Side (long/short, buy/sell)', aliases: ['side', 'direction', 'marketpos', 'position', 'longshort', 'buysell', 'action', 'type'] },
        { key: 'contracts', label: 'Contracts', aliases: ['contracts', 'qty', 'quantity', 'size', 'lots'] },
        { key: 'entry', label: 'Entry price', required: true, aliases: ['entry', 'entryprice', 'open', 'openprice', 'pricein'] },
        { key: 'stop', label: 'Stop price', aliases: ['stop', 'stoploss', 'sl', 'stopprice', 'initialstop'] },
        { key: 'exit', label: 'Exit price', required: true, aliases: ['exit', 'exitprice', 'close', 'closeprice', 'priceout'] },
        { key: 'setup', label: 'Setup / tag', aliases: ['setup', 'tag', 'strategy', 'playbook'] },
        { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comment', 'comments'] },
        { key: 'mfe', label: 'MFE (points)', aliases: ['mfe', 'mfepts', 'mfepoints'] },
        { key: 'movedToBE', label: 'Moved to BE (yes/no)', aliases: ['movedtobe', 'be', 'breakeven', 'stoptobe'] },
        { key: 'fees', label: 'Fees $', aliases: ['fees', 'fee', 'commission', 'commissions'] },
      ],
    },
  };

  /** Guess which header goes with which field. Saved mapping wins when its header exists. */
  function guessMapping(format, headers, saved) {
    const f = FORMATS[format];
    const mapping = {};
    const used = new Set();
    const normHeaders = headers.map(norm);
    if (saved) {
      for (const field of f.fields) {
        const h = saved[field.key];
        if (h && headers.includes(h)) {
          mapping[field.key] = h;
          used.add(h);
        }
      }
    }
    for (const field of f.fields) {
      if (mapping[field.key]) continue;
      for (const a of field.aliases) {
        const i = normHeaders.indexOf(a);
        if (i >= 0 && !used.has(headers[i])) {
          mapping[field.key] = headers[i];
          used.add(headers[i]);
          break;
        }
      }
    }
    return mapping;
  }

  function truthy(v) {
    return /^(1|y|yes|true|x|✓)$/i.test(String(v || '').trim());
  }

  /**
   * Convert one record into a trade.
   * defaults: { instrument, contracts, stopPts, setup }
   * instruments: settings.instruments (for symbol normalization + MFE $→pts)
   * Returns { trade } or { error }.
   */
  function recordToTrade(format, rec, mapping, defaults, instruments) {
    defaults = defaults || {};
    const known = Object.keys(instruments || {});
    const get = (k) => (mapping[k] ? rec[mapping[k]] : undefined);
    const t = { setup: defaults.setup || '', notes: '', mfe: null, movedToBE: false };

    if (format === 'tradovate') {
      const qty = Math.abs(parseNumber(get('qty')) || 0);
      const buy = parseNumber(get('buyPrice'));
      const sell = parseNumber(get('sellPrice'));
      const bt = parseDateTime(get('boughtTimestamp'));
      const st = parseDateTime(get('soldTimestamp'));
      if (buy == null || sell == null) return { error: 'missing buy/sell price' };
      if (!bt && !st) return { error: 'missing timestamps' };
      const long = !st || (bt && bt <= st);
      t.side = long ? 'long' : 'short';
      t.entry = long ? buy : sell;
      t.exit = long ? sell : buy;
      t.datetime = long ? bt || st : st || bt;
      t.contracts = qty || defaults.contracts || 1;
      t.instrument = normalizeInstrument(get('symbol'), known) || defaults.instrument;
      const fees = parseNumber(get('fees'));
      if (fees != null) t.fees = Math.abs(fees);
    } else if (format === 'ninjatrader') {
      t.instrument = normalizeInstrument(get('instrument'), known) || defaults.instrument;
      t.side = parseSide(get('side'));
      t.contracts = Math.abs(parseNumber(get('qty')) || 0) || defaults.contracts || 1;
      t.entry = parseNumber(get('entry'));
      t.exit = parseNumber(get('exit'));
      t.datetime = parseDateTime(get('datetime'));
      const fees = parseNumber(get('fees'));
      if (fees != null) t.fees = Math.abs(fees);
      const mfeUsd = parseNumber(get('mfe'));
      const inst = instruments && instruments[t.instrument];
      if (mfeUsd != null && inst && inst.pointValue && t.contracts) {
        t.mfe = Math.round((Math.abs(mfeUsd) / (inst.pointValue * t.contracts)) * 4) / 4;
      }
      const setup = get('setup');
      if (setup && !/^(entry|exit|buy|sell|close)/i.test(setup)) t.setup = setup;
    } else {
      t.datetime = parseDateTime(get('datetime'), get('time'));
      t.instrument = mapping.instrument ? normalizeInstrument(get('instrument'), known) : defaults.instrument;
      t.side = mapping.side ? parseSide(get('side')) : null;
      t.contracts = Math.abs(parseNumber(get('contracts')) || 0) || defaults.contracts || 1;
      t.entry = parseNumber(get('entry'));
      t.exit = parseNumber(get('exit'));
      t.stop = parseNumber(get('stop'));
      if (get('setup')) t.setup = get('setup');
      if (get('notes')) t.notes = get('notes');
      const mfe = parseNumber(get('mfe'));
      if (mfe != null) t.mfe = Math.abs(mfe);
      if (mapping.movedToBE) t.movedToBE = truthy(get('movedToBE'));
      const fees = parseNumber(get('fees'));
      if (fees != null) t.fees = Math.abs(fees);
      // No side column: infer from stop placement if we can
      if (!t.side && t.stop != null && t.entry != null && t.stop !== t.entry) {
        t.side = t.stop < t.entry ? 'long' : 'short';
      }
    }

    if (!t.instrument) t.instrument = defaults.instrument;
    if (!t.datetime) return { error: 'unreadable date/time' };
    if (t.entry == null || t.exit == null) return { error: 'missing entry/exit price' };
    if (!t.side) return { error: 'unknown side (long/short)' };
    if (t.stop == null && defaults.stopPts > 0) {
      t.stop = t.side === 'long' ? t.entry - defaults.stopPts : t.entry + defaults.stopPts;
    }
    if (t.stop == null) t.stop = null;
    return { trade: t };
  }

  /** Key used to skip duplicates on re-import. */
  function tradeKey(t) {
    return [t.datetime, t.instrument, t.side, Number(t.contracts), Number(t.entry), Number(t.exit)].join('|');
  }

  return {
    FORMATS,
    parseCSV,
    toRecords,
    parseNumber,
    parseDateTime,
    parseSide,
    normalizeInstrument,
    guessMapping,
    recordToTrade,
    tradeKey,
  };
});
