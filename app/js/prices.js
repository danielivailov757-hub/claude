/*
 * prices.js — optional, read-only live prices for open crypto positions and spot holdings.
 *
 * Public market data only: no account, no API key, nothing about you is sent.
 *   1. Binance public ticker (api.binance.com, then the data-api.binance.vision mirror;
 *      perpetuals ask fapi.binance.com first)
 *   2. CoinGecko simple price as the fallback
 * The last price of each pair is kept in localStorage ('ta.prices.v1') with its time, so
 * offline the app shows the last known price and when it was fetched.
 * Turn it off in Settings → Crypto → Live prices.
 */
(function () {
  'use strict';
  const App = window.App;
  const T = window.TradeCrypto;
  const KEY = App.KEYS.prices;
  const TIMEOUT = 6000;
  const FRESH_MS = 30000;

  let cache = App.load(KEY, {}) || {};
  let inflight = null;
  const geckoIds = Object.assign({}, T.COINGECKO_IDS, (cache.__ids && cache.__ids.map) || {});

  async function getJSON(url) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctl && ctl.abort(), TIMEOUT);
    try {
      const res = await fetch(url, { signal: ctl ? ctl.signal : undefined, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  async function fromBinance(symbol, market) {
    const q = encodeURIComponent(symbol);
    const spot = ['https://api.binance.com/api/v3/ticker/price?symbol=' + q, 'https://data-api.binance.vision/api/v3/ticker/price?symbol=' + q];
    const perp = ['https://fapi.binance.com/fapi/v1/ticker/price?symbol=' + q];
    const urls = market === 'perp' ? perp.concat(spot) : spot.concat(perp);
    for (const url of urls) {
      try {
        const d = await getJSON(url);
        const p = num(d && d.price);
        if (p) return { price: p, source: url.indexOf('fapi.') >= 0 ? 'Binance Futures' : 'Binance' };
      } catch (e) {
        /* next source */
      }
    }
    return null;
  }

  async function geckoId(coin) {
    if (geckoIds[coin]) return geckoIds[coin];
    try {
      const d = await getJSON('https://api.coingecko.com/api/v3/search?query=' + encodeURIComponent(coin));
      const hit = ((d && d.coins) || []).find((c) => String(c.symbol || '').toUpperCase() === coin);
      if (hit && hit.id) {
        geckoIds[coin] = hit.id;
        const ids = (cache.__ids && cache.__ids.map) || {};
        ids[coin] = hit.id;
        cache.__ids = { map: ids };
        return hit.id;
      }
    } catch (e) {
      /* unknown coin */
    }
    return null;
  }

  /** Fallback for pairs Binance did not answer: one CoinGecko request for all of them. */
  async function fromCoinGecko(pairs) {
    const want = [];
    for (const pair of pairs) {
      const p = T.parsePair(pair);
      const c = T.coinOf(p.base);
      const vs = !p.quote || T.isStable(p.quote) ? 'usd' : p.quote.toLowerCase();
      const id = await geckoId(c.coin);
      if (id) want.push({ pair, id, vs, mult: c.mult });
    }
    if (!want.length) return {};
    const ids = Array.from(new Set(want.map((w) => w.id))).join(',');
    const vs = Array.from(new Set(want.map((w) => w.vs))).join(',');
    const out = {};
    try {
      const d = await getJSON('https://api.coingecko.com/api/v3/simple/price?ids=' + encodeURIComponent(ids) + '&vs_currencies=' + encodeURIComponent(vs));
      for (const w of want) {
        const p = num(d && d[w.id] && d[w.id][w.vs]);
        if (p) out[w.pair] = { price: p * w.mult, source: 'CoinGecko' };
      }
    } catch (e) {
      /* offline or rate-limited */
    }
    return out;
  }

  App.prices = {
    enabled: () => App.state.settings.livePrices !== false,
    /** { price, ts, source } or null. */
    get(pair) {
      const c = cache[pair];
      return c && c.price ? c : null;
    },
    /** { [pair]: price } of everything known (for TradeCrypto.unrealized). */
    map() {
      const out = {};
      for (const [k, v] of Object.entries(cache)) if (v && v.price) out[k] = v.price;
      return out;
    },
    /** Oldest fetch time among these pairs (0 if any is missing). */
    oldest(pairs) {
      let ts = Infinity;
      for (const p of pairs) {
        const c = cache[p];
        if (!c || !c.ts) return 0;
        if (c.ts < ts) ts = c.ts;
      }
      return Number.isFinite(ts) ? ts : 0;
    },
    isFresh(pairs) {
      return pairs.length > 0 && Date.now() - this.oldest(pairs) < FRESH_MS;
    },
    busy: () => !!inflight,
    /**
     * Fetch prices. items: [{ pair, market }]. Resolves { updated, failed: [pairs], offline }.
     * Never throws; on failure the last known prices stay.
     */
    refresh(items) {
      if (!this.enabled()) return Promise.resolve({ updated: 0, failed: [], offline: false, disabled: true });
      if (inflight) return inflight;
      const seen = new Map();
      for (const it of items || []) if (it && it.pair && !seen.has(it.pair)) seen.set(it.pair, it.market);
      if (!seen.size) return Promise.resolve({ updated: 0, failed: [], offline: false });
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve({ updated: 0, failed: Array.from(seen.keys()), offline: true });
      inflight = (async () => {
        const now = Date.now();
        let updated = 0;
        const missing = [];
        await Promise.all(
          Array.from(seen.entries()).map(async ([pair, market]) => {
            const r = await fromBinance(T.priceSymbol(pair), market);
            if (r) {
              cache[pair] = { price: r.price, ts: now, source: r.source };
              updated++;
            } else missing.push(pair);
          })
        );
        let failed = missing;
        if (missing.length) {
          const g = await fromCoinGecko(missing);
          for (const [pair, r] of Object.entries(g)) {
            cache[pair] = { price: r.price, ts: now, source: r.source };
            updated++;
          }
          failed = missing.filter((p) => !g[p]);
        }
        App.save(KEY, cache);
        return { updated, failed, offline: updated === 0 && failed.length === seen.size };
      })().finally(() => {
        inflight = null;
      });
      return inflight;
    },
  };

  /**
   * Pull down at the top of the page to refresh. Returns a function that removes the handler.
   * The page itself never bounces (overscroll is off), so this draws its own indicator.
   */
  App.pullToRefresh = function (onRefresh) {
    let startY = null;
    let dy = 0;
    let el = document.getElementById('ptr');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ptr';
      el.className = 'ptr';
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = '<span class="spinner"></span><span class="ptr-text">Pull to refresh prices</span>';
      document.body.appendChild(el);
    }
    const text = el.querySelector('.ptr-text');
    const reset = () => {
      startY = null;
      dy = 0;
      el.style.transform = '';
      el.classList.remove('show', 'ready');
    };
    const onStart = (e) => {
      if (window.scrollY > 0 || document.body.classList.contains('modal-open') || e.touches.length !== 1) return;
      startY = e.touches[0].clientY;
      dy = 0;
    };
    const onMove = (e) => {
      if (startY == null) return;
      dy = e.touches[0].clientY - startY;
      if (dy <= 0 || window.scrollY > 0) {
        el.classList.remove('show', 'ready');
        return;
      }
      const pull = Math.min(90, dy * 0.5);
      el.classList.add('show');
      el.classList.toggle('ready', dy > 120);
      text.textContent = dy > 120 ? 'Release to refresh' : 'Pull to refresh prices';
      el.style.transform = `translate(-50%, ${pull}px)`;
    };
    const onEnd = () => {
      if (startY == null) return;
      const go = dy > 120;
      reset();
      if (go) onRefresh();
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', reset, { passive: true });
    return () => {
      reset();
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', reset);
    };
  };

  /** "just now", "5 min ago", "Mar 5, 14:02". */
  App.ago = function (ts) {
    if (!ts) return 'never';
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    const d = new Date(ts);
    const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (s < 86400 && d.getDate() === new Date().getDate()) return 'today ' + hm;
    return App.fmt.dateTime(App.isoDate(d)) + ', ' + hm;
  };
})();
