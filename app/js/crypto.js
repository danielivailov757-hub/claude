/*
 * crypto.js — crypto trading (spot and perpetual futures) as pure functions.
 *
 * Crypto accounts keep a starting balance and a cash-flow log (deposits, withdrawals,
 * transfers and balance adjustments). Their trades live apart from the futures trades
 * and carry a pair (BTCUSDT), a market (spot | perp), leverage, a quantity in coins,
 * fees and funding, all in the account's quote currency (USDT by default).
 *
 *   balance     = start + deposits − withdrawals ± transfers ± adjustments + net P&L
 *   net P&L     = realized gross P&L − fees − funding        (trading only, no cash flow)
 *   equity      = balance + unrealized P&L of open positions
 *
 * SECURITY: the app never asks for or stores seed phrases, private keys or API secrets.
 * looksLikeSecret() lets every text field refuse one that is pasted in by mistake.
 *
 * Browser: window.TradeCrypto. Node: module.exports (tested in tests/crypto.test.js).
 * Nothing in here touches the DOM, the network or localStorage; no function mutates its input.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./stats.js'), require('./csv.js'), require('./bip39-english.js'));
  } else root.TradeCrypto = factory(root.TradeStats, root.TradeCSV, root.TradeBIP39);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (S, C, BIP39) {
  'use strict';

  const EPS = 1e-9;
  const CURRENCIES = ['USDT', 'USD', 'USDC'];
  const MARKETS = ['spot', 'perp'];
  const MARKET_LABELS = { spot: 'Spot', perp: 'Perpetual' };
  const MAX_LEVERAGE = 125;

  /**
   * Fee rates are % of notional per side. mmr = maintenance margin rate in %.
   * Breakeven band on the FINAL net P&L: ± beUsd (quote currency) or, with beMode 'r', ± beR
   * of the initial risk (trades without a stop fall back to beUsd).
   */
  const DEFAULTS = {
    fees: { spot: { maker: 0.1, taker: 0.1 }, perp: { maker: 0.02, taker: 0.055 } },
    mmr: 0.5,
    beMode: 'usd',
    beUsd: 0.5,
    beR: 0.05,
    leverage: 10,
    riskPct: 1,
  };
  const BE_MODES = ['usd', 'r'];
  const SIZE_MODES = ['coin', 'quote', 'margin'];
  /** Funding bigger than this share of the position value is almost certainly a typo (or profit). */
  const FUNDING_WARN_SHARE = 0.01;

  const FLOW_TYPES = ['deposit', 'withdrawal', 'transfer', 'adjustment'];
  const FLOW_LABELS = { deposit: 'Deposit', withdrawal: 'Withdrawal', transfer: 'Transfer', adjustment: 'Adjustment' };

  /** Quote assets, longest first so "FDUSD" wins over "USD". */
  const QUOTES = ['FDUSD', 'USDT', 'USDC', 'BUSD', 'TUSD', 'USDE', 'DAI', 'USD', 'EUR', 'TRY', 'BRL', 'BTC', 'ETH', 'BNB'];
  const STABLES = ['USDT', 'USDC', 'BUSD', 'FDUSD', 'TUSD', 'USDE', 'DAI', 'USD'];

  /** Popular pairs for the searchable list (any other pair can be typed in). */
  const PAIRS = [
    'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'TONUSDT',
    'TRXUSDT', 'DOTUSDT', 'LTCUSDT', 'BCHUSDT', 'SUIUSDT', 'NEARUSDT', 'APTUSDT', 'ARBUSDT', 'OPUSDT', 'POLUSDT',
    'ATOMUSDT', 'INJUSDT', 'SEIUSDT', 'TIAUSDT', 'UNIUSDT', 'AAVEUSDT', 'ETCUSDT', 'FILUSDT', 'XLMUSDT', 'HBARUSDT',
    'ICPUSDT', 'RENDERUSDT', 'FETUSDT', 'TAOUSDT', 'WLDUSDT', 'ENAUSDT', 'ONDOUSDT', 'JUPUSDT', 'HYPEUSDT', 'LDOUSDT',
    'RUNEUSDT', 'STXUSDT', 'IMXUSDT', 'PEPEUSDT', 'SHIBUSDT', 'WIFUSDT', 'BONKUSDT', 'FLOKIUSDT', '1000PEPEUSDT', 'ETHBTC',
  ];

  /** CoinGecko ids for the price fallback (others are looked up by symbol search). */
  const COINGECKO_IDS = {
    BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', BNB: 'binancecoin', XRP: 'ripple', DOGE: 'dogecoin', ADA: 'cardano',
    AVAX: 'avalanche-2', LINK: 'chainlink', TON: 'the-open-network', TRX: 'tron', DOT: 'polkadot', LTC: 'litecoin',
    BCH: 'bitcoin-cash', SUI: 'sui', NEAR: 'near', APT: 'aptos', ARB: 'arbitrum', OP: 'optimism', POL: 'polygon-ecosystem-token',
    MATIC: 'matic-network', ATOM: 'cosmos', INJ: 'injective-protocol', SEI: 'sei-network', TIA: 'celestia', UNI: 'uniswap',
    AAVE: 'aave', ETC: 'ethereum-classic', FIL: 'filecoin', XLM: 'stellar', HBAR: 'hedera-hashgraph', ICP: 'internet-computer',
    RENDER: 'render-token', FET: 'fetch-ai', TAO: 'bittensor', WLD: 'worldcoin-wld', ENA: 'ethena', ONDO: 'ondo-finance',
    JUP: 'jupiter-exchange-solana', HYPE: 'hyperliquid', LDO: 'lido-dao', RUNE: 'thorchain', STX: 'blockstack',
    IMX: 'immutable-x', PEPE: 'pepe', SHIB: 'shiba-inu', WIF: 'dogwifcoin', BONK: 'bonk', FLOKI: 'floki',
    USDT: 'tether', USDC: 'usd-coin',
  };

  const LEVERAGE_BUCKETS = [
    { hi: 1, label: '1x' },
    { hi: 5, label: '2–5x' },
    { hi: 10, label: '6–10x' },
    { hi: 20, label: '11–20x' },
    { hi: 50, label: '21–50x' },
    { hi: Infinity, label: '51x+' },
  ];

  const num = (v) => S.toNum(v);
  const round8 = (x) => (x == null || !Number.isFinite(x) ? x : Math.round(x * 1e8) / 1e8);
  const abs0 = (v) => Math.abs(num(v) || 0);

  /* ------------------------------------------------------------------ */
  /* Pairs                                                               */
  /* ------------------------------------------------------------------ */

  /** "BTCUSDT" -> { pair, base: 'BTC', quote: 'USDT' }. No known quote -> quote ''. */
  function parsePair(sym) {
    const p = String(sym == null ? '' : sym).toUpperCase().replace(/[^A-Z0-9]/g, '');
    for (const q of QUOTES) if (p.length > q.length && p.endsWith(q)) return { pair: p, base: p.slice(0, -q.length), quote: q };
    return { pair: p, base: p, quote: '' };
  }

  /**
   * Any way people write a pair -> "BTCUSDT".
   * "btc/usdt", "BTC-USDT-SWAP", "BINANCE:BTCUSDT.P", "BTC/USDT:USDT", "BTCUSDT PERP", "BTC" (-> BTCUSDT).
   */
  function normalizePair(s) {
    let p = String(s == null ? '' : s).toUpperCase().trim();
    if (!p) return '';
    if (p.indexOf('/') >= 0) p = p.replace(/:.*$/, '');
    else p = p.replace(/^[A-Z0-9_]+:/, '');
    p = p.replace(/\.P$/, '').replace(/[-_ ]?(SWAP|PERPETUAL|PERP)$/, '');
    p = p.replace(/[^A-Z0-9]/g, '');
    if (p && !parsePair(p).quote) p += 'USDT';
    return p;
  }

  /** "1000PEPE" -> { coin: 'PEPE', mult: 1000 } (contracts quoted per 1000 coins). */
  function coinOf(base) {
    const m = /^(1000000|10000|1000|100)([A-Z][A-Z0-9]*)$/.exec(String(base || ''));
    return m ? { coin: m[2], mult: +m[1] } : { coin: String(base || ''), mult: 1 };
  }

  const isStable = (q) => STABLES.includes(String(q || '').toUpperCase());

  /** Symbol to ask Binance for: USD-quoted pairs are priced off their USDT pair. */
  function priceSymbol(pair) {
    const p = parsePair(pair);
    if (!p.quote) return p.pair + 'USDT';
    return p.quote === 'USD' ? p.base + 'USDT' : p.pair;
  }

  /* ------------------------------------------------------------------ */
  /* Single-trade math                                                   */
  /* ------------------------------------------------------------------ */

  function clampLeverage(v, market) {
    if (market !== 'perp') return 1;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 1) return 1;
    return Math.min(MAX_LEVERAGE, n);
  }

  /** Fees in quote currency from % rates: entry side + exit side (exit only if known). */
  function feesFromPct(entry, exit, qty, entryPct, exitPct) {
    const q = Math.abs(num(qty) || 0);
    const e = num(entry);
    const x = num(exit);
    let f = 0;
    if (e != null) f += (e * q * (num(entryPct) || 0)) / 100;
    if (x != null) f += (x * q * (num(exitPct) || 0)) / 100;
    return round8(f);
  }

  /** Default fee % for a side ('maker' | 'taker') of a market, from settings or the defaults. */
  function feeRate(settings, market, kind) {
    const f = (settings && settings.cryptoFees) || DEFAULTS.fees;
    const m = f[market === 'perp' ? 'perp' : 'spot'] || DEFAULTS.fees[market === 'perp' ? 'perp' : 'spot'];
    const v = num(m[kind === 'maker' ? 'maker' : 'taker']);
    return v == null ? DEFAULTS.fees[market === 'perp' ? 'perp' : 'spot'][kind === 'maker' ? 'maker' : 'taker'] : v;
  }

  /**
   * Approximate liquidation price of an isolated-margin perp position.
   *   long:  entry × (1 − 1/L + MMR)        short: entry × (1 + 1/L − MMR)
   * mmr in % (default 0.5). Spot positions cannot be liquidated -> null.
   * Ignores fees, tiered maintenance margin and added margin, so treat it as a guide.
   */
  function liquidationPrice(o) {
    o = o || {};
    if (o.market === 'spot') return null;
    const entry = num(o.entry);
    const L = Number(o.leverage);
    if (!(entry > 0) || !(L >= 1)) return null;
    const m = (o.mmr != null && Number.isFinite(Number(o.mmr)) ? Number(o.mmr) : DEFAULTS.mmr) / 100;
    const liq = o.side === 'short' ? entry * (1 + 1 / L - m) : entry * (1 - 1 / L + m);
    return Math.max(0, liq);
  }

  /**
   * WIN / BE / LOSS from the FINAL net P&L (after fees and funding), never from the price move.
   * opts: { beMode: 'usd' | 'r', beUsd, beR }. 'r' needs the risk in quote currency (a stop);
   * without one the quote-currency band is used. null when there is no net P&L (open).
   */
  function outcomeOf(net, riskUsd, opts) {
    opts = opts || {};
    if (net == null || !Number.isFinite(net)) return null;
    let x = net;
    let th = num(opts.beUsd);
    if (th == null || th < 0) th = DEFAULTS.beUsd;
    if (opts.beMode === 'r' && riskUsd > 0) {
      x = net / riskUsd;
      th = num(opts.beR);
      if (th == null || th < 0) th = DEFAULTS.beR;
    }
    if (Math.abs(x) <= th + EPS) return 'BE';
    return x > 0 ? 'WIN' : 'LOSS';
  }

  /**
   * Everything about one crypto trade. opts: { beMode, beUsd, beR, mmr (%) }.
   *
   * P&L comes from one of two sources:
   *  - prices (default):  gross = dir × (exit − entry) × qty   (dir +1 long, −1 short)
   *                       net   = gross − fees − funding
   *  - the exchange (t.pnlMode 'exchange'): t.pnl is the realized P&L the exchange shows and is
   *    taken as the truth. It already includes fees unless t.pnlExFees is set, in which case
   *    net = pnl − fees. Imports without an exit price use t.pnl the same way.
   * A trade with neither an exit price nor a reported P&L is an OPEN position.
   * Fees: t.feeSpec { entryPct, exitPct } recomputes them from entry and exit notional (so closing
   * a position adds the exit fee); otherwise t.fees is the total in quote currency.
   * Funding (perps only): stored signed, + paid (a cost), − received (income).
   */
  function computeCryptoTrade(t, opts) {
    opts = opts || {};
    const market = t.market === 'perp' ? 'perp' : 'spot';
    const side = t.side === 'short' ? 'short' : 'long';
    const dir = side === 'short' ? -1 : 1;
    const entry = num(t.entry);
    const exit = num(t.exit);
    const qtyRaw = num(t.qty);
    const qty = qtyRaw != null && qtyRaw > 0 ? qtyRaw : null;
    const stop = num(t.stop);
    const tp = num(t.tp);
    const lev = clampLeverage(t.leverage, market);
    const exchange = t.pnlMode === 'exchange';
    const reported = exchange || exit == null ? num(t.pnl) : null;
    const open = exit == null && reported == null;
    const fees = !exchange && t.feeSpec && entry != null && qty
      ? feesFromPct(entry, exit, qty, t.feeSpec.entryPct, t.feeSpec.exitPct)
      : Math.abs(num(t.fees) || 0);
    const funding = market === 'perp' ? num(t.funding) || 0 : 0;
    const notional = entry != null && qty ? entry * qty : null;
    const margin = notional != null ? notional / lev : null;

    let gross = null;
    let net = null;
    let pnlSource = null;
    if (reported != null) {
      // The exchange's number is the truth: fees (and funding) are inside it unless told otherwise.
      net = reported - (t.pnlExFees ? fees : 0);
      gross = net + fees + funding;
      pnlSource = exchange ? 'exchange' : 'import';
    } else if (!open && exit != null && entry != null && qty) {
      gross = dir * (exit - entry) * qty;
      net = gross - fees - funding;
      pnlSource = 'prices';
    }
    const movePct = exit != null && entry ? (dir * (exit - entry)) / entry : gross != null && notional ? gross / notional : null;
    const risk = stop != null && entry != null && stop !== entry ? Math.abs(entry - stop) : null;
    const riskUsd = risk != null && qty ? risk * qty : null;
    // r: price R (move ÷ stop distance), as for futures. netR: net P&L ÷ risk, after fees and funding.
    let r = null;
    if (!open && risk) {
      if (exit != null && pnlSource === 'prices') r = (dir * (exit - entry)) / risk;
      else if (riskUsd && gross != null) r = gross / riskUsd;
    }
    const outcome = outcomeOf(net, riskUsd, opts);
    const p = S.parseLocalDateTime(t.datetime) || {};
    const c = S.parseLocalDateTime(t.closedAt || '');
    const pp = parsePair(t.pair);
    return Object.assign({}, t, {
      kind: 'crypto',
      pair: pp.pair,
      base: pp.base,
      quote: pp.quote,
      coin: coinOf(pp.base).coin,
      instrument: pp.pair,
      market,
      side,
      dir,
      leverage: lev,
      entry,
      exit,
      qty,
      stop,
      tp,
      fees,
      funding,
      open,
      closed: !open && net != null,
      notional,
      margin,
      grossUsd: gross,
      netUsd: net,
      pnlSource,
      movePct,
      roe: net != null && margin ? net / margin : null,
      r,
      netR: net != null && riskUsd ? net / riskUsd : null,
      riskUsd,
      plannedR: tp != null && risk ? (dir * (tp - entry)) / risk : null,
      liq: liquidationPrice({ market, side, entry, leverage: lev, mmr: opts.mmr }),
      outcome,
      // summarize() reports "points"; for crypto that is the % price move.
      resultPts: movePct != null ? movePct * 100 : null,
      contracts: qty,
      date: p.date || '',
      ts: p.ts || 0,
      dow: p.dow,
      hour: p.hour,
      closeTs: c ? c.ts : p.ts || 0,
      closeDate: c ? c.date : p.date || '',
    });
  }

  /** Compute a list, sorted by close time (realized P&L lands when a position closes). */
  function computeCryptoTrades(trades, opts) {
    return (trades || [])
      .map((t, i) => Object.assign(computeCryptoTrade(t, opts), { _i: i }))
      .sort((a, b) => a.closeTs - b.closeTs || a.ts - b.ts || a._i - b._i);
  }

  /** Unrealized P&L of an open position at a price (exit fee not included). */
  function unrealizedPnl(t, price) {
    const p = num(price);
    if (!t || !t.open || p == null || t.entry == null || !t.qty) return null;
    return (t.side === 'short' ? -1 : 1) * (p - t.entry) * t.qty;
  }

  /**
   * Position size from risk.
   * o: { balance, riskPct, entry, stop, leverage, market, feePct (taker % per side, optional), mmr }
   *   risk amount = balance × risk %
   *   quantity    = risk amount / (|entry − stop| + fees per coin at entry and stop)
   *   position    = quantity × entry          margin = position / leverage
   * Returns null when the inputs are incomplete.
   */
  function positionSize(o) {
    o = o || {};
    const balance = num(o.balance);
    const riskPct = num(o.riskPct);
    const entry = num(o.entry);
    const stop = num(o.stop);
    const market = o.market === 'spot' ? 'spot' : 'perp';
    const L = clampLeverage(o.leverage == null ? 1 : o.leverage, market);
    if (!(balance > 0) || !(riskPct > 0) || !(entry > 0) || stop == null || stop < 0 || Math.abs(stop - entry) < EPS) return null;
    const side = stop < entry ? 'long' : 'short';
    const dist = Math.abs(entry - stop);
    const feePct = Math.max(0, num(o.feePct) || 0);
    const feePerCoin = ((entry + stop) * feePct) / 100;
    const riskAmt = (balance * riskPct) / 100;
    const qty = riskAmt / (dist + feePerCoin);
    const notional = qty * entry;
    const margin = notional / L;
    const liq = liquidationPrice({ market, side, entry, leverage: L, mmr: o.mmr });
    return {
      side,
      riskAmt,
      dist,
      distPct: dist / entry,
      qty,
      notional,
      margin,
      leverage: L,
      liq,
      feesEst: feePerCoin * qty,
      stopBeyondLiq: liq != null && (side === 'long' ? liq >= stop : liq <= stop),
      marginTooBig: margin > balance + EPS,
      minLeverage: notional / balance,
    };
  }

  /**
   * Coins from what the size field holds. mode: 'coin' (quantity), 'quote' (position value)
   * or 'margin' (position value ÷ leverage, perps). null when it cannot be worked out yet.
   */
  function qtyFromSize(mode, size, entry, leverage, market) {
    const v = num(size);
    if (v == null || !(v > 0)) return null;
    if (mode !== 'quote' && mode !== 'margin') return v;
    const e = num(entry);
    if (!(e > 0)) return null;
    const L = mode === 'margin' ? clampLeverage(leverage, market) : 1;
    return (v * L) / e;
  }

  /** The three ways to read a size: { qty (coins), value (qty × entry), margin (value ÷ leverage) }. */
  function sizeViews(qty, entry, leverage, market) {
    const q = num(qty);
    const e = num(entry);
    if (!(q > 0) || !(e > 0)) return { qty: q > 0 ? q : null, value: null, margin: null };
    const value = q * e;
    return { qty: q, value, margin: value / clampLeverage(leverage, market) };
  }

  /** True when the funding on a computed trade is more than 1% of the position value. */
  function fundingLooksWrong(c) {
    if (!c || c.market !== 'perp' || !c.funding || !(c.notional > 0)) return false;
    return Math.abs(c.funding) > FUNDING_WARN_SHARE * c.notional + EPS;
  }

  /** Problems that block saving a trade from the form (strings). */
  function validateTrade(t) {
    const errs = [];
    const exchange = t.pnlMode === 'exchange';
    if (!parsePair(t.pair).pair) errs.push('Pick a coin / pair');
    if (!S.parseLocalDateTime(t.datetime)) errs.push('Set the date and time');
    if (exchange) {
      if (num(t.pnl) == null) errs.push('Enter the realized P&L the exchange shows');
      if (t.entry != null && t.entry !== '' && !(num(t.entry) > 0)) errs.push('Entry price must be above 0');
    } else {
      if (!(num(t.entry) > 0)) errs.push('Entry price must be above 0');
      if (!(num(t.qty) > 0) && !(t.exit == null && num(t.pnl) != null)) errs.push('Enter the quantity or the position size');
    }
    if (t.exit != null && t.exit !== '' && !(num(t.exit) > 0)) errs.push('Exit price must be above 0');
    if (t.market === 'perp') {
      const L = Number(t.leverage);
      if (!(L >= 1 && L <= MAX_LEVERAGE)) errs.push('Leverage must be 1–' + MAX_LEVERAGE + 'x');
    }
    const e = num(t.entry);
    const s = num(t.stop);
    if (s != null && e != null) {
      if (s <= 0) errs.push('Stop must be above 0');
      else if (t.side === 'short' ? s <= e : s >= e) errs.push(t.side === 'short' ? 'A short needs its stop above the entry' : 'A long needs its stop below the entry');
    }
    return errs;
  }

  /* ------------------------------------------------------------------ */
  /* Balance and cash flow                                               */
  /* ------------------------------------------------------------------ */

  /** A clean cash-flow entry. amount is signed: + into the account, − out of it. */
  function makeFlow(f, uid) {
    f = f || {};
    const type = FLOW_TYPES.includes(f.type) ? f.type : 'deposit';
    let amount = num(f.amount) || 0;
    if (type === 'deposit') amount = Math.abs(amount);
    if (type === 'withdrawal') amount = -Math.abs(amount);
    const out = {
      id: String(f.id || (uid ? uid() : 'f-' + Date.now().toString(36))),
      datetime: S.parseLocalDateTime(f.datetime) ? String(f.datetime).slice(0, 16) : '',
      type,
      amount: round8(amount),
      note: String(f.note == null ? '' : f.note),
    };
    if (type === 'transfer') {
      if (f.peerId) out.peerId = String(f.peerId);
      if (f.peerName) out.peerName = String(f.peerName);
      if (f.transferId) out.transferId = String(f.transferId);
    }
    if (type === 'adjustment' && f.reported != null && Number.isFinite(Number(f.reported))) out.reported = Number(f.reported);
    return out;
  }

  /**
   * Money in and out of one or more crypto accounts, and the balance.
   * computed: computeCryptoTrades() of the same accounts' trades (open ones included:
   * their fees and funding are already paid).
   * Deposits, withdrawals, transfers and adjustments never count as P&L.
   */
  function ledger(accounts, computed) {
    const list = Array.isArray(accounts) ? accounts : accounts ? [accounts] : [];
    let start = 0, deposits = 0, withdrawals = 0, transfersIn = 0, transfersOut = 0, adjustments = 0;
    for (const a of list) {
      start += num(a.startBalance) || 0;
      for (const f of a.cashflow || []) {
        const v = num(f.amount) || 0;
        if (f.type === 'deposit') deposits += Math.abs(v);
        else if (f.type === 'withdrawal') withdrawals += Math.abs(v);
        else if (f.type === 'transfer') {
          if (v >= 0) transfersIn += v;
          else transfersOut -= v;
        } else adjustments += v;
      }
    }
    let realized = 0, fees = 0, funding = 0, closed = 0, open = 0, marginUsed = 0, openNotional = 0;
    for (const t of computed || []) {
      fees += t.fees || 0;
      funding += t.funding || 0;
      if (t.open) {
        open++;
        marginUsed += t.margin || 0;
        openNotional += t.notional || 0;
      } else if (t.grossUsd != null) {
        closed++;
        realized += t.grossUsd;
      }
    }
    const netPnl = realized - fees - funding;
    const cashIn = deposits + transfersIn;
    const cashOut = withdrawals + transfersOut;
    const balance = start + cashIn - cashOut + adjustments + netPnl;
    const capital = start + cashIn;
    return {
      start,
      deposits,
      withdrawals,
      transfersIn,
      transfersOut,
      adjustments,
      netFlow: cashIn - cashOut,
      realized,
      fees,
      funding,
      netPnl,
      balance,
      balanceChange: balance - start,
      capital,
      roi: capital > 0 ? netPnl / capital : null,
      closed,
      open,
      marginUsed,
      openNotional,
    };
  }

  /** Unrealized P&L of open positions. prices: { [pair]: number }. */
  function unrealized(computed, prices) {
    let total = 0;
    let priced = 0;
    let missing = 0;
    const byId = {};
    for (const t of computed || []) {
      if (!t.open) continue;
      const u = unrealizedPnl(t, prices && prices[t.pair]);
      if (u == null) {
        missing++;
        continue;
      }
      byId[t.id] = u;
      total += u;
      priced++;
    }
    return { total, priced, missing, byId };
  }

  /** Adjustment that makes the app's balance equal what the exchange shows (0 = already matches). */
  function adjustmentFor(currentBalance, reported) {
    const r = num(reported);
    if (r == null) return null;
    return round8(r - (num(currentBalance) || 0));
  }

  /**
   * Balance over time with cash-flow markers, and a drawdown that ignores cash flow:
   * a withdrawal lowers the balance but is not a loss, a deposit is not a recovery.
   * Returns { points: [{ ts, bal, kind, amount, id }], maxDD, maxDDPct, final }.
   * kind: 'start' | 'trade' | 'cost' (fees/funding of an open position) | deposit | withdrawal | transfer | adjustment.
   */
  function balanceCurve(accounts, computed) {
    const list = Array.isArray(accounts) ? accounts : accounts ? [accounts] : [];
    let start = 0;
    let startTs = Infinity;
    const events = [];
    for (const a of list) {
      start += num(a.startBalance) || 0;
      const sd = S.parseLocalDateTime(a.startDate);
      if (sd && sd.ts < startTs) startTs = sd.ts;
      for (const f of a.cashflow || []) {
        const p = S.parseLocalDateTime(f.datetime);
        events.push({ ts: p ? p.ts : 0, flow: true, kind: f.type, amount: num(f.amount) || 0, id: f.id, order: 0 });
      }
    }
    for (const t of computed || []) {
      if (t.open) {
        const cost = (t.fees || 0) + (t.funding || 0);
        if (cost) events.push({ ts: t.ts, flow: false, kind: 'cost', amount: -cost, id: t.id, order: 1 });
      } else if (t.netUsd != null) events.push({ ts: t.closeTs, flow: false, kind: 'trade', amount: t.netUsd, id: t.id, order: 1 });
    }
    events.forEach((e, i) => (e.i = i));
    events.sort((a, b) => a.ts - b.ts || a.order - b.order || a.i - b.i);
    if (events.length && events[0].ts < startTs) startTs = events[0].ts;
    const points = [{ ts: Number.isFinite(startTs) ? startTs : 0, bal: start, kind: 'start', amount: start, id: null }];
    let bal = start;
    let peak = start;
    let maxDD = 0;
    let maxDDPct = 0;
    for (const e of events) {
      bal += e.amount;
      if (e.flow) {
        peak += e.amount;
        if (peak < bal) peak = bal;
      } else {
        if (bal > peak) peak = bal;
        const dd = peak - bal;
        if (dd > maxDD) maxDD = dd;
        if (peak > 0 && dd / peak > maxDDPct) maxDDPct = dd / peak;
      }
      points.push({ ts: e.ts, bal, kind: e.kind, amount: e.amount, id: e.id });
    }
    return { points, maxDD, maxDDPct, final: bal };
  }

  /* ------------------------------------------------------------------ */
  /* Statistics and breakdowns                                           */
  /* ------------------------------------------------------------------ */

  function group(trades, keyFn, labelFn) {
    const m = new Map();
    for (const t of trades) {
      const k = keyFn(t);
      if (k == null) continue;
      let g = m.get(k);
      if (!g) {
        g = { key: k, label: labelFn ? labelFn(k) : String(k), count: 0, net: 0, wins: 0, losses: 0, bes: 0 };
        m.set(k, g);
      }
      g.count++;
      g.net += t.netUsd;
      if (t.outcome === 'WIN') g.wins++;
      else if (t.outcome === 'LOSS') g.losses++;
      else g.bes++;
    }
    const out = Array.from(m.values());
    for (const g of out) g.winPct = g.count ? g.wins / g.count : 0;
    return out;
  }

  function leverageBucket(lev) {
    const L = Number(lev) || 1;
    for (const b of LEVERAGE_BUCKETS) if (L <= b.hi + EPS) return b.label;
    return LEVERAGE_BUCKETS[LEVERAGE_BUCKETS.length - 1].label;
  }

  const byCoin = (closed) => group(closed, (t) => t.coin || t.base, null).sort((a, b) => b.net - a.net);
  const bySide = (closed) =>
    group(closed, (t) => t.side, (k) => (k === 'short' ? 'Short' : 'Long')).sort((a, b) => (a.key === 'long' ? -1 : 1) - (b.key === 'long' ? -1 : 1));
  const byMarket = (closed) => group(closed, (t) => t.market, (k) => MARKET_LABELS[k] || k);
  function byLeverage(closed) {
    const order = LEVERAGE_BUCKETS.map((b) => b.label);
    return group(closed, (t) => leverageBucket(t.leverage), null).sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  }

  /**
   * Dashboard numbers for a set of crypto trades. computed: computeCryptoTrades().
   * curve: optional balanceCurve() to take the cash-flow-neutral drawdown from.
   */
  function cryptoStats(computed, curve) {
    const closed = (computed || []).filter((t) => !t.open && t.netUsd != null);
    const s = S.summarize(closed, {});
    s.totalFunding = closed.reduce((n, t) => n + (t.funding || 0), 0);
    const perps = closed.filter((t) => t.market === 'perp');
    s.avgLeverage = perps.length ? S.mean(perps.map((t) => t.leverage)) : closed.length ? 1 : null;
    const roes = closed.filter((t) => t.roe != null).map((t) => t.roe);
    s.avgRoe = roes.length ? S.mean(roes) : null;
    if (curve) {
      s.maxDD = curve.maxDD;
      s.maxDDPct = curve.maxDDPct;
    }
    return s;
  }

  /* ------------------------------------------------------------------ */
  /* Secret guard                                                        */
  /* ------------------------------------------------------------------ */

  const WORDS = new Set(String(BIP39 || '').split(' ').filter(Boolean));
  const B58 = '1-9A-HJ-NP-Za-km-z';
  const RE_HEX64 = /(^|[^0-9a-fA-F])(0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])/;
  const RE_WIF = new RegExp('(^|[^' + B58 + '])[5KL][' + B58 + ']{50,51}(?![' + B58 + '])');
  const RE_XPRV = new RegExp('[xyztuv]prv[' + B58 + ']{100,}');
  const RE_B58_LONG = new RegExp('(^|[^' + B58 + '])[' + B58 + ']{85,90}(?![' + B58 + '])');
  const RE_TX = /\b(tx|txid|txn|txhash|hash|transaction)\b/i;

  /**
   * True if a text looks like a seed phrase, a private key or an API secret, so the app can
   * refuse to store it. Checks: 12+ BIP39 words in a row; 64 hex characters (unless the text
   * says it is a transaction hash); WIF and extended private keys; long base58 secrets;
   * any 32+ character token mixing letters and digits (API keys). Links are ignored.
   */
  function looksLikeSecret(text) {
    const s = String(text == null ? '' : text);
    if (!s.trim()) return false;
    const plain = s.replace(/https?:\/\/\S+/gi, ' ');
    const tx = RE_TX.test(plain);
    if (!tx && RE_HEX64.test(plain)) return true;
    if (RE_WIF.test(plain) || RE_XPRV.test(plain) || RE_B58_LONG.test(plain)) return true;
    for (const tok of plain.split(/[\s,;:'"`()[\]{}<>|]+/)) {
      if (tok.length < 32 || !/^[A-Za-z0-9_\-+/=.]+$/.test(tok) || !/[0-9]/.test(tok) || !/[A-Za-z]/.test(tok)) continue;
      if (tx && /^(0x)?[0-9a-fA-F]+$/.test(tok)) continue;
      return true;
    }
    if (WORDS.size) {
      let run = 0;
      for (const w of plain.toLowerCase().split(/[^a-z]+/)) {
        if (!w) continue;
        if (WORDS.has(w)) {
          if (++run >= 12) return true;
        } else run = 0;
      }
    }
    return false;
  }

  const SECRET_MESSAGE = 'That looks like a seed phrase, private key or API secret. This app never needs one — never store it here.';

  /* ------------------------------------------------------------------ */
  /* CSV import: Bybit, Binance and generic                              */
  /* ------------------------------------------------------------------ */

  function norm(h) {
    return String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  /**
   * Formats. kind 'trips': one row per closed position. kind 'fills': one row per fill;
   * fills are paired into round trips (flat -> flat) per symbol and position side.
   * utc: the exchange writes times in UTC (converted to local time on import).
   */
  const CRYPTO_FORMATS = {
    bybitClosed: {
      label: 'Bybit · Closed P&L',
      hint: 'Bybit → Orders → Derivatives → Closed P&L → Export. One row per closed position. Net P&L is Bybit’s own Closed P&L (after fees and funding).',
      kind: 'trips',
      market: 'perp',
      utc: true,
      fields: [
        { key: 'pair', label: 'Contract / symbol', required: true, aliases: ['contracts', 'contract', 'symbol', 'market', 'instrument', 'pair', 'ticker'] },
        { key: 'side', label: 'Closing side (Sell = was long)', required: true, aliases: ['closingdirection', 'closedirection', 'direction', 'side', 'tradetype', 'positionside'] },
        { key: 'qty', label: 'Qty', required: true, aliases: ['qty', 'quantity', 'closedqty', 'closedsize', 'orderquantity', 'size', 'filledqty'] },
        { key: 'entry', label: 'Entry price', required: true, aliases: ['entryprice', 'avgentryprice', 'averageentryprice', 'entry'] },
        { key: 'exit', label: 'Exit price', required: true, aliases: ['exitprice', 'avgexitprice', 'averageexitprice', 'exit'] },
        { key: 'pnl', label: 'Closed P&L', aliases: ['closedpnl', 'closedpl', 'realizedpnl', 'realisedpnl', 'realizedpl', 'pnl', 'pl'] },
        { key: 'time', label: 'Close time', required: true, aliases: ['tradetimeutc0', 'tradetime', 'closetime', 'closedtime', 'updatedtime', 'updatetime', 'transactiontime', 'time', 'createtime', 'createdtime', 'date'] },
        { key: 'opened', label: 'Open time (optional)', aliases: ['opentime', 'openedtime', 'entrytime', 'positionopentime'] },
        { key: 'openFee', label: 'Opening fee (optional)', aliases: ['openingfee', 'openfee'] },
        { key: 'closeFee', label: 'Closing fee (optional)', aliases: ['closingfee', 'closefee'] },
        { key: 'fundingFee', label: 'Funding (optional)', aliases: ['fundingfee', 'fundingfees', 'funding'] },
        { key: 'leverage', label: 'Leverage (optional)', aliases: ['leverage', 'lev'] },
      ],
    },
    bybitTrades: {
      label: 'Bybit · Trade history (fills)',
      hint: 'Bybit → Orders → Spot or Derivatives → Trade History → Export. Fills are paired into round trips; funding rows are added to their position.',
      kind: 'fills',
      utc: true,
      fields: [
        { key: 'pair', label: 'Symbol', required: true, aliases: ['contracts', 'contract', 'symbol', 'spotpairs', 'pair', 'market', 'instrument'] },
        { key: 'side', label: 'Side (Buy/Sell)', required: true, aliases: ['side', 'direction', 'tradeside', 'orderside', 'buysell'] },
        { key: 'qty', label: 'Filled qty', required: true, aliases: ['filledqty', 'execqty', 'executedqty', 'filledquantity', 'qty', 'quantity', 'tradeqty', 'filled'] },
        { key: 'price', label: 'Filled price', required: true, aliases: ['filledprice', 'execprice', 'executedprice', 'avgfilledprice', 'tradeprice', 'price', 'orderprice'] },
        { key: 'time', label: 'Time', required: true, aliases: ['transactiontime', 'tradetimeutc0', 'tradetime', 'filledtime', 'exectime', 'time', 'timestamp', 'date', 'createtime'] },
        { key: 'fee', label: 'Fee (optional)', aliases: ['tradingfee', 'tradingfees', 'execfee', 'fee', 'fees', 'feepaid'] },
        { key: 'feeCoin', label: 'Fee coin (optional)', aliases: ['feecoin', 'feecurrency', 'feeasset', 'feetoken'] },
        { key: 'execType', label: 'Exec type (optional)', aliases: ['exectype', 'transactiontype', 'tradetype', 'type'] },
        { key: 'market', label: 'Spot / perp (optional)', aliases: ['category', 'markettype', 'product'] },
      ],
    },
    binanceFutures: {
      label: 'Binance · Futures trade history',
      hint: 'Binance → Orders → Futures → Trade History → Export. Fills are paired into round trips. Funding is not in this file — add it to a trade by hand if you want it counted.',
      kind: 'fills',
      market: 'perp',
      utc: true,
      fields: [
        { key: 'time', label: 'Date (UTC)', required: true, aliases: ['dateutc', 'date', 'time', 'timeutc', 'datetime'] },
        { key: 'pair', label: 'Symbol', required: true, aliases: ['symbol', 'pair', 'contract', 'contracts'] },
        { key: 'side', label: 'Side', required: true, aliases: ['side', 'buysell', 'direction'] },
        { key: 'price', label: 'Price', required: true, aliases: ['price', 'avgprice', 'executedprice'] },
        { key: 'qty', label: 'Quantity', required: true, aliases: ['quantity', 'qty', 'executed', 'executedqty', 'filledqty'] },
        { key: 'fee', label: 'Fee (optional)', aliases: ['fee', 'commission', 'fees'] },
        { key: 'feeCoin', label: 'Fee coin (optional)', aliases: ['feecoin', 'feeasset', 'commissionasset', 'quoteasset'] },
        { key: 'posSide', label: 'Position side (hedge mode, optional)', aliases: ['positionside', 'posside'] },
      ],
    },
    binanceSpot: {
      label: 'Binance · Spot trade history',
      hint: 'Binance → Orders → Spot Order → Trade History → Export. Buys and sells are paired into round trips; coins you still hold become open spot holdings.',
      kind: 'fills',
      market: 'spot',
      utc: true,
      fields: [
        { key: 'time', label: 'Date (UTC)', required: true, aliases: ['dateutc', 'date', 'time', 'timeutc', 'datetime'] },
        { key: 'pair', label: 'Pair', required: true, aliases: ['pair', 'market', 'symbol'] },
        { key: 'side', label: 'Side', required: true, aliases: ['side', 'type', 'buysell'] },
        { key: 'price', label: 'Price', required: true, aliases: ['price', 'avgprice', 'avgtradingprice'] },
        { key: 'qty', label: 'Executed', required: true, aliases: ['executed', 'quantity', 'qty', 'filled', 'amountbase'] },
        { key: 'fee', label: 'Fee (optional)', aliases: ['fee', 'commission', 'fees'] },
        { key: 'feeCoin', label: 'Fee coin (optional)', aliases: ['feecoin', 'feeasset', 'commissionasset'] },
      ],
    },
    generic: {
      label: 'Generic CSV',
      hint: 'Any CSV with one row per trade (a journal export, a spreadsheet). Map the columns you have.',
      kind: 'trips',
      fields: [
        { key: 'datetime', label: 'Date (or date+time)', required: true, aliases: ['datetime', 'date', 'entrytime', 'opentime', 'opendate', 'entrydate', 'timestamp', 'tradedate', 'created'] },
        { key: 'time', label: 'Time (if separate column)', aliases: ['time', 'entrytimeonly', 'clock'] },
        { key: 'closedAt', label: 'Exit time (optional)', aliases: ['exittime', 'closetime', 'closedate', 'exitdate', 'closedat'] },
        { key: 'pair', label: 'Coin / pair', aliases: ['pair', 'symbol', 'coin', 'instrument', 'ticker', 'market', 'asset', 'contract'] },
        { key: 'market', label: 'Spot / perp', aliases: ['markettype', 'product', 'category', 'tradetype'] },
        { key: 'side', label: 'Side (long/short, buy/sell)', aliases: ['side', 'direction', 'longshort', 'position', 'buysell', 'action'] },
        { key: 'leverage', label: 'Leverage', aliases: ['leverage', 'lev'] },
        { key: 'qty', label: 'Quantity (coins)', aliases: ['qty', 'quantity', 'coins', 'amount', 'size'] },
        { key: 'sizeUsd', label: 'Position size (USDT)', aliases: ['positionsize', 'sizeusdt', 'sizeusd', 'notional', 'positionvalue', 'value', 'cost'] },
        { key: 'entry', label: 'Entry price', required: true, aliases: ['entry', 'entryprice', 'open', 'openprice', 'avgentry', 'buyprice', 'pricein'] },
        { key: 'exit', label: 'Exit price', aliases: ['exit', 'exitprice', 'close', 'closeprice', 'avgexit', 'sellprice', 'priceout'] },
        { key: 'stop', label: 'Stop price', aliases: ['stop', 'stopprice', 'stoploss', 'sl'] },
        { key: 'tp', label: 'Take profit', aliases: ['tp', 'takeprofit', 'target', 'targetprice'] },
        { key: 'pnl', label: 'P&L (if no exit price)', aliases: ['pnl', 'pl', 'netpnl', 'profit', 'realizedpnl', 'closedpnl', 'result'] },
        { key: 'fees', label: 'Fees', aliases: ['fees', 'fee', 'commission', 'commissions'] },
        { key: 'funding', label: 'Funding (+ paid)', aliases: ['funding', 'fundingfee', 'fundingfees'] },
        { key: 'setup', label: 'Setup / tag', aliases: ['setup', 'tag', 'strategy', 'playbook', 'confluences', 'confluence'] },
        { key: 'title', label: 'Trade title (added to notes)', aliases: ['trade', 'title', 'name'] },
        { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comment', 'comments', 'journal'] },
        { key: 'link', label: 'Screenshot link', aliases: ['link', 'screenshot', 'chart', 'url', 'image'] },
      ],
    },
  };

  /** Guess which header goes with which field. A saved mapping wins when its header exists. */
  function guessCryptoMapping(format, headers, saved) {
    const f = CRYPTO_FORMATS[format];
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

  /** Which preset a file probably is, from its headers (null = no idea). */
  function detectCryptoFormat(headers) {
    const h = new Set(headers.map(norm));
    const has = (...ks) => ks.some((k) => h.has(k));
    if (has('closedpnl', 'closedpl') && has('exitprice', 'avgexitprice')) return 'bybitClosed';
    if (has('realizedprofit')) return 'binanceFutures';
    if (has('execqty', 'filledqty', 'exectype', 'execprice', 'filledprice', 'tradingfee')) return 'bybitTrades';
    if (has('executed') && has('pair', 'market') && has('fee')) return 'binanceSpot';
    return null;
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }
  function localStamp(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /**
   * Exchange time -> { dt: 'YYYY-MM-DDTHH:mm' local, ms } (ms keeps the seconds for ordering).
   * utc: the text has no zone but is UTC (Bybit "UTC+0", Binance "Date(UTC)").
   * Also reads epoch milliseconds / seconds.
   */
  function parseTs(raw, utc) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return null;
    if (/^\d{12,13}$/.test(s) || /^\d{10}$/.test(s)) {
      const d = new Date(s.length === 10 ? +s * 1000 : +s);
      return isNaN(d) ? null : { dt: localStamp(d), ms: d.getTime() };
    }
    const zoned = /\d(Z|[+-]\d{2}:?\d{2})$/.test(s);
    const dt = C.parseDateTime(s);
    if (!dt) return null;
    const sm = /\d{1,2}:\d{2}:(\d{2})(?:\.(\d{1,3}))?/.exec(s);
    const sec = sm ? +sm[1] : 0;
    const msPart = sm && sm[2] ? +sm[2].padEnd(3, '0') : 0;
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(dt);
    if (utc && !zoned) {
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], sec, msPart));
      return { dt: localStamp(d), ms: d.getTime() };
    }
    return { dt, ms: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], sec, msPart).getTime() };
  }

  /** Bybit closed P&L "Closing Direction": Sell closes a long, Buy closes a short. */
  function closingSideToPosition(v) {
    const s = String(v || '').trim().toLowerCase();
    if (/close\s*long|^long/.test(s)) return 'long';
    if (/close\s*short|^short/.test(s)) return 'short';
    if (/^(sell|s|sld|sold)\b/.test(s)) return 'long';
    if (/^(buy|b|bot|bought)\b/.test(s)) return 'short';
    return null;
  }

  function parseMarket(v) {
    const s = String(v || '').toLowerCase();
    if (!s.trim()) return null;
    if (/perp|swap|future|linear|inverse|deriv|contract|usd[tsⓈ]?-?m|coin-?m|margin/.test(s)) return 'perp';
    if (/spot|cash/.test(s)) return 'spot';
    return null;
  }

  /** "0.0012BTC" -> 'BTC' (Binance spot puts the asset after the number). */
  function unitOf(v) {
    const m = /([A-Za-z][A-Za-z0-9]*)\s*$/.exec(String(v || '').trim());
    return m ? m[1].toUpperCase() : '';
  }

  /** A fee in some coin -> quote currency. null when it cannot be converted (e.g. paid in BNB). */
  function feeToQuote(fee, feeCoin, pair, price) {
    if (!fee) return 0;
    const p = parsePair(pair);
    const c = String(feeCoin || '').toUpperCase();
    if (!c || c === p.quote || (isStable(c) && isStable(p.quote))) return fee;
    if (c === p.base && price) return fee * price;
    return null;
  }

  /**
   * One row of a 'trips' format -> { trade } or { error }.
   * opts: { pair, market, leverage, setup, utc } (defaults for missing columns).
   */
  function recordToCryptoTrade(format, rec, mapping, opts) {
    opts = opts || {};
    const f = CRYPTO_FORMATS[format];
    const utc = opts.utc != null ? !!opts.utc : !!f.utc;
    const get = (k) => (mapping[k] ? rec[mapping[k]] : undefined);
    const n = (k) => C.parseNumber(get(k));
    const t = { setup: opts.setup || '', notes: '', link: '' };

    if (format === 'bybitClosed') {
      t.market = 'perp';
      t.pair = normalizePair(get('pair')) || normalizePair(opts.pair);
      t.side = closingSideToPosition(get('side'));
      t.qty = Math.abs(n('qty') || 0) || null;
      t.entry = n('entry');
      t.exit = n('exit');
      const close = parseTs(get('time'), utc);
      const open = parseTs(get('opened'), utc);
      t.datetime = open ? open.dt : close ? close.dt : null;
      if (close) t.closedAt = close.dt;
      t.leverage = clampLeverage(n('leverage') || opts.leverage || DEFAULTS.leverage, 'perp');
      if (!t.side) return { error: 'unknown closing side (Buy/Sell)' };
      if (t.entry == null || t.exit == null || !t.qty) return { error: 'missing qty / entry / exit price' };
      const gross = (t.side === 'short' ? -1 : 1) * (t.exit - t.entry) * t.qty;
      const pnl = n('pnl');
      const fees = abs0(get('openFee')) + abs0(get('closeFee'));
      const hasFeeCols = !!(mapping.openFee || mapping.closeFee);
      if (pnl != null) {
        // Keep Bybit's own net: whatever it took beyond the fee columns is funding.
        const implied = gross - pnl;
        if (hasFeeCols) {
          t.fees = round8(fees);
          t.funding = round8(implied - fees);
        } else {
          t.fees = round8(Math.max(implied, 0));
          t.funding = round8(Math.min(implied, 0));
        }
      } else {
        t.fees = round8(fees);
        t.funding = round8(n('fundingFee') || 0);
      }
    } else {
      const dRaw = get('datetime');
      const tRaw = get('time');
      const ts = parseTs(tRaw ? String(dRaw || '').trim() + ' ' + String(tRaw).trim() : dRaw, utc);
      t.datetime = ts ? ts.dt : null;
      const ct = parseTs(get('closedAt'), utc);
      if (ct) t.closedAt = ct.dt;
      t.pair = (mapping.pair && normalizePair(get('pair'))) || normalizePair(opts.pair);
      t.market = parseMarket(get('market')) || (opts.market === 'perp' ? 'perp' : 'spot');
      t.entry = n('entry');
      t.exit = n('exit');
      t.stop = n('stop');
      t.tp = n('tp');
      t.side = mapping.side ? C.parseSide(get('side')) : null;
      if (!t.side && t.stop != null && t.entry != null && t.stop !== t.entry) t.side = t.stop < t.entry ? 'long' : 'short';
      if (!t.side && !mapping.side && t.market === 'spot') t.side = 'long';
      t.leverage = t.market === 'perp' ? clampLeverage(n('leverage') || opts.leverage || DEFAULTS.leverage, 'perp') : 1;
      let qty = Math.abs(n('qty') || 0) || null;
      const size = Math.abs(n('sizeUsd') || 0);
      if (!qty && size && t.entry) qty = round8(size / t.entry);
      t.qty = qty;
      t.fees = round8(abs0(get('fees')));
      t.funding = t.market === 'perp' ? round8(n('funding') || 0) : 0;
      const pnl = n('pnl');
      if (t.exit == null && pnl != null) {
        if (qty && t.entry != null && t.side) {
          // Work the exit price back out of the P&L.
          t.exit = round8(t.entry + ((t.side === 'short' ? -1 : 1) * (pnl + t.fees + t.funding)) / qty);
        } else t.pnl = pnl;
      }
      if (get('setup')) t.setup = String(get('setup')).trim();
      const notes = [get('title'), get('notes')].map((x) => String(x || '').trim()).filter(Boolean);
      t.notes = notes.join(' — ');
      if (get('link')) t.link = String(get('link')).trim();
      if (!t.side) return { error: 'unknown side (long/short)' };
      if (t.entry == null) return { error: 'missing entry price' };
      if (t.exit == null && t.pnl == null) return { error: 'no exit price or P&L' };
    }
    if (!t.pair) return { error: 'missing coin / pair' };
    if (!t.datetime) return { error: 'unreadable date/time' };
    if (looksLikeSecret(t.notes)) t.notes = '';
    if (looksLikeSecret(t.setup)) t.setup = '';
    return { trade: t };
  }

  /**
   * Rows of a 'fills' format -> { fills, errors: [{ row, error }], feeUnconverted }.
   * row numbers count from 1 (the first data row).
   */
  function recordsToFills(format, records, mapping, opts) {
    opts = opts || {};
    const f = CRYPTO_FORMATS[format];
    const utc = opts.utc != null ? !!opts.utc : !!f.utc;
    const fills = [];
    const errors = [];
    let feeUnconverted = 0;
    records.forEach((rec, i) => {
      const get = (k) => (mapping[k] ? rec[mapping[k]] : undefined);
      const pair = normalizePair(get('pair')) || normalizePair(opts.pair);
      const ts = parseTs(get('time'), utc);
      const market = f.market || parseMarket(get('market')) || (opts.market === 'spot' ? 'spot' : 'perp');
      const exec = String(get('execType') || '').toLowerCase();
      if (/funding/.test(exec)) {
        // Bybit funding row: its fee column is the funding paid (+) or received (−).
        const v = C.parseNumber(get('fee'));
        if (ts && pair && v != null) fills.push({ row: i + 1, pair, market, funding: v, ms: ts.ms, dt: ts.dt, posSide: '' });
        return;
      }
      if (/^(delivery|settle|transfer|interest|bonus|airdrop)/.test(exec)) return; // not a fill
      const sideRaw = C.parseSide(get('side'));
      const side = sideRaw === 'long' ? 'buy' : sideRaw === 'short' ? 'sell' : null;
      const price = C.parseNumber(get('price'));
      const qty = Math.abs(C.parseNumber(get('qty')) || 0);
      if (!ts) return errors.push({ row: i + 1, error: 'unreadable date/time' });
      if (!pair) return errors.push({ row: i + 1, error: 'missing symbol' });
      if (!side) return errors.push({ row: i + 1, error: 'unknown side (buy/sell)' });
      if (!(price > 0)) return errors.push({ row: i + 1, error: 'missing price' });
      if (!(qty > 0)) return errors.push({ row: i + 1, error: 'missing quantity' });
      const feeRaw = get('fee');
      const feeAmt = Math.abs(C.parseNumber(feeRaw) || 0);
      const feeCoin = String(get('feeCoin') || unitOf(feeRaw) || '').toUpperCase();
      let fee = feeToQuote(feeAmt, feeCoin, pair, price);
      if (fee == null) {
        feeUnconverted++;
        fee = 0;
      }
      const ps = String(get('posSide') || '').toUpperCase();
      fills.push({ row: i + 1, pair, market, side, price, qty, fee, ms: ts.ms, dt: ts.dt, posSide: ps === 'LONG' || ps === 'SHORT' ? ps : '' });
    });
    return { fills, errors, feeUnconverted };
  }

  /**
   * Pair fills into round trips. A trip starts when a symbol goes from flat to a position
   * and ends when it is flat again; a fill that flips the position closes the trip and
   * opens the next one with the rest. Spot can only start long (a sell with nothing
   * bought before the file starts is skipped). Positions still open at the end of the
   * file come back as open trades; a partly closed one is split into its closed part
   * and an open remainder.
   * opts: { leverage } for perps. Returns { trades, unmatched }.
   */
  function aggregateFills(fills, opts) {
    opts = opts || {};
    const lev = clampLeverage(opts.leverage || DEFAULTS.leverage, 'perp');
    // Exchanges often list the newest fill first: put the file in time order, keeping
    // the file's order for fills in the same millisecond.
    let list = fills.slice();
    const trades = list.filter((f) => f.funding == null);
    if (trades.length > 1 && trades[0].ms > trades[trades.length - 1].ms) list.reverse();
    list = list.map((f, i) => ({ f, i })).sort((a, b) => a.f.ms - b.f.ms || a.i - b.i).map((x) => x.f);

    const books = new Map();
    const out = [];
    let unmatched = 0;
    const tripTrade = (trip, qty, entryFees, exitFees, funding, closed) => {
      const t = {
        pair: trip.pair,
        market: trip.market,
        side: trip.dir > 0 ? 'long' : 'short',
        leverage: trip.market === 'perp' ? lev : 1,
        entry: round8(trip.inCost / trip.inQty),
        exit: closed ? round8(trip.outCost / trip.outQty) : null,
        qty: round8(qty),
        fees: round8(entryFees + exitFees),
        funding: trip.market === 'perp' ? round8(funding) : 0,
        datetime: trip.open,
        setup: opts.setup || '',
        notes: '',
        link: '',
      };
      if (closed) t.closedAt = trip.close;
      return t;
    };
    for (const f of list) {
      const key = f.pair + '|' + f.market + '|' + (f.posSide || '');
      let trip = books.get(key);
      if (f.funding != null) {
        // Funding for a position opened before the file starts has nothing to attach to.
        if (trip) trip.funding += f.funding;
        continue;
      }
      const sgn = f.side === 'buy' ? 1 : -1;
      let q = f.qty;
      let fee = f.fee;
      while (q > EPS) {
        if (!trip) {
          const ok = f.market === 'spot' ? sgn > 0 : f.posSide === 'LONG' ? sgn > 0 : f.posSide === 'SHORT' ? sgn < 0 : true;
          if (!ok) {
            unmatched++;
            break;
          }
          trip = { pair: f.pair, market: f.market, dir: sgn, pos: 0, inQty: 0, inCost: 0, outQty: 0, outCost: 0, inFees: 0, outFees: 0, funding: 0, open: f.dt, close: f.dt };
          books.set(key, trip);
        }
        if (sgn === trip.dir) {
          trip.inQty += q;
          trip.inCost += q * f.price;
          trip.pos += q;
          trip.inFees += fee;
          q = 0;
        } else {
          const c = Math.min(q, trip.pos);
          const share = fee * (c / q);
          trip.outQty += c;
          trip.outCost += c * f.price;
          trip.pos -= c;
          trip.outFees += share;
          trip.close = f.dt;
          fee -= share;
          q -= c;
          if (trip.pos <= EPS * Math.max(1, trip.inQty)) {
            out.push(tripTrade(trip, trip.outQty, trip.inFees, trip.outFees, trip.funding, true));
            books.delete(key);
            trip = null;
          }
        }
      }
    }
    for (const trip of books.values()) {
      if (trip.outQty > EPS) {
        const frac = trip.outQty / trip.inQty;
        out.push(tripTrade(trip, trip.outQty, trip.inFees * frac, trip.outFees, trip.funding, true));
        const rest = Object.assign({}, trip, { inQty: trip.pos, inCost: (trip.inCost / trip.inQty) * trip.pos });
        out.push(tripTrade(rest, trip.pos, trip.inFees * (1 - frac), 0, 0, false));
      } else out.push(tripTrade(trip, trip.inQty, trip.inFees, 0, trip.funding, false));
    }
    out.sort((a, b) => (a.datetime < b.datetime ? -1 : a.datetime > b.datetime ? 1 : 0));
    return { trades: out, unmatched };
  }

  /** Key used to skip duplicates on re-import (within one account). */
  function cryptoTradeKey(t) {
    const r = (v) => (v == null || v === '' ? '' : String(round8(Number(v))));
    return [t.datetime, parsePair(t.pair).pair, t.side, r(t.qty), r(t.entry), t.exit != null ? r(t.exit) : 'pnl' + r(t.pnl)].join('|');
  }

  /**
   * Whole import in one call: records -> { trades, errors, unmatched, feeUnconverted, open }.
   * opts as for recordToCryptoTrade / aggregateFills.
   */
  function importRecords(format, records, mapping, opts) {
    const f = CRYPTO_FORMATS[format];
    if (!f) throw new Error('Unknown format');
    if (f.kind === 'fills') {
      const r = recordsToFills(format, records, mapping, opts);
      const a = aggregateFills(r.fills, opts);
      return { trades: a.trades, errors: r.errors, unmatched: a.unmatched, feeUnconverted: r.feeUnconverted, open: a.trades.filter((t) => t.exit == null).length };
    }
    const trades = [];
    const errors = [];
    records.forEach((rec, i) => {
      const res = recordToCryptoTrade(format, rec, mapping, opts);
      if (res.error) errors.push({ row: i + 1, error: res.error });
      else trades.push(res.trade);
    });
    return { trades, errors, unmatched: 0, feeUnconverted: 0, open: 0 };
  }

  return {
    CURRENCIES,
    MARKETS,
    MARKET_LABELS,
    MAX_LEVERAGE,
    DEFAULTS,
    BE_MODES,
    SIZE_MODES,
    FUNDING_WARN_SHARE,
    FLOW_TYPES,
    FLOW_LABELS,
    PAIRS,
    COINGECKO_IDS,
    LEVERAGE_BUCKETS,
    CRYPTO_FORMATS,
    SECRET_MESSAGE,
    parsePair,
    normalizePair,
    coinOf,
    isStable,
    priceSymbol,
    clampLeverage,
    feesFromPct,
    feeRate,
    liquidationPrice,
    outcomeOf,
    computeCryptoTrade,
    computeCryptoTrades,
    unrealizedPnl,
    positionSize,
    qtyFromSize,
    sizeViews,
    fundingLooksWrong,
    validateTrade,
    makeFlow,
    ledger,
    unrealized,
    adjustmentFor,
    balanceCurve,
    leverageBucket,
    byCoin,
    bySide,
    byMarket,
    byLeverage,
    cryptoStats,
    looksLikeSecret,
    guessCryptoMapping,
    detectCryptoFormat,
    parseTs,
    closingSideToPosition,
    parseMarket,
    recordToCryptoTrade,
    recordsToFills,
    aggregateFills,
    cryptoTradeKey,
    importRecords,
  };
});
