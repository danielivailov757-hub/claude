/*
 * stats.js — all trading math as pure functions.
 *
 * Works in the browser (window.TradeStats), in a Web Worker (self.TradeStats)
 * and in Node (module.exports) so it can be unit-tested with `node --test`.
 * Nothing in here touches the DOM or localStorage.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TradeStats = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPS = 1e-9;

  const DEFAULT_INSTRUMENTS = {
    MNQ: { pointValue: 2, commission: 0.62 },
    NQ: { pointValue: 20, commission: 2.25 },
    MES: { pointValue: 5, commission: 0.62 },
    ES: { pointValue: 50, commission: 2.25 },
  };

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function toNum(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const n = parseFloat(String(v).replace(/[$,\s]/g, ''));
    return Number.isFinite(n) ? n : null;
  }

  function round(x, decimals) {
    const f = Math.pow(10, decimals == null ? 2 : decimals);
    return Math.round(x * f) / f;
  }

  function sum(arr) {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s;
  }

  function mean(arr) {
    return arr.length ? sum(arr) / arr.length : null;
  }

  /** Linear-interpolated percentile of an ascending-sorted array. p in [0,1]. */
  function percentile(sorted, p) {
    if (!sorted || !sorted.length) return null;
    const idx = (sorted.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  }

  function median(sorted) {
    return percentile(sorted, 0.5);
  }

  function sortNum(arr) {
    return arr.slice().sort((a, b) => a - b);
  }

  /** Seeded PRNG (mulberry32) — deterministic, fast, good enough for Monte Carlo. */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  /** Parse 'YYYY-MM-DDTHH:mm' (local time, no zone) into parts. */
  function parseLocalDateTime(s) {
    if (!s) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(String(s));
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    const hh = m[4] != null ? +m[4] : 0;
    const mi = m[5] != null ? +m[5] : 0;
    const dt = new Date(y, mo - 1, d, hh, mi);
    return {
      ts: dt.getTime(),
      date: m[1] + '-' + m[2] + '-' + m[3],
      dow: dt.getDay(),
      hour: hh,
      minute: mi,
    };
  }

  function formatLocalDateTime(dt) {
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()) +
      'T' + pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
  }

  /* ------------------------------------------------------------------ */
  /* Per-trade math                                                      */
  /* ------------------------------------------------------------------ */

  /**
   * WIN / BE / LOSS. A trade is breakeven when |result| <= threshold points.
   * computeTrade passes the NET result in points (net $ ÷ ($/pt × contracts)), so fees count.
   */
  function classify(resultPts, beThreshold) {
    const th = beThreshold == null ? 2 : beThreshold;
    if (Math.abs(resultPts) <= th + EPS) return 'BE';
    return resultPts > 0 ? 'WIN' : 'LOSS';
  }

  /** Points gained in the trade's direction. */
  function resultPoints(side, entry, exit) {
    const dir = side === 'short' ? -1 : 1;
    return round((exit - entry) * dir, 6);
  }

  /** Initial risk in points (entry to stop, on the losing side). null if no valid stop. */
  function riskPoints(side, entry, stop) {
    if (stop == null || entry == null) return null;
    const dir = side === 'short' ? -1 : 1;
    const rp = round((entry - stop) * dir, 6);
    return rp > 0 ? rp : null;
  }

  /** R multiple = result points / risk points. */
  function rMultiple(resultPts, riskPts) {
    if (!riskPts || riskPts <= 0) return null;
    return resultPts / riskPts;
  }

  /** Round-trip commission: per contract per side x contracts x 2 sides. */
  function roundTripFees(commissionPerSide, contracts) {
    return (Number(commissionPerSide) || 0) * (Number(contracts) || 0) * 2;
  }

  /**
   * Enrich a stored trade with every derived number.
   * settings: { instruments, beThreshold }
   */
  function computeTrade(t, settings) {
    const instruments = (settings && settings.instruments) || DEFAULT_INSTRUMENTS;
    const beThreshold = settings && settings.beThreshold != null ? Number(settings.beThreshold) : 2;
    const inst = instruments[t.instrument] || { pointValue: 1, commission: 0 };
    const pv = Number(inst.pointValue) || 0;
    const qty = Math.max(0, Number(t.contracts) || 0);
    const entry = toNum(t.entry);
    const exit = toNum(t.exit);
    const stop = toNum(t.stop);
    const resultPts = entry != null && exit != null ? resultPoints(t.side, entry, exit) : 0;
    const riskPts = riskPoints(t.side, entry, stop);
    const riskUsd = riskPts != null ? riskPts * pv * qty : null;
    const grossUsd = resultPts * pv * qty;
    const feeOverride = toNum(t.fees);
    const fees = feeOverride != null ? Math.abs(feeOverride) : roundTripFees(inst.commission, qty);
    const netUsd = grossUsd - fees;
    // The label follows the final net P&L: the band is ±X points of net result per contract.
    const netPts = pv > 0 && qty > 0 ? netUsd / (pv * qty) : resultPts;
    const dt = parseLocalDateTime(t.datetime);
    const mfe = toNum(t.mfe);
    return Object.assign({}, t, {
      contracts: qty,
      entry: entry,
      exit: exit,
      stop: stop,
      mfe: mfe,
      movedToBE: !!t.movedToBE,
      pointValue: pv,
      resultPts: resultPts,
      riskPts: riskPts,
      riskUsd: riskUsd,
      resultUsd: grossUsd,
      grossUsd: grossUsd,
      fees: fees,
      netUsd: netUsd,
      netPts: netPts,
      r: rMultiple(resultPts, riskPts),
      outcome: classify(netPts, beThreshold),
      ts: dt ? dt.ts : 0,
      date: dt ? dt.date : '',
      dow: dt ? dt.dow : null,
      hour: dt ? dt.hour : null,
    });
  }

  /** Compute and sort ascending by time (stable). */
  function computeTrades(trades, settings) {
    return trades
      .map((t, i) => {
        const c = computeTrade(t, settings);
        c._i = i;
        return c;
      })
      .sort((a, b) => a.ts - b.ts || a._i - b._i);
  }

  /* ------------------------------------------------------------------ */
  /* Filters                                                             */
  /* ------------------------------------------------------------------ */

  function isAll(v) {
    return v == null || v === '' || v === 'all';
  }

  /** filters: { from:'YYYY-MM-DD', to:'YYYY-MM-DD', instrument, setup, side } */
  function filterTrades(trades, f) {
    f = f || {};
    return trades.filter(
      (t) =>
        (!f.from || t.date >= f.from) &&
        (!f.to || t.date <= f.to) &&
        (isAll(f.instrument) || t.instrument === f.instrument) &&
        (isAll(f.setup) || (t.setup || '') === f.setup) &&
        (isAll(f.side) || t.side === f.side)
    );
  }

  /* ------------------------------------------------------------------ */
  /* Equity, drawdown, streaks                                           */
  /* ------------------------------------------------------------------ */

  function equityCurve(nets, start) {
    let eq = start || 0;
    const out = [];
    for (let i = 0; i < nets.length; i++) {
      eq += nets[i];
      out.push(eq);
    }
    return out;
  }

  /**
   * Max peak-to-trough drawdown of closed-trade equity.
   * The starting balance counts as the first peak.
   * maxDD is in $, maxDDPct is a fraction of the peak balance (start + gains).
   */
  function maxDrawdown(nets, startBalance) {
    const start = startBalance || 0;
    let eq = start;
    let peak = start;
    let peakIdx = -1;
    let maxDD = 0;
    let maxDDPct = 0;
    let ddPeakIdx = -1;
    let ddTroughIdx = -1;
    for (let i = 0; i < nets.length; i++) {
      eq += nets[i];
      if (eq > peak) {
        peak = eq;
        peakIdx = i;
      }
      const dd = peak - eq;
      if (dd > maxDD + EPS) {
        maxDD = dd;
        ddPeakIdx = peakIdx;
        ddTroughIdx = i;
      }
      if (peak > 0) {
        const pct = dd / peak;
        if (pct > maxDDPct) maxDDPct = pct;
      }
    }
    return { maxDD: maxDD, maxDDPct: maxDDPct, peakIndex: ddPeakIdx, troughIndex: ddTroughIdx };
  }

  /** Longest run of consecutive items matching pred. */
  function longestRun(seq, pred) {
    let best = 0;
    let cur = 0;
    for (let i = 0; i < seq.length; i++) {
      if (pred(seq[i])) {
        cur++;
        if (cur > best) best = cur;
      } else cur = 0;
    }
    return best;
  }

  /**
   * Streaks over a list of 'WIN' | 'BE' | 'LOSS'.
   *  win/loss/be: BE breaks a win or loss streak (counted separately).
   *  nonWin: losses + BE in a row (BE counts as a non-win).
   *  nonLoss: wins + BE in a row (BE counts as a non-loss).
   */
  function streakStats(outcomes) {
    let current = null;
    if (outcomes.length) {
      const last = outcomes[outcomes.length - 1];
      let c = 0;
      for (let i = outcomes.length - 1; i >= 0 && outcomes[i] === last; i--) c++;
      current = { type: last, count: c };
    }
    return {
      win: longestRun(outcomes, (o) => o === 'WIN'),
      loss: longestRun(outcomes, (o) => o === 'LOSS'),
      be: longestRun(outcomes, (o) => o === 'BE'),
      nonWin: longestRun(outcomes, (o) => o !== 'WIN'),
      nonLoss: longestRun(outcomes, (o) => o !== 'LOSS'),
      current: current,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Summary statistics                                                  */
  /* ------------------------------------------------------------------ */

  /** Win rate needed to break even (among wins + losses only). */
  function breakevenWinRate(avgWin, avgLoss) {
    if (avgWin == null || avgLoss == null) return null;
    const L = Math.abs(avgLoss);
    if (avgWin + L <= 0) return null;
    return L / (avgWin + L);
  }

  /**
   * Win rate (of ALL trades) needed to break even, given a fixed BE rate and
   * the average $ of a BE trade (usually slightly negative after fees).
   *   p*W + b*B + (1-p-b)*L = 0   =>   p = (-(1-b)*L - b*B) / (W - L)    (L < 0)
   */
  function breakevenWinRateWithBE(avgWin, avgLoss, bePct, avgBE) {
    if (avgWin == null || avgLoss == null) return null;
    const L = -Math.abs(avgLoss);
    const b = bePct || 0;
    const B = avgBE || 0;
    if (avgWin - L <= 0) return null;
    return (-(1 - b) * L - b * B) / (avgWin - L);
  }

  function summarize(trades, opts) {
    opts = opts || {};
    const n = trades.length;
    let net = 0, gross = 0, fees = 0, grossProfit = 0, grossLoss = 0;
    let largestWin = null, largestLoss = null;
    const W = [], L = [], B = [], rs = [];
    for (let i = 0; i < n; i++) {
      const t = trades[i];
      net += t.netUsd;
      gross += t.grossUsd;
      fees += t.fees;
      if (t.netUsd > 0) grossProfit += t.netUsd;
      else if (t.netUsd < 0) grossLoss -= t.netUsd;
      if (t.outcome === 'WIN') W.push(t);
      else if (t.outcome === 'LOSS') L.push(t);
      else B.push(t);
      if (t.r != null) rs.push(t.r);
      if (t.netUsd > 0 && (largestWin === null || t.netUsd > largestWin)) largestWin = t.netUsd;
      if (t.netUsd < 0 && (largestLoss === null || t.netUsd < largestLoss)) largestLoss = t.netUsd;
    }
    const avgOf = (arr, f) => (arr.length ? sum(arr.map(f)) / arr.length : null);
    const avgR = (arr) => {
      const xs = arr.filter((t) => t.r != null).map((t) => t.r);
      return xs.length ? mean(xs) : null;
    };

    const s = {
      n: n,
      netPnl: net,
      grossPnl: gross,
      totalFees: fees,
      wins: W.length,
      bes: B.length,
      losses: L.length,
      winPct: n ? W.length / n : null,
      bePct: n ? B.length / n : null,
      lossPct: n ? L.length / n : null,
      avgWinUsd: avgOf(W, (t) => t.netUsd),
      avgLossUsd: avgOf(L, (t) => t.netUsd),
      avgBEUsd: avgOf(B, (t) => t.netUsd),
      avgWinPts: avgOf(W, (t) => t.resultPts),
      avgLossPts: avgOf(L, (t) => t.resultPts),
      avgBEPts: avgOf(B, (t) => t.resultPts),
      avgWinR: avgR(W),
      avgLossR: avgR(L),
      avgBER: avgR(B),
      largestWin: largestWin,
      largestLoss: largestLoss,
      expectancyUsd: n ? net / n : null,
      expectancyPts: avgOf(trades, (t) => t.resultPts),
      expectancyR: rs.length ? mean(rs) : null,
      rCount: rs.length,
      grossProfit: grossProfit,
      grossLoss: grossLoss,
      profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : null,
    };
    s.payoffRatio =
      s.avgWinUsd != null && s.avgLossUsd != null && s.avgLossUsd !== 0
        ? s.avgWinUsd / Math.abs(s.avgLossUsd)
        : null;
    s.winRateWL = W.length + L.length ? W.length / (W.length + L.length) : null;
    s.breakevenWinRate = breakevenWinRate(s.avgWinUsd, s.avgLossUsd);
    s.breakevenWinRateAll = breakevenWinRateWithBE(s.avgWinUsd, s.avgLossUsd, s.bePct, s.avgBEUsd);
    const dd = maxDrawdown(trades.map((t) => t.netUsd), opts.startBalance || 0);
    s.maxDD = dd.maxDD;
    s.maxDDPct = opts.startBalance ? dd.maxDDPct : null;
    s.ddPeakIndex = dd.peakIndex;
    s.ddTroughIndex = dd.troughIndex;
    s.streaks = streakStats(trades.map((t) => t.outcome));
    return s;
  }

  /* ------------------------------------------------------------------ */
  /* Breakdowns for charts                                               */
  /* ------------------------------------------------------------------ */

  function groupStats(trades, keyFn) {
    const m = new Map();
    for (const t of trades) {
      const k = keyFn(t);
      if (k == null) continue;
      let g = m.get(k);
      if (!g) {
        g = { key: k, count: 0, net: 0, wins: 0, losses: 0, bes: 0 };
        m.set(k, g);
      }
      g.count++;
      g.net += t.netUsd;
      if (t.outcome === 'WIN') g.wins++;
      else if (t.outcome === 'LOSS') g.losses++;
      else g.bes++;
    }
    for (const g of m.values()) g.winPct = g.count ? g.wins / g.count : 0;
    return m;
  }

  const DOW_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function pnlByDayOfWeek(trades) {
    const m = groupStats(trades, (t) => t.dow);
    return [1, 2, 3, 4, 5, 6, 0]
      .filter((d) => m.has(d))
      .map((d) => Object.assign({ label: DOW_NAMES[d] }, m.get(d)));
  }

  function pnlByHour(trades) {
    const m = groupStats(trades, (t) => t.hour);
    return Array.from(m.values())
      .sort((a, b) => a.key - b.key)
      .map((g) => Object.assign({ label: pad2(g.key) + ':00' }, g));
  }

  function pnlBySetup(trades) {
    const m = groupStats(trades, (t) => t.setup || '(none)');
    return Array.from(m.values())
      .sort((a, b) => b.net - a.net)
      .map((g) => Object.assign({ label: g.key }, g));
  }

  /**
   * Histogram of R multiples. Bins are centred on multiples of the bin width
   * (0.5R or 1R), so a -1R loss and a 0R breakeven never share a bin. Tails are clamped.
   */
  function rHistogram(rs, opts) {
    opts = opts || {};
    if (!rs.length) return [];
    let min = Infinity, max = -Infinity;
    for (const r of rs) {
      if (r < min) min = r;
      if (r > max) max = r;
    }
    const minClamp = opts.minClamp != null ? opts.minClamp : -5;
    const maxClamp = opts.maxClamp != null ? opts.maxClamp : 15;
    const width = opts.binWidth || (Math.min(max, maxClamp) - Math.max(min, minClamp) <= 12 ? 0.5 : 1);
    const lo = Math.round(Math.max(min, minClamp) / width);
    const hi = Math.max(lo, Math.round(Math.min(max, maxClamp) / width));
    const bins = [];
    for (let k = lo; k <= hi; k++) {
      const center = round(k * width, 6);
      bins.push({ center: center, from: center - width / 2, to: center + width / 2, count: 0, label: center.toFixed(width < 1 ? 1 : 0) });
    }
    let lowTail = false, highTail = false;
    for (const r of rs) {
      let idx = Math.round(r / width) - lo;
      if (idx < 0) {
        idx = 0;
        lowTail = true;
      }
      if (idx > hi - lo) {
        idx = hi - lo;
        highTail = true;
      }
      bins[idx].count++;
    }
    if (lowTail) bins[0].label = '≤' + bins[0].label;
    if (highTail) bins[bins.length - 1].label = '≥' + bins[bins.length - 1].label;
    return bins;
  }

  /* ------------------------------------------------------------------ */
  /* Breakeven / MFE analysis                                            */
  /* ------------------------------------------------------------------ */

  /**
   * target: profit target in points (default 50).
   * "Reached target" uses MFE when recorded, or the result itself if it closed >= target.
   * $ left on the table = what taking profit at the target would have added
   * (fees are identical either way, so this is a gross difference).
   */
  function beAnalysis(trades, opts) {
    opts = opts || {};
    const T = opts.target != null ? opts.target : 50;
    const reached = (t) => (t.mfe != null && t.mfe >= T - EPS) || t.resultPts >= T - EPS;
    const diffUsd = (t) => (T - t.resultPts) * t.pointValue * t.contracts;

    const moved = trades.filter((t) => t.movedToBE);
    const movedOutcomes = { WIN: 0, BE: 0, LOSS: 0 };
    moved.forEach((t) => movedOutcomes[t.outcome]++);

    const withMfe = trades.filter((t) => t.mfe != null).length;
    const reachedThenBE = trades.filter((t) => t.outcome === 'BE' && reached(t));
    const reachedThenLoss = trades.filter((t) => t.outcome === 'LOSS' && reached(t));
    const reachedAll = trades.filter(reached);
    const ranPast = reachedAll.filter((t) => t.resultPts > T + EPS);

    return {
      target: T,
      total: trades.length,
      withMfe: withMfe,
      movedToBE: moved.length,
      movedToBEOutcomes: movedOutcomes,
      movedToBEPct: trades.length ? moved.length / trades.length : null,
      beTrades: trades.filter((t) => t.outcome === 'BE').length,
      reachedThenBE: reachedThenBE.length,
      leftOnTableBE: sum(reachedThenBE.map(diffUsd)),
      reachedThenLoss: reachedThenLoss.length,
      leftOnTableLoss: sum(reachedThenLoss.map(diffUsd)),
      reachedTarget: reachedAll.length,
      ranPastTarget: ranPast.length,
      gainedByHolding: sum(ranPast.map((t) => -diffUsd(t))),
      // Net effect of a hard take-profit at T on every trade that reached it.
      // Positive => a fixed TP at T would have made more money than what you did.
      fixedTpDelta: sum(reachedAll.map(diffUsd)),
    };
  }

  /* ------------------------------------------------------------------ */
  /* Sample data                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * Realistic-looking test trades: risk 15–20 pts, wins >= 50 pts, a chunk of
   * breakeven trades (some of which ran +50 first), losses at the stop.
   */
  function generateSampleTrades(n, opts) {
    opts = opts || {};
    const rng = mulberry32(opts.seed != null ? opts.seed : (Date.now() ^ 0x5bd1e995) >>> 0);
    const instrument = opts.instrument || 'MNQ';
    const contracts = opts.contracts || 5;
    const setups = opts.setups && opts.setups.length ? opts.setups : ['ORB', 'Pullback', 'Breakout', 'Reversal'];
    const pWin = opts.pWin != null ? opts.pWin : 0.27;
    const pBE = opts.pBE != null ? opts.pBE : 0.17;
    const tick = 0.25;
    const q = (x) => Math.round(x / tick) * tick;
    const end = opts.endDate ? new Date(opts.endDate) : new Date();
    const day = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1);
    const trades = [];
    let price = 21000;
    let idn = 0;
    const tag = Math.floor(rng() * 1e9).toString(36);

    while (trades.length < n) {
      const dow = day.getDay();
      if (dow !== 0 && dow !== 6) {
        const k = 1 + Math.floor(rng() * 4);
        const mins = [];
        for (let i = 0; i < k; i++) {
          // ~70% in the morning session, rest in the afternoon (exchange time)
          mins.push(rng() < 0.7 ? 9 * 60 + 30 + Math.floor(rng() * 120) : 13 * 60 + Math.floor(rng() * 165));
        }
        mins.sort((a, b) => b - a); // we fill backwards in time
        for (const mm of mins) {
          if (trades.length >= n) break;
          const side = rng() < 0.55 ? 'long' : 'short';
          const dir = side === 'long' ? 1 : -1;
          price = q(price + (rng() - 0.5) * 120);
          const entry = price;
          const risk = q(15 + rng() * 5);
          const u = rng();
          let result, mfe, movedToBE = false;
          if (u < pWin) {
            result = q(50 + Math.pow(rng(), 2) * 70);
            mfe = q(result + rng() * 15);
            movedToBE = rng() < 0.65;
          } else if (u < pWin + pBE) {
            result = q(-1 + rng() * 2.5);
            movedToBE = true;
            mfe = rng() < 0.4 ? q(50 + rng() * 30) : q(10 + rng() * 39);
          } else {
            result = -risk - (rng() < 0.15 ? tick : 0);
            mfe = q(rng() * 14);
          }
          const dt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(mm / 60), mm % 60);
          trades.push({
            id: 's-' + tag + '-' + idn++,
            datetime: formatLocalDateTime(dt),
            instrument: instrument,
            side: side,
            contracts: contracts,
            entry: entry,
            stop: q(entry - dir * risk),
            exit: q(entry + dir * result),
            setup: setups[Math.floor(rng() * setups.length)],
            notes: '',
            mfe: mfe,
            movedToBE: movedToBE,
            sample: true,
          });
        }
      }
      day.setDate(day.getDate() - 1);
    }
    trades.sort((a, b) => (a.datetime < b.datetime ? -1 : a.datetime > b.datetime ? 1 : 0));
    return trades;
  }

  /* ------------------------------------------------------------------ */
  /* Prop firm simulation                                                */
  /* ------------------------------------------------------------------ */

  const PROP_PRESETS = {
    '25K': { startBalance: 25000, maxDrawdown: 1500, profitTarget: 1500, dailyLossLimit: 750 },
    '50K': { startBalance: 50000, maxDrawdown: 2000, profitTarget: 3000, dailyLossLimit: 1000 },
    '100K': { startBalance: 100000, maxDrawdown: 3000, profitTarget: 6000, dailyLossLimit: 2000 },
    '150K': { startBalance: 150000, maxDrawdown: 4500, profitTarget: 9000, dailyLossLimit: 3000 },
  };

  function normalizePropParams(p) {
    p = Object.assign(
      {
        startBalance: 50000,
        maxDrawdown: 2000,
        ddType: 'eod', // 'eod' | 'intraday' | 'static'
        trailStopsAtStart: true,
        profitTarget: 3000,
        dailyLossLimit: 0, // 0 = none
        dllAction: 'pause', // 'pause' (stop for the day) | 'fail'
        consistencyPct: 0, // 0 = off; else best day must be <= X% of total profit
        tradesPerDay: 3,
        maxTrades: 1000,
      },
      p || {}
    );
    p.startBalance = Number(p.startBalance) || 0;
    p.maxDrawdown = Math.max(0, Number(p.maxDrawdown) || 0);
    p.profitTarget = Math.max(0, Number(p.profitTarget) || 0);
    p.dailyLossLimit = Math.max(0, Number(p.dailyLossLimit) || 0);
    p.consistencyPct = Math.max(0, Number(p.consistencyPct) || 0);
    p.tradesPerDay = Math.max(1, Math.round(Number(p.tradesPerDay) || 1));
    p.maxTrades = Math.max(1, Math.round(Number(p.maxTrades) || 1000));
    return p;
  }

  /** Where the max-loss level sits for a given high-water mark. */
  function trailFloor(p, peak) {
    if (p.ddType === 'static') return p.startBalance - p.maxDrawdown;
    let f = peak - p.maxDrawdown;
    if (p.trailStopsAtStart) f = Math.min(f, p.startBalance);
    return f;
  }

  function newAccount(p) {
    return {
      bal: p.startBalance,
      peak: p.startBalance,
      floor: p.startBalance - p.maxDrawdown,
      dayPnl: 0,
      bestDay: 0,
      trades: 0,
      days: 0,
      lossRun: 0,
      maxLossRun: 0,
      nonWinRun: 0,
      maxNonWinRun: 0,
    };
  }

  function consistencyOk(p, bestDay, profit) {
    if (!p.consistencyPct) return true;
    return bestDay <= (p.consistencyPct / 100) * profit + EPS;
  }

  /**
   * Apply one trade sample { net, mfeUsd, outcome } to an account.
   * Returns 'blow' | 'pass' | 'stopday' | null.
   */
  function applyTrade(acc, p, t, phase) {
    acc.trades++;
    // Intraday trailing follows unrealized highs: use MFE when we have it.
    if (p.ddType === 'intraday' && t.mfeUsd != null && t.mfeUsd > 0) {
      const intra = acc.bal + t.mfeUsd;
      if (intra > acc.peak) {
        acc.peak = intra;
        acc.floor = trailFloor(p, acc.peak);
      }
    }
    acc.bal += t.net;
    acc.dayPnl += t.net;

    if (t.outcome === 'LOSS') {
      if (++acc.lossRun > acc.maxLossRun) acc.maxLossRun = acc.lossRun;
    } else acc.lossRun = 0;
    if (t.outcome !== 'WIN') {
      if (++acc.nonWinRun > acc.maxNonWinRun) acc.maxNonWinRun = acc.nonWinRun;
    } else acc.nonWinRun = 0;

    if (p.ddType === 'intraday' && acc.bal > acc.peak) {
      acc.peak = acc.bal;
      acc.floor = trailFloor(p, acc.peak);
    }
    if (acc.bal <= acc.floor + EPS) return 'blow';
    if (p.dailyLossLimit > 0 && acc.dayPnl <= -p.dailyLossLimit + EPS) {
      return p.dllAction === 'fail' ? 'blow' : 'stopday';
    }
    if (phase !== 'funded') {
      const profit = acc.bal - p.startBalance;
      if (profit >= p.profitTarget - EPS && consistencyOk(p, Math.max(acc.bestDay, acc.dayPnl), profit)) {
        return 'pass';
      }
    }
    return null;
  }

  function endDay(acc, p) {
    acc.days++;
    if (acc.dayPnl > acc.bestDay) acc.bestDay = acc.dayPnl;
    if (p.ddType === 'eod' && acc.bal > acc.peak) {
      acc.peak = acc.bal;
      acc.floor = trailFloor(p, acc.peak);
    }
    acc.dayPnl = 0;
  }

  /**
   * Run one evaluation. nextTrade() returns a sample.
   * Trades are grouped into days of p.tradesPerDay (fewer if the daily loss limit stops the day).
   */
  function simulateEval(nextTrade, p, record) {
    const acc = newAccount(p);
    const path = record ? [acc.bal] : null;
    const floors = record ? [acc.floor] : null;
    let result = 'timeout';
    outer: while (acc.trades < p.maxTrades) {
      for (let k = 0; k < p.tradesPerDay && acc.trades < p.maxTrades; k++) {
        const r = applyTrade(acc, p, nextTrade(), 'eval');
        if (record) {
          path.push(acc.bal);
          floors.push(acc.floor);
        }
        if (r === 'blow' || r === 'pass') {
          result = r;
          acc.days++;
          break outer;
        }
        if (r === 'stopday') break;
      }
      endDay(acc, p);
    }
    return {
      result: result,
      trades: acc.trades,
      days: acc.days,
      maxLossRun: acc.maxLossRun,
      maxNonWinRun: acc.maxNonWinRun,
      finalBalance: acc.bal,
      path: path,
      floors: floors,
    };
  }

  /**
   * Turn computed trades into per-trade samples at a given contract count.
   * instrument: optional symbol to re-price every trade's points as that instrument.
   */
  function buildSamples(trades, contracts, settings, instrument) {
    const instruments = (settings && settings.instruments) || DEFAULT_INSTRUMENTS;
    const override = instrument && instrument !== 'asTraded' ? instruments[instrument] : null;
    return trades.map((t) => {
      let pv, feePerContract;
      if (override) {
        pv = Number(override.pointValue) || 0;
        feePerContract = 2 * (Number(override.commission) || 0);
      } else {
        pv = t.pointValue;
        const inst = instruments[t.instrument];
        feePerContract =
          t.contracts > 0 ? t.fees / t.contracts : 2 * (inst ? Number(inst.commission) || 0 : 0);
      }
      return {
        net: (t.resultPts * pv - feePerContract) * contracts,
        mfeUsd: t.mfe != null ? Math.max(0, t.mfe) * pv * contracts : null,
        outcome: t.outcome,
      };
    });
  }

  function countsToHist(values) {
    const m = new Map();
    for (const v of values) m.set(v, (m.get(v) || 0) + 1);
    return Array.from(m.entries())
      .sort((a, b) => a[0] - b[0])
      .map((e) => ({ value: e[0], count: e[1], pct: e[1] / values.length }));
  }

  /** Monte Carlo of the evaluation by resampling trades (with replacement). */
  function monteCarloEval(samples, params, opts) {
    opts = opts || {};
    if (!samples || !samples.length) return null;
    const p = normalizePropParams(params);
    const runs = opts.runs || 10000;
    const keep = opts.paths != null ? opts.paths : 50;
    const rng = mulberry32(opts.seed != null ? opts.seed : 12345);
    const n = samples.length;
    const next = () => samples[(rng() * n) | 0];

    let pass = 0, blow = 0, timeout = 0;
    const tPass = [], tBlow = [], dPass = [], dBlow = [], lossStreaks = [], nonWinStreaks = [];
    const paths = [];
    for (let i = 0; i < runs; i++) {
      const r = simulateEval(next, p, i < keep);
      if (r.result === 'pass') {
        pass++;
        tPass.push(r.trades);
        dPass.push(r.days);
      } else if (r.result === 'blow') {
        blow++;
        tBlow.push(r.trades);
        dBlow.push(r.days);
      } else timeout++;
      lossStreaks.push(r.maxLossRun);
      nonWinStreaks.push(r.maxNonWinRun);
      if (r.path) paths.push({ result: r.result, path: r.path, floors: r.floors });
    }
    const st = sortNum(tPass), sb = sortNum(tBlow), sdp = sortNum(dPass), sdb = sortNum(dBlow);
    const sl = sortNum(lossStreaks), snw = sortNum(nonWinStreaks);
    return {
      runs: runs,
      params: p,
      pPass: pass / runs,
      pBlow: blow / runs,
      pTimeout: timeout / runs,
      medianTradesToPass: median(st),
      medianTradesToBlow: median(sb),
      medianDaysToPass: median(sdp),
      medianDaysToBlow: median(sdb),
      p90TradesToPass: percentile(st, 0.9),
      lossStreak: {
        hist: countsToHist(lossStreaks),
        median: median(sl),
        p90: percentile(sl, 0.9),
        p95: percentile(sl, 0.95),
        max: sl[sl.length - 1],
      },
      nonWinStreak: { median: median(snw), p95: percentile(snw, 0.95), max: snw[snw.length - 1] },
      paths: paths,
    };
  }

  /**
   * Largest contract count whose P(blow) stays at or under targetBlow.
   * Uses the same seed for every size (common random numbers) so the curve is smooth.
   */
  function suggestContracts(trades, settings, params, opts) {
    opts = opts || {};
    const target = opts.targetBlow != null ? opts.targetBlow : 0.1;
    const maxC = opts.maxContracts || 30;
    const runs = opts.runs || 2000;
    const seed = opts.seed != null ? opts.seed : 777;
    const rows = [];
    let best = 0;
    let exceeded = false;
    let extra = 0;
    for (let c = 1; c <= maxC; c++) {
      const samples = buildSamples(trades, c, settings, opts.instrument);
      const mc = monteCarloEval(samples, params, { runs: runs, seed: seed, paths: 0 });
      if (!mc) break;
      rows.push({ contracts: c, pPass: mc.pPass, pBlow: mc.pBlow, medianTradesToPass: mc.medianTradesToPass });
      if (!exceeded && mc.pBlow <= target + EPS) best = c;
      else {
        exceeded = true;
        if (++extra >= 3) break;
      }
    }
    return { best: best, targetBlow: target, rows: rows };
  }

  /**
   * Multi-account copy trading. Every account trades the SAME shared sequence.
   * Account i starts i*staggerDays later. Each account: evaluation -> on pass, a fresh
   * funded account with the same drawdown rules; every payoutEveryDays funded days, profit above
   * max(start, floor) + buffer is withdrawn and split% of it paid out.
   * m: { accounts, staggerDays, horizonDays, payoutEveryDays, payoutBuffer, payoutSplit (0-1), costPerAccount }
   */
  function simulateMulti(samples, p, m, rng) {
    const N = Math.max(1, Math.round(m.accounts || 1));
    const tpd = p.tradesPerDay;
    const stagger = Math.max(0, Math.round(m.staggerDays || 0));
    const H = Math.max(1, Math.round(m.horizonDays || 60));
    const every = Math.max(1, Math.round(m.payoutEveryDays || 10));
    const buffer = Math.max(0, Number(m.payoutBuffer) || 0);
    const split = m.payoutSplit != null ? m.payoutSplit : 0.9;
    const totalDays = H + (N - 1) * stagger;
    const n = samples.length;
    const seq = new Array(totalDays * tpd);
    for (let i = 0; i < seq.length; i++) seq[i] = samples[(rng() * n) | 0];

    const accts = [];
    for (let a = 0; a < N; a++) {
      const startDay = a * stagger;
      let acc = newAccount(p);
      let phase = 'eval';
      let blown = false, passed = false, blowIdx = -1, payouts = 0, fundedDays = 0;
      for (let d = startDay; d < startDay + H && !blown; d++) {
        const dayPhase = phase;
        for (let k = 0; k < tpd; k++) {
          const idx = d * tpd + k;
          const r = applyTrade(acc, p, seq[idx], phase);
          if (r === 'blow') {
            blown = true;
            blowIdx = idx;
            break;
          }
          if (r === 'pass') {
            passed = true;
            break; // done for the day; funded account starts tomorrow
          }
          if (r === 'stopday') break;
        }
        if (blown) break;
        if (passed && phase === 'eval') {
          phase = 'funded';
          acc = newAccount(p);
          continue;
        }
        endDay(acc, p);
        if (dayPhase === 'funded') {
          fundedDays++;
          if (fundedDays % every === 0) {
            const avail = acc.bal - Math.max(p.startBalance, acc.floor) - buffer;
            if (avail > 0) {
              payouts += avail * split;
              acc.bal -= avail;
            }
          }
        }
      }
      accts.push({ passed: passed, blown: blown, blowIdx: blowIdx, payouts: payouts });
    }

    const blownCount = accts.filter((a) => a.blown).length;
    const allBlown = blownCount === N;
    let sameStreak = false;
    if (allBlown) {
      let lo = Infinity, hi = -Infinity;
      for (const a of accts) {
        if (a.blowIdx < lo) lo = a.blowIdx;
        if (a.blowIdx > hi) hi = a.blowIdx;
      }
      sameStreak = true;
      for (let i = lo; i <= hi; i++) {
        if (seq[i].outcome === 'WIN') {
          sameStreak = false;
          break;
        }
      }
    }
    return {
      passedCount: accts.filter((a) => a.passed).length,
      blownCount: blownCount,
      allBlown: allBlown,
      sameStreak: sameStreak,
      totalPayouts: sum(accts.map((a) => a.payouts)),
      accounts: accts,
    };
  }

  function monteCarloMulti(samples, params, m, opts) {
    opts = opts || {};
    if (!samples || !samples.length) return null;
    const p = normalizePropParams(params);
    const runs = opts.runs || 2000;
    const rng = mulberry32(opts.seed != null ? opts.seed : 4242);
    const N = Math.max(1, Math.round(m.accounts || 1));
    const cost = (Number(m.costPerAccount) || 0) * N;
    let allBlow = 0, sameStreak = 0, anyBlow = 0, anyPass = 0, passedSum = 0, profitable = 0;
    const payouts = [];
    const blownCounts = [];
    for (let i = 0; i < runs; i++) {
      const r = simulateMulti(samples, p, m, rng);
      if (r.allBlown) allBlow++;
      if (r.sameStreak) sameStreak++;
      if (r.blownCount > 0) anyBlow++;
      if (r.passedCount > 0) anyPass++;
      passedSum += r.passedCount;
      payouts.push(r.totalPayouts);
      blownCounts.push(r.blownCount);
      if (r.totalPayouts > cost) profitable++;
    }
    const sp = sortNum(payouts);
    const meanPayout = mean(payouts);
    const hist = [];
    for (let k = 0; k <= N; k++) hist.push({ value: k, count: 0, pct: 0 });
    for (const b of blownCounts) hist[b].count++;
    hist.forEach((h) => (h.pct = h.count / runs));
    return {
      runs: runs,
      accounts: N,
      pAllBlow: allBlow / runs,
      pAllBlowSameStreak: sameStreak / runs,
      pAnyBlow: anyBlow / runs,
      pAllGivenAny: anyBlow ? sameStreak / anyBlow : null,
      pAnyPass: anyPass / runs,
      avgPassed: passedSum / runs,
      meanPayouts: meanPayout,
      medianPayouts: median(sp),
      p10Payouts: percentile(sp, 0.1),
      p90Payouts: percentile(sp, 0.9),
      meanPayoutPerAccount: meanPayout / N,
      totalCost: cost,
      meanNet: meanPayout - cost,
      pProfitable: profitable / runs,
      blownHist: hist,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Longest-run probabilities & projections                             */
  /* ------------------------------------------------------------------ */

  /** P(no run of k consecutive "hits" in n independent trials, hit prob q). O(n). */
  function probNoRun(n, q, k) {
    if (k <= 0) return 0;
    if (n < k) return 1;
    if (q <= 0) return 1;
    if (q >= 1) return 0;
    const u = new Float64Array(n + 1);
    for (let i = 0; i < k; i++) u[i] = 1;
    const qk = Math.pow(q, k);
    const c = (1 - q) * qk;
    u[k] = 1 - qk;
    for (let i = k + 1; i <= n; i++) u[i] = u[i - 1] - u[i - k - 1] * c;
    return u[n];
  }

  /** Exact expected longest run of hits in n trials. */
  function expectedLongestRun(n, q) {
    if (n <= 0 || q <= 0) return 0;
    if (q >= 1) return n;
    let e = 0;
    for (let k = 1; k <= n; k++) {
      const pAtLeast = 1 - probNoRun(n, q, k);
      e += pAtLeast;
      if (pAtLeast < 1e-12) break;
    }
    return e;
  }

  /** Smallest k such that P(longest run <= k) >= prob. */
  function longestRunQuantile(n, q, prob) {
    if (n <= 0 || q <= 0) return 0;
    if (q >= 1) return n;
    for (let k = 0; k <= n; k++) {
      if (probNoRun(n, q, k + 1) >= prob - EPS) return k;
    }
    return n;
  }

  /**
   * What-if projection.
   * inp: { trades, winPct, bePct (0-100), avgWinPts, avgLossPts, contracts, pointValue, commission }
   */
  function projection(inp, opts) {
    opts = opts || {};
    const N = Math.min(20000, Math.max(1, Math.round(Number(inp.trades) || 0)));
    const w = (Number(inp.winPct) || 0) / 100;
    const b = (Number(inp.bePct) || 0) / 100;
    const l = 1 - w - b;
    if (w < 0 || b < 0 || l < -EPS) return { error: 'Win % + BE % must be 100 or less.' };
    const lossP = Math.max(0, l);
    const pv = Number(inp.pointValue) || 0;
    const C = Number(inp.contracts) || 0;
    const winPts = Math.abs(Number(inp.avgWinPts) || 0);
    const lossPts = Math.abs(Number(inp.avgLossPts) || 0);
    const winUsd = winPts * pv * C;
    const lossUsd = -lossPts * pv * C;
    const fee = roundTripFees(inp.commission, C);
    const expPerTradeGross = w * winUsd + lossP * lossUsd;
    const res = {
      trades: N,
      lossPct: lossP,
      expectancyPts: w * winPts - lossP * lossPts,
      expectancyUsd: expPerTradeGross - fee,
      expectancyR: lossPts > 0 ? (w * winPts - lossP * lossPts) / lossPts : null,
      expectedGross: N * expPerTradeGross,
      expectedFees: N * fee,
      expectedNet: N * (expPerTradeGross - fee),
      breakevenWinRate: breakevenWinRate(winUsd - fee, lossUsd - fee),
      expMaxLossStreak: expectedLongestRun(N, lossP),
      p95MaxLossStreak: longestRunQuantile(N, lossP, 0.95),
      expMaxNonWinStreak: expectedLongestRun(N, lossP + b),
      p95MaxNonWinStreak: longestRunQuantile(N, lossP + b, 0.95),
    };

    const runs = opts.runs || 5000;
    const rng = mulberry32(opts.seed != null ? opts.seed : 99);
    const cps = Math.min(N, 100);
    const cpIdx = [];
    for (let j = 1; j <= cps; j++) cpIdx.push(Math.round((j * N) / cps));
    const fan = new Float64Array(runs * cps);
    const finals = new Float64Array(runs), dds = new Float64Array(runs), streaks = new Float64Array(runs);
    const winNet = winUsd - fee, lossNet = lossUsd - fee, beNet = -fee;
    for (let r = 0; r < runs; r++) {
      let eq = 0, peak = 0, mdd = 0, run = 0, mrun = 0, cp = 0;
      for (let i = 1; i <= N; i++) {
        const u = rng();
        if (u < w) {
          eq += winNet;
          run = 0;
        } else if (u < w + b) {
          eq += beNet;
          run = 0;
        } else {
          eq += lossNet;
          if (++run > mrun) mrun = run;
        }
        if (eq > peak) peak = eq;
        if (peak - eq > mdd) mdd = peak - eq;
        if (i === cpIdx[cp]) fan[r * cps + cp++] = eq;
      }
      finals[r] = eq;
      dds[r] = mdd;
      streaks[r] = mrun;
    }
    const pct3 = (arr) => {
      const s = Array.from(arr).sort((a, b) => a - b);
      return { p5: percentile(s, 0.05), p50: percentile(s, 0.5), p95: percentile(s, 0.95) };
    };
    res.mc = { runs: runs, pnl: pct3(finals), maxDD: pct3(dds), maxLossStreak: pct3(streaks) };
    const col = new Array(runs);
    res.fan = cpIdx.map((tradeNo, j) => {
      for (let r = 0; r < runs; r++) col[r] = fan[r * cps + j];
      col.sort((a, b) => a - b);
      return {
        trade: tradeNo,
        p5: percentile(col, 0.05),
        p50: percentile(col, 0.5),
        p95: percentile(col, 0.95),
        expected: (tradeNo * (expPerTradeGross - fee)),
      };
    });
    return res;
  }

  /** One entry point for the Web Worker (and the main-thread fallback). */
  function runJob(type, p) {
    switch (type) {
      case 'eval':
        return monteCarloEval(buildSamples(p.trades, p.contracts, p.settings, p.instrument), p.params, p.opts);
      case 'size':
        return suggestContracts(p.trades, p.settings, p.params, p.opts);
      case 'multi':
        return monteCarloMulti(buildSamples(p.trades, p.contracts, p.settings, p.instrument), p.params, p.multi, p.opts);
      case 'projection':
        return projection(p.inputs, p.opts);
      default:
        throw new Error('Unknown job: ' + type);
    }
  }

  return {
    DEFAULT_INSTRUMENTS,
    PROP_PRESETS,
    DOW_NAMES,
    toNum,
    round,
    sum,
    mean,
    median,
    percentile,
    mulberry32,
    parseLocalDateTime,
    formatLocalDateTime,
    classify,
    resultPoints,
    riskPoints,
    rMultiple,
    roundTripFees,
    computeTrade,
    computeTrades,
    filterTrades,
    equityCurve,
    maxDrawdown,
    longestRun,
    streakStats,
    breakevenWinRate,
    breakevenWinRateWithBE,
    summarize,
    pnlByDayOfWeek,
    pnlByHour,
    pnlBySetup,
    rHistogram,
    beAnalysis,
    generateSampleTrades,
    normalizePropParams,
    trailFloor,
    newAccount,
    applyTrade,
    endDay,
    simulateEval,
    buildSamples,
    monteCarloEval,
    suggestContracts,
    simulateMulti,
    monteCarloMulti,
    probNoRun,
    expectedLongestRun,
    longestRunQuantile,
    projection,
    runJob,
  };
});
