/*
 * Crypto trading: P&L with leverage, fees and funding, liquidation price, position size,
 * balance with cash flow, CSV import (Bybit, Binance, generic), the secret guard and the
 * schema 2 → 3 storage migration.
 * Run with:  npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../app/js/crypto.js');
const A = require('../app/js/accounts.js');
const C = require('../app/js/csv.js');

const close = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ? msg + ': ' : ''}${a} ≉ ${b}`);
const p2 = (n) => String(n).padStart(2, '0');
const localStamp = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;

/* ------------------------------------------------------------------ */
/* Perp P&L with leverage and fees                                     */
/* ------------------------------------------------------------------ */

test('perp long: P&L, ROE on margin and fees from maker/taker %', () => {
  // 0.5 BTC long at 60,000 with 10x, out at 61,200. Taker 0.055% in, maker 0.02% out. Funding paid 3.
  const t = T.computeCryptoTrade({
    id: 'a', pair: 'BTCUSDT', market: 'perp', side: 'long', leverage: 10, datetime: '2025-03-03T10:00',
    entry: 60000, exit: 61200, qty: 0.5, stop: 59400, feeSpec: { entryPct: 0.055, exitPct: 0.02 }, funding: 3,
  });
  close(t.notional, 30000);
  close(t.margin, 3000);
  close(t.grossUsd, 600); // 1,200 × 0.5
  close(t.fees, 30000 * 0.00055 + 30600 * 0.0002); // 16.5 + 6.12
  close(t.netUsd, 600 - 22.62 - 3);
  close(t.roe, (600 - 22.62 - 3) / 3000); // % gain on margin
  close(t.movePct, 0.02);
  close(t.r, 2); // 1,200 move / 600 stop distance
  assert.equal(t.outcome, 'WIN');
  assert.equal(t.open, false);
  close(t.liq, 60000 * (1 - 0.1 + 0.005)); // 54,300
});

test('perp short with leverage: loss, funding received, fixed fees in USDT', () => {
  const t = T.computeCryptoTrade({
    pair: 'ETHUSDT', market: 'perp', side: 'short', leverage: 25, datetime: '2025-03-04T14:30',
    entry: 3000, exit: 3045, qty: 2, stop: 3060, fees: 6.6, funding: -1.5,
  });
  close(t.grossUsd, -90);
  close(t.netUsd, -90 - 6.6 + 1.5);
  close(t.margin, 240);
  close(t.roe, -95.1 / 240);
  close(t.r, -0.75);
  assert.equal(t.outcome, 'LOSS');
  close(t.liq, 3000 * (1 + 1 / 25 - 0.005)); // 3,105
});

test('spot ignores leverage and funding; tiny moves are breakeven', () => {
  const t = T.computeCryptoTrade({ pair: 'SOLUSDT', market: 'spot', side: 'long', leverage: 50, funding: 9, datetime: '2025-01-02T09:00', entry: 100, exit: 100.04, qty: 10, fees: 0.2 });
  assert.equal(t.leverage, 1);
  assert.equal(t.funding, 0);
  assert.equal(t.liq, null);
  close(t.margin, 1000);
  assert.equal(t.outcome, 'BE', '0.04% move is within the 0.05% breakeven band');
  close(t.netUsd, 0.4 - 0.2);
});

test('an open position has no P&L until it is closed; the exit fee is added on close', () => {
  const base = { pair: 'BTCUSDT', market: 'perp', side: 'long', leverage: 5, datetime: '2025-02-01T08:00', entry: 50000, qty: 0.2, feeSpec: { entryPct: 0.055, exitPct: 0.055 } };
  const open = T.computeCryptoTrade(base);
  assert.equal(open.open, true);
  assert.equal(open.netUsd, null);
  assert.equal(open.outcome, null);
  close(open.fees, 5.5, 1e-9); // entry fee already paid
  close(T.unrealizedPnl(open, 52000), 400);
  const closed = T.computeCryptoTrade(Object.assign({}, base, { exit: 52000, closedAt: '2025-02-03T08:00' }));
  close(closed.fees, 5.5 + 5.72);
  close(closed.netUsd, 400 - 11.22);
  assert.ok(closed.closeTs > closed.ts);
});

/* ------------------------------------------------------------------ */
/* Liquidation price                                                   */
/* ------------------------------------------------------------------ */

test('isolated liquidation price for longs and shorts', () => {
  close(T.liquidationPrice({ side: 'long', entry: 50000, leverage: 10, mmr: 0.5 }), 45250);
  close(T.liquidationPrice({ side: 'short', entry: 50000, leverage: 10, mmr: 0.5 }), 54750);
  close(T.liquidationPrice({ side: 'long', entry: 2000, leverage: 100 }), 2000 * (1 - 0.01 + 0.005)); // default MMR 0.5%
  close(T.liquidationPrice({ side: 'short', entry: 2000, leverage: 125, mmr: 0.4 }), 2000 * (1 + 0.008 - 0.004));
  // Higher leverage -> liquidation closer to entry.
  assert.ok(T.liquidationPrice({ side: 'long', entry: 100, leverage: 50 }) > T.liquidationPrice({ side: 'long', entry: 100, leverage: 5 }));
  assert.equal(T.liquidationPrice({ market: 'spot', side: 'long', entry: 100, leverage: 1 }), null);
  assert.equal(T.liquidationPrice({ side: 'long', entry: 0, leverage: 10 }), null);
  assert.ok(T.liquidationPrice({ side: 'long', entry: 100, leverage: 1, mmr: 0 }) >= 0, 'never negative');
});

/* ------------------------------------------------------------------ */
/* Audit: the outcome follows FINAL net P&L; long and short mirror     */
/* ------------------------------------------------------------------ */

const TAKER = { entry: 'taker', exit: 'taker', entryPct: 0.055, exitPct: 0.055 };
const at = '2026-12-01T10:00';

test('case 1: long 100 → 105, 1,000 USDT position at 5x, taker both sides → net +48.87, WIN', () => {
  const qty = T.qtyFromSize('quote', 1000, 100, 5, 'perp');
  close(qty, 10);
  const t = T.computeCryptoTrade({ pair: 'SOLUSDT', market: 'perp', side: 'long', leverage: 5, datetime: at, entry: 100, exit: 105, qty, feeSpec: TAKER, funding: 0 });
  close(t.notional, 1000);
  close(t.margin, 200); // 1,000 ÷ 5
  close(t.grossUsd, 50); // (105 − 100) × 10
  close(t.fees, 1.1275); // 1,000 × 0.055% + 1,050 × 0.055% = 0.55 + 0.5775
  close(t.netUsd, 48.8725);
  close(Math.round(t.netUsd * 100) / 100, 48.87);
  close(t.roe, 48.8725 / 200); // +24.4% on margin
  close(t.movePct, 0.05);
  close(t.liq, 80.5); // 100 × (1 − 1/5 + 0.5%)
  assert.equal(t.pnlSource, 'prices');
  assert.equal(t.outcome, 'WIN');
});

test('case 2: the same trade as a short → gross −50, net −51.13, LOSS', () => {
  const t = T.computeCryptoTrade({ pair: 'SOLUSDT', market: 'perp', side: 'short', leverage: 5, datetime: at, entry: 100, exit: 105, qty: 10, feeSpec: TAKER, funding: 0 });
  close(t.grossUsd, -50); // −1 × (105 − 100) × 10
  close(t.fees, 1.1275); // fees are a cost on both sides of a short too
  close(t.netUsd, -51.1275);
  close(Math.round(t.netUsd * 100) / 100, -51.13);
  close(t.roe, -51.1275 / 200);
  close(t.movePct, -0.05);
  close(t.liq, 119.5); // 100 × (1 + 1/5 − 0.5%)
  assert.equal(t.outcome, 'LOSS');
});

test('case 3: +5.24% move with 109 funding paid → net −31.77, LOSS (not WIN)', () => {
  // 1,506 USDT long. A 5.241% move (shown as +5.24%) is +78.93 gross;
  // − 1.70 fees − 109 funding paid = −31.77. The price went up, the account went down.
  const t = T.computeCryptoTrade({ pair: 'ETHUSDT', market: 'perp', side: 'long', leverage: 10, datetime: at, entry: 100, exit: 105.241, qty: 15.06, fees: 1.7, funding: 109 });
  close(t.notional, 1506);
  assert.equal((t.movePct * 100).toFixed(2), '5.24');
  close(t.grossUsd, 78.92946);
  close(t.netUsd, -31.77, 0.005);
  assert.equal(t.outcome, 'LOSS');
  assert.ok(t.r == null, 'no stop, no R');
  assert.ok(T.fundingLooksWrong(t), '109 of funding on a 1,506 position is far above 1%');
  // Rounded to exactly +5.24% the net is −31.79: still a LOSS.
  const r = T.computeCryptoTrade({ pair: 'ETHUSDT', market: 'perp', side: 'long', leverage: 10, datetime: at, entry: 100, exit: 105.24, qty: 15.06, fees: 1.7, funding: 109 });
  close(r.netUsd, -31.7856);
  assert.equal(r.outcome, 'LOSS');
});

test('case 4: P&L entered from the exchange is the truth (+109, fees 1.70)', () => {
  const base = { pair: 'ETHUSDT', market: 'perp', side: 'long', leverage: 10, datetime: at, entry: 100, exit: 105.24, qty: 15.06, pnlMode: 'exchange', pnl: 109, fees: 1.7, funding: 0 };
  const t = T.computeCryptoTrade(base);
  assert.equal(t.pnlSource, 'exchange');
  close(t.netUsd, 109); // the exchange's realized P&L already includes the fees
  close(t.fees, 1.7);
  close(t.grossUsd, 110.7); // gross − fees − funding = net
  assert.equal(t.open, false);
  assert.equal(t.outcome, 'WIN');
  // "Fees not included" ticked: the fees come off the exchange number.
  const ex = T.computeCryptoTrade(Object.assign({}, base, { pnlExFees: true }));
  close(ex.netUsd, 107.3);
  assert.equal(ex.outcome, 'WIN');
  // Prices are optional in this mode; the trade is closed as soon as the P&L is there.
  const bare = { pair: 'ETHUSDT', market: 'perp', side: 'long', leverage: 10, datetime: at, pnlMode: 'exchange', pnl: 109, fees: 1.7 };
  const b = T.computeCryptoTrade(bare);
  assert.equal(b.open, false);
  close(b.netUsd, 109);
  assert.deepEqual(T.validateTrade(bare), []);
  assert.ok(T.validateTrade(Object.assign({}, bare, { pnl: null })).some((e) => /realized P&L/.test(e)));
  // A loss reported by the exchange is a LOSS whatever the prices say.
  assert.equal(T.computeCryptoTrade(Object.assign({}, base, { pnl: -12 })).outcome, 'LOSS');
});

test('outcome uses a ± USDT or ± R breakeven band on the net P&L', () => {
  assert.equal(T.DEFAULTS.beUsd, 0.5);
  assert.equal(T.DEFAULTS.beR, 0.05);
  assert.equal(T.outcomeOf(0.5, null), 'BE'); // the band is inclusive
  assert.equal(T.outcomeOf(-0.5, null), 'BE');
  assert.equal(T.outcomeOf(0.51, null), 'WIN');
  assert.equal(T.outcomeOf(-0.51, null), 'LOSS');
  assert.equal(T.outcomeOf(null, null), null);
  assert.equal(T.outcomeOf(3, null, { beUsd: 5 }), 'BE');
  // R mode: ± 0.05R of a 100 USDT risk = ± 5 USDT.
  assert.equal(T.outcomeOf(4.9, 100, { beMode: 'r' }), 'BE');
  assert.equal(T.outcomeOf(5.1, 100, { beMode: 'r' }), 'WIN');
  assert.equal(T.outcomeOf(-6, 100, { beMode: 'r', beR: 0.05 }), 'LOSS');
  assert.equal(T.outcomeOf(0.4, null, { beMode: 'r' }), 'BE', 'no stop: falls back to the USDT band');
  // A price move up that fees turn into a loss is a LOSS.
  const t = T.computeCryptoTrade({ pair: 'BTCUSDT', market: 'spot', side: 'long', datetime: at, entry: 100, exit: 100.3, qty: 10, fees: 5 });
  assert.ok(t.movePct > 0);
  close(t.netUsd, -2);
  assert.equal(t.outcome, 'LOSS');
  // computeCryptoTrade passes the band through.
  const w = T.computeCryptoTrade({ pair: 'BTCUSDT', market: 'perp', side: 'long', leverage: 2, datetime: at, entry: 100, exit: 110, stop: 95, qty: 1, fees: 1 });
  close(w.r, 2); // price R: 10 ÷ 5
  close(w.netR, 1.8); // (10 − 1) ÷ 5
  assert.equal(T.computeCryptoTrade(w, { beMode: 'r', beR: 2 }).outcome, 'BE');
  assert.equal(T.computeCryptoTrade(w, { beUsd: 10 }).outcome, 'BE');
});

test('shorts mirror longs: gross, R, ROE and liquidation signs', () => {
  const common = { pair: 'ETHUSDT', market: 'perp', leverage: 20, datetime: at, entry: 2000, exit: 1900, qty: 1, feeSpec: TAKER, funding: -2 };
  const L = T.computeCryptoTrade(Object.assign({ side: 'long', stop: 1950, tp: 2200 }, common));
  const Sh = T.computeCryptoTrade(Object.assign({ side: 'short', stop: 2050, tp: 1800 }, common));
  close(L.grossUsd, -100);
  close(Sh.grossUsd, 100);
  close(L.fees, 2.145); // 2,000 × 0.055% + 1,900 × 0.055%, the same for both sides
  close(Sh.fees, 2.145);
  // Funding −2 means received: it adds to net for a long and a short alike.
  close(L.netUsd, -100 - 2.145 + 2);
  close(Sh.netUsd, 100 - 2.145 + 2);
  close(L.margin, 100);
  close(L.roe, L.netUsd / 100);
  close(Sh.roe, Sh.netUsd / 100);
  close(L.r, -2);
  close(Sh.r, 2);
  close(L.netR, L.netUsd / 50);
  close(Sh.netR, Sh.netUsd / 50);
  close(L.plannedR, 4); // (2,200 − 2,000) ÷ 50
  close(Sh.plannedR, 4); // (2,000 − 1,800) ÷ 50
  close(L.liq, 1910); // below entry for a long
  close(Sh.liq, 2090); // above entry for a short
  close(L.movePct, -0.05);
  close(Sh.movePct, 0.05);
  assert.equal(L.outcome, 'LOSS');
  assert.equal(Sh.outcome, 'WIN');
  // Funding paid is a cost for a short too.
  const paid = T.computeCryptoTrade(Object.assign({}, Sh, { funding: 3 }));
  close(paid.netUsd, 100 - 2.145 - 3);
  // % of the account is net ÷ balance, with the sign of the net.
  close(L.netUsd / 1000, -0.100145);
});

test('size as quantity, position value or margin', () => {
  close(T.qtyFromSize('coin', 0.1, 50000, 10, 'perp'), 0.1);
  close(T.qtyFromSize('quote', 5000, 50000, 10, 'perp'), 0.1);
  close(T.qtyFromSize('margin', 500, 50000, 10, 'perp'), 0.1); // 500 × 10 ÷ 50,000
  close(T.qtyFromSize('margin', 500, 50000, 10, 'spot'), 0.01); // spot has no leverage: margin = value
  assert.equal(T.qtyFromSize('quote', 5000, null, 10, 'perp'), null);
  assert.equal(T.qtyFromSize('coin', 0, 1, 1, 'perp'), null);
  const v = T.sizeViews(0.1, 50000, 10, 'perp');
  close(v.qty, 0.1);
  close(v.value, 5000);
  close(v.margin, 500);
  assert.equal(T.sizeViews(0.1, null, 10, 'perp').value, null);
});

test('funding above 1% of the position value is flagged', () => {
  const base = { pair: 'BTCUSDT', market: 'perp', side: 'long', leverage: 5, datetime: at, entry: 100, exit: 101, qty: 10 };
  assert.equal(T.fundingLooksWrong(T.computeCryptoTrade(Object.assign({ funding: 10 }, base))), false); // exactly 1%
  assert.equal(T.fundingLooksWrong(T.computeCryptoTrade(Object.assign({ funding: 10.01 }, base))), true);
  assert.equal(T.fundingLooksWrong(T.computeCryptoTrade(Object.assign({ funding: -15 }, base))), true);
  assert.equal(T.fundingLooksWrong(T.computeCryptoTrade(Object.assign({ funding: 0.4 }, base))), false);
  assert.equal(T.fundingLooksWrong(T.computeCryptoTrade(Object.assign({ funding: 50 }, base, { market: 'spot' }))), false);
});

test('editing a saved trade recomputes its P&L, the balance and the stats', () => {
  const acc = A.makeAccount({ id: 'x', name: 'X', type: 'crypto', startBalance: 1000 });
  const trades = [
    { id: 'e1', accountId: 'x', pair: 'BTCUSDT', market: 'perp', side: 'long', leverage: 5, datetime: '2026-12-01T10:00', entry: 100, exit: 105, qty: 10, fees: 1 },
    { id: 'e2', accountId: 'x', pair: 'ETHUSDT', market: 'perp', side: 'short', leverage: 5, datetime: '2026-12-02T10:00', entry: 50, exit: 49, qty: 10, fees: 0.5 },
  ];
  const before = T.computeCryptoTrades(trades);
  close(T.ledger(acc, before).netPnl, 49 + 9.5);
  assert.equal(T.cryptoStats(before).wins, 2);
  // Edit e1: the exit becomes 95 and 2 of funding was paid.
  const edited = trades.map((t) => (t.id === 'e1' ? Object.assign({}, t, { exit: 95, funding: 2 }) : t));
  const after = T.computeCryptoTrades(edited);
  const e1 = after.find((t) => t.id === 'e1');
  close(e1.netUsd, -50 - 1 - 2);
  assert.equal(e1.outcome, 'LOSS');
  const l = T.ledger(acc, after);
  close(l.netPnl, -53 + 9.5);
  close(l.balance, 1000 - 43.5);
  const s = T.cryptoStats(after);
  assert.equal(s.wins, 1);
  assert.equal(s.losses, 1);
  // Switching the edited trade to the exchange's P&L replaces the price math.
  const fromEx = T.computeCryptoTrades(edited.map((t) => (t.id === 'e1' ? Object.assign({}, t, { pnlMode: 'exchange', pnl: 20 }) : t)));
  close(T.ledger(acc, fromEx).netPnl, 20 + 9.5);
});

/* ------------------------------------------------------------------ */
/* Position size calculator                                            */
/* ------------------------------------------------------------------ */

test('position size from balance, risk %, entry, stop and leverage', () => {
  const p = T.positionSize({ balance: 10000, riskPct: 1, entry: 50000, stop: 49000, leverage: 10, market: 'perp' });
  assert.equal(p.side, 'long');
  close(p.riskAmt, 100);
  close(p.qty, 0.1); // 100 / 1,000
  close(p.notional, 5000);
  close(p.margin, 500);
  close(p.liq, 45250);
  assert.equal(p.stopBeyondLiq, false);
  assert.equal(p.marginTooBig, false);
  close(p.minLeverage, 0.5);

  // Losing exactly the risk amount at the stop, fees included.
  const f = T.positionSize({ balance: 10000, riskPct: 1, entry: 50000, stop: 49000, leverage: 10, feePct: 0.055 });
  const lossAtStop = f.qty * 1000 + f.qty * (50000 + 49000) * 0.00055;
  close(lossAtStop, 100);

  // Short side, and a stop that sits beyond the liquidation price.
  const s = T.positionSize({ balance: 5000, riskPct: 2, entry: 2000, stop: 2100, leverage: 50 });
  assert.equal(s.side, 'short');
  close(s.qty, 1);
  close(s.margin, 40);
  assert.equal(s.stopBeyondLiq, true, 'liquidated at ~2,030 before the 2,100 stop');

  // Spot: no leverage, so the position can be bigger than the account.
  const sp = T.positionSize({ balance: 1000, riskPct: 5, entry: 100, stop: 99, market: 'spot', leverage: 20 });
  assert.equal(sp.leverage, 1);
  close(sp.notional, 5000);
  assert.equal(sp.marginTooBig, true);

  assert.equal(T.positionSize({ balance: 1000, riskPct: 1, entry: 100, stop: 100 }), null);
  assert.equal(T.positionSize({ balance: 0, riskPct: 1, entry: 100, stop: 90 }), null);
});

/* ------------------------------------------------------------------ */
/* Balance with cash flow                                              */
/* ------------------------------------------------------------------ */

function cryptoAccount() {
  return A.makeAccount({
    id: 'bybit', name: 'Bybit', type: 'crypto', exchange: 'Bybit', currency: 'USDT', startBalance: 1000, startDate: '2025-01-01',
    cashflow: [
      { id: 'f1', datetime: '2025-01-05T09:00', type: 'deposit', amount: 500, note: '' },
      { id: 'f2', datetime: '2025-01-20T09:00', type: 'withdrawal', amount: 200, note: 'rent' },
      { id: 'f3', datetime: '2025-01-25T09:00', type: 'transfer', amount: -100, peerId: 'wallet', peerName: 'Wallet' },
    ],
  });
}
const cryptoTrades = [
  { id: 'c1', pair: 'BTCUSDT', market: 'perp', side: 'long', leverage: 10, datetime: '2025-01-10T10:00', closedAt: '2025-01-10T12:00', entry: 40000, exit: 41000, qty: 0.1, fees: 4, funding: 1 }, // +100 gross
  { id: 'c2', pair: 'ETHUSDT', market: 'perp', side: 'short', leverage: 5, datetime: '2025-01-15T10:00', closedAt: '2025-01-15T11:00', entry: 2500, exit: 2550, qty: 1, fees: 2.5, funding: 0 }, // −50 gross
  { id: 'c3', pair: 'SOLUSDT', market: 'spot', side: 'long', datetime: '2025-01-28T10:00', entry: 200, qty: 2, fees: 0.4 }, // open
];

test('balance = start + deposits − withdrawals ± transfers + net P&L − fees − funding', () => {
  const acc = cryptoAccount();
  const computed = T.computeCryptoTrades(cryptoTrades);
  const l = T.ledger(acc, computed);
  close(l.realized, 50);
  close(l.fees, 4 + 2.5 + 0.4, 1e-9); // the open position's entry fee is already paid
  close(l.funding, 1);
  close(l.netPnl, 50 - 6.9 - 1); // 42.1, trading only
  close(l.deposits, 500);
  close(l.withdrawals, 200);
  close(l.transfersOut, 100);
  close(l.balance, 1000 + 500 - 200 - 100 + 42.1);
  close(l.balanceChange, 242.1, 1e-9); // cash flow included
  close(l.roi, 42.1 / 1500, 1e-9); // P&L on the money put in
  assert.equal(l.open, 1);
  assert.equal(l.closed, 2);
  close(l.marginUsed, 400);
});

test('deposits and withdrawals are not profit: P&L stats ignore them', () => {
  const plain = A.makeAccount({ id: 'x', type: 'crypto', startBalance: 1000 });
  const busy = Object.assign({}, plain, { cashflow: [{ type: 'deposit', amount: 5000, datetime: '2025-01-02T00:00' }, { type: 'withdrawal', amount: -3000, datetime: '2025-01-03T00:00' }] });
  const computed = T.computeCryptoTrades(cryptoTrades.slice(0, 2));
  assert.equal(T.ledger(busy, computed).netPnl, T.ledger(plain, computed).netPnl);
  assert.equal(T.cryptoStats(computed).netPnl, T.ledger(plain, computed).realized - 6.5 - 1);
  close(T.ledger(busy, computed).balance - T.ledger(plain, computed).balance, 2000);
});

test('adjust balance logs the difference so the app matches the exchange', () => {
  const acc = cryptoAccount();
  const computed = T.computeCryptoTrades(cryptoTrades);
  const before = T.ledger(acc, computed).balance;
  const diff = T.adjustmentFor(before, 1230);
  close(diff, 1230 - before);
  const flow = T.makeFlow({ type: 'adjustment', amount: diff, datetime: '2025-01-31T20:00', reported: 1230 });
  const after = T.ledger(Object.assign({}, acc, { cashflow: acc.cashflow.concat(flow) }), computed);
  close(after.balance, 1230);
  close(after.netPnl, T.ledger(acc, computed).netPnl, 1e-9);
  close(after.adjustments, diff);
  assert.equal(T.adjustmentFor(1000, ''), null);
});

test('makeFlow signs amounts by type', () => {
  assert.equal(T.makeFlow({ type: 'deposit', amount: -50 }).amount, 50);
  assert.equal(T.makeFlow({ type: 'withdrawal', amount: 50 }).amount, -50);
  assert.equal(T.makeFlow({ type: 'transfer', amount: -20, peerId: 'p' }).amount, -20);
  assert.equal(T.makeFlow({ type: 'weird', amount: 5 }).type, 'deposit');
});

test('balance curve marks cash flow, and its drawdown ignores withdrawals', () => {
  const acc = A.makeAccount({
    id: 'a', type: 'crypto', startBalance: 1000, startDate: '2025-01-01',
    cashflow: [{ id: 'w', type: 'withdrawal', amount: -500, datetime: '2025-01-03T00:00' }, { id: 'd', type: 'deposit', amount: 300, datetime: '2025-01-05T00:00' }],
  });
  const trades = T.computeCryptoTrades([
    { id: 't1', pair: 'BTCUSDT', market: 'spot', side: 'long', datetime: '2025-01-02T10:00', entry: 100, exit: 120, qty: 10 }, // +200 → 1,200 peak
    { id: 't2', pair: 'BTCUSDT', market: 'spot', side: 'long', datetime: '2025-01-04T10:00', entry: 100, exit: 90, qty: 7 }, // −70
  ]);
  const c = T.balanceCurve(acc, trades);
  assert.deepEqual(c.points.map((p) => p.kind), ['start', 'trade', 'withdrawal', 'trade', 'deposit']);
  assert.deepEqual(c.points.map((p) => p.bal), [1000, 1200, 700, 630, 930]);
  close(c.maxDD, 70, 1e-9, 'only the losing trade, not the withdrawal');
  close(c.maxDDPct, 70 / 700);
  close(c.final, T.ledger(acc, trades).balance);
});

test('several crypto accounts add up; a transfer between them nets out', () => {
  const a = A.makeAccount({ id: 'a', type: 'crypto', startBalance: 1000, cashflow: [{ type: 'transfer', amount: -250, peerId: 'b', transferId: 'x' }] });
  const b = A.makeAccount({ id: 'b', type: 'crypto', startBalance: 500, cashflow: [{ type: 'transfer', amount: 250, peerId: 'a', transferId: 'x' }] });
  const both = T.ledger([a, b], []);
  close(both.balance, 1500);
  close(both.netFlow, 0);
  close(T.ledger(a, []).balance, 750);
  close(T.ledger(b, []).balance, 750);
});

test('stats and breakdowns by coin, side and leverage', () => {
  const computed = T.computeCryptoTrades(cryptoTrades);
  const s = T.cryptoStats(computed);
  assert.equal(s.n, 2, 'open positions are not in the stats');
  assert.equal(s.wins, 1);
  assert.equal(s.losses, 1);
  close(s.avgLeverage, 7.5);
  assert.deepEqual(T.byCoin(computed.filter((t) => !t.open)).map((g) => g.key), ['BTC', 'ETH']);
  assert.deepEqual(T.bySide(computed.filter((t) => !t.open)).map((g) => g.label), ['Long', 'Short']);
  assert.deepEqual(T.byLeverage(computed.filter((t) => !t.open)).map((g) => g.label), ['2–5x', '6–10x']);
  assert.deepEqual([1, 2, 5, 6, 10, 11, 25, 51, 125].map(T.leverageBucket), ['1x', '2–5x', '2–5x', '6–10x', '6–10x', '11–20x', '21–50x', '51x+', '51x+']);
});

test('validateTrade catches the usual mistakes', () => {
  const ok = { pair: 'BTCUSDT', market: 'perp', side: 'long', leverage: 10, datetime: '2025-01-02T10:00', entry: 100, qty: 1, stop: 95 };
  assert.deepEqual(T.validateTrade(ok), []);
  assert.match(T.validateTrade(Object.assign({}, ok, { leverage: 200 })).join(), /1–125x/);
  assert.match(T.validateTrade(Object.assign({}, ok, { stop: 105 })).join(), /below the entry/);
  assert.match(T.validateTrade(Object.assign({}, ok, { qty: 0 })).join(), /quantity/);
});

/* ------------------------------------------------------------------ */
/* Pairs                                                               */
/* ------------------------------------------------------------------ */

test('pairs: normalize anything people type, split base and quote', () => {
  assert.equal(T.normalizePair('btc/usdt'), 'BTCUSDT');
  assert.equal(T.normalizePair('BINANCE:SOLUSDT.P'), 'SOLUSDT');
  assert.equal(T.normalizePair('ETH-USDT-SWAP'), 'ETHUSDT');
  assert.equal(T.normalizePair('BTC/USDT:USDT'), 'BTCUSDT');
  assert.equal(T.normalizePair('doge'), 'DOGEUSDT');
  assert.equal(T.normalizePair('BTC/USD'), 'BTCUSD');
  assert.deepEqual(T.parsePair('ETHBTC'), { pair: 'ETHBTC', base: 'ETH', quote: 'BTC' });
  assert.deepEqual(T.parsePair('PEPEFDUSD'), { pair: 'PEPEFDUSD', base: 'PEPE', quote: 'FDUSD' });
  assert.deepEqual(T.coinOf('1000PEPE'), { coin: 'PEPE', mult: 1000 });
  assert.equal(T.priceSymbol('BTCUSD'), 'BTCUSDT');
});

/* ------------------------------------------------------------------ */
/* Secret guard                                                        */
/* ------------------------------------------------------------------ */

test('looksLikeSecret refuses seed phrases, private keys and API secrets', () => {
  const seed = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
  assert.equal(T.looksLikeSecret(seed), true);
  assert.equal(T.looksLikeSecret('my seed: ' + seed.split(' ').map((w, i) => i + 1 + '. ' + w).join(' ')), true, 'numbered list');
  assert.equal(T.looksLikeSecret('Abandon Ability Able About Above Absent Absorb Abstract Absurd Abuse Access Accident'), true);
  assert.equal(T.looksLikeSecret('0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318'), true, 'EVM private key');
  assert.equal(T.looksLikeSecret('5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ'), true, 'WIF key');
  assert.equal(T.looksLikeSecret('secret=Hk3jP9xQ2mN7vB4cL8wR1tY6uI0oA5sD'), true, 'API secret');
  assert.equal(T.looksLikeSecret('xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi'), true);
});

test('looksLikeSecret lets normal trading notes, links and tx hashes through', () => {
  const ok = [
    '',
    'BTC Long - Retest Entry',
    'Waited for the retest of the range high, entered on the reclaim, took partials at 2R.',
    'swept the lows then reclaimed vwap, strong volume, held into the close and trailed',
    'https://www.tradingview.com/x/AbCdEf12/',
    'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view',
    'Deposit txid 3a1b2c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f809',
    'Bybit UID 123456789, sub-account "scalps"',
  ];
  for (const s of ok) assert.equal(T.looksLikeSecret(s), false, s);
});

/* ------------------------------------------------------------------ */
/* CSV import                                                          */
/* ------------------------------------------------------------------ */

function csv(text) {
  return C.toRecords(C.parseCSV(text));
}

test('Bybit closed P&L: closing side, UTC times and Bybit’s own net P&L', () => {
  const { headers, records } = csv(
    'Contracts,Closing Direction,Qty,Entry Price,Exit Price,Closed P&L,Opening Fee,Closing Fee,Funding Fee,Exit Type,Trade Time(UTC+0)\n' +
      'BTCUSDT,Sell,0.010,60000,61000,9.2,0.33,0.34,0.13,Trade,2025-03-01 14:05:09\n' +
      'ETHUSDT,Buy,0.5,3000,3030,-15.83,0.825,0.8333,0.1717,Trade,2025-03-02 08:00:00\n'
  );
  assert.equal(T.detectCryptoFormat(headers), 'bybitClosed');
  const map = T.guessCryptoMapping('bybitClosed', headers);
  assert.equal(map.side, 'Closing Direction');
  assert.equal(map.time, 'Trade Time(UTC+0)');
  const r = T.importRecords('bybitClosed', records, map, { leverage: 20 });
  assert.equal(r.errors.length, 0);
  const [a, b] = r.trades;
  assert.equal(a.side, 'long', 'a closing Sell means the position was long');
  assert.equal(b.side, 'short');
  assert.equal(a.leverage, 20);
  close(a.fees, 0.67);
  const ca = T.computeCryptoTrade(a);
  const cb = T.computeCryptoTrade(b);
  close(ca.netUsd, 9.2);
  close(cb.netUsd, -15.83);
  // 14:05 UTC is stored in local time.
  assert.equal(a.closedAt, localStamp(new Date(Date.UTC(2025, 2, 1, 14, 5))));
});

test('Binance futures fills are paired into round trips (newest-first file, partial fills, a flip)', () => {
  const { headers, records } = csv(
    'Date(UTC),Symbol,Side,Price,Quantity,Amount,Fee,Fee Coin,Realized Profit,Quote Asset\n' +
      '2025-03-01 12:00:05,BTCUSDT,BUY,61000,0.03,1830,0.73,USDT,30,USDT\n' + // flip: closes 0.02 short, opens 0.01 long
      '2025-03-01 11:00:00,BTCUSDT,SELL,62500,0.01,625,0.25,USDT,0,USDT\n' +
      '2025-03-01 10:00:00,BTCUSDT,SELL,62000,0.01,620,0.25,USDT,0,USDT\n' +
      '2025-02-28 09:30:10,ETHUSDT,SELL,3100,1,3100,1.2,USDT,100,USDT\n' +
      '2025-02-28 09:00:00,ETHUSDT,BUY,3000,0.6,1800,0.7,USDT,0,USDT\n' +
      '2025-02-28 09:00:00,ETHUSDT,BUY,3000,0.4,1200,0.5,USDT,0,USDT\n'
  );
  assert.equal(T.detectCryptoFormat(headers), 'binanceFutures');
  const map = T.guessCryptoMapping('binanceFutures', headers);
  assert.equal(map.time, 'Date(UTC)');
  const r = T.importRecords('binanceFutures', records, map, { leverage: 10 });
  assert.equal(r.errors.length, 0);
  assert.equal(r.trades.length, 3);
  const eth = r.trades.find((t) => t.pair === 'ETHUSDT');
  assert.equal(eth.side, 'long');
  close(eth.qty, 1);
  close(eth.entry, 3000);
  close(eth.exit, 3100);
  close(eth.fees, 2.4);
  close(T.computeCryptoTrade(eth).netUsd, 100 - 2.4);
  const [short, rest] = r.trades.filter((t) => t.pair === 'BTCUSDT');
  assert.equal(short.side, 'short');
  close(short.qty, 0.02);
  close(short.entry, 62250);
  close(short.exit, 61000);
  close(short.fees, 0.25 + 0.25 + 0.73 * (2 / 3));
  assert.equal(rest.side, 'long');
  assert.equal(rest.exit, null, 'the flipped remainder is still open');
  close(rest.qty, 0.01);
  close(rest.fees, 0.73 / 3);
  assert.equal(r.open, 1);
});

test('Binance spot fills with unit suffixes; fees in the base coin are converted', () => {
  const { headers, records } = csv(
    'Date(UTC),Pair,Side,Price,Executed,Amount,Fee\n' +
      '2025-01-03 10:00:00,SOLUSDT,SELL,120,10SOL,1200USDT,1.2USDT\n' +
      '2025-01-02 10:00:00,SOLUSDT,BUY,100,10SOL,1000USDT,0.01SOL\n' +
      '2025-01-01 10:00:00,ETHUSDT,SELL,3000,0.5ETH,1500USDT,0.0005BNB\n' // nothing bought before: skipped
  );
  assert.equal(T.detectCryptoFormat(headers), 'binanceSpot');
  const r = T.importRecords('binanceSpot', records, T.guessCryptoMapping('binanceSpot', headers), {});
  assert.equal(r.trades.length, 1);
  assert.equal(r.unmatched, 1);
  assert.equal(r.feeUnconverted, 1, 'BNB fee cannot be converted');
  const sol = r.trades[0];
  assert.equal(sol.market, 'spot');
  assert.equal(sol.leverage, 1);
  close(sol.fees, 0.01 * 100 + 1.2);
  close(T.computeCryptoTrade(sol).netUsd, 200 - 2.2);
});

test('Bybit trade history: funding rows are added to the open position', () => {
  const { headers, records } = csv(
    'Contracts,Side,Filled Qty,Filled Price,Trading Fee,Exec Type,Transaction Time\n' +
      'SOLUSDT,Buy,10,150,0.825,Trade,2025-04-01 08:00:00\n' +
      'SOLUSDT,Sell,0,0,0.4,Funding,2025-04-01 16:00:00\n' +
      'SOLUSDT,Sell,10,155,0.8525,Trade,2025-04-02 09:00:00\n'
  );
  assert.equal(T.detectCryptoFormat(headers), 'bybitTrades');
  const r = T.importRecords('bybitTrades', records, T.guessCryptoMapping('bybitTrades', headers), { market: 'perp', leverage: 5 });
  assert.equal(r.trades.length, 1);
  const t = r.trades[0];
  close(t.funding, 0.4);
  close(t.fees, 1.6775);
  close(T.computeCryptoTrade(t).netUsd, 50 - 1.6775 - 0.4);
});

test('generic CSV reads a Notion-style journal (P&L without an exit price)', () => {
  const { headers, records } = csv(
    'Trade,Date,Instrument,Direction,Entry Price,Stop Price,R:R,Outcome,P&L,Confluences,Notes\n' +
      'BTC Long - Retest Entry,"July 5, 2026",BTC/USD,Long,108500,106800,2.5,Win,420,"Retest, HTF trend",Clean reclaim\n'
  );
  const map = T.guessCryptoMapping('generic', headers);
  assert.equal(map.pair, 'Instrument');
  assert.equal(map.pnl, 'P&L');
  assert.equal(map.title, 'Trade');
  const r = T.importRecords('generic', records, map, { market: 'perp', leverage: 10 });
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  const t = r.trades[0];
  assert.equal(t.pair, 'BTCUSD');
  assert.equal(t.side, 'long');
  assert.equal(t.datetime.slice(0, 10), '2026-07-05');
  assert.equal(t.notes, 'BTC Long - Retest Entry — Clean reclaim');
  assert.equal(t.setup, 'Retest, HTF trend');
  const c = T.computeCryptoTrade(t);
  assert.equal(c.open, false);
  close(c.netUsd, 420);
  assert.equal(c.outcome, 'WIN');

  // With a quantity the exit price is worked out from the P&L.
  const r2 = T.importRecords('generic', [{ Date: '2025-01-02 10:00', Pair: 'ETHUSDT', Side: 'short', Entry: '3000', Qty: '2', PnL: '50', Fees: '2' }], { datetime: 'Date', pair: 'Pair', side: 'Side', entry: 'Entry', qty: 'Qty', pnl: 'PnL', fees: 'Fees' }, { market: 'perp' });
  close(r2.trades[0].exit, 3000 - 52 / 2);
  close(T.computeCryptoTrade(r2.trades[0]).netUsd, 50);
});

test('imports drop a note that looks like a secret, and duplicates have a stable key', () => {
  const r = T.importRecords('generic', [{ d: '2025-01-02 10:00', p: 'BTCUSDT', s: 'long', e: '100', x: '110', q: '1', n: 'abandon ability able about above absent absorb abstract absurd abuse access accident' }], { datetime: 'd', pair: 'p', side: 's', entry: 'e', exit: 'x', qty: 'q', notes: 'n' }, {});
  assert.equal(r.trades[0].notes, '');
  const t = r.trades[0];
  assert.equal(T.cryptoTradeKey(t), T.cryptoTradeKey(Object.assign({}, t, { qty: '1.0', entry: 100.0 })));
});

/* ------------------------------------------------------------------ */
/* Storage schema 2 -> 3 and backups                                   */
/* ------------------------------------------------------------------ */

const S = require('../app/js/stats.js');

/** What a phone on the accounts version (schema 2) has stored. */
function v2Storage() {
  const m = A.migrate({ trades: S.generateSampleTrades(6, { seed: 11, endDate: '2025-03-01' }).concat([
    { id: 'real1', datetime: '2025-02-03T09:45', instrument: 'MNQ', side: 'long', contracts: 5, entry: 21000, stop: 20982, exit: 21054, setup: 'ORB', notes: '', mfe: null, movedToBE: false },
  ]) });
  const accounts = m.accounts.concat(A.makeAccount({ id: 'apex', name: 'Apex 50K', type: 'evaluation', firm: 'Apex', rules: { maxDrawdown: 2500, ddType: 'intraday', profitTarget: 3000, dailyLossLimit: 0 } }, 2));
  return JSON.parse(JSON.stringify({ schema: 2, accounts, trades: m.trades }));
}

test('schema 2 -> 3 leaves accounts and futures trades exactly as they were', () => {
  const v2 = v2Storage();
  const before = JSON.stringify(v2);
  const m = A.migrateStorage(v2);
  assert.equal(JSON.stringify(v2), before, 'input untouched');
  assert.equal(m.schema, 3);
  assert.equal(A.STORAGE_SCHEMA, 3);
  assert.equal(A.SCHEMA_VERSION, 2, 'the accounts/trades layout itself did not change');
  assert.equal(JSON.stringify(m.accounts), JSON.stringify(v2.accounts), 'same accounts, same fields, same order');
  assert.equal(JSON.stringify(m.trades), JSON.stringify(v2.trades), 'same trades');
  assert.deepEqual(m.ctrades, []);
  assert.equal(m.report.from, 2);
  assert.equal(m.report.to, 3);
  assert.equal(m.report.main + m.report.sample, 0, 'nothing re-homed');
  // Running it again changes nothing.
  const again = A.migrateStorage(Object.assign({}, m, { schema: 3 }));
  assert.equal(JSON.stringify(again.accounts), JSON.stringify(m.accounts));
  assert.equal(JSON.stringify(again.trades), JSON.stringify(m.trades));
});

test('schema 1 -> 3 runs the accounts step first', () => {
  const v1 = [{ id: 'm1', datetime: '2025-02-03T09:45', instrument: 'MNQ', side: 'long', contracts: 1, entry: 1, exit: 2 }];
  const m = A.migrateStorage({ schema: 0, trades: v1 });
  assert.equal(m.schema, 3);
  assert.equal(m.report.from, 1);
  assert.deepEqual(m.accounts.map((a) => a.name), ['Main', 'Sample']);
  assert.equal(m.trades[0].accountId, 'acc-main');
});

test('a crypto trade whose account is gone is kept in a crypto account', () => {
  const m = A.migrateStorage({ schema: 3, accounts: [A.makeAccount({ id: 'main', name: 'Main' })], trades: [], ctrades: [{ id: 'c', accountId: 'gone', pair: 'BTCUSDT', datetime: '2025-01-02T10:00', entry: 1 }] }, { uid: () => 'z' });
  const home = m.accounts.find((a) => a.type === 'crypto');
  assert.ok(home, 'a "Crypto" account is created');
  assert.equal(home.name, 'Crypto');
  assert.equal(m.ctrades[0].accountId, home.id);
  assert.equal(m.report.rehomed, 1);
});

test('crypto account fields are normalized; other account types get none of them', () => {
  const c = A.makeAccount({ name: 'Binance', type: 'crypto', exchange: ' Binance ', currency: 'EUR', startBalance: '2500', startDate: '2025-1-1', cashflow: [{ type: 'withdrawal', amount: 100 }, null] });
  assert.equal(c.exchange, 'Binance');
  assert.equal(c.currency, 'USDT');
  assert.equal(c.startBalance, 2500);
  assert.equal(c.startDate, '');
  assert.equal(c.cashflow.length, 1);
  assert.equal(c.cashflow[0].amount, -100);
  assert.deepEqual(A.makeAccount(c), c, 'idempotent');
  const p = A.makeAccount({ name: 'Main', type: 'personal' });
  for (const k of ['exchange', 'currency', 'startBalance', 'startDate', 'cashflow']) assert.equal(k in p, false, k);
});

test('deleting a crypto account moves its trades only to another crypto account', () => {
  const accounts = [A.makeAccount({ id: 'main', name: 'Main' }), A.makeAccount({ id: 'by', name: 'Bybit', type: 'crypto' }), A.makeAccount({ id: 'bn', name: 'Binance', type: 'crypto' })];
  const state = { accounts, trades: [{ id: 'f1', accountId: 'main' }], ctrades: [{ id: 'c1', accountId: 'by' }, { id: 'c2', accountId: 'bn' }] };
  assert.throws(() => A.removeAccount(state, 'by', { trades: 'move', to: 'main' }), /another crypto account/);
  const r = A.removeAccount(state, 'by', { trades: 'move', to: 'bn' });
  assert.deepEqual(r.ctrades.map((t) => t.accountId), ['bn', 'bn']);
  assert.deepEqual(r.trades, state.trades, 'futures trades untouched');
  const d = A.removeAccount(state, 'by', { trades: 'delete' });
  assert.deepEqual(d.ctrades.map((t) => t.id), ['c2']);
  assert.throws(() => A.removeAccount(state, 'main', { trades: 'move', to: 'bn' }), /cannot move into a crypto/);
});

test('backups carry crypto accounts, their cash flow and crypto trades', () => {
  const acc = A.makeAccount({ id: 'by', name: 'Bybit', type: 'crypto', startBalance: 1000, cashflow: [{ id: 'f1', type: 'deposit', amount: 50, datetime: '2025-01-02T00:00' }] });
  const state = {
    accounts: [A.makeAccount({ id: 'main', name: 'Main' }), acc],
    trades: [{ id: 't1', accountId: 'main', datetime: '2025-01-02T09:30', entry: 1, exit: 2 }],
    ctrades: [{ id: 'c1', accountId: 'by', pair: 'BTCUSDT', datetime: '2025-01-02T10:00', entry: 100, qty: 1 }],
    settings: {},
    prop: null,
  };
  const full = JSON.parse(JSON.stringify(A.exportPayload(state, { now: 'X' })));
  assert.equal(full.schemaVersion, 2);
  assert.equal(full.storageSchema, 3);
  const back = A.readBackup(full);
  assert.deepEqual(back.ctrades, state.ctrades, 'open positions (no exit yet) survive');
  assert.deepEqual(back.accounts.find((a) => a.id === 'by').cashflow, acc.cashflow);

  const one = A.readBackup(JSON.parse(JSON.stringify(A.exportPayload(state, { accountId: 'by' }))));
  assert.equal(one.kind, 'account');
  assert.deepEqual(one.trades, []);
  assert.deepEqual(one.ctrades.map((t) => t.id), ['c1']);

  // Merge into a phone that has the same account with other cash flow: entries are combined.
  const mine = { accounts: [Object.assign({}, acc, { cashflow: [{ id: 'f2', type: 'withdrawal', amount: -10, datetime: '2025-01-03T00:00' }] })], trades: [], ctrades: [{ id: 'c0', accountId: 'by', pair: 'ETHUSDT', datetime: '2025-01-01T10:00', entry: 1, qty: 1 }] };
  const merged = A.mergeBackup(mine, one, 'merge');
  assert.deepEqual(merged.accounts[0].cashflow.map((f) => f.id), ['f2', 'f1']);
  assert.deepEqual(merged.ctrades.map((t) => t.id), ['c0', 'c1']);
  assert.deepEqual(A.mergeBackup(mine, one, 'replace').ctrades.map((t) => t.id), ['c1']);
  // A file from before crypto existed still reads, with no crypto trades.
  const old = A.readBackup({ version: 2, schemaVersion: 2, accounts: state.accounts.slice(0, 1), trades: state.trades });
  assert.deepEqual(old.ctrades, []);
});
