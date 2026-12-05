/* Trades: newest-first list grouped by day. Tap a trade to edit it, or Select several to move or delete them. */
(function () {
  'use strict';
  const App = window.App;
  const A = window.TradeAccounts;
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
    if (!App.scoped().length) {
      sel.on = false;
      sel.ids.clear();
      el.innerHTML = emptyState();
      return;
    }
    const trades = App.filtered().slice().reverse();
    const visible = new Set(trades.map((t) => t.id));
    for (const id of Array.from(sel.ids)) if (!visible.has(id)) sel.ids.delete(id);
    const showAcct = !App.currentAccount();
    const dayNet = new Map();
    for (const t of trades) dayNet.set(t.date, (dayNet.get(t.date) || 0) + t.netUsd);
    const net = trades.reduce((a, t) => a + t.netUsd, 0);

    el.innerHTML = `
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
    App.filterBar(App.$('#tr-filters', el), () => App.rerender(), fmt.int(trades.length) + ' trades');

    const meta = App.$('#list-meta', el);
    const list = App.$('#trade-list', el);
    const more = App.$('#more', el);

    function paintMeta() {
      if (!sel.on) {
        meta.innerHTML = `<small>${fmt.int(trades.length)} trades · net <b class="${App.cls(net)}">${fmt.usd(net, { sign: true })}</b></small><span class="spacer"></span>
          ${trades.length ? '<button class="btn btn-sm btn-ghost" id="sel-on">Select</button>' : ''}<a class="btn btn-sm btn-ghost" href="#/import">Import</a>`;
        const on = App.$('#sel-on', meta);
        if (on)
          on.addEventListener('click', () => {
            sel.on = true;
            sel.ids.clear();
            App.rerender();
          });
        return;
      }
      const all = trades.length > 0 && sel.ids.size === trades.length;
      meta.innerHTML = `<button class="btn btn-sm" id="sel-all">${all ? 'Deselect all' : 'Select all ' + fmt.int(trades.length)}</button><span class="spacer"></span><button class="btn btn-sm btn-ghost" id="sel-off">Done</button>`;
      App.$('#sel-all', meta).addEventListener('click', () => {
        if (all) sel.ids.clear();
        else trades.forEach((t) => sel.ids.add(t.id));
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

    let shown = 0;
    let lastDate = null;
    function renderMore() {
      const chunk = trades.slice(shown, shown + PAGE);
      let html = '';
      for (const t of chunk) {
        if (t.date !== lastDate) {
          lastDate = t.date;
          const dn = dayNet.get(t.date);
          html += `<li class="day-head"><span>${esc(fmt.dayHead(t.date))}</span><span class="${App.cls(dn)}">${fmt.usd(dn, { sign: true })}</span></li>`;
        }
        html += item(t, showAcct);
      }
      list.insertAdjacentHTML('beforeend', html);
      shown += chunk.length;
      more.hidden = shown >= trades.length;
      more.textContent = `Show more (${fmt.int(trades.length - shown)} left)`;
    }
    more.addEventListener('click', renderMore);
    renderMore();
    paintMeta();
    if (!trades.length) list.innerHTML = `<li class="card empty">${App.emptyIcon('filter')}<h2>No trades match</h2><p>Widen the date range or tap Reset filters.</p></li>`;

    if (!sel.on) return;
    paintBar();
    list.addEventListener('click', (e) => {
      const a = e.target.closest('.trade-item');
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
      const from = new Set(App.state.trades.filter((t) => ids.has(t.id)).map((t) => t.accountId));
      const to = await App.pick({
        title: `Move ${fmt.int(n)} trade${n === 1 ? '' : 's'} to…`,
        message: 'Only the account changes. The trades keep every number.',
        items: App.activeAccounts().map((a) => App.accountItem(a, from.size === 1 && from.has(a.id))),
      });
      if (!to) return;
      const acc = App.account(to);
      const r = A.moveTrades(App.state.trades, ids, to, App.state.accounts);
      App.state.trades = r.trades;
      if (!App.saveTrades()) return;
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
      App.state.trades = A.deleteTrades(App.state.trades, sel.ids).trades;
      if (!App.saveTrades()) return;
      sel.on = false;
      sel.ids.clear();
      App.toast(`Deleted ${fmt.int(n)} trade${n === 1 ? '' : 's'}`);
      App.rerender();
    });
  }

  function leave() {
    sel.on = false;
    sel.ids.clear();
  }

  App.views.trades = { title: 'Trades', scoped: true, render, leave };
})();
