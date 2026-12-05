/* Trades: newest-first list grouped by day. Tap a trade to edit it. */
(function () {
  'use strict';
  const App = window.App;
  const fmt = App.fmt;
  const esc = App.esc;
  const PAGE = 60;

  function item(t) {
    const side = t.side === 'short' ? 'short' : 'long';
    const time = (t.datetime || '').split('T')[1] || '';
    return `
      <li><a class="trade-item ${t.outcome}" href="#/add?id=${encodeURIComponent(t.id)}">
        <div class="ti-top"><span class="badge ${side}">${side === 'long' ? 'LONG' : 'SHORT'}</span>${esc(t.instrument)} ×${t.contracts}${t.setup ? `<span class="setup">· ${esc(t.setup)}</span>` : ''}</div>
        <div class="ti-net ${App.cls(t.netUsd)}">${fmt.usd(t.netUsd, { sign: true })}</div>
        <div class="ti-sub">${esc(time)} · ${fmt.num(t.entry, 2)} → ${fmt.num(t.exit, 2)} · ${fmt.pts(t.resultPts, 2)} pts${t.movedToBE ? ' · BE stop' : ''}</div>
        <div class="ti-r">${t.r != null ? fmt.r(t.r) + ' ' : ''}<span class="badge ${t.outcome.toLowerCase()}">${t.outcome}</span></div>
      </a></li>`;
  }

  function render(el) {
    if (!App.computed().length) {
      el.innerHTML = `<section class="card empty">${App.emptyIcon('list')}<h2>No trades yet</h2><p>Tap the + button to log a trade, or import a CSV from Tradovate or NinjaTrader.</p>
        <div class="stack"><a class="btn btn-primary btn-block" href="#/add">Add a trade</a><a class="btn btn-block" href="#/import">Import CSV</a></div></section>`;
      return;
    }
    const trades = App.filtered().slice().reverse();
    const dayNet = new Map();
    for (const t of trades) dayNet.set(t.date, (dayNet.get(t.date) || 0) + t.netUsd);
    const net = trades.reduce((a, t) => a + t.netUsd, 0);

    el.innerHTML = `
      <div id="tr-filters"></div>
      <div class="row list-meta"><small>${fmt.int(trades.length)} trades · net <b class="${App.cls(net)}">${fmt.usd(net, { sign: true })}</b></small><span class="spacer"></span><a class="btn btn-sm btn-ghost" href="#/import">Import</a></div>
      <ul class="trade-list" id="trade-list"></ul>
      <button class="btn btn-block" id="more" hidden>Show more</button>`;
    App.filterBar(App.$('#tr-filters', el), () => App.rerender(), fmt.int(trades.length) + ' trades');

    const list = App.$('#trade-list', el);
    const more = App.$('#more', el);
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
        html += item(t);
      }
      list.insertAdjacentHTML('beforeend', html);
      shown += chunk.length;
      more.hidden = shown >= trades.length;
      more.textContent = `Show more (${fmt.int(trades.length - shown)} left)`;
    }
    more.addEventListener('click', renderMore);
    renderMore();
    if (!trades.length) list.innerHTML = `<li class="card empty">${App.emptyIcon('filter')}<h2>No trades match</h2><p>Widen the date range or tap Reset filters.</p></li>`;
  }

  App.views.trades = { title: 'Trades', render };
})();
