/* Dashboard: stats, charts and breakeven analysis for the filtered trades. */
(function () {
  'use strict';
  const App = window.App;
  const S = window.TradeStats;
  const fmt = App.fmt;
  const esc = App.esc;

  /** Empty state for the selected account (or for the whole app when nothing is logged yet). */
  function emptyState() {
    const A = App.A;
    const acc = App.currentAccount();
    const sampleN = App.sampleTradeCount();
    if (!App.computed().length || (acc && A.isSampleAccount(acc))) {
      return `
      <section class="card empty">
        ${App.emptyIcon('chart')}
        <h2>${acc ? 'No trades in ' + esc(acc.name) : 'No trades yet'}</h2>
        <p>${acc && A.isSampleAccount(acc) ? 'Load 1,000 sample trades into this account to explore every stat. They stay out of your real accounts.' : "Log your first trade, import your broker's CSV, or load 1,000 sample trades to explore every stat."}</p>
        <div class="stack">
          <button class="btn btn-primary btn-block" data-sample>Generate 1,000 sample trades</button>
          <a class="btn btn-block" href="#/add">Add a trade</a>
          <a class="btn btn-block" href="#/import">Import CSV</a>
        </div>
      </section>`;
    }
    if (!acc && sampleN) {
      return `
      <section class="card empty">
        ${App.emptyIcon('chart')}
        <h2>No real trades yet</h2>
        <p>Your ${fmt.int(sampleN)} sample trades are in a sample account, and “All accounts” leaves sample accounts out.</p>
        <div class="stack">
          <button class="btn btn-primary btn-block" data-view-sample>View the sample account</button>
          <button class="btn btn-block" data-include>Include sample in All accounts</button>
          <a class="btn btn-block" href="#/add">Add a real trade</a>
        </div>
      </section>`;
    }
    return `
      <section class="card empty">
        ${App.emptyIcon('chart')}
        <h2>No trades in ${esc(acc ? acc.name : 'these accounts')}</h2>
        <p>Add a trade or import a CSV into this account, or switch accounts with the button at the top.</p>
        <div class="stack">
          <a class="btn btn-primary btn-block" href="#/add">Add a trade</a>
          <a class="btn btn-block" href="#/import">Import CSV</a>
        </div>
      </section>`;
  }

  /** Reminder that the numbers on screen include sample data. */
  function sampleNote() {
    const A = App.A;
    const acc = App.currentAccount();
    const showing = acc ? A.isSampleAccount(acc) : App.state.view.includeSample && App.sampleTradeCount() > 0;
    if (!showing) return '';
    return `<div class="callout sample-note"><b>Sample data.</b> ${
      acc ? `“${esc(acc.name)}” is a sample account, so “All accounts” leaves it out.` : 'All accounts currently includes your sample accounts.'
    }<div class="row"><button class="btn btn-sm btn-danger" data-clear-sample>Clear sample data</button></div></div>`;
  }

  function wireEmpty(el) {
    const on = (sel, fn) => {
      const b = App.$(sel, el);
      if (b) b.addEventListener('click', fn);
    };
    on('[data-sample]', () => App.generateSamples());
    on('[data-view-sample]', () => {
      const r = App.A.ensureSampleAccount(App.state.accounts);
      App.setAccount(r.account.id);
      App.rerender();
    });
    on('[data-include]', () => {
      App.state.view.includeSample = true;
      App.saveView();
      App.rerender();
    });
    on('[data-clear-sample]', () => App.clearSampleData());
  }

  /** Small inline-SVG equity curve for the hero card (works even before Chart.js loads). */
  function sparkline(trades) {
    if (trades.length < 2) return '';
    const W = 320, H = 64;
    const pts = [0];
    let eq = 0;
    for (const t of trades) {
      eq += t.netUsd;
      pts.push(eq);
    }
    const step = Math.max(1, Math.ceil(pts.length / 160));
    const ys = [];
    for (let i = 0; i < pts.length; i += step) ys.push(pts[i]);
    if ((pts.length - 1) % step) ys.push(pts[pts.length - 1]);
    let min = 0, max = 0;
    for (const v of ys) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const span = max - min || 1;
    const x = (i) => ((i / (ys.length - 1)) * W).toFixed(1);
    const y = (v) => (6 + (H - 12) * (1 - (v - min) / span)).toFixed(1);
    const d = ys.map((v, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(v)).join('');
    const color = eq >= 0 ? App.colors.win : App.colors.loss;
    const zero = min < 0 && max > 0 ? `<line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="#262626" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>` : '';
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Equity sparkline from $0 to ${fmt.usd(eq, { sign: true })}">
      <defs><linearGradient id="spark-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0.28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <path d="${d}L${W} ${H}L0 ${H}Z" fill="url(#spark-fill)"/>${zero}
      <path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    </svg>`;
  }

  const kpi = (label, value, cls, sub) =>
    `<div class="kpi"><div class="label">${label}</div><div class="value ${cls || ''}">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;

  function render(el) {
    const acc = App.currentAccount();
    // Crypto accounts (or "All accounts" switched to Crypto) get the crypto dashboard.
    if (App.family() === 'crypto') {
      el.innerHTML = (acc ? '' : App.totalsCard() + App.familySeg('crypto')) + '<div id="cdash"></div>';
      App.wireTotals(el);
      App.cryptoDashboard(App.$('#cdash', el), acc ? [acc] : App.scopeCryptoAccounts());
      return;
    }
    App.cryptoLeave();
    if (!App.scoped().length) {
      el.innerHTML = emptyState();
      wireEmpty(el);
      return;
    }
    const st = App.state.settings;
    const size = App.scopeSize();
    const trades = App.filtered();
    el.innerHTML = (acc ? '' : App.totalsCard() + App.familySeg('futures')) + sampleNote() + '<div id="dash-filters"></div><div id="dash-body"></div>';
    App.wireTotals(el);
    wireEmpty(el);
    App.filterBar(App.$('#dash-filters', el), () => App.rerender(), fmt.int(trades.length) + ' trades');
    const body = App.$('#dash-body', el);
    if (!trades.length) {
      body.innerHTML = `<section class="card empty">${App.emptyIcon('filter')}<h2>No trades match</h2><p>Nothing in this date range or filter combination. Widen the range or tap Reset filters.</p></section>`;
      return;
    }

    const s = S.summarize(trades, { startBalance: size });
    const be = S.beAnalysis(trades, { target: st.mfeTarget });
    const k = s.streaks;
    const needOk = s.winRateWL != null && s.breakevenWinRate != null && s.winRateWL >= s.breakevenWinRate;

    body.innerHTML = `
      <section class="card hero${trades.length < 2 ? ' no-spark' : ''}">
        <div class="label">Net P&amp;L</div>
        <div class="hero-value ${App.cls(s.netPnl)}">${fmt.usd(s.netPnl, { sign: true, d: Math.abs(s.netPnl) < 1000 ? 2 : 0 })}</div>
        <div class="hero-sub">${fmt.int(s.n)} trades · Gross ${fmt.usd(s.grossPnl, { sign: true })} · Fees ${fmt.usd(-s.totalFees)}</div>
        ${sparkline(trades)}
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
          ${kpi('Expectancy', fmt.usd(s.expectancyUsd, { sign: true }), App.cls(s.expectancyUsd), `per trade · ${fmt.r(s.expectancyR)} · ${fmt.pts(s.expectancyPts, 1)} pts`)}
          ${kpi('Profit factor', fmt.ratio(s.profitFactor), s.profitFactor >= 1 ? 'pos' : 'neg', `${fmt.usdCompact(s.grossProfit)} / ${fmt.usdCompact(s.grossLoss)}`)}
          ${kpi('Payoff ratio', fmt.ratio(s.payoffRatio), '', 'avg win ÷ avg loss')}
          ${kpi('Win % needed', fmt.pct(s.breakevenWinRate), needOk ? 'pos' : 'neg', `yours ${fmt.pct(s.winRateWL)} of W+L`)}
          ${kpi('Needed w/ BE', fmt.pct(s.breakevenWinRateAll), s.winPct >= s.breakevenWinRateAll ? 'pos' : 'neg', `win % of all trades · yours ${fmt.pct(s.winPct)}`)}
          ${kpi('Max drawdown', fmt.usd(-s.maxDD), s.maxDD > 0 ? 'neg' : '', `${fmt.pct(s.maxDDPct)} of ${fmt.usdCompact(size)}`)}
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
        <h2>Longest streaks</h2>
        <div class="kpis">
          ${kpi('Wins', fmt.int(k.win), 'pos', 'BE breaks the streak')}
          ${kpi('Losses', fmt.int(k.loss), 'neg', 'BE breaks the streak')}
          ${kpi('Breakevens', fmt.int(k.be), 'flat', 'BE trades in a row')}
          ${kpi('Non-wins', fmt.int(k.nonWin), 'neg', 'losses + BE in a row')}
          ${kpi('Non-losses', fmt.int(k.nonLoss), 'pos', 'wins + BE in a row')}
          ${kpi('Current streak', k.current ? k.current.count + ' ' + k.current.type : '—', k.current ? { WIN: 'pos', LOSS: 'neg', BE: 'flat' }[k.current.type] : '')}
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

  App.views.dashboard = { title: 'Dashboard', scoped: true, render, leave: () => App.cryptoLeave() };
})();
