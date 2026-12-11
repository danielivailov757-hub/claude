/*
 * Trades: newest-first list grouped by day. Tap a trade to edit it, or Select several to move or delete them.
 * Crypto accounts: open positions on top (with Close), closed trades grouped by the day they closed.
 */
(function () {
  'use strict';
  const App = window.App;
  const A = window.TradeAccounts;
  const T = window.TradeCrypto;
  const fmt = App.fmt;
  const esc = App.esc;
  const PAGE = 60;

  /** Select mode survives re-renders (filter changes) but not leaving the tab. */
  const sel = { on: false, ids: new Set() };

  function item(t, showAcct) {
    const side = t.side === 'short' ? 'short' : 'long';
    const time = (t.datetime || '').split('T')[1] || '';
    const acc = showAcct ? App.account(t.accountId) : null;
    const picked = sel.ids.has(t.id);
    return `
      <li><a class="trade-item ${t.outcome}${picked ? ' sel' : ''}" href="#/add?id=${encodeURIComponent(t.id)}" data-id="${esc(t.id)}"${sel.on ? ` role="checkbox" aria-checked="${picked}"` : ''}>
        <span class="ti-check" aria-hidden="true"></span>
        <div class="ti-top"><span class="badge ${side}">${side === 'long' ? 'LONG' : 'SHORT'}</span>${esc(t.instrument)} ×${t.contracts}${t.setup ? `<span class="setup">· ${esc(t.setup)}</span>` : ''}</div>
        <div class="ti-net ${App.cls(t.netUsd)}">${fmt.usd(t.netUsd, { sign: true })}</div>
        <div class="ti-sub">${acc ? `<span class="ti-acct">${App.accountDot(acc)}<span>${esc(acc.name)}</span></span> · ` : ''}${esc(time)} · ${fmt.num(t.entry, 2)} → ${fmt.num(t.exit, 2)} · ${fmt.pts(t.resultPts, 2)} pts${t.movedToBE ? ' · BE stop' : ''}</div>
        <div class="ti-r">${t.r != null ? fmt.r(t.r) + ' ' : ''}<span class="badge ${t.outcome.toLowerCase()}">${t.outcome}</span></div>
      </a></li>`;
  }

  function cryptoEmpty() {
    const acc = App.currentAccount();
    return `<section class="card empty">${App.emptyIcon('list')}
      <h2>No crypto trades${acc ? ' in ' + esc(acc.name) : ' yet'}</h2>
      <p>Log a spot or perpetual trade (leave the exit empty for an open position), or import a Bybit / Binance CSV.</p>
      <div class="stack"><a class="btn btn-primary btn-block" href="#/add">Add a crypto trade</a><a class="btn btn-block" href="#/import">Import CSV</a></div></section>`;
  }

  function emptyState() {
    const acc = App.currentAccount();
    const anyTrades = App.computed().length > 0;
    const sampleN = App.sampleTradeCount();
    const hidden = !acc && sampleN > 0;
    return `<section class="card empty">${App.emptyIcon('list')}
      <h2>${!anyTrades ? 'No trades yet' : acc ? 'No trades in ' + esc(acc.name) : 'No real trades yet'}</h2>
      <p>${
        hidden
          ? `Your ${fmt.int(sampleN)} sample trades are in a sample account, which “All accounts” leaves out. Switch accounts with the button at the top.`
          : 'Tap the + button to log a trade, or import a CSV from Tradovate or NinjaTrader.'
      }</p>
      <div class="stack"><a class="btn btn-primary btn-block" href="#/add">Add a trade</a><a class="btn btn-block" href="#/import">Import CSV</a></div></section>`;
  }

  function render(el) {
    const crypto = App.family() === 'crypto';
    const seg = App.familySeg(crypto ? 'crypto' : 'futures');
    if (!crypto) App.cryptoLeave();
    if (!(crypto ? App.cscoped() : App.scoped()).length) {
      sel.on = false;
      sel.ids.clear();
      el.innerHTML = seg + (crypto ? cryptoEmpty() : emptyState());
      App.wireTotals(el);
      return;
    }
    const key = crypto ? 'ctrades' : 'trades';
    const save = () => (crypto ? App.saveCTrades() : App.saveTrades());
    const cur = crypto ? (App.currentAccount() ? App.currency(App.currentAccount()) : 'USDT') : 'USD';
    const money = (v, o) => fmt.money(v, cur, o);
    const filtered = crypto ? App.cfiltered() : App.filtered();
    const open = crypto ? filtered.filter((t) => t.open).reverse() : [];
    const trades = (crypto ? filtered.filter((t) => !t.open) : filtered).slice().reverse();
    const everything = open.concat(trades);
    const visible = new Set(everything.map((t) => t.id));
    for (const id of Array.from(sel.ids)) if (!visible.has(id)) sel.ids.delete(id);
    const showAcct = !App.currentAccount();
    const dayOf = (t) => (crypto ? t.closeDate : t.date);
    const dayNet = new Map();
    for (const t of trades) dayNet.set(dayOf(t), (dayNet.get(dayOf(t)) || 0) + t.netUsd);
    const net = trades.reduce((a, t) => a + t.netUsd, 0);
    const itemOf = (t) => (crypto ? App.cryptoItem(t, { showAcct, selecting: sel.on, selected: sel.ids.has(t.id) }) : item(t, showAcct));

    el.innerHTML = `
      ${seg}
      <div id="tr-filters"></div>
      <div class="row list-meta" id="list-meta"></div>
      <ul class="trade-list${sel.on ? ' selecting' : ''}" id="trade-list" aria-label="Trades"></ul>
      <button class="btn btn-block" id="more" hidden>Show more</button>
      ${
        sel.on
          ? `<div style="height:72px" aria-hidden="true"></div>
        <div class="selbar" role="toolbar" aria-label="Selected trades"><span class="sel-count" id="sel-count" aria-live="polite"></span>
          <button class="btn" id="sel-move">Move to…</button><button class="btn btn-danger" id="sel-del">Delete</button></div>`
          : ''
      }`;
    App.wireTotals(el);
    App.filterBar(App.$('#tr-filters', el), () => App.rerender(), fmt.int(everything.length) + ' trades', { crypto });

    const meta = App.$('#list-meta', el);
    const list = App.$('#trade-list', el);
    const more = App.$('#more', el);

    function paintMeta() {
      if (!sel.on) {
        meta.innerHTML = `<small>${fmt.int(trades.length)} ${crypto ? 'closed' : 'trades'}${open.length ? ' · ' + fmt.int(open.length) + ' open' : ''} · net <b class="${App.cls(net)}">${money(net, { sign: true })}</b></small><span class="spacer"></span>
          ${everything.length ? '<button class="btn btn-sm btn-ghost" id="sel-on">Select</button>' : ''}<a class="btn btn-sm btn-ghost" href="#/import">Import</a>`;
        const on = App.$('#sel-on', meta);
        if (on)
          on.addEventListener('click', () => {
            sel.on = true;
            sel.ids.clear();
            App.rerender();
          });
        return;
      }
      const all = everything.length > 0 && sel.ids.size === everything.length;
      meta.innerHTML = `<button class="btn btn-sm" id="sel-all">${all ? 'Deselect all' : 'Select all ' + fmt.int(everything.length)}</button><span class="spacer"></span><button class="btn btn-sm btn-ghost" id="sel-off">Done</button>`;
      App.$('#sel-all', meta).addEventListener('click', () => {
        if (all) sel.ids.clear();
        else everything.forEach((t) => sel.ids.add(t.id));
        App.$$('.trade-item', list).forEach(paintItem);
        paintMeta();
        paintBar();
      });
      App.$('#sel-off', meta).addEventListener('click', () => {
        sel.on = false;
        sel.ids.clear();
        App.rerender();
      });
    }
    function paintItem(a) {
      const on = sel.ids.has(a.dataset.id);
      a.classList.toggle('sel', on);
      a.setAttribute('aria-checked', String(on));
    }
    function paintBar() {
      if (!sel.on) return;
      const n = sel.ids.size;
      App.$('#sel-count', el).textContent = n ? `${fmt.int(n)} selected` : 'Tap trades to select';
      App.$('#sel-move', el).disabled = !n;
      App.$('#sel-del', el).disabled = !n;
    }

    if (open.length) {
      const pairs = open.map((t) => t.pair);
      const pr = App.prices.enabled() && pairs.some((p) => App.prices.get(p));
      const un = T.unrealized(open, App.prices.map());
      list.insertAdjacentHTML(
        'beforeend',
        `<li class="day-head open-head"><span>Open positions · ${fmt.int(open.length)}</span><span class="${pr ? App.cls(un.total) : ''}">${pr ? money(un.total, { sign: true }) + ' open' : ''}</span></li>` +
          open.map(itemOf).join('') +
          `<li class="price-line" data-price-status>${App.prices.enabled() ? (pr ? 'Prices: ' + esc(App.ago(App.prices.oldest(pairs.filter((p) => App.prices.get(p))))) + (navigator.onLine === false ? ' · offline' : '') + ' · pull down to refresh' : navigator.onLine === false ? 'Offline — no prices yet' : 'Fetching prices…') : 'Live prices are off (Settings → Crypto)'}</li>`
      );
      App.cryptoPull(open);
      App.refreshCryptoPrices(open, false);
    } else if (crypto) App.cryptoLeave();

    let shown = 0;
    let lastDate = null;
    function renderMore() {
      const chunk = trades.slice(shown, shown + PAGE);
      let html = '';
      for (const t of chunk) {
        if (dayOf(t) !== lastDate) {
          lastDate = dayOf(t);
          const dn = dayNet.get(lastDate);
          html += `<li class="day-head"><span>${esc(fmt.dayHead(lastDate))}</span><span class="${App.cls(dn)}">${money(dn, { sign: true })}</span></li>`;
        }
        html += itemOf(t);
      }
      list.insertAdjacentHTML('beforeend', html);
      shown += chunk.length;
      more.hidden = shown >= trades.length;
      more.textContent = `Show more (${fmt.int(trades.length - shown)} left)`;
    }
    more.addEventListener('click', renderMore);
    renderMore();
    paintMeta();
    if (!everything.length) list.innerHTML = `<li class="card empty">${App.emptyIcon('filter')}<h2>No trades match</h2><p>Widen the date range or tap Reset filters.</p></li>`;
    if (!sel.on && crypto) App.wireCloseButtons(list);

    if (!sel.on) return;
    paintBar();
    list.addEventListener('click', (e) => {
      const a = e.target.closest('.trade-item');
      if (a && !a.dataset.id) return;
      if (!a) return;
      e.preventDefault();
      const id = a.dataset.id;
      if (sel.ids.has(id)) sel.ids.delete(id);
      else sel.ids.add(id);
      paintItem(a);
      paintMeta();
      paintBar();
    });
    App.$('#sel-move', el).addEventListener('click', async () => {
      const ids = new Set(sel.ids);
      const n = ids.size;
      const from = new Set(App.state[key].filter((t) => ids.has(t.id)).map((t) => t.accountId));
      const targets = App.activeAccounts().filter((a) => App.isCrypto(a) === crypto);
      const to = await App.pick({
        title: `Move ${fmt.int(n)} trade${n === 1 ? '' : 's'} to…`,
        message: crypto ? 'Only the account changes. Crypto trades can move between crypto accounts.' : 'Only the account changes. The trades keep every number.',
        items: targets.map((a) => App.accountItem(a, from.size === 1 && from.has(a.id))),
      });
      if (!to) return;
      const acc = App.account(to);
      const r = A.moveTrades(App.state[key], ids, to, App.state.accounts);
      App.state[key] = r.trades;
      if (!save()) return;
      sel.on = false;
      sel.ids.clear();
      App.toast(r.moved ? `Moved ${fmt.int(r.moved)} trade${r.moved === 1 ? '' : 's'} to ${acc.name}` : `Already in ${acc.name}`);
      App.rerender();
    });
    App.$('#sel-del', el).addEventListener('click', async () => {
      const n = sel.ids.size;
      const ok = await App.confirm({
        title: `Delete ${fmt.int(n)} trade${n === 1 ? '' : 's'}?`,
        message: 'This can’t be undone. Export a backup first if you might need them.',
        ok: `Delete ${fmt.int(n)} trade${n === 1 ? '' : 's'}`,
        danger: true,
      });
      if (!ok) return;
      App.state[key] = A.deleteTrades(App.state[key], sel.ids).trades;
      if (!save()) return;
      sel.on = false;
      sel.ids.clear();
      App.toast(`Deleted ${fmt.int(n)} trade${n === 1 ? '' : 's'}`);
      App.rerender();
    });
  }

  function leave() {
    sel.on = false;
    sel.ids.clear();
    App.cryptoLeave();
  }

  App.views.trades = { title: 'Trades', scoped: true, render, leave };
})();
