/* Prop firm simulator, multi-account mode and what-if projection. */
(function () {
  'use strict';
  const App = window.App;
  const S = window.TradeStats;
  const fmt = App.fmt;
  const esc = App.esc;
  const C = () => App.colors;

  App.propResults = App.propResults || {};
  const R = App.propResults;

  function defaults() {
    const st = App.state.settings;
    return Object.assign(
      {
        tab: 'eval',
        preset: '50K',
        ddType: 'eod',
        trailStopsAtStart: true,
        dllAction: 'pause',
        consistencyPct: 0,
        contracts: st.defaultContracts,
        instrument: 'asTraded',
        tradesPerDay: null,
        maxTrades: 1000,
        runs: 10000,
        targetBlow: 10,
        maxContracts: 30,
        multi: { accounts: 5, staggerDays: 0, horizonDays: 60, payoutEveryDays: 10, payoutBuffer: 2000, payoutSplit: 90, costPerAccount: 150, runs: 2000 },
        whatif: { trades: 1000, winPct: 30, bePct: 15, avgWinPts: 60, avgLossPts: 18, contracts: st.defaultContracts, instrument: st.defaultInstrument },
      },
      S.PROP_PRESETS['50K']
    );
  }

  function ensure() {
    const d = defaults();
    const p = Object.assign({}, d, App.state.prop || {});
    p.multi = Object.assign({}, d.multi, (App.state.prop && App.state.prop.multi) || {});
    p.whatif = Object.assign({}, d.whatif, (App.state.prop && App.state.prop.whatif) || {});
    App.state.prop = p;
    return p;
  }

  const field = (label, k, type, extra) =>
    `<label class="field"><span>${label}</span><input data-k="${k}" data-type="${type || 'num'}" inputmode="${type === 'int' ? 'numeric' : 'decimal'}"${extra || ''}></label>`;

  function tradesInfo() {
    const trades = App.filtered();
    const days = new Set(trades.map((t) => t.date)).size || 1;
    const perDay = trades.length / days;
    return { trades, perDay, autoTpd: Math.max(1, Math.round(perDay)) };
  }

  function rules(p, info) {
    return {
      startBalance: p.startBalance,
      maxDrawdown: p.maxDrawdown,
      ddType: p.ddType,
      trailStopsAtStart: p.trailStopsAtStart,
      profitTarget: p.profitTarget,
      dailyLossLimit: p.dailyLossLimit || 0,
      dllAction: p.dllAction,
      consistencyPct: p.consistencyPct || 0,
      tradesPerDay: p.tradesPerDay || info.autoTpd,
      maxTrades: p.maxTrades || 1000,
    };
  }

  const ddLabel = { eod: 'EOD trailing', intraday: 'Intraday trailing', static: 'Static' };
  const rulesSummary = (p, info) =>
    `${esc(App.scopeName())} · ${fmt.usdCompact(p.startBalance)} · ${ddLabel[p.ddType]} ${fmt.usdCompact(p.maxDrawdown)} DD · ${p.contracts} ${
      p.instrument === 'asTraded' ? 'contracts (as traded)' : esc(p.instrument)
    } · ${p.tradesPerDay || info.autoTpd} trades/day`;

  /* ================================================================== */

  function render(el) {
    const p = ensure();
    el.innerHTML = `
      <div class="seg tabs" id="prop-tabs"><button data-v="eval">Prop sim</button><button data-v="multi">Multi-account</button><button data-v="whatif">What-if</button></div>
      <div id="prop-body"></div>`;
    const body = App.$('#prop-body', el);
    const show = () => {
      App.charts.destroyAll();
      ({ eval: renderEval, multi: renderMulti, whatif: renderWhatIf })[p.tab](body, p);
    };
    App.seg(el, '#prop-tabs', p.tab, (v) => {
      p.tab = v;
      App.saveProp();
      show();
    });
    show();
  }

  /* ---------------- Eval sim ---------------- */

  /** Prop-firm evaluations are a futures thing: a crypto account gets a pointer instead. */
  function cryptoNotice(body) {
    const acc = App.currentAccount();
    body.innerHTML = `<section class="card empty">${App.emptyIcon('target')}<h2>Prop Sim is for futures accounts</h2>
      <p>“${esc(acc.name)}” is a crypto account. Evaluations and multi-account sims replay futures trades against prop-firm rules. The What-if tab works for any win rate and R.</p>
      <div class="stack"><button class="btn btn-primary btn-block" data-whatif>Open What-if</button><button class="btn btn-block" data-switch>Switch account</button><a class="btn btn-block" href="#/dashboard">Crypto dashboard</a></div></section>`;
    App.$('[data-whatif]', body).addEventListener('click', () => {
      const p = ensure();
      p.tab = 'whatif';
      App.saveProp();
      App.rerender();
    });
    App.$('[data-switch]', body).addEventListener('click', () => App.openAccountSheet());
  }

  function renderEval(body, p) {
    if (App.cryptoMode()) return cryptoNotice(body);
    const info = tradesInfo();
    const instruments = Object.keys(App.state.settings.instruments);
    if (!App.scoped().length) {
      const acc = App.currentAccount();
      const anyTrades = App.computed().length > 0;
      body.innerHTML = `<section class="card empty">${App.emptyIcon('target')}<h2>${acc && anyTrades ? 'No trades in ' + esc(acc.name) : 'No trades to simulate'}</h2><p>The simulator replays the selected account's trades in random order. ${
        anyTrades ? 'Pick another account with the button at the top, or add trades to this one.' : 'Add or import some first, or generate samples.'
      }</p>
        <div class="stack"><button class="btn btn-primary btn-block" data-sample>Generate 1,000 sample trades</button><a class="btn btn-block" href="#/import">Import CSV</a></div></section>`;
      App.$('[data-sample]', body).addEventListener('click', () => App.generateSamples());
      return;
    }
    const cur = App.currentAccount();
    const rank = { evaluation: 0, funded: 1, personal: 2, sample: 3 };
    const ruleAccounts = App.activeAccounts()
      .filter((a) => (a === cur || !App.A.isSampleAccount(a)) && !App.isCrypto(a))
      .sort((a, b) => (b === cur) - (a === cur) || rank[a.type] - rank[b.type]);
    body.innerHTML = `
      <div id="pf"></div>
      <section class="card stack">
        <h2>Account rules</h2>
        ${
          ruleAccounts.length
            ? `<div><span class="field-label">Load from an account</span>
          <div class="chips scroll" id="rule-chips" style="margin-top:0">${ruleAccounts
            .map((a) => `<button type="button" class="chip${p.rulesFrom === a.id ? ' on' : ''}" data-acc="${esc(a.id)}">${App.accountDot(a)}${esc(a.name)}</button>`)
            .join('')}</div></div>`
            : ''
        }
        <div class="seg small" id="seg-preset">${Object.keys(S.PROP_PRESETS).map((k) => `<button type="button" data-v="${k}">${k}</button>`).join('')}</div>
        <div class="grid2">
          ${field('Starting balance $', 'startBalance')}
          ${field('Max drawdown $', 'maxDrawdown')}
          ${field('Profit target $', 'profitTarget')}
          ${field('Daily loss limit $', 'dailyLossLimit')}
        </div>
        <div><span class="field-label">Drawdown type</span>
          <div class="seg small" id="seg-dd"><button type="button" data-v="eod">EOD trailing</button><button type="button" data-v="intraday">Intraday</button><button type="button" data-v="static">Static</button></div>
        </div>
        <label class="check" id="lock-row"><input type="checkbox" data-k="trailStopsAtStart"> Trailing stops at starting balance</label>
        <div class="grid2">
          <label class="field"><span>When daily limit hits</span><select data-k="dllAction">${App.options([['pause', 'Pause the day'], ['fail', 'Fail account']])}</select></label>
          ${field('Consistency rule %', 'consistencyPct')}
        </div>
        <p class="section-note" id="dd-note"></p>
      </section>

      <section class="card stack">
        <h2>Simulation</h2>
        <div class="grid2">
          ${field('Contracts', 'contracts', 'int')}
          <label class="field"><span>Price trades as</span><select data-k="instrument">${App.options([['asTraded', 'As traded']].concat(instruments))}</select></label>
          ${field('Trades per day', 'tradesPerDay', 'int', ` placeholder="auto (${fmt.num(info.perDay, 1)})"`)}
          ${field('Max trades per run', 'maxTrades', 'int')}
          ${field('Runs', 'runs', 'int')}
        </div>
        <p class="section-note">Each run draws your trades at random (with replacement), re-sized to this many contracts, until the account passes, blows, or hits the trade cap. Fixed seed, so changes you make are compared on the same random draws.</p>
        <button class="btn btn-primary btn-block" id="run-eval">Run simulation</button>
      </section>
      <div id="eval-results"></div>

      <section class="card stack">
        <h2>Position-size helper</h2>
        <p class="section-note">Finds the most contracts that keep the chance of blowing the account at or under your limit (2,000 runs per size, same rules as above).</p>
        <div class="grid2">
          ${field('Max P(blow) %', 'targetBlow')}
          ${field('Test up to (contracts)', 'maxContracts', 'int')}
        </div>
        <button class="btn btn-block" id="run-size">Find max contracts</button>
        <div id="size-results"></div>
      </section>`;

    App.filterBar(App.$('#pf', body), () => App.rerender(), 'sampling ' + fmt.int(info.trades.length) + ' trades');
    const ddNote = () => {
      const n = {
        eod: 'Max-loss line trails your highest end-of-day balance; breaches are checked after every trade.',
        intraday: 'Max-loss line trails your highest balance including open profit (uses MFE when you logged it).',
        static: 'Max-loss line never moves: starting balance minus max drawdown.',
      }[p.ddType];
      App.$('#dd-note', body).textContent = n + ' Set the daily loss limit or consistency rule to 0 to turn it off.';
      App.$('#lock-row', body).hidden = p.ddType === 'static';
    };
    const unlinkRules = () => {
      p.rulesFrom = null;
      App.$$('#rule-chips .chip', body).forEach((b) => b.classList.remove('on'));
    };
    App.$$('#rule-chips [data-acc]', body).forEach((b) =>
      b.addEventListener('click', () => {
        const acc = App.account(b.dataset.acc);
        if (!acc) return;
        Object.assign(p, App.A.propRules(acc), { preset: 'custom', rulesFrom: acc.id });
        App.saveProp();
        renderEval(body, p);
        App.toast('Loaded rules from ' + acc.name);
      })
    );
    App.bind(body, p, (k) => {
      if (['startBalance', 'maxDrawdown', 'profitTarget', 'dailyLossLimit'].includes(k)) {
        p.preset = 'custom';
        App.$$('#seg-preset button', body).forEach((b) => b.classList.remove('on'));
        unlinkRules();
      }
      App.saveProp();
    });
    App.seg(body, '#seg-preset', p.preset, (v) => {
      unlinkRules();
      Object.assign(p, S.PROP_PRESETS[v], { preset: v });
      App.saveProp();
      ['startBalance', 'maxDrawdown', 'profitTarget', 'dailyLossLimit'].forEach((k) => (App.$(`[data-k="${k}"]`, body).value = p[k]));
    });
    App.seg(body, '#seg-dd', p.ddType, (v) => {
      if (v !== p.ddType) unlinkRules();
      p.ddType = v;
      App.saveProp();
      ddNote();
    });
    ddNote();

    App.$('#run-eval', body).addEventListener('click', (e) =>
      App.busy(e.currentTarget, async () => {
        const info2 = tradesInfo();
        if (!info2.trades.length) return App.toast('No trades match the filters');
        const params = rules(p, info2);
        const res = await App.runJob('eval', {
          trades: App.simTrades(info2.trades),
          contracts: Math.max(1, p.contracts || 1),
          settings: { instruments: App.state.settings.instruments },
          instrument: p.instrument,
          params,
          opts: { runs: Math.min(100000, Math.max(100, p.runs || 10000)), paths: 50, seed: 2024 },
        });
        R.eval = { res, summary: rulesSummary(p, info2), n: info2.trades.length };
        showEval(body);
      })
    );
    App.$('#run-size', body).addEventListener('click', (e) =>
      App.busy(e.currentTarget, async () => {
        const info2 = tradesInfo();
        if (!info2.trades.length) return App.toast('No trades match the filters');
        const target = Math.max(0.1, Math.min(100, p.targetBlow || 10)) / 100;
        const res = await App.runJob('size', {
          trades: App.simTrades(info2.trades),
          settings: { instruments: App.state.settings.instruments },
          params: rules(p, info2),
          opts: { targetBlow: target, maxContracts: Math.min(200, Math.max(1, p.maxContracts || 30)), runs: 2000, instrument: p.instrument },
        });
        R.size = { res, summary: rulesSummary(p, info2) };
        showSize(body);
      })
    );
    if (R.eval) showEval(body);
    if (R.size) showSize(body);
  }

  function showEval(body) {
    const { res, summary, n } = R.eval;
    const host = App.$('#eval-results', body);
    const ls = res.lossStreak;
    host.innerHTML = `
      <section class="card">
        <div class="card-head"><h2>Results</h2><small>${fmt.int(res.runs)} runs · ${fmt.int(n)} trades sampled</small></div>
        <p class="section-note" style="margin-top:-4px">${summary}</p>
        <div class="kpis k3">
          <div class="kpi"><div class="label">Pass</div><div class="value pos">${fmt.pct(res.pPass)}</div></div>
          <div class="kpi"><div class="label">Blow</div><div class="value neg">${fmt.pct(res.pBlow)}</div></div>
          <div class="kpi"><div class="label">Neither</div><div class="value flat">${fmt.pct(res.pTimeout)}</div><div class="sub">hit ${fmt.int(res.params.maxTrades)} cap</div></div>
        </div>
        <div class="kpis k2 mt">
          <div class="kpi"><div class="label">Median to pass</div><div class="value">${res.medianTradesToPass != null ? fmt.int(res.medianTradesToPass) + ' trades' : '—'}</div><div class="sub">${res.medianDaysToPass != null ? fmt.int(res.medianDaysToPass) + ' trading days' : ''}</div></div>
          <div class="kpi"><div class="label">Median to blow</div><div class="value">${res.medianTradesToBlow != null ? fmt.int(res.medianTradesToBlow) + ' trades' : '—'}</div><div class="sub">${res.medianDaysToBlow != null ? fmt.int(res.medianDaysToBlow) + ' trading days' : ''}</div></div>
        </div>
        <h3 class="subhead">50 sample equity paths</h3>
        <div class="chart-box tall mt"><canvas id="c-paths" role="img" aria-label="Fifty simulated account balance paths"></canvas></div>
        <div class="legend">
          <span><span class="ln" style="border-color:${C().win}"></span>passed</span>
          <span><span class="ln" style="border-color:${C().loss}"></span>blown</span>
          <span><span class="ln" style="border-color:${C().be}"></span>undecided</span>
          <span><span class="ln dash" style="border-color:${C().win}"></span>profit target</span>
          <span><span class="ln dash" style="border-color:${C().loss}"></span>max-loss line${res.params.ddType !== 'static' ? ' (faint = trailing, per path)' : ''}</span>
        </div>
        <h3 class="subhead">Worst losing streak in each run</h3>
        <div class="chart-box mt"><canvas id="c-streak" role="img" aria-label="Distribution of the worst losing streak per run"></canvas></div>
        <p class="section-note">Consecutive losses (a BE trade ends the streak): median ${fmt.num(ls.median, 0)}, 90th pct ${fmt.num(ls.p90, 0)}, 95th pct ${fmt.num(ls.p95, 0)}, worst ${ls.max}.
          Counting BE as a non-win: median ${fmt.num(res.nonWinStreak.median, 0)}, 95th pct ${fmt.num(res.nonWinStreak.p95, 0)}.</p>
      </section>`;
    App.chartDefs.paths(App.$('#c-paths', host), res);
    App.chartDefs.countHist(App.$('#c-streak', host), ls.hist, {
      xTitle: 'Losses in a row',
      label: 'Runs',
      colorFn: () => C().loss,
      titleFn: (v) => `Worst streak: ${v} losses`,
    });
  }

  function showSize(body) {
    const { res, summary } = R.size;
    const host = App.$('#size-results', body);
    const best = res.rows[res.best - 1];
    host.innerHTML = `
      <div class="mt">
        ${
          res.best
            ? `<div class="big-answer">${res.best} contract${res.best > 1 ? 's' : ''}</div>
               <p class="section-note">P(blow) ${fmt.pct(best.pBlow)} (limit ${fmt.pct(res.targetBlow)}) · P(pass) ${fmt.pct(best.pPass)} · median ${best.medianTradesToPass != null ? fmt.int(best.medianTradesToPass) : '—'} trades to pass</p>`
            : `<div class="big-answer neg">None fit</div>
               <p class="section-note">Even 1 contract has P(blow) ${fmt.pct(res.rows[0] ? res.rows[0].pBlow : null)}, above your ${fmt.pct(res.targetBlow)} limit.</p>`
        }
        <p class="section-note">${summary}</p>
        <div class="chart-box"><canvas id="c-size" role="img" aria-label="Pass and blow probability by contract count"></canvas></div>
        <div class="legend"><span><span class="ln" style="border-color:${C().win}"></span>P(pass)</span><span><span class="ln" style="border-color:${C().loss}"></span>P(blow)</span><span><span class="ln dash" style="border-color:${App.alpha(C().ink, 0.55)}"></span>your limit</span></div>
      </div>`;
    if (res.rows.length) App.chartDefs.sizeCurve(App.$('#c-size', host), res.rows, res.targetBlow);
  }

  /* ---------------- Multi-account ---------------- */

  function renderMulti(body, p) {
    if (App.cryptoMode()) return cryptoNotice(body);
    const info = tradesInfo();
    if (!App.scoped().length) return renderEval(body, p);
    body.innerHTML = `
      <section class="card stack">
        <h2>Copy-trade N accounts</h2>
        <p class="section-note">Every account takes the <b>same</b> trades. Each one runs the evaluation; when it passes it becomes a funded account with the same drawdown rules and pays out on a schedule. Uses the rules from the Prop sim tab:<br>${rulesSummary(p, info)}</p>
        <div class="grid2">
          ${field('Accounts', 'multi.accounts', 'int')}
          ${field('Stagger starts (days)', 'multi.staggerDays', 'int')}
          ${field('Horizon (trading days)', 'multi.horizonDays', 'int')}
          ${field('Payout every (days)', 'multi.payoutEveryDays', 'int')}
          ${field('Keep buffer above floor $', 'multi.payoutBuffer')}
          ${field('Payout split %', 'multi.payoutSplit')}
          ${field('Cost per account $', 'multi.costPerAccount')}
          ${field('Runs', 'multi.runs', 'int')}
        </div>
        <button class="btn btn-primary btn-block" id="run-multi">Run multi-account simulation</button>
      </section>
      <div id="multi-results"></div>`;
    App.bind(body, p, () => App.saveProp());
    App.$('#run-multi', body).addEventListener('click', (e) =>
      App.busy(e.currentTarget, async () => {
        const info2 = tradesInfo();
        if (!info2.trades.length) return App.toast('No trades match the filters');
        const m = p.multi;
        const res = await App.runJob('multi', {
          trades: App.simTrades(info2.trades),
          contracts: Math.max(1, p.contracts || 1),
          settings: { instruments: App.state.settings.instruments },
          instrument: p.instrument,
          params: rules(p, info2),
          multi: {
            accounts: Math.min(50, Math.max(1, m.accounts || 1)),
            staggerDays: m.staggerDays || 0,
            horizonDays: Math.min(2000, Math.max(1, m.horizonDays || 60)),
            payoutEveryDays: m.payoutEveryDays || 10,
            payoutBuffer: m.payoutBuffer || 0,
            payoutSplit: (m.payoutSplit == null ? 90 : m.payoutSplit) / 100,
            costPerAccount: m.costPerAccount || 0,
          },
          opts: { runs: Math.min(20000, Math.max(100, m.runs || 2000)), seed: 4242 },
        });
        R.multi = { res, stagger: m.staggerDays || 0, summary: rulesSummary(p, info2) };
        showMulti(body);
      })
    );
    if (R.multi) showMulti(body);
  }

  function showMulti(body) {
    const { res, stagger, summary } = R.multi;
    const N = res.accounts;
    const host = App.$('#multi-results', body);
    host.innerHTML = `
      <section class="card">
        <div class="card-head"><h2>Results</h2><small>${fmt.int(res.runs)} runs · ${N} accounts</small></div>
        <p class="section-note" style="margin-top:-4px">${summary}</p>
        <div class="kpis">
          <div class="kpi"><div class="label">Payouts (avg)</div><div class="value pos">${fmt.usd(res.meanPayouts)}</div><div class="sub">expected total · median ${fmt.usdCompact(res.medianPayouts)} · ${fmt.usdCompact(res.p10Payouts)}–${fmt.usdCompact(res.p90Payouts)}</div></div>
          <div class="kpi"><div class="label">Net of costs</div><div class="value ${App.cls(res.meanNet)}">${fmt.usd(res.meanNet, { sign: true })}</div><div class="sub">expected · costs ${fmt.usd(res.totalCost)}</div></div>
          <div class="kpi"><div class="label">Beat costs</div><div class="value">${fmt.pct(res.pProfitable)}</div><div class="sub">of runs, payouts &gt; costs</div></div>
          <div class="kpi"><div class="label">Accounts passed</div><div class="value">${fmt.num(res.avgPassed, 1)} / ${N}</div><div class="sub">average</div></div>
          <div class="kpi"><div class="label">All blow</div><div class="value neg">${fmt.pct(res.pAllBlow)}</div><div class="sub">within the horizon</div></div>
          <div class="kpi"><div class="label">Same streak</div><div class="value neg">${fmt.pct(res.pAllBlowSameStreak)}</div><div class="sub">all blow, no win between</div></div>
        </div>
        <div class="callout${res.pAllGivenAny > 0.5 ? ' warn' : ''}">
          ${
            res.pAnyBlow
              ? `When at least one account blew (${fmt.pct(res.pAnyBlow)} of runs), <b>all ${N} went down on the same losing streak ${fmt.pct(res.pAllGivenAny)}</b> of the time.`
              : 'No account blew in any run.'
          }
          ${stagger === 0 && N > 1 ? '<br>With no stagger every account is identical, so a blow-up always takes all of them at once — copying multiplies payouts <i>and</i> risk. Try staggering starts by a few days.' : ''}
        </div>
        <h3 class="subhead">Accounts blown per run</h3>
        <div class="chart-box mt"><canvas id="c-blown" role="img" aria-label="Distribution of accounts blown per run"></canvas></div>
        <p class="section-note">Payout model: every N funded days, profit above max(start, max-loss line) + buffer is withdrawn and the split % paid to you. Eval and funded accounts use the same drawdown rules.</p>
      </section>`;
    App.chartDefs.countHist(App.$('#c-blown', host), res.blownHist, {
      xTitle: 'Accounts blown',
      label: 'Runs',
      colorFn: (v) => (v === 0 ? C().win : v === N ? C().loss : C().be),
      titleFn: (v) => `${v} of ${N} accounts blown`,
    });
  }

  /* ---------------- What-if ---------------- */

  function renderWhatIf(body, p) {
    const w = p.whatif;
    const instruments = Object.keys(App.state.settings.instruments);
    body.innerHTML = `
      <section class="card stack">
        <div class="card-head"><h2>What-if projection</h2>${App.scoped().length ? '<button class="btn btn-sm" id="use-mine" type="button">Use my stats</button>' : ''}</div>
        <div class="grid2">
          ${field('Number of trades', 'whatif.trades', 'int')}
          ${field('Contracts', 'whatif.contracts', 'int')}
          ${field('Win %', 'whatif.winPct')}
          ${field('Breakeven %', 'whatif.bePct')}
          ${field('Avg win (pts)', 'whatif.avgWinPts')}
          ${field('Avg loss (pts)', 'whatif.avgLossPts')}
          <label class="field"><span>Instrument</span><select data-k="whatif.instrument">${App.options(instruments)}</select></label>
          <div class="field"><span>Loss %</span><div class="kpi" style="min-height:48px;display:flex;align-items:center"><b id="loss-pct"></b></div></div>
        </div>
        <button class="btn btn-primary btn-block" id="run-whatif">Project</button>
      </section>
      <div id="whatif-results"></div>`;
    const lossPct = () => {
      const l = 100 - (Number(w.winPct) || 0) - (Number(w.bePct) || 0);
      const el = App.$('#loss-pct', body);
      el.textContent = fmt.num(l, 1) + '%';
      el.className = l < 0 ? 'neg' : '';
    };
    App.bind(body, p, () => {
      App.saveProp();
      lossPct();
    });
    lossPct();

    const mine = App.$('#use-mine', body);
    if (mine)
      mine.addEventListener('click', () => {
        const trades = App.filtered();
        if (!trades.length) return App.toast('No trades match the filters');
        const s = S.summarize(trades);
        const mode = (arr) => {
          const m = new Map();
          arr.forEach((x) => m.set(x, (m.get(x) || 0) + 1));
          return Array.from(m.entries()).sort((a, b) => b[1] - a[1])[0][0];
        };
        Object.assign(w, {
          trades: 1000,
          winPct: S.round(s.winPct * 100, 1),
          bePct: S.round(s.bePct * 100, 1),
          avgWinPts: S.round(s.avgWinPts || 0, 1),
          avgLossPts: S.round(Math.abs(s.avgLossPts || 0), 1),
          contracts: mode(trades.map((t) => t.contracts)),
          instrument: mode(trades.map((t) => t.instrument)),
        });
        App.saveProp();
        renderWhatIf(body, p);
        App.toast('Filled from ' + fmt.int(trades.length) + ' trades');
      });

    App.$('#run-whatif', body).addEventListener('click', (e) =>
      App.busy(e.currentTarget, async () => {
        const inst = App.state.settings.instruments[w.instrument] || { pointValue: 0, commission: 0 };
        const inputs = {
          trades: w.trades,
          winPct: w.winPct,
          bePct: w.bePct,
          avgWinPts: w.avgWinPts,
          avgLossPts: w.avgLossPts,
          contracts: w.contracts,
          pointValue: inst.pointValue,
          commission: inst.commission,
        };
        const res = await App.runJob('projection', { inputs, opts: { runs: 5000, seed: 99 } });
        if (res.error) return App.toast(res.error);
        R.whatif = { res, label: `${fmt.int(res.trades)} trades · ${w.contracts} ${esc(w.instrument)} · ${fmt.num(w.winPct, 1)}% W / ${fmt.num(w.bePct, 1)}% BE` };
        showWhatIf(body);
      })
    );
    if (R.whatif) showWhatIf(body);
  }

  function showWhatIf(body) {
    const { res, label } = R.whatif;
    const host = App.$('#whatif-results', body);
    const mc = res.mc;
    const row = (name, o, f, cls) =>
      `<tr><td>${name}</td><td class="${cls ? App.cls(o.p5) : ''}">${f(o.p5)}</td><td class="${cls ? App.cls(o.p50) : ''}">${f(o.p50)}</td><td class="${cls ? App.cls(o.p95) : ''}">${f(o.p95)}</td></tr>`;
    host.innerHTML = `
      <section class="card">
        <div class="card-head"><h2>Projection</h2><small>${label}</small></div>
        <div class="hero">
          <div class="label">Expected net P&amp;L</div>
          <div class="hero-value ${App.cls(res.expectedNet)}">${fmt.usd(res.expectedNet, { sign: true })}</div>
          <div class="hero-sub">Gross ${fmt.usd(res.expectedGross, { sign: true })} · Fees ${fmt.usd(-res.expectedFees)} · ${fmt.usd(res.expectancyUsd, { sign: true })}/trade (${fmt.r(res.expectancyR)})</div>
        </div>
        <div class="kpis mt">
          <div class="kpi"><div class="label">Max loss streak</div><div class="value neg">${fmt.num(res.expMaxLossStreak, 1)}</div><div class="sub">expected · 95% of the time ≤ ${res.p95MaxLossStreak}</div></div>
          <div class="kpi"><div class="label">Non-win streak</div><div class="value neg">${fmt.num(res.expMaxNonWinStreak, 1)}</div><div class="sub">expected max, BE as non-win · 95% ≤ ${res.p95MaxNonWinStreak}</div></div>
          <div class="kpi"><div class="label">Expectancy</div><div class="value ${App.cls(res.expectancyUsd)}">${fmt.usd(res.expectancyUsd, { sign: true })}</div><div class="sub">per trade · ${fmt.pts(res.expectancyPts, 1)} pts · ${fmt.r(res.expectancyR)}</div></div>
          <div class="kpi"><div class="label">Breakeven win %</div><div class="value">${fmt.pct(res.breakevenWinRate)}</div><div class="sub">of wins + losses</div></div>
        </div>
        <table class="t mt">
          <thead><tr><th>Monte Carlo (${fmt.int(mc.runs)})</th><th>5th</th><th>50th</th><th>95th</th></tr></thead>
          <tbody>
            ${row('Net P&amp;L', mc.pnl, (v) => fmt.usdCompact(v), true)}
            ${row('Max drawdown', mc.maxDD, (v) => fmt.usdCompact(-v))}
            ${row('Max loss streak', mc.maxLossStreak, (v) => fmt.int(v))}
          </tbody>
        </table>
        <div class="chart-box tall mt"><canvas id="c-fan" role="img" aria-label="Projected equity percentile band"></canvas></div>
        <div class="legend"><span><span class="sw" style="background:${App.alpha(App.chartDefs.fanColor(res.fan), 0.3)}"></span>5th–95th percentile band</span><span><span class="ln" style="border-color:${App.chartDefs.fanColor(res.fan)}"></span>median</span><span><span class="ln dash" style="border-color:${App.alpha(C().ink, 0.7)}"></span>expected</span></div>
        <p class="section-note">Every win is the avg win, every loss the avg loss, BE trades are 0 pts; fees are charged on every trade. Real results vary more because trade sizes vary.</p>
      </section>`;
    App.chartDefs.fan(App.$('#c-fan', host), res.fan);
  }

  App.views.prop = { title: 'Prop Sim', scoped: true, render };
})();
