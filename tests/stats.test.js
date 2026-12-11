/*
 * Run with:  node --test tests/
 * Every expected number below was worked out by hand (shown in comments).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../app/js/stats.js');
const CSV = require('../app/js/csv.js');

const close = (actual, expected, eps = 1e-6, msg) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${msg || ''} expected ${expected}, got ${actual}`);

const settings = { instruments: S.DEFAULT_INSTRUMENTS, beThreshold: 2 };

/* ------------------------------------------------------------------ */
/* R multiple, risk, result, fees, classification                       */
/* ------------------------------------------------------------------ */

test('long MNQ winner: risk, result, R and net after fees', () => {
  // entry 21000, stop 20982 -> risk 18 pts; exit 21054 -> +54 pts; R = 54/18 = 3
  // 5 MNQ @ $2/pt: risk $ = 18*2*5 = 180, gross = 54*2*5 = 540
  // fees = 0.62 * 5 contracts * 2 sides = 6.20 -> net 533.80
  const t = S.computeTrade(
    { datetime: '2024-11-15T09:45', instrument: 'MNQ', side: 'long', contracts: 5, entry: 21000, stop: 20982, exit: 21054 },
    settings
  );
  assert.equal(t.riskPts, 18);
  close(t.riskUsd, 180);
  assert.equal(t.resultPts, 54);
  close(t.grossUsd, 540);
  close(t.fees, 6.2);
  close(t.netUsd, 533.8);
  close(t.r, 3);
  assert.equal(t.outcome, 'WIN');
  assert.equal(t.dow, 5); // Friday
  assert.equal(t.hour, 9);
});

test('short NQ loser: R below -1', () => {
  // short 18000, stop 18010 -> risk 10; exit 18015 -> -15 pts; R = -1.5
  // 2 NQ @ $20: gross = -15*20*2 = -600; fees = 2.25*2*2 = 9 -> net -609
  const t = S.computeTrade(
    { datetime: '2024-11-18T10:00', instrument: 'NQ', side: 'short', contracts: 2, entry: 18000, stop: 18010, exit: 18015 },
    settings
  );
  assert.equal(t.riskPts, 10);
  assert.equal(t.resultPts, -15);
  close(t.r, -1.5);
  close(t.grossUsd, -600);
  close(t.fees, 9);
  close(t.netUsd, -609);
  assert.equal(t.outcome, 'LOSS');
});

test('breakeven classification is inclusive of the ±X threshold', () => {
  assert.equal(S.classify(1.5, 2), 'BE');
  assert.equal(S.classify(2, 2), 'BE');
  assert.equal(S.classify(-2, 2), 'BE');
  assert.equal(S.classify(2.25, 2), 'WIN');
  assert.equal(S.classify(-2.25, 2), 'LOSS');
  assert.equal(S.classify(0.5, 0), 'WIN');
  // short covering 2 points lower = +2 pts -> BE
  const t = S.computeTrade({ instrument: 'MNQ', side: 'short', contracts: 1, entry: 100, exit: 98 }, settings);
  assert.equal(t.resultPts, 2);
  assert.equal(t.outcome, 'BE');
});

test('the WIN / BE / LOSS label follows net P&L after commissions', () => {
  // +2.5 pts on 1 contract at $2/pt with $5 a side: gross +$5, fees $10, net −$5 = −2.5 net pts → LOSS.
  const pricey = { instruments: { HC: { pointValue: 2, commission: 5 } }, beThreshold: 2 };
  const t = S.computeTrade({ instrument: 'HC', side: 'long', contracts: 1, entry: 100, exit: 102.5 }, pricey);
  assert.equal(t.resultPts, 2.5);
  close(t.netUsd, -5);
  close(t.netPts, -2.5);
  assert.equal(t.outcome, 'LOSS');
  // A fee column from an import counts too: 2 MNQ short +3 pts = +$12, fees $20 → −$8 = −2 net pts → BE (inclusive).
  const imp = S.computeTrade({ instrument: 'MNQ', side: 'short', contracts: 2, entry: 100, exit: 97, fees: 20 }, settings);
  close(imp.netUsd, -8);
  assert.equal(imp.outcome, 'BE');
  // Stopped out at the entry: −$6.20 of fees on 5 MNQ = −0.62 net pts → BE.
  const flat = S.computeTrade({ instrument: 'MNQ', side: 'long', contracts: 5, entry: 100, exit: 100 }, settings);
  close(flat.netPts, -0.62);
  assert.equal(flat.outcome, 'BE');
  // −2 pts on 1 MNQ: −$4 − $1.24 fees = −2.62 net pts → LOSS (outside the ±2 band once fees count).
  const lossy = S.computeTrade({ instrument: 'MNQ', side: 'long', contracts: 1, entry: 100, exit: 98 }, settings);
  close(lossy.netPts, -2.62);
  assert.equal(lossy.outcome, 'LOSS');
  // A clear winner is still a WIN: +54 pts on 5 MNQ = +$533.80 net.
  const win = S.computeTrade({ instrument: 'MNQ', side: 'long', contracts: 5, entry: 21000, exit: 21054 }, settings);
  assert.ok(win.netUsd > 0);
  assert.equal(win.outcome, 'WIN');
  // Never a WIN with a negative net, or a LOSS with a positive one.
  for (const x of S.computeTrades(S.generateSampleTrades(300, { seed: 3 }), settings)) {
    if (x.outcome === 'WIN') assert.ok(x.netUsd > 0);
    if (x.outcome === 'LOSS') assert.ok(x.netUsd < 0);
  }
});

test('stop on the wrong side means no initial risk -> R is null', () => {
  const t = S.computeTrade({ instrument: 'MNQ', side: 'long', contracts: 1, entry: 100, stop: 105, exit: 110 }, settings);
  assert.equal(t.riskPts, null);
  assert.equal(t.r, null);
  assert.equal(S.rMultiple(10, 0), null);
  close(S.rMultiple(-20, 20), -1);
});

test('fee override from an import replaces the computed commission', () => {
  const t = S.computeTrade({ instrument: 'MNQ', side: 'long', contracts: 5, entry: 100, exit: 110, fees: 4.1 }, settings);
  close(t.fees, 4.1);
  close(t.netUsd, 10 * 2 * 5 - 4.1);
});

/* ------------------------------------------------------------------ */
/* Expectancy & summary                                                */
/* ------------------------------------------------------------------ */

// Instrument X: $10/pt, $1 commission per side -> $2 round trip on 1 contract.
// Five trades, risk 10 pts each, results: +30, -10, +1 (BE), -10, +20
// gross $: 300, -100, 10, -100, 200 (total 310); fees 2 each (total 10)
// net  $: 298, -102,  8, -102, 198 (total 300)
const X = { instruments: { X: { pointValue: 10, commission: 1 } }, beThreshold: 2 };
const mk = (i, side, entry, stop, exit) => ({
  id: 't' + i,
  datetime: `2024-01-0${i + 1}T10:00`,
  instrument: 'X',
  side,
  contracts: 1,
  entry,
  stop,
  exit,
  setup: i % 2 ? 'B' : 'A',
});
const five = S.computeTrades(
  [
    mk(0, 'long', 100, 90, 130), // +30, R 3
    mk(1, 'short', 100, 110, 110), // -10, R -1
    mk(2, 'long', 100, 90, 101), // +1 -> BE, R 0.1
    mk(3, 'long', 100, 90, 90), // -10, R -1
    mk(4, 'short', 100, 110, 80), // +20, R 2
  ],
  X
);

test('summary: totals, win/BE/loss %, expectancy in $ and R', () => {
  const s = S.summarize(five, { startBalance: 10000 });
  assert.equal(s.n, 5);
  close(s.grossPnl, 310);
  close(s.totalFees, 10);
  close(s.netPnl, 300);
  assert.equal(s.wins, 2);
  assert.equal(s.bes, 1);
  assert.equal(s.losses, 2);
  close(s.winPct, 0.4);
  close(s.bePct, 0.2);
  close(s.lossPct, 0.4);
  // expectancy = 300 / 5 = 60 $/trade
  close(s.expectancyUsd, 60);
  // R: 3, -1, 0.1, -1, 2 -> 3.1 / 5 = 0.62
  close(s.expectancyR, 0.62);
  // identity: win%*avgWin + be%*avgBE + loss%*avgLoss = expectancy
  close(s.winPct * s.avgWinUsd + s.bePct * s.avgBEUsd + s.lossPct * s.avgLossUsd, s.expectancyUsd);
});

test('summary: averages, largest, profit factor, payoff, breakeven win rate', () => {
  const s = S.summarize(five);
  close(s.avgWinUsd, 248); // (298 + 198) / 2
  close(s.avgLossUsd, -102);
  close(s.avgWinPts, 25); // (30 + 20) / 2
  close(s.avgLossPts, -10);
  close(s.avgWinR, 2.5);
  close(s.avgLossR, -1);
  close(s.largestWin, 298);
  close(s.largestLoss, -102);
  // profit factor = (298 + 8 + 198) / (102 + 102) = 504 / 204
  close(s.profitFactor, 504 / 204);
  // payoff = 248 / 102
  close(s.payoffRatio, 248 / 102);
  // breakeven win rate (W/L only) = 102 / (248 + 102) = 0.291428...
  close(s.breakevenWinRate, 102 / 350);
  close(s.winRateWL, 0.5);
  // with BE trades: p = (0.8*102 - 0.2*8) / 350 = 80/350
  close(s.breakevenWinRateAll, 80 / 350);
});

test('summary: drawdown and streaks on the five-trade example', () => {
  // equity: 298, 196, 204, 102, 300 -> peak 298 to trough 102 = 196
  const s = S.summarize(five, { startBalance: 10000 });
  close(s.maxDD, 196);
  close(s.maxDDPct, 196 / 10298);
  // outcomes W L B L W
  assert.deepEqual(
    { w: s.streaks.win, l: s.streaks.loss, b: s.streaks.be, nw: s.streaks.nonWin, nl: s.streaks.nonLoss },
    { w: 1, l: 1, b: 1, nw: 3, nl: 1 }
  );
});

test('profit factor is Infinity with no losers and null with no trades', () => {
  const wins = S.computeTrades([mk(0, 'long', 100, 90, 130)], X);
  assert.equal(S.summarize(wins).profitFactor, Infinity);
  assert.equal(S.summarize([]).profitFactor, null);
  assert.equal(S.summarize([]).expectancyUsd, null);
});

/* ------------------------------------------------------------------ */
/* Drawdown                                                            */
/* ------------------------------------------------------------------ */

test('max drawdown $ and % with a later, deeper trough', () => {
  // start 1000: 1100 (peak), 1050, 970 (dd 130), 1170 (new peak), 870 (dd 300)
  const dd = S.maxDrawdown([100, -50, -80, 200, -300], 1000);
  close(dd.maxDD, 300);
  close(dd.maxDDPct, 300 / 1170);
  assert.equal(dd.peakIndex, 3);
  assert.equal(dd.troughIndex, 4);
});

test('drawdown counts the starting balance as the first peak', () => {
  const dd = S.maxDrawdown([-100, 50], 1000);
  close(dd.maxDD, 100);
  close(dd.maxDDPct, 0.1);
  assert.equal(S.maxDrawdown([10, 20, 30], 0).maxDD, 0);
  // $ drawdown does not depend on the starting balance
  close(S.maxDrawdown([100, -50, -80, 200, -300], 0).maxDD, 300);
});

/* ------------------------------------------------------------------ */
/* Streaks                                                             */
/* ------------------------------------------------------------------ */

test('streaks: BE counted separately and as a non-win', () => {
  const o = 'W W B L L B L W W W L'.split(' ').map((x) => ({ W: 'WIN', L: 'LOSS', B: 'BE' })[x]);
  const s = S.streakStats(o);
  assert.equal(s.win, 3); // W W W at the end
  assert.equal(s.loss, 2); // L L (BE breaks it)
  assert.equal(s.be, 1);
  assert.equal(s.nonWin, 5); // B L L B L
  assert.equal(s.nonLoss, 3); // W W B  or  W W W
  assert.deepEqual(s.current, { type: 'LOSS', count: 1 });
  assert.equal(S.streakStats([]).win, 0);
});

/* ------------------------------------------------------------------ */
/* Longest-run probabilities                                           */
/* ------------------------------------------------------------------ */

test('longest losing run: exact values for tiny cases', () => {
  // n=3, q=.5: no "LL" in {000,001,010,100,101} = 5/8
  close(S.probNoRun(3, 0.5, 2), 0.625);
  // longest run over 8 sequences: 0,1,1,1,2,2,1,3 -> 11/8
  close(S.expectedLongestRun(3, 0.5), 1.375);
  close(S.expectedLongestRun(2, 0.5), 1);
  close(S.expectedLongestRun(1, 0.3), 0.3);
  assert.equal(S.expectedLongestRun(10, 1), 10);
  assert.equal(S.expectedLongestRun(10, 0), 0);
});

test('longest losing run matches brute-force enumeration (n=10, q=0.3)', () => {
  const n = 10, q = 0.3;
  let e = 0;
  const dist = new Array(n + 1).fill(0);
  for (let mask = 0; mask < 1 << n; mask++) {
    let p = 1, run = 0, best = 0;
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) {
        p *= q;
        run++;
        best = Math.max(best, run);
      } else {
        p *= 1 - q;
        run = 0;
      }
    }
    e += p * best;
    dist[best] += p;
  }
  close(S.expectedLongestRun(n, q), e, 1e-9);
  let cdf = 0, q95 = -1;
  for (let k = 0; k <= n; k++) {
    cdf += dist[k];
    if (q95 < 0 && cdf >= 0.95) q95 = k;
  }
  assert.equal(S.longestRunQuantile(n, q, 0.95), q95);
});

/* ------------------------------------------------------------------ */
/* Percentiles, histogram                                              */
/* ------------------------------------------------------------------ */

test('percentile uses linear interpolation', () => {
  close(S.percentile([1, 2, 3, 4], 0.5), 2.5);
  close(S.percentile([1, 2, 3, 4], 0), 1);
  close(S.percentile([1, 2, 3, 4], 1), 4);
  close(S.percentile([10, 20, 30, 40, 50], 0.9), 46);
  assert.equal(S.percentile([], 0.5), null);
});

test('R histogram: bins centred on round R values, every trade counted once', () => {
  const bins = S.rHistogram([-1, -1.01, 0.1, 2, 3]);
  // range -1..3 (<= 12R) -> 0.5R bins centred on -1.0, -0.5, ... 3.0 = 9 bins
  assert.equal(bins.length, 9);
  assert.equal(bins[0].label, '-1.0');
  assert.equal(bins[0].count, 2); // -1R and a slipped -1.01R share the -1R bin
  assert.equal(bins[2].count, 1); // 0.1R -> 0R bin (breakeven)
  assert.equal(bins[6].count, 1); // 2R
  assert.equal(bins[8].count, 1); // 3R
  assert.equal(bins.reduce((a, b) => a + b.count, 0), 5);
  // clamped tails are labelled
  const wide = S.rHistogram([-8, 0, 20]);
  assert.equal(wide[0].label, '≤-5');
  assert.equal(wide[wide.length - 1].label, '≥15');
  assert.equal(wide.reduce((a, b) => a + b.count, 0), 3);
});

/* ------------------------------------------------------------------ */
/* Breakeven / MFE analysis                                            */
/* ------------------------------------------------------------------ */

test('BE analysis: reached +50 then stopped at BE, $ left on the table', () => {
  const base = { datetime: '2024-01-02T10:00', instrument: 'MNQ', contracts: 5, side: 'long', entry: 100, stop: 82 };
  const trades = S.computeTrades(
    [
      Object.assign({}, base, { exit: 100.5, mfe: 60, movedToBE: true }), // BE after +60
      Object.assign({}, base, { exit: 100, mfe: 30, movedToBE: true }), // BE, never reached 50
      Object.assign({}, base, { exit: 82, mfe: 55 }), // reached 55 then lost 18
      Object.assign({}, base, { exit: 180, mfe: 90, movedToBE: true }), // +80 winner
    ],
    settings
  );
  const be = S.beAnalysis(trades, { target: 50 });
  assert.equal(be.movedToBE, 3);
  assert.deepEqual(be.movedToBEOutcomes, { WIN: 1, BE: 2, LOSS: 0 });
  assert.equal(be.reachedThenBE, 1);
  close(be.leftOnTableBE, (50 - 0.5) * 2 * 5); // 495
  assert.equal(be.reachedThenLoss, 1);
  close(be.leftOnTableLoss, (50 + 18) * 2 * 5); // 680
  assert.equal(be.ranPastTarget, 1);
  close(be.gainedByHolding, 30 * 2 * 5); // 300
  // fixed TP at 50 on all 3 trades that reached it: 495 + 680 - 300
  close(be.fixedTpDelta, 875);
});

/* ------------------------------------------------------------------ */
/* Prop firm engine (deterministic sequences)                          */
/* ------------------------------------------------------------------ */

const seqOf = (nets) => {
  let i = 0;
  return () => {
    const n = nets[i++ % nets.length];
    return typeof n === 'object' ? n : { net: n, mfeUsd: null, outcome: n > 0 ? 'WIN' : n < 0 ? 'LOSS' : 'BE' };
  };
};
const prop = (o) =>
  S.normalizePropParams(
    Object.assign({ startBalance: 50000, maxDrawdown: 2000, profitTarget: 3000, tradesPerDay: 2, dailyLossLimit: 0 }, o)
  );

test('static drawdown: blows exactly when balance touches start - DD', () => {
  const r = S.simulateEval(seqOf([-500]), prop({ ddType: 'static' }), true);
  assert.equal(r.result, 'blow');
  assert.equal(r.trades, 4); // 50000 - 4*500 = 48000
  assert.equal(r.days, 2);
  assert.equal(r.maxLossRun, 4);
  assert.deepEqual(r.path, [50000, 49500, 49000, 48500, 48000]);
});

test('EOD trailing: floor moves only at end of day; lock at starting balance', () => {
  // day 1: +1250 +1250 -> EOD 52500. Unlocked floor -> 50500, locked -> 50000
  // day 2: -1000 -1000 -> 50500
  const seq = [1250, 1250, -1000, -1000, 100, 100];
  const unlocked = S.simulateEval(seqOf(seq), prop({ ddType: 'eod', trailStopsAtStart: false }));
  assert.equal(unlocked.result, 'blow');
  assert.equal(unlocked.trades, 4);
  const locked = S.simulateEval(seqOf(seq), prop({ ddType: 'eod', trailStopsAtStart: true, maxTrades: 6 }));
  assert.equal(locked.result, 'timeout');
});

test('intraday vs EOD trailing on the same trades', () => {
  // +1250 then -1500 on day 1, -600 on day 2
  // intraday: peak 51250 -> floor 49250; 49750 then 49150 <= 49250 -> blow on trade 3
  // EOD: floor stays 48000 (EOD balance 49750 < start) -> survives
  const seq = [1250, -1500, -600, 0];
  const intra = S.simulateEval(seqOf(seq), prop({ ddType: 'intraday', maxTrades: 4 }));
  assert.equal(intra.result, 'blow');
  assert.equal(intra.trades, 3);
  const eod = S.simulateEval(seqOf(seq), prop({ ddType: 'eod', maxTrades: 4 }));
  assert.equal(eod.result, 'timeout');
});

test('intraday trailing uses MFE: a BE trade that ran +$2500 blows a $2000 trailing account', () => {
  const be = { net: 0, mfeUsd: 2500, outcome: 'BE' };
  const r = S.simulateEval(seqOf([be]), prop({ ddType: 'intraday', trailStopsAtStart: false }));
  assert.equal(r.result, 'blow');
  assert.equal(r.trades, 1);
});

test('profit target passes immediately when reached', () => {
  const r = S.simulateEval(seqOf([1000]), prop({ tradesPerDay: 5 }));
  assert.equal(r.result, 'pass');
  assert.equal(r.trades, 3);
  assert.equal(r.days, 1);
});

test('consistency rule keeps the account trading until best day <= X% of profit', () => {
  // day 1: +2000 +1000 = 3000 (target hit, but best day 3000 > 40% of 3000)
  // then +500 per trade: need profit >= 3000/0.4 = 7500 -> 9 more trades -> trade 11 (day 6)
  const r = S.simulateEval(seqOf([2000, 1000].concat(new Array(50).fill(500))), prop({ consistencyPct: 40 }));
  assert.equal(r.result, 'pass');
  assert.equal(r.trades, 11);
  assert.equal(r.days, 6);
});

test('daily loss limit: pause stops the day, fail ends the account', () => {
  // DLL 1000, 3 trades/day: -600, -600 (day -1200) -> stop for the day.
  // Next trade (-900) is taken on day 2 -> 47900 <= 48000 -> blow on day 2.
  const seq = [-600, -600, -900];
  const pause = S.simulateEval(seqOf(seq), prop({ ddType: 'static', tradesPerDay: 3, dailyLossLimit: 1000, dllAction: 'pause' }));
  assert.equal(pause.result, 'blow');
  assert.equal(pause.trades, 3);
  assert.equal(pause.days, 2);
  const fail = S.simulateEval(seqOf(seq), prop({ ddType: 'static', tradesPerDay: 3, dailyLossLimit: 1000, dllAction: 'fail' }));
  assert.equal(fail.result, 'blow');
  assert.equal(fail.trades, 2);
  assert.equal(fail.days, 1);
});

test('buildSamples rescales to a contract count and optional instrument', () => {
  const t = S.computeTrades(
    [{ datetime: '2024-01-02T10:00', instrument: 'MNQ', side: 'long', contracts: 5, entry: 100, stop: 82, exit: 154 }],
    settings
  );
  // per contract: 54 pts * $2 - $1.24 fees = 106.76 -> x2 = 213.52
  close(S.buildSamples(t, 2, settings)[0].net, 213.52);
  // as NQ: 54 * 20 - 4.50 = 1075.50 -> x2 = 2151
  close(S.buildSamples(t, 2, settings, 'NQ')[0].net, 2151);
});

test('Monte Carlo: certain outcomes and probabilities that add up', () => {
  const p = { startBalance: 50000, maxDrawdown: 2000, profitTarget: 3000, tradesPerDay: 2 };
  const allWin = S.monteCarloEval([{ net: 1000, mfeUsd: null, outcome: 'WIN' }], p, { runs: 200 });
  assert.equal(allWin.pPass, 1);
  assert.equal(allWin.medianTradesToPass, 3);
  const allLoss = S.monteCarloEval([{ net: -1000, mfeUsd: null, outcome: 'LOSS' }], p, { runs: 200 });
  assert.equal(allLoss.pBlow, 1);
  assert.equal(allLoss.medianTradesToBlow, 2);
  assert.equal(allLoss.lossStreak.median, 2);

  const mixed = [
    { net: 600, mfeUsd: null, outcome: 'WIN' },
    { net: -200, mfeUsd: null, outcome: 'LOSS' },
    { net: -200, mfeUsd: null, outcome: 'LOSS' },
    { net: -5, mfeUsd: null, outcome: 'BE' },
  ];
  const a = S.monteCarloEval(mixed, p, { runs: 3000, seed: 1 });
  const b = S.monteCarloEval(mixed, p, { runs: 3000, seed: 1 });
  close(a.pPass + a.pBlow + a.pTimeout, 1);
  assert.equal(a.pPass, b.pPass); // seeded -> reproducible
  assert.equal(a.paths.length, 50);
  assert.ok(a.pPass > 0.5 && a.pBlow > 0.05);
});

test('position-size helper: more contracts -> higher P(blow); best stays under target', () => {
  const trades = S.computeTrades(S.generateSampleTrades(400, { seed: 3, endDate: '2024-12-31' }), settings);
  const res = S.suggestContracts(trades, settings, { startBalance: 50000, maxDrawdown: 2000, profitTarget: 3000, tradesPerDay: 3 }, {
    targetBlow: 0.1,
    maxContracts: 20,
    runs: 800,
  });
  assert.ok(res.rows.length >= 2);
  assert.ok(res.rows[res.rows.length - 1].pBlow >= res.rows[0].pBlow);
  if (res.best > 0) assert.ok(res.rows[res.best - 1].pBlow <= 0.1);
});

test('multi-account: identical copies always blow together', () => {
  const losing = [
    { net: 300, mfeUsd: null, outcome: 'WIN' },
    { net: -400, mfeUsd: null, outcome: 'LOSS' },
  ];
  const m = S.monteCarloMulti(losing, { startBalance: 50000, maxDrawdown: 2000, profitTarget: 3000, tradesPerDay: 3 }, {
    accounts: 4,
    staggerDays: 0,
    horizonDays: 200,
  }, { runs: 300 });
  close(m.pAllBlow, m.pAnyBlow);
  close(m.pAllBlowSameStreak, m.pAllBlow);
  assert.ok(m.pAllBlow > 0.9);
  const hist = m.blownHist.filter((h) => h.count > 0).map((h) => h.value);
  assert.ok(hist.every((v) => v === 0 || v === 4));
});

test('multi-account: payouts are only paid from funded accounts', () => {
  const winning = [{ net: 500, mfeUsd: null, outcome: 'WIN' }];
  // pass on trade 6 (day 2), funded from day 3. Every 5 funded days withdraw profit above start + 2000 buffer.
  const r = S.simulateMulti(winning, S.normalizePropParams({ startBalance: 50000, maxDrawdown: 2000, profitTarget: 3000, tradesPerDay: 3 }), {
    accounts: 1,
    horizonDays: 7,
    payoutEveryDays: 5,
    payoutBuffer: 2000,
    payoutSplit: 0.9,
  }, S.mulberry32(1));
  // funded days 3..7 = 5 days x 3 trades x 500 = 7500 profit; floor locked at 50000;
  // withdraw 7500 - 2000 = 5500 -> 90% = 4950
  assert.equal(r.passedCount, 1);
  close(r.totalPayouts, 4950);
});

/* ------------------------------------------------------------------ */
/* Projection                                                          */
/* ------------------------------------------------------------------ */

test('projection: expected P&L, fees and streaks', () => {
  // 1000 trades, 30% win @60 pts, 20% BE, 50% loss @20 pts, 5 MNQ ($2/pt, $0.62/side)
  // per trade gross = 0.3*600 - 0.5*200 = 80; fees 6.20 -> 73.80; x1000 = 73,800
  const p = S.projection(
    { trades: 1000, winPct: 30, bePct: 20, avgWinPts: 60, avgLossPts: 20, contracts: 5, pointValue: 2, commission: 0.62 },
    { runs: 3000 }
  );
  close(p.expectedGross, 80000);
  close(p.expectedFees, 6200);
  close(p.expectedNet, 73800);
  close(p.expectancyUsd, 73.8);
  close(p.expectancyR, (0.3 * 60 - 0.5 * 20) / 20); // 0.4R
  close(p.expMaxLossStreak, S.expectedLongestRun(1000, 0.5));
  assert.ok(p.expMaxLossStreak > 8 && p.expMaxLossStreak < 10.5);
  assert.ok(p.expMaxNonWinStreak > p.expMaxLossStreak);
  assert.ok(p.mc.pnl.p5 < p.mc.pnl.p50 && p.mc.pnl.p50 < p.mc.pnl.p95);
  assert.ok(Math.abs(p.mc.pnl.p50 - 73800) / 73800 < 0.05);
  assert.equal(p.fan.length, 100);
  assert.ok(S.projection({ trades: 10, winPct: 70, bePct: 40 }).error);
});

/* ------------------------------------------------------------------ */
/* Sample generator                                                    */
/* ------------------------------------------------------------------ */

test('1000 sample trades: risk 15-20 pts, wins >= 50 pts, some BE', () => {
  const raw = S.generateSampleTrades(1000, { seed: 42 });
  assert.equal(raw.length, 1000);
  const t = S.computeTrades(raw, settings);
  for (const x of t) {
    assert.ok(x.riskPts >= 15 && x.riskPts <= 20, 'risk ' + x.riskPts);
    if (x.outcome === 'WIN') assert.ok(x.resultPts >= 50, 'win ' + x.resultPts);
    assert.equal(x.instrument, 'MNQ');
    assert.equal(x.contracts, 5);
  }
  const s = S.summarize(t);
  assert.ok(s.bes > 80 && s.bes < 260, 'BE count ' + s.bes);
  assert.ok(s.wins > 150 && s.losses > 400);
  assert.ok(t.some((x) => x.outcome === 'BE' && x.mfe >= 50));
  // chronological and weekdays only
  for (let i = 1; i < raw.length; i++) assert.ok(raw[i - 1].datetime <= raw[i].datetime);
  assert.ok(t.every((x) => x.dow >= 1 && x.dow <= 5));
});

/* ------------------------------------------------------------------ */
/* CSV import                                                          */
/* ------------------------------------------------------------------ */

test('CSV helpers: numbers, dates, sides, symbols', () => {
  assert.equal(CSV.parseNumber('$1,234.50'), 1234.5);
  assert.equal(CSV.parseNumber('$(25.00)'), -25);
  assert.equal(CSV.parseNumber('(25)'), -25);
  assert.equal(CSV.parseNumber('-$25'), -25);
  assert.equal(CSV.parseNumber(''), null);
  assert.equal(CSV.parseDateTime('11/15/2024 09:31:05'), '2024-11-15T09:31');
  assert.equal(CSV.parseDateTime('11/15/2024 1:05:00 PM'), '2024-11-15T13:05');
  assert.equal(CSV.parseDateTime('11/15/2024 12:10:00 AM'), '2024-11-15T00:10');
  assert.equal(CSV.parseDateTime('2024-11-15 14:30'), '2024-11-15T14:30');
  assert.equal(CSV.parseDateTime('2024-11-15', '14:30'), '2024-11-15T14:30');
  assert.equal(CSV.parseSide('Long'), 'long');
  assert.equal(CSV.parseSide('Sell'), 'short');
  assert.equal(CSV.parseSide('?'), null);
  const known = ['MNQ', 'NQ', 'MES', 'ES'];
  assert.equal(CSV.normalizeInstrument('MNQZ4', known), 'MNQ');
  assert.equal(CSV.normalizeInstrument('NQH5', known), 'NQ');
  assert.equal(CSV.normalizeInstrument('MNQ 12-24', known), 'MNQ');
  assert.equal(CSV.normalizeInstrument('ESZ4', known), 'ES');
  assert.equal(CSV.normalizeInstrument('/MES', known), 'MES');
});

test('Tradovate performance CSV: long and short rows', () => {
  const text =
    'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration\n' +
    'MNQZ4,-2,0,0.25,1,2,5,21000.00,21054.00,$540.00,11/15/2024 09:31:05,11/15/2024 09:45:10,14min 5sec\n' +
    'MNQZ4,-2,0,0.25,3,4,5,21030.00,21012.00,"$(180.00)",11/15/2024 10:20:00,11/15/2024 10:02:00,18min\n';
  const { headers, records } = CSV.toRecords(CSV.parseCSV(text));
  const mapping = CSV.guessMapping('tradovate', headers);
  assert.equal(mapping.buyPrice, 'buyPrice');
  assert.equal(mapping.boughtTimestamp, 'boughtTimestamp');
  const a = CSV.recordToTrade('tradovate', records[0], mapping, { stopPts: 18 }, S.DEFAULT_INSTRUMENTS).trade;
  assert.deepEqual(
    { side: a.side, entry: a.entry, exit: a.exit, dt: a.datetime, inst: a.instrument, qty: a.contracts, stop: a.stop },
    { side: 'long', entry: 21000, exit: 21054, dt: '2024-11-15T09:31', inst: 'MNQ', qty: 5, stop: 20982 }
  );
  // sold first (10:02) then bought back (10:20) -> short from 21012, covered 21030 = -18 pts
  const b = CSV.recordToTrade('tradovate', records[1], mapping, {}, S.DEFAULT_INSTRUMENTS).trade;
  assert.equal(b.side, 'short');
  assert.equal(b.entry, 21012);
  assert.equal(b.exit, 21030);
  assert.equal(b.datetime, '2024-11-15T10:02');
  assert.equal(S.computeTrade(b, settings).resultPts, -18);
});

test('NinjaTrader trades CSV with commission and $ MFE', () => {
  const text =
    'Trade number,Instrument,Account,Strategy,Market pos.,Qty,Entry price,Exit price,Entry time,Exit time,Entry name,Exit name,Profit,Cum. net profit,Commission,MAE,MFE,ETD,Bars\n' +
    '1,MNQ 12-24,Sim101,,Short,2,21050.25,21040.25,11/18/2024 9:35:12 AM,11/18/2024 9:50:00 AM,Sell,Buy,$40.00,$37.52,$2.48,$10.00,$60.00,$20.00,3\n';
  const { headers, records } = CSV.toRecords(CSV.parseCSV(text));
  const mapping = CSV.guessMapping('ninjatrader', headers);
  const r = CSV.recordToTrade('ninjatrader', records[0], mapping, {}, S.DEFAULT_INSTRUMENTS);
  assert.ok(r.trade, r.error);
  assert.equal(r.trade.instrument, 'MNQ');
  assert.equal(r.trade.side, 'short');
  assert.equal(r.trade.contracts, 2);
  assert.equal(r.trade.datetime, '2024-11-18T09:35');
  assert.equal(r.trade.fees, 2.48);
  assert.equal(r.trade.mfe, 15); // $60 / ($2 x 2 contracts)
  const c = S.computeTrade(r.trade, settings);
  assert.equal(c.resultPts, 10);
  close(c.netUsd, 40 - 2.48);
});

test('generic CSV with separate date/time, quoted notes, saved mapping', () => {
  const text = 'Date;Time;Symbol;Dir;Qty;Entry;Stop;Exit;Notes\n2024-11-20;10:15;MES;Buy;3;5900;5895;5910;"good, clean"\n';
  const { headers, records } = CSV.toRecords(CSV.parseCSV(text));
  const mapping = CSV.guessMapping('generic', headers, { side: 'Dir' });
  assert.equal(mapping.side, 'Dir');
  assert.equal(mapping.time, 'Time');
  const t = CSV.recordToTrade('generic', records[0], mapping, {}, S.DEFAULT_INSTRUMENTS).trade;
  assert.equal(t.datetime, '2024-11-20T10:15');
  assert.equal(t.notes, 'good, clean');
  const c = S.computeTrade(t, settings);
  assert.equal(c.r, 2); // +10 / 5
  close(c.netUsd, 10 * 5 * 3 - 0.62 * 3 * 2);
  assert.equal(CSV.recordToTrade('generic', { Date: 'x' }, mapping, {}, S.DEFAULT_INSTRUMENTS).error, 'unreadable date/time');
});
