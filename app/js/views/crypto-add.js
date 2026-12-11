/*
 * Add / edit a crypto trade (spot or perpetual). Rendered by the Add tab when the
 * chosen account is a crypto account. Leave the exit empty to save an OPEN position.
 *
 * P&L comes from one of two places, picked at the top of the form:
 *  - "Calculate from prices": gross from entry, exit and size, minus fees and funding;
 *  - "Enter P&L from exchange": the realized P&L Bybit / Binance shows is the truth.
 * Live math: P&L in quote currency and %, R from the stop, ROE on margin, % of the
 * account, margin used and the approximate isolated liquidation price.
 */
(function () {
  'use strict';
  const App = window.App;
  const S = window.TradeStats;
  const T = window.TradeCrypto;
  const fmt = App.fmt;
  const esc = App.esc;

  const NEW_ACCOUNT = '__new__';
  const LEV_CHIPS = [1, 2, 3, 5, 10, 20, 25, 50, 75, 100, 125];

  function newDraft(prev) {
    const st = App.state.settings;
    const p = prev || {};
    return {
      pnlMode: p.pnlMode || (st.cryptoPnlMode === 'exchange' ? 'exchange' : 'calc'),
      pnlSign: 'profit',
      pnl: '',
      pnlExFees: false,
      exFees: '',
      datetime: S.formatLocalDateTime(new Date()),
      closedAt: '',
      pair: p.pair || st.cryptoPair || 'BTCUSDT',
      market: p.market || (st.cryptoMarket === 'spot' ? 'spot' : 'perp'),
      side: p.side || 'long',
      leverage: p.leverage || st.cryptoLeverage || 10,
      entry: '',
      exit: '',
      stop: '',
      tp: '',
      size: '',
      sizeMode: T.SIZE_MODES.includes(p.sizeMode) ? p.sizeMode : 'coin',
      feeMode: p.feeMode || 'pct',
      feeEntry: p.feeEntry || st.cryptoFeeEntry || 'taker',
      feeExit: p.feeExit || st.cryptoFeeExit || 'taker',
      feesQuote: '',
      fundingDir: 'paid',
      funding: '',
      setup: p.setup || st.lastSetup || '',
      notes: '',
      link: '',
      accountId: p.accountPicked ? p.accountId : null,
      accountPicked: !!p.accountPicked,
    };
  }

  /** What the size field shows for a quantity in a size mode. */
  function sizeText(mode, qty, entry, leverage, market) {
    const v = T.sizeViews(qty, entry, leverage, market);
    if (mode === 'quote' && v.value != null) return String(Math.round(v.value * 100) / 100);
    if (mode === 'margin' && v.margin != null) return String(Math.round(v.margin * 100) / 100);
    return v.qty != null ? String(+v.qty.toPrecision(10)) : '';
  }

  /** Form values from a stored trade. */
  function toDraft(t) {
    const s = (v) => (v == null ? '' : String(v));
    // An imported trade with a P&L and no exit price is an exchange-P&L trade.
    const exchange = t.pnlMode === 'exchange' || (t.exit == null && t.pnl != null);
    const market = t.market === 'perp' ? 'perp' : 'spot';
    let sizeMode = T.SIZE_MODES.includes(t.sizeMode) ? t.sizeMode : 'coin';
    if (sizeMode === 'margin' && market !== 'perp') sizeMode = 'quote';
    const funding = Number(t.funding) || 0;
    const pnl = Number(t.pnl);
    return {
      pnlMode: exchange ? 'exchange' : 'calc',
      pnlSign: pnl < 0 ? 'loss' : 'profit',
      pnl: exchange && Number.isFinite(pnl) ? s(Math.abs(pnl)) : '',
      pnlExFees: !!t.pnlExFees,
      exFees: exchange && t.fees ? s(t.fees) : '',
      datetime: t.datetime,
      closedAt: t.closedAt || '',
      pair: t.pair,
      market,
      side: t.side === 'short' ? 'short' : 'long',
      leverage: t.leverage || 1,
      entry: s(t.entry),
      exit: s(t.exit),
      stop: s(t.stop),
      tp: s(t.tp),
      size: sizeText(sizeMode, t.qty, t.entry, t.leverage, market),
      sizeMode,
      feeMode: t.feeSpec || exchange ? 'pct' : 'quote',
      feeEntry: (t.feeSpec && t.feeSpec.entry) || 'taker',
      feeExit: (t.feeSpec && t.feeSpec.exit) || 'taker',
      feesQuote: t.feeSpec || exchange ? '' : s(t.fees),
      fundingDir: funding < 0 ? 'received' : 'paid',
      funding: funding ? s(Math.abs(funding)) : '',
      setup: t.setup || '',
      notes: t.notes || '',
      link: t.link || '',
      accountId: t.accountId,
      accountPicked: true,
    };
  }

  function accountOptions(keep) {
    return App.activeAccounts(keep)
      .map((a) => [a.id, a.name + ' · ' + App.A.TYPE_LABELS[a.type] + (a.archived ? ' (archived)' : '')])
      .concat([[NEW_ACCOUNT, '+ New account…']]);
  }

  /** The size mode that applies: spot has no leverage, so "margin" there is the position value. */
  const sizeModeOf = (d) => (d.sizeMode === 'margin' && d.market !== 'perp' ? 'quote' : d.sizeMode);

  /** Coins from the size field (quantity, position value ÷ entry, or margin × leverage ÷ entry). */
  function qtyOf(d) {
    return T.qtyFromSize(sizeModeOf(d), App.parseNum(d.size), App.parseNum(d.entry), Number(d.leverage) || 1, d.market);
  }

  /** A positive amount typed in a field that only takes amounts (a stray minus is ignored). */
  const amount = (v) => Math.abs(App.parseNum(v) || 0);

  /** The trade object the form describes (not saved). */
  function build(d, editing) {
    const st = App.state.settings;
    const exchange = d.pnlMode === 'exchange';
    const entry = App.parseNum(d.entry);
    const exit = App.parseNum(d.exit);
    const qty = qtyOf(d);
    const fund = !exchange && d.market === 'perp' ? amount(d.funding) : 0;
    const t = {
      accountId: d.accountId,
      datetime: d.datetime,
      pair: T.normalizePair(d.pair),
      market: d.market,
      side: d.side,
      leverage: d.market === 'perp' ? Number(d.leverage) || 1 : 1,
      entry,
      exit,
      qty: qty == null ? null : +qty.toPrecision(12),
      sizeMode: sizeModeOf(d),
      stop: App.parseNum(d.stop),
      tp: App.parseNum(d.tp),
      // Stored signed: + paid (a cost), − received (income).
      funding: fund ? (d.fundingDir === 'received' ? -fund : fund) : 0,
      setup: d.setup || '',
      notes: (d.notes || '').trim(),
      link: (d.link || '').trim(),
    };
    if ((exit != null || exchange) && d.closedAt) t.closedAt = d.closedAt;
    if (exchange) {
      const p = App.parseNum(d.pnl);
      t.pnlMode = 'exchange';
      t.pnl = p == null ? null : d.pnlSign === 'loss' ? -Math.abs(p) : Math.abs(p);
      if (d.pnlExFees) t.pnlExFees = true;
      t.fees = amount(d.exFees);
    } else if (d.feeMode === 'pct') {
      // Rates are stored with the trade, so changing Settings later doesn't rewrite history.
      const keepOld = editing && editing.feeSpec && editing.feeSpec.entry === d.feeEntry && editing.feeSpec.exit === d.feeExit && editing.market === d.market;
      t.feeSpec = {
        entry: d.feeEntry,
        exit: d.feeExit,
        entryPct: keepOld ? editing.feeSpec.entryPct : T.feeRate(st, d.market, d.feeEntry),
        exitPct: keepOld ? editing.feeSpec.exitPct : T.feeRate(st, d.market, d.feeExit),
      };
      t.fees = entry != null && qty ? T.feesFromPct(entry, exit, qty, t.feeSpec.entryPct, t.feeSpec.exitPct) : 0;
    } else t.fees = amount(d.feesQuote);
    return t;
  }

  /**
   * Render the crypto form into el. editing: a stored crypto trade, or null for a new one.
   */
  App.cryptoForm = function (el, editing) {
    const st = App.state.settings;
    if (!editing) {
      if (!App.cryptoDraft) App.cryptoDraft = newDraft();
      const d0 = App.cryptoDraft;
      // The Add tab decided the account (switcher, last used, or picked in a form).
      const target = App.addDraft && App.addDraft.accountId;
      if (target && App.isCrypto(target)) {
        d0.accountId = target;
        d0.accountPicked = !!App.addDraft.accountPicked;
      }
      const ok = App.account(d0.accountId);
      if (!ok || ok.archived || !App.isCrypto(ok)) d0.accountId = App.defaultAddAccount({ crypto: true });
    }
    const d = editing ? toDraft(editing) : App.cryptoDraft;
    const acc = () => App.account(d.accountId);
    const cur = () => App.currency(acc());
    const setups = App.allSetups();
    if (d.setup && !setups.includes(d.setup)) setups.push(d.setup);
    const recent = Array.from(new Set(App.state.ctrades.filter((t) => t.accountId === d.accountId).slice(-40).reverse().map((t) => T.parsePair(t.pair).pair))).slice(0, 5);
    const pairList = Array.from(new Set(recent.concat(T.PAIRS)));
    const wasOpen = editing && T.computeCryptoTrade(editing).open;

    App.setTitle(editing ? (wasOpen ? 'Edit open position' : 'Edit crypto trade') : 'Add crypto trade');
    el.innerHTML = `
      <form id="crypto-form" autocomplete="off" novalidate>
        <section class="card stack" id="pnl-card">
          <div><span class="field-label">P&amp;L</span>
            <div class="seg small pnl-seg" id="seg-pnl" role="radiogroup" aria-label="Where the P&L comes from"><button type="button" data-v="calc">Calculate from prices</button><button type="button" data-v="exchange">Enter P&amp;L from exchange</button></div></div>
          <div id="ex-fields" class="stack">
            <div><span class="field-label">Realized P&amp;L the exchange shows</span>
              <div class="seg small" id="seg-sign"><button type="button" data-v="profit">Profit</button><button type="button" data-v="loss">Loss</button></div></div>
            <label class="field"><span>Amount <span class="cur"></span></span><input class="big" data-k="pnl" inputmode="decimal" placeholder="e.g. 109.00"></label>
            <label class="field"><span>Fees <span class="cur"></span> <small class="opt">if known</small></span><input data-k="exFees" inputmode="decimal" placeholder="0.00"></label>
            <label class="check rich"><input type="checkbox" data-k="pnlExFees"><span><b>Fees not included</b><small>Tick if the P&amp;L above is before fees: the fees are then taken off it.</small></span></label>
          </div>
          <p class="section-note" id="pnl-note" style="margin:0"></p>
        </section>

        <section class="card stack">
          <div>
            <label class="field"><span>Account <span id="acc-dot"></span></span><select id="acc-sel">${App.options(accountOptions(d.accountId), d.accountId)}</select></label>
          </div>
          <label class="field"><span>Date &amp; time (entry)</span><input type="datetime-local" data-k="datetime" required></label>
          <label class="field"><span>Coin / pair</span><input data-k="pair" list="pair-list" autocapitalize="characters" spellcheck="false" placeholder="BTCUSDT" enterkeyhint="next" aria-describedby="pair-hint">
            <datalist id="pair-list">${pairList.map((p) => `<option value="${esc(p)}"></option>`).join('')}</datalist></label>
          <div class="chips scroll" id="pair-chips">${pairList
            .slice(0, 8)
            .map((p) => `<button type="button" class="chip" data-pair="${esc(p)}">${esc(T.parsePair(p).base)}</button>`)
            .join('')}</div>
          <div class="warnline" id="pair-hint" hidden></div>
          <div class="seg" id="seg-market"><button type="button" data-v="spot">Spot</button><button type="button" data-v="perp">Perpetual</button></div>
          <div class="seg side" id="seg-side"><button type="button" data-v="long">LONG</button><button type="button" data-v="short">SHORT</button></div>
          <div class="field" id="lev-field"><span class="field-label">Leverage <b id="lev-val"></b></span>
            <div class="lev-row"><input type="range" id="lev-range" min="1" max="${T.MAX_LEVERAGE}" step="1" aria-label="Leverage"><div class="input-suffix lev-num"><input data-k="leverage" data-type="num" inputmode="decimal" aria-label="Leverage value"><em>x</em></div></div>
            <div class="chips scroll">${LEV_CHIPS.map((n) => `<button type="button" class="chip" data-lev="${n}">${n}x</button>`).join('')}</div>
          </div>
        </section>

        <section class="card">
          <div class="grid2">
            <label class="field"><span>Entry price <small class="opt" id="entry-opt"></small></span><input class="big price" data-k="entry" inputmode="decimal" placeholder="0.00"></label>
            <label class="field"><span>Exit price <small class="opt" id="exit-opt">empty = open</small></span><input class="big price" data-k="exit" inputmode="decimal" placeholder="open"></label>
            <label class="field"><span>Stop loss</span><input class="price" data-k="stop" inputmode="decimal" placeholder="optional"></label>
            <label class="field"><span>Take profit</span><input class="price" data-k="tp" inputmode="decimal" placeholder="optional"></label>
          </div>
          <label class="field mt" id="closed-field"><span>Closed at (optional)</span><input type="datetime-local" data-k="closedAt"></label>
          <div class="field mt"><span class="field-label">Size · <b id="size-label"></b></span>
            <div class="seg small" id="seg-size" role="radiogroup" aria-label="Size as"><button type="button" data-v="coin">Quantity</button><button type="button" data-v="quote">Position value</button><button type="button" data-v="margin" id="size-margin">Margin</button></div>
            <div class="input-suffix size-input"><input class="big" data-k="size" inputmode="decimal" placeholder="0" aria-describedby="size-conv"><em id="size-unit"></em></div>
            <div class="size-conv" id="size-conv" aria-live="polite"></div>
          </div>
        </section>

        <section class="card" id="fees-card">
          <div class="card-head"><h2>Fees</h2><small><a href="#/settings?focus=crypto">default rates</a></small></div>
          <div class="seg small" id="seg-fee"><button type="button" data-v="pct">% maker / taker</button><button type="button" data-v="quote" id="fee-quote-btn">Amount</button></div>
          <div id="fee-pct" class="grid2 mt">
            <div class="field"><span class="field-label">Entry</span><div class="seg small" id="seg-fee-in"><button type="button" data-v="maker">Maker</button><button type="button" data-v="taker">Taker</button></div></div>
            <div class="field"><span class="field-label">Exit</span><div class="seg small" id="seg-fee-out"><button type="button" data-v="maker">Maker</button><button type="button" data-v="taker">Taker</button></div></div>
          </div>
          <label class="field mt" id="fee-amt"><span>Total fees <span class="cur"></span></span><input data-k="feesQuote" inputmode="decimal" placeholder="0.00"></label>
          <details class="adv" id="adv">
            <summary><span class="adv-title">Advanced</span><span class="adv-sum" id="adv-sum"></span>${App.icons.chevron}</summary>
            <div class="adv-body">
              <div id="funding-block">
                <span class="field-label">Funding</span>
                <div class="seg small" id="seg-fund"><button type="button" data-v="paid">Paid</button><button type="button" data-v="received">Received</button></div>
                <label class="field mt"><span>Funding amount <span class="cur"></span></span><input data-k="funding" inputmode="decimal" placeholder="0.00"></label>
                <p class="section-note">The small periodic payment between longs and shorts on perpetuals — usually well under 1% of the position. Paid lowers the P&amp;L, received raises it. Profit comes from the exit price, not from here.</p>
              </div>
              <p class="section-note" id="adv-spot" style="margin:0">Spot trades have no funding.</p>
            </div>
          </details>
        </section>

        <section class="card" id="ccalc" aria-live="polite"></section>

        <section class="card stack">
          <label class="field"><span>Setup <a href="#/settings?focus=setups" style="float:right;font-weight:500">Edit list</a></span>
            <select data-k="setup">${App.options([['', '— none —']].concat(setups), d.setup)}</select></label>
          <label class="field"><span>Notes</span><textarea data-k="notes" rows="3" placeholder="What happened?"></textarea></label>
          <label class="field"><span>Screenshot link</span><input data-k="link" type="url" inputmode="url" placeholder="https://www.tradingview.com/x/…" autocapitalize="off" spellcheck="false"></label>
          <p class="section-note">Never paste a seed phrase, private key or API secret — this app never needs one and refuses to save it.</p>
        </section>

        <div class="savebar"><button class="btn btn-primary btn-block" type="submit" id="save-btn"></button></div>
        ${
          editing
            ? `<div class="btn-row mt">${wasOpen ? `<button type="button" class="btn" id="close-pos">Close position…</button>` : `<a class="btn" href="#/trades">Cancel</a>`}<button type="button" class="btn btn-danger" id="del">${App.icons.trash.replace('<svg', '<svg width="18" height="18"')} Delete</button></div>`
            : ''
        }
      </form>`;

    const form = App.$('#crypto-form', el);
    const calc = App.$('#ccalc', el);
    const $ = (s) => App.$(s, form);
    const adv = $('#adv');
    // Open "Advanced" when the trade already has funding, so nothing is hidden that counts.
    if (App.parseNum(d.funding)) adv.open = true;

    function paintAccount() {
      const a = acc();
      $('#acc-dot').innerHTML = a ? App.accountDot(a) : '';
      App.$$('.cur', form).forEach((e) => (e.textContent = cur()));
    }
    function paintParts() {
      const perp = d.market === 'perp';
      const exchange = d.pnlMode === 'exchange';
      const base = T.parsePair(T.normalizePair(d.pair)).base || 'coins';
      $('#ex-fields').hidden = !exchange;
      $('#fees-card').hidden = exchange;
      $('#pnl-note').textContent = exchange
        ? 'The P&L you enter is used as the truth. Prices and size are optional, for R, ROE and the stats by coin and leverage.'
        : 'P&L = (exit − entry) × size for a long, (entry − exit) × size for a short, minus fees and funding.';
      $('#entry-opt').textContent = exchange ? 'optional' : '';
      $('#exit-opt').textContent = exchange ? 'optional' : 'empty = open';
      $('[data-k="exit"]').placeholder = exchange ? 'optional' : 'open';
      $('#lev-field').hidden = !perp;
      $('#funding-block').hidden = !perp;
      $('#adv-spot').hidden = perp;
      $('#fee-pct').hidden = d.feeMode !== 'pct';
      $('#fee-amt').hidden = d.feeMode === 'pct';
      $('#closed-field').hidden = !exchange && App.parseNum(d.exit) == null;
      $('#lev-val').textContent = perp ? fmt.num(Number(d.leverage) || 1, (Number(d.leverage) || 1) % 1 ? 1 : 0) + 'x' : '';
      $('#lev-range').value = String(Math.min(T.MAX_LEVERAGE, Math.max(1, Math.round(Number(d.leverage) || 1))));
      App.$$('[data-lev]', form).forEach((b) => b.classList.toggle('on', Number(b.dataset.lev) === Number(d.leverage)));
      App.$$('[data-pair]', form).forEach((b) => b.classList.toggle('on', b.dataset.pair === T.normalizePair(d.pair)));
      // Size: which of the three the field holds, in words and as the unit inside the field.
      const mode = sizeModeOf(d);
      $('#size-margin').hidden = !perp;
      App.$$('#seg-size button', form).forEach((b) => b.classList.toggle('on', b.dataset.v === mode));
      $('#size-label').textContent = mode === 'coin' ? `Quantity in ${base}` : mode === 'quote' ? `Position value in ${cur()}` : `Margin in ${cur()} (position value ÷ leverage)`;
      $('#size-unit').textContent = mode === 'coin' ? base : cur();
      $('[data-k="size"]').setAttribute('aria-label', $('#size-label').textContent);
      const amt = amount(d.funding);
      $('#adv-sum').textContent = perp ? (amt ? `funding ${d.fundingDir === 'received' ? 'received' : 'paid'} ${fmt.money(amt, cur(), { d: 2 })}` : 'funding: none') : '';
      const pp = T.parsePair(T.normalizePair(d.pair));
      const hint = $('#pair-hint');
      hint.hidden = !pp.quote || T.isStable(pp.quote);
      hint.textContent = `P&L of ${pp.pair} is in ${pp.quote}, but the account counts in ${cur()}. Use a ${cur()} pair if you can.`;
      const open = !exchange && App.parseNum(d.exit) == null;
      $('#save-btn').textContent = editing ? (open ? 'Save open position' : 'Save changes') : open ? 'Save open position' : 'Save trade';
    }

    const m = (v, o) => fmt.money(v, cur(), Object.assign({ unit: false, d: 2 }, o || {}));
    /** "Gross P&L +X · Fees −Y · Funding −Z = Net" so every number is visible. */
    function breakdown(c) {
      const ccy = esc(cur());
      if (c.pnlSource === 'exchange') {
        const reported = Number(c.pnl);
        return `<p class="breakdown">Exchange P&amp;L <b class="${App.cls(reported)}">${m(reported, { sign: true })}</b>${
          c.pnlExFees ? ` · Fees <b>${m(-c.fees)}</b>` : c.fees ? ` · fees ${m(c.fees)} already in it` : ''
        } = Net <b class="${App.cls(c.netUsd)}">${m(c.netUsd, { sign: true })}</b> ${ccy}</p>`;
      }
      const fund = c.funding ? `<b class="${c.funding > 0 ? 'neg' : 'pos'}">${m(-c.funding, { sign: true })}</b> (${c.funding > 0 ? 'paid' : 'received'})` : `<b>0.00</b>`;
      return `<p class="breakdown">Gross P&amp;L <b class="${App.cls(c.grossUsd)}">${m(c.grossUsd, { sign: true })}</b> · Fees <b>${m(-c.fees)}</b>${
        c.market === 'perp' ? ` · Funding ${fund}` : ''
      } = Net <b class="${App.cls(c.netUsd)}">${m(c.netUsd, { sign: true })}</b> ${ccy}</p>`;
    }

    function update() {
      paintParts();
      const t = build(d, editing);
      const c = T.computeCryptoTrade(t, App.cryptoOpts());
      const a = acc();
      const ccy = cur();
      const own = App.ccomputed().filter((x) => x.accountId === d.accountId && (!editing || x.id !== editing.id));
      const balance = a ? T.ledger(a, own).balance : 0;
      const base = T.parsePair(c.pair).base || 'coins';
      // Under the size field: the other two ways to read the same position.
      const v = T.sizeViews(c.qty, c.entry, c.leverage, c.market);
      const mode = sizeModeOf(d);
      const parts = [];
      if (v.value != null) {
        if (mode !== 'coin') parts.push(`${fmt.qty(v.qty)} ${esc(base)}`);
        if (mode !== 'quote') parts.push(`${fmt.money(v.value, ccy, { d: 2 })} position value`);
        if (mode !== 'margin' && c.market === 'perp') parts.push(`${fmt.money(v.margin, ccy, { d: 2 })} margin at ${fmt.num(c.leverage, c.leverage % 1 ? 1 : 0)}x`);
      }
      $('#size-conv').innerHTML = parts.length
        ? '= ' + parts.join(' · ')
        : App.parseNum(d.size) && mode !== 'coin'
          ? 'Enter the entry price to work out the quantity'
          : '';
      const pr = App.prices && App.prices.get(c.pair);
      const un = c.open && pr ? T.unrealizedPnl(c, pr.price) : null;
      const warns = [];
      if (T.fundingLooksWrong(c)) warns.push(`${App.FUNDING_WARNING} ${fmt.money(Math.abs(c.funding), ccy, { d: 2 })} is ${fmt.num((Math.abs(c.funding) / c.notional) * 100, 1)}% of the position.`);
      if (c.stop != null && c.entry != null && T.validateTrade(Object.assign({}, t, { qty: c.qty || 1, pnlMode: undefined })).some((e) => /stop/i.test(e))) warns.push(`The stop is on the wrong side of the entry for a ${d.side}.`);
      if (c.liq != null && c.stop != null && (c.side === 'long' ? c.liq >= c.stop : c.liq <= c.stop)) warns.push(`Liquidation (~${fmt.price(c.liq)}) comes before your stop.`);
      if (c.margin != null && a && c.margin > balance && balance > 0) warns.push(`Margin ${fmt.money(c.margin, ccy, { d: 0 })} is more than the account balance (${fmt.money(balance, ccy, { d: 0 })}).`);
      const pctAcct = c.netUsd != null && balance > 0 ? c.netUsd / balance : null;
      const riskPct = c.riskUsd != null && balance > 0 ? c.riskUsd / balance : null;
      const rSub = c.r != null ? (c.netR != null ? `net ${fmt.signed(c.netR, 2)}R after costs` : 'from the stop') : c.plannedR != null ? 'planned (TP)' : 'needs a stop';
      const feeSub = c.pnlSource === 'exchange' ? (c.pnlExFees ? 'taken off the P&L' : 'inside the P&L') : d.feeMode === 'pct' && t.feeSpec ? fmt.num(t.feeSpec.entryPct, 3) + '% + ' + (c.open ? 'exit later' : fmt.num(t.feeSpec.exitPct, 3) + '%') : esc(ccy);
      calc.innerHTML = `
        <div class="calc crypto-calc">
          <div class="kpi"><div class="label">Position</div><div class="value">${c.notional != null ? fmt.money(c.notional, ccy, { unit: false, d: c.notional >= 1000 ? 0 : 2 }) : '—'}</div><div class="sub">${esc(ccy)}</div></div>
          <div class="kpi"><div class="label">${c.market === 'perp' ? 'Margin' : 'Cost'}</div><div class="value">${c.margin != null ? fmt.money(c.margin, ccy, { unit: false, d: c.margin >= 1000 ? 0 : 2 }) : '—'}</div><div class="sub">${c.market === 'perp' ? fmt.num(c.leverage, 0) + 'x · isolated' : esc(ccy)}</div></div>
          <div class="kpi"><div class="label">Liq. price</div><div class="value ${c.liq != null ? 'neg' : ''}">${c.liq != null ? (Math.abs(c.liq) >= 10000 ? fmt.num(c.liq, 0) : fmt.price(c.liq)) : '—'}</div><div class="sub">${c.market === 'perp' ? '~ MMR ' + fmt.num(st.cryptoMmr, 2) + '%' : 'spot: none'}</div></div>
          <div class="kpi"><div class="label">Risk</div><div class="value">${c.riskUsd != null ? fmt.money(c.riskUsd, ccy, { unit: false }) : '—'}</div><div class="sub">${riskPct != null ? fmt.pct(riskPct, 2) + ' of account' : 'needs a stop'}</div></div>
          <div class="kpi"><div class="label">R multiple</div><div class="value ${c.r != null ? App.cls(c.r) : ''}">${c.r != null ? fmt.r(c.r) : c.plannedR != null ? fmt.num(c.plannedR, 2) + 'R' : '—'}</div><div class="sub">${rSub}</div></div>
          <div class="kpi"><div class="label">Fees</div><div class="value">${fmt.money(c.fees, ccy, { unit: false, d: c.fees && c.fees < 1 ? 4 : 2 })}</div><div class="sub">${feeSub}</div></div>
        </div>
        ${
          c.open
            ? `<div class="calc-foot"><div><small>Open position</small><div class="net ${un != null ? App.cls(un) : 'flat'}">${un != null ? fmt.money(un, ccy, { sign: true }) : 'No P&L yet'}</div></div><span class="badge neutral" style="font-size:14px;padding:6px 10px">OPEN</span></div>
               <p class="section-note">${un != null ? `Unrealized at ${fmt.price(pr.price)} (${esc(App.ago(pr.ts))}). ` : ''}Save without an exit price to track it under Open positions; tap Close when you exit.</p>`
            : `<div class="calc-foot"><div><small>Net P&amp;L${c.pnlSource === 'exchange' ? ' · from the exchange' : ' after fees' + (c.funding ? ' & funding' : '')}</small><div class="net ${App.cls(c.netUsd)}">${c.netUsd != null ? fmt.money(c.netUsd, ccy, { sign: true }) : '—'}</div></div>
                ${c.outcome ? `<span class="badge ${c.outcome.toLowerCase()}" style="font-size:14px;padding:6px 10px">${c.outcome === 'BE' ? 'BREAKEVEN' : c.outcome}</span>` : ''}</div>
               ${c.netUsd != null ? breakdown(c) : d.pnlMode === 'exchange' ? '<p class="breakdown">Enter the realized P&amp;L the exchange shows.</p>' : ''}
               <div class="kv-mini"><span>Move ${c.movePct != null ? fmt.signed(c.movePct * 100, 2) + '%' : '—'}</span><span>ROE ${c.roe != null ? fmt.signed(c.roe * 100, 1) + '%' : '—'} on margin</span><span>${pctAcct != null ? fmt.signed(pctAcct * 100, 2) + '% of account' : '—'}</span></div>`
        }
        ${warns.map((w) => `<div class="warnline">⚠ ${esc(w)}</div>`).join('')}`;
    }

    // Account select: a futures account switches the Add tab back to the futures form.
    const accSel = $('#acc-sel');
    accSel.addEventListener('change', async () => {
      let id = accSel.value;
      if (id === NEW_ACCOUNT) {
        accSel.value = d.accountId;
        const a = await App.newAccountDialog({ type: 'crypto' });
        if (!a) return;
        id = a.id;
      }
      if (!App.isCrypto(id)) {
        if (editing) {
          accSel.value = d.accountId;
          App.toast('A crypto trade stays in a crypto account');
          return;
        }
        App.setAddTarget(id, true);
        App.rerender();
        return;
      }
      d.accountId = id;
      d.accountPicked = true;
      if (!editing) App.setAddTarget(id, true);
      accSel.innerHTML = App.options(accountOptions(id), id);
      paintAccount();
      update();
    });
    paintAccount();

    App.bind(form, d, (k) => {
      if (k === 'pair') {
        const inp = $('[data-k="pair"]');
        const up = inp.value.toUpperCase();
        if (up !== inp.value) {
          const pos = inp.selectionStart;
          inp.value = up;
          try {
            inp.setSelectionRange(pos, pos);
          } catch (e) {
            /* not a text input */
          }
          d.pair = up;
        }
      }
      // A minus typed into an amount-only field picks Loss / Received instead.
      if (k === 'pnl' && /^\s*[-−]/.test(d.pnl)) {
        d.pnl = d.pnl.replace(/^\s*[-−]\s*/, '');
        d.pnlSign = 'loss';
        $('[data-k="pnl"]').value = d.pnl;
        App.$$('#seg-sign button', form).forEach((b) => b.classList.toggle('on', b.dataset.v === 'loss'));
      }
      if (k === 'funding' && /^\s*[-−]/.test(d.funding)) {
        d.funding = d.funding.replace(/^\s*[-−]\s*/, '');
        d.fundingDir = 'received';
        $('[data-k="funding"]').value = d.funding;
        App.$$('#seg-fund button', form).forEach((b) => b.classList.toggle('on', b.dataset.v === 'received'));
      }
      update();
    });
    $('[data-k="pair"]').addEventListener('change', () => {
      d.pair = T.normalizePair(d.pair);
      $('[data-k="pair"]').value = d.pair;
      update();
    });
    App.$$('[data-pair]', form).forEach((b) =>
      b.addEventListener('click', () => {
        d.pair = b.dataset.pair;
        $('[data-k="pair"]').value = d.pair;
        update();
      })
    );
    App.seg(form, '#seg-pnl', d.pnlMode, (v) => {
      d.pnlMode = v;
      update();
      if (v === 'exchange') setTimeout(() => $('[data-k="pnl"]').focus(), 0);
    });
    App.seg(form, '#seg-sign', d.pnlSign, (v) => {
      d.pnlSign = v;
      update();
    });
    App.seg(form, '#seg-market', d.market, (v) => {
      // Spot has no margin: keep the same position, shown as its value.
      if (v !== 'perp' && d.sizeMode === 'margin') switchSize('quote');
      d.market = v;
      update();
    });
    App.seg(form, '#seg-side', d.side, (v) => {
      d.side = v;
      update();
    });
    App.seg(form, '#seg-fee', d.feeMode, (v) => {
      d.feeMode = v;
      update();
    });
    App.seg(form, '#seg-fee-in', d.feeEntry, (v) => {
      d.feeEntry = v;
      update();
    });
    App.seg(form, '#seg-fee-out', d.feeExit, (v) => {
      d.feeExit = v;
      update();
    });
    App.seg(form, '#seg-fund', d.fundingDir, (v) => {
      d.fundingDir = v;
      update();
    });
    /** Change what the size field holds, converting the number so the position stays the same. */
    function switchSize(v) {
      const q = qtyOf(d);
      const e = App.parseNum(d.entry);
      d.sizeMode = v;
      if (q && e) d.size = sizeText(sizeModeOf(d), q, e, Number(d.leverage) || 1, d.market);
      $('[data-k="size"]').value = d.size;
    }
    App.seg(form, '#seg-size', sizeModeOf(d), (v) => {
      switchSize(v);
      update();
    });
    const levInp = $('[data-k="leverage"]');
    $('#lev-range').addEventListener('input', (e) => {
      d.leverage = Number(e.target.value);
      levInp.value = d.leverage;
      update();
    });
    App.$$('[data-lev]', form).forEach((b) =>
      b.addEventListener('click', () => {
        d.leverage = Number(b.dataset.lev);
        levInp.value = d.leverage;
        update();
      })
    );
    update();
    if (App.prices && !editing) {
      // A price for the open-position preview, if live prices are on.
      const c = T.computeCryptoTrade(build(d, editing));
      if (c.open && c.pair && App.prices.enabled() && !App.prices.isFresh([c.pair])) App.prices.refresh([{ pair: c.pair, market: c.market }]).then((r) => r && r.updated && document.contains(calc) && update());
    }

    let saving = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (saving) return;
      const a = acc();
      if (!a || !App.isCrypto(a)) return App.toast('Pick a crypto account');
      const t = build(d, editing);
      const errs = T.validateTrade(t);
      if (errs.length) {
        App.toast(errs[0]);
        const map = { pnl: /realized P&L/i, pair: /pair/i, entry: /entry/i, size: /quantity|size/i, exit: /exit/i, stop: /stop/i, leverage: /leverage/i, datetime: /date/i };
        App.$$('[data-k]', form).forEach((i) => i.classList.toggle('invalid', !!map[i.dataset.k] && errs.some((msg) => map[i.dataset.k].test(msg))));
        return;
      }
      if (t.closedAt && t.closedAt < t.datetime) return App.toast('Close time is before the entry');
      if (!App.guardSecrets(t.notes, t.setup, t.link, d.pair)) return;
      const preview = T.computeCryptoTrade(t, App.cryptoOpts());
      if (T.fundingLooksWrong(preview)) {
        saving = true;
        const go = await App.confirm({
          title: 'Check the funding',
          message: `${App.FUNDING_WARNING} Funding of ${fmt.money(Math.abs(preview.funding), cur(), { d: 2 })} is ${fmt.num((Math.abs(preview.funding) / preview.notional) * 100, 1)}% of the ${fmt.money(preview.notional, cur(), { d: 0 })} position; funding is usually well under 1%. Profit comes from the exit price, or use “Enter P&L from exchange”.`,
          ok: 'Save anyway',
          cancel: 'Fix funding',
        });
        saving = false;
        if (!go) {
          adv.open = true;
          const f = $('[data-k="funding"]');
          f.classList.add('invalid');
          f.focus();
          return;
        }
      }
      const trade = Object.assign({}, editing || {}, t, { id: editing ? editing.id : App.uid() });
      if (!t.feeSpec) delete trade.feeSpec;
      if (!t.closedAt) delete trade.closedAt;
      if (t.pnlMode !== 'exchange') {
        // Price math: an exchange number left over from before would override it.
        delete trade.pnlMode;
        delete trade.pnl;
        delete trade.pnlExFees;
      } else if (!t.pnlExFees) delete trade.pnlExFees;
      if (editing) {
        const i = App.state.ctrades.findIndex((x) => x.id === editing.id);
        App.state.ctrades[i] = trade;
      } else App.state.ctrades.push(trade);
      if (trade.setup) st.lastSetup = trade.setup;
      st.cryptoPair = trade.pair;
      st.cryptoMarket = trade.market;
      st.cryptoPnlMode = d.pnlMode;
      if (trade.market === 'perp') st.cryptoLeverage = trade.leverage;
      App.saveSettings();
      if (!App.saveCTrades()) return;
      if (!editing) {
        App.state.view.lastAccount = trade.accountId;
        App.saveView();
      }
      const c = T.computeCryptoTrade(trade, App.cryptoOpts());
      App.toast(c.open ? `Open position saved to ${a.name}` : `Saved to ${a.name} · ${fmt.money(c.netUsd, cur(), { sign: true })} ${c.outcome === 'BE' ? 'BREAKEVEN' : c.outcome}`);
      if (editing) history.back();
      else {
        App.cryptoDraft = newDraft(d);
        App.rerender();
        window.scrollTo(0, 0);
      }
    });

    const del = App.$('#del', el);
    if (del)
      del.addEventListener('click', async () => {
        const ok = await App.confirm({ title: 'Delete this trade?', message: 'This can’t be undone.', ok: 'Delete trade', danger: true });
        if (!ok) return;
        App.state.ctrades = App.state.ctrades.filter((t) => t.id !== editing.id);
        App.saveCTrades();
        App.toast('Trade deleted');
        location.hash = '#/trades';
      });
    const closeBtn = App.$('#close-pos', el);
    if (closeBtn)
      closeBtn.addEventListener('click', async () => {
        const done = await App.closePositionDialog(editing);
        if (done) location.hash = '#/trades';
      });
  };
})();
