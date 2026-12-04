/* Dashboard: stats, charts and breakeven analysis for the filtered trades. */
(function () {
  'use strict';
  const App = window.App;
  const S = window.TradeStats;
  const fmt = App.fmt;
  const esc = App.esc;

  function emptyState() {
    return `
      <section class="card empty">
        <h2>No trades yet</h2>
        <p>Log your first trade, import a CSV from your broker, or load 1,000 sample trades to explore.</p>
        <div class="stack">
          <a class="btn btn-primary btn-block" href="#/add">Add a trade</a>
          <a class="btn btn-block" href="#/import">Import CSV</a>
          <button class="btn btn-block" data-sample>Generate 1,000 sample trades</button>
        </div>
      </section>`;
  }

  const kpi = (label, value, cls, sub) =>
    `<div class="kpi"><div class="label">${label}</div><div class="value ${cls || ''}">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;

  function render(el) {
    const all = App.computed();
    if (!all.length) {
      el.innerHTML = emptyState();
      App.$('[data-sample]', el).addEventListener('click', () => App.generateSamples());
      return;
    }
    const st = App.state.settings;
    const trades = App.filtered();
    el.innerHTML = '<div id="dash-filters"></div><div id="dash-body"></div>';
    App.filterBar(App.$('#dash-filters', el), () => App.rerender(), fmt.int(trades.length) + ' trades');
    const body = App.$('#dash-body', el);
    if (!trades.length) {
      body.innerHTML = '<section class="card empty"><h2>No trades match</h2><p>Change or reset the filters above.</p></section>';
      return;
    }

    const s = S.summarize(trades, { startBalance: st.accountSize });
    const be = S.beAnalysis(trades, { target: st.mfeTarget });
    const k = s.streaks;
    const needOk = s.winRateWL != null && s.breakevenWinRate != null && s.winRateWL >= s.breakevenWinRate;

    body.innerHTML = `
      <section class="card hero">
        <div class="label">Net P&amp;L</div>
        <div class="hero-value ${App.cls(s.netPnl)}">${fmt.usd(s.netPnl, { sign: true, d: Math.abs(s.netPnl) < 1000 ? 2 : 0 })}</div>
        <div class="hero-sub">${fmt.int(s.n)} trades · Gross ${fmt.usd(s.grossPnl, { sign: true })} · Fees ${fmt.usd(-s.totalFees)}</div>
      </section>

      <section class="card">
        <h2>Outcomes</h2>
        <div class="outcome-bar" role="img" aria-label="Win ${fmt.pct(s.winPct)}, breakeven ${fmt.pct(s.bePct)}, loss ${fmt.pct(s.lossPct)}">
          <span class="win" style="flex:${s.wins}"></span><span class="be" style="flex:${s.bes}"></span><span class="loss" style="flex:${s.losses}"></span>
        </div>
        <div class="outcome-legend">
          <div><span class="dot win"></span>Win<b>${fmt.pct(s.winPct)}</b><small>${fmt.int(s.wins)} trades</small></div>
          <div><span class="dot be"></span>Breakeven<b>${fmt.pct(s.bePct)}</b><small>${fmt.int(s.bes)} · ±${fmt.num(st.beThreshold, 2)} pts</small></div>
          <div><span class="dot loss"></span>Loss<b>${fmt.pct(s.lossPct)}</b><small>${fmt.int(s.losses)} trades</small></div>
        </div>
      </section>

      <section class="card">
        <h2>Edge</h2>
        <div class="kpis">
          ${kpi('Expectancy / trade', fmt.usd(s.expectancyUsd, { sign: true }), App.cls(s.expectancyUsd), `${fmt.r(s.expectancyR)} · ${fmt.pts(s.expectancyPts, 1)} pts`)}
          ${kpi('Profit factor', fmt.ratio(s.profitFactor), s.profitFactor >= 1 ? 'pos' : 'neg', `${fmt.usdCompact(s.grossProfit)} / ${fmt.usdCompact(s.grossLoss)}`)}
          ${kpi('Payoff ratio', fmt.ratio(s.payoffRatio), '', 'avg win ÷ avg loss')}
          ${kpi('Win % needed', fmt.pct(s.breakevenWinRate), needOk ? 'pos' : 'neg', `yours ${fmt.pct(s.winRateWL)} of W+L`)}
          ${kpi('Win % needed (all trades)', fmt.pct(s.breakevenWinRateAll), s.winPct >= s.breakevenWinRateAll ? 'pos' : 'neg', `yours ${fmt.pct(s.winPct)}, with your BE rate`)}
          ${kpi('Max drawdown', fmt.usd(-s.maxDD), s.maxDD > 0 ? 'neg' : '', `${fmt.pct(s.maxDDPct)} of ${fmt.usdCompact(st.accountSize)}`)}
          ${kpi('Largest win', fmt.usd(s.largestWin, { sign: true }), 'pos')}
          ${kpi('Largest loss', fmt.usd(s.largestLoss), 'neg')}
        </div>
      </section>

      <section class="card">
        <h2>Averages</h2>
        <table class="t">
          <thead><tr><th></th><th>Net $</th><th>Points</th><th>R</th></tr></thead>
          <tbody>
            <tr><td><span class="dot win"></span>Avg win</td><td class="pos">${fmt.usd(s.avgWinUsd, { sign: true })}</td><td>${fmt.pts(s.avgWinPts, 1)}</td><td>${fmt.r(s.avgWinR)}</td></tr>
            <tr><td><span class="dot loss"></span>Avg loss</td><td class="neg">${fmt.usd(s.avgLossUsd, { sign: true })}</td><td>${fmt.pts(s.avgLossPts, 1)}</td><td>${fmt.r(s.avgLossR)}</td></tr>
            <tr><td><span class="dot be"></span>Avg BE</td><td>${fmt.usd(s.avgBEUsd, { sign: true })}</td><td>${fmt.pts(s.avgBEPts, 1)}</td><td>${fmt.r(s.avgBER)}</td></tr>
          </tbody>
        </table>
      </section>

      <section class="card">
        <h2>Streaks</h2>
        <div class="kpis">
          ${kpi('Longest win streak', fmt.int(k.win), 'pos', 'BE breaks the streak')}
          ${kpi('Longest loss streak', fmt.int(k.loss), 'neg', 'BE breaks the streak')}
          ${kpi('Longest BE streak', fmt.int(k.be), 'flat')}
          ${kpi('Non-win streak', fmt.int(k.nonWin), 'neg', 'losses + BE in a row')}
          ${kpi('Non-loss streak', fmt.int(k.nonLoss), 'pos', 'wins + BE in a row')}
          ${kpi('Current', k.current ? k.current.count + ' ' + k.current.type : '—', k.current ? { WIN: 'pos', LOSS: 'neg', BE: 'flat' }[k.current.type] : '')}
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>Equity curve</h2><small>net $, closed trades</small></div>
        <div class="chart-box tall"><canvas id="c-equity" role="img" aria-label="Equity curve"></canvas></div>
      </section>

      <section class="card">
        <div class="card-head"><h2>R-multiple distribution</h2><small>${fmt.int(s.rCount)} trades with a stop</small></div>
        <div class="chart-box"><canvas id="c-rhist" role="img" aria-label="R multiple histogram"></canvas></div>
        <div class="legend"><span><span class="dot loss"></span>losses</span><span><span class="dot be"></span>around 0R</span><span><span class="dot win"></span>wins</span></div>
      </section>

      <section class="card">
        <h2>P&amp;L by day of week</h2>
        <div class="chart-box"><canvas id="c-dow" role="img" aria-label="Net P&L by day of week"></canvas></div>
      </section>

      <section class="card">
        <div class="card-head"><h2>P&amp;L by hour</h2><small>entry hour, as logged</small></div>
        <div class="chart-box"><canvas id="c-hour" role="img" aria-label="Net P&L by hour"></canvas></div>
      </section>

      <section class="card">
        <h2>P&amp;L by setup</h2>
        <div class="chart-box" id="setup-box"><canvas id="c-setup" role="img" aria-label="Net P&L by setup"></canvas></div>
      </section>

      ${beCard(be, st)}
    `;

    App.chartDefs.equity(App.$('#c-equity', body), trades);
    const bins = S.rHistogram(trades.filter((t) => t.r != null).map((t) => t.r));
    if (bins.length) App.chartDefs.rHist(App.$('#c-rhist', body), bins);
    else App.$('#c-rhist', body).parentElement.innerHTML = '<div class="chart-missing">Add stop prices to see R multiples.</div>';
    App.chartDefs.pnlBars(App.$('#c-dow', body), S.pnlByDayOfWeek(trades));
    App.chartDefs.pnlBars(App.$('#c-hour', body), S.pnlByHour(trades));
    const setups = S.pnlBySetup(trades);
    App.$('#setup-box', body).style.height = Math.max(160, 34 * setups.length + 50) + 'px';
    App.chartDefs.pnlBars(App.$('#c-setup', body), setups, { horizontal: true });
  }

  function beCard(be, st) {
    const T = fmt.num(be.target, 0);
    const mo = be.movedToBEOutcomes;
    const tpBetter = be.fixedTpDelta > 0;
    return `
      <section class="card">
        <div class="card-head"><h2>Breakeven analysis</h2><small>target +${T} pts · <a href="#/settings">change</a></small></div>
        <div class="kv"><span>Moved stop to BE</span><b>${fmt.int(be.movedToBE)} trades (${fmt.pct(be.movedToBEPct)})</b></div>
        <div class="kv"><span>…then ended as</span><b><span class="pos">${mo.WIN} W</span> · <span class="flat">${mo.BE} BE</span> · <span class="neg">${mo.LOSS} L</span></b></div>
        <div class="kv"><span>Reached +${T}, stopped at BE</span><b>${fmt.int(be.reachedThenBE)} trades</b></div>
        <div class="kv"><span>$ left on the table (TP at +${T})</span><b class="${be.leftOnTableBE > 0 ? 'neg' : ''}">${fmt.usd(be.leftOnTableBE)}</b></div>
        <div class="kv"><span>Reached +${T}, ended a loss</span><b>${fmt.int(be.reachedThenLoss)} · ${fmt.usd(be.leftOnTableLoss)}</b></div>
        <div class="kv"><span>Ran past +${T} (holding paid)</span><b>${fmt.int(be.ranPastTarget)} · <span class="pos">${fmt.usd(be.gainedByHolding, { sign: true })}</span></b></div>
        <div class="callout${tpBetter ? ' warn' : ''}">
          A hard take-profit at <b>+${T} pts</b> on all ${fmt.int(be.reachedTarget)} trades that reached it would have
          ${tpBetter ? `<b>added ${fmt.usd(be.fixedTpDelta)}</b>` : `<b>cost you ${fmt.usd(-be.fixedTpDelta)}</b>`} versus what you actually did.
        </div>
        <p class="section-note">MFE recorded on ${fmt.int(be.withMfe)} of ${fmt.int(be.total)} trades. Trades without MFE only count as "reached" if they closed at +${T} or better.</p>
      </section>`;
  }

  App.views.dashboard = { title: 'Dashboard', render };
})();
