/*
 * Add / edit a crypto trade (spot or perpetual). Rendered by the Add tab when the
 * chosen account is a crypto account. Leave the exit empty to save an OPEN position.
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
      sizeMode: p.sizeMode || 'coin',
      feeMode: p.feeMode || 'pct',
      feeEntry: p.feeEntry || st.cryptoFeeEntry || 'taker',
      feeExit: p.feeExit || st.cryptoFeeExit || 'taker',
      feesQuote: '',
      funding: '',
      setup: p.setup || st.lastSetup || '',
      notes: '',
      link: '',
      accountId: p.accountPicked ? p.accountId : null,
      accountPicked: !!p.accountPicked,
    };
  }

  /** Form values from a stored trade. */
  function toDraft(t) {
    const s = (v) => (v == null ? '' : String(v));
    return {
      datetime: t.datetime,
      closedAt: t.closedAt || '',
      pair: t.pair,
      market: t.market === 'perp' ? 'perp' : 'spot',
      side: t.side === 'short' ? 'short' : 'long',
      leverage: t.leverage || 1,
      entry: s(t.entry),
      exit: s(t.exit),
      stop: s(t.stop),
      tp: s(t.tp),
      size: t.sizeMode === 'quote' && t.qty && t.entry ? s(+(t.qty * t.entry).toFixed(2)) : s(t.qty),
      sizeMode: t.sizeMode === 'quote' ? 'quote' : 'coin',
      feeMode: t.feeSpec ? 'pct' : 'quote',
      feeEntry: (t.feeSpec && t.feeSpec.entry) || 'taker',
      feeExit: (t.feeSpec && t.feeSpec.exit) || 'taker',
      feeEntryPct: t.feeSpec ? t.feeSpec.entryPct : null,
      feeExitPct: t.feeSpec ? t.feeSpec.exitPct : null,
      feesQuote: t.feeSpec ? '' : s(t.fees),
      funding: s(t.funding || ''),
      setup: t.setup || '',
      notes: t.notes || '',
      link: t.link || '',
      pnl: t.pnl,
      accountId: t.accountId,
      accountPicked: true,
    };
  }

  function accountOptions(keep) {
    return App.activeAccounts(keep)
      .map((a) => [a.id, a.name + ' · ' + App.A.TYPE_LABELS[a.type] + (a.archived ? ' (archived)' : '')])
      .concat([[NEW_ACCOUNT, '+ New account…']]);
  }

  /** Coins from the size field (coins, or quote currency ÷ entry). */
  function qtyOf(d) {
    const v = App.parseNum(d.size);
    if (v == null || v <= 0) return null;
    if (d.sizeMode === 'coin') return v;
    const e = App.parseNum(d.entry);
    return e > 0 ? v / e : null;
  }

  /** The trade object the form describes (not saved). */
  function build(d, editing) {
    const st = App.state.settings;
    const entry = App.parseNum(d.entry);
    const exit = App.parseNum(d.exit);
    const qty = qtyOf(d);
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
      sizeMode: d.sizeMode,
      stop: App.parseNum(d.stop),
      tp: App.parseNum(d.tp),
      funding: d.market === 'perp' ? App.parseNum(d.funding) || 0 : 0,
      setup: d.setup || '',
      notes: (d.notes || '').trim(),
      link: (d.link || '').trim(),
    };
    if (exit != null && d.closedAt) t.closedAt = d.closedAt;
    if (d.feeMode === 'pct') {
      // Rates are stored with the trade, so changing Settings later doesn't rewrite history.
      const keepOld = editing && editing.feeSpec && editing.feeSpec.entry === d.feeEntry && editing.feeSpec.exit === d.feeExit && editing.market === d.market;
      t.feeSpec = {
        entry: d.feeEntry,
        exit: d.feeExit,
        entryPct: keepOld ? editing.feeSpec.entryPct : T.feeRate(st, d.market, d.feeEntry),
        exitPct: keepOld ? editing.feeSpec.exitPct : T.feeRate(st, d.market, d.feeExit),
      };
      t.fees = entry != null && qty ? T.feesFromPct(entry, exit, qty, t.feeSpec.entryPct, t.feeSpec.exitPct) : 0;
    } else t.fees = Math.abs(App.parseNum(d.feesQuote) || 0);
    if (exit == null && d.pnl != null && editing && editing.pnl != null) t.pnl = editing.pnl;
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

    App.setTitle(editing ? (editing.exit == null && editing.pnl == null ? 'Edit open position' : 'Edit crypto trade') : 'Add crypto trade');
    el.innerHTML = `
      <form id="crypto-form" autocomplete="off" novalidate>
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
            <label class="field"><span>Entry price</span><input class="big price" data-k="entry" inputmode="decimal" placeholder="0.00"></label>
            <label class="field"><span>Exit price <small class="opt">empty = open</small></span><input class="big price" data-k="exit" inputmode="decimal" placeholder="open"></label>
            <label class="field"><span>Stop loss</span><input class="price" data-k="stop" inputmode="decimal" placeholder="optional"></label>
            <label class="field"><span>Take profit</span><input class="price" data-k="tp" inputmode="decimal" placeholder="optional"></label>
          </div>
          <label class="field mt" id="closed-field"><span>Closed at (optional)</span><input type="datetime-local" data-k="closedAt"></label>
          <div class="field mt"><span class="field-label">Size</span>
            <div class="size-row">
              <input class="big" data-k="size" inputmode="decimal" placeholder="0" aria-label="Size">
              <div class="seg small" id="seg-size"><button type="button" data-v="coin" id="size-coin">Coins</button><button type="button" data-v="quote" id="size-quote">USDT</button></div>
            </div>
            <div class="size-conv" id="size-conv" aria-live="polite"></div>
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2>Fees &amp; funding</h2><small><a href="#/settings?focus=crypto">default rates</a></small></div>
          <div class="seg small" id="seg-fee"><button type="button" data-v="pct">% maker / taker</button><button type="button" data-v="quote" id="fee-quote-btn">Amount</button></div>
          <div id="fee-pct" class="grid2 mt">
            <div class="field"><span class="field-label">Entry</span><div class="seg small" id="seg-fee-in"><button type="button" data-v="maker">Maker</button><button type="button" data-v="taker">Taker</button></div></div>
            <div class="field"><span class="field-label">Exit</span><div class="seg small" id="seg-fee-out"><button type="button" data-v="maker">Maker</button><button type="button" data-v="taker">Taker</button></div></div>
          </div>
          <label class="field mt" id="fee-amt"><span>Total fees <span class="cur"></span></span><input data-k="feesQuote" inputmode="decimal" placeholder="0.00"></label>
          <label class="field mt" id="funding-field"><span>Funding <span class="cur"></span> · + paid, − received</span><input data-k="funding" inputmode="decimal" placeholder="0.00"></label>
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
            ? `<div class="btn-row mt">${editing.exit == null && editing.pnl == null ? `<button type="button" class="btn" id="close-pos">Close position…</button>` : `<a class="btn" href="#/trades">Cancel</a>`}<button type="button" class="btn btn-danger" id="del">${App.icons.trash.replace('<svg', '<svg width="18" height="18"')} Delete</button></div>`
            : ''
        }
      </form>`;

    const form = App.$('#crypto-form', el);
    const calc = App.$('#ccalc', el);
    const $ = (s) => App.$(s, form);

    function paintAccount() {
      const a = acc();
      $('#acc-dot').innerHTML = a ? App.accountDot(a) : '';
      App.$$('.cur', form).forEach((e) => (e.textContent = cur()));
      $('#size-quote').textContent = cur();
    }
    function paintParts() {
      const perp = d.market === 'perp';
      $('#lev-field').hidden = !perp;
      $('#funding-field').hidden = !perp;
      $('#fee-pct').hidden = d.feeMode !== 'pct';
      $('#fee-amt').hidden = d.feeMode === 'pct';
      $('#closed-field').hidden = App.parseNum(d.exit) == null;
      $('#lev-val').textContent = perp ? fmt.num(Number(d.leverage) || 1, (Number(d.leverage) || 1) % 1 ? 1 : 0) + 'x' : '';
      $('#lev-range').value = String(Math.min(T.MAX_LEVERAGE, Math.max(1, Math.round(Number(d.leverage) || 1))));
      App.$$('[data-lev]', form).forEach((b) => b.classList.toggle('on', Number(b.dataset.lev) === Number(d.leverage)));
      App.$$('[data-pair]', form).forEach((b) => b.classList.toggle('on', b.dataset.pair === T.normalizePair(d.pair)));
      const pp = T.parsePair(T.normalizePair(d.pair));
      const hint = $('#pair-hint');
      hint.hidden = !pp.quote || T.isStable(pp.quote);
      hint.textContent = `P&L of ${pp.pair} is in ${pp.quote}, but the account counts in ${cur()}. Use a ${cur()} pair if you can.`;
      const open = App.parseNum(d.exit) == null && !(editing && editing.pnl != null);
      $('#save-btn').textContent = editing ? (open ? 'Save open position' : 'Save changes') : open ? 'Save open position' : 'Save trade';
    }

    function update() {
      paintParts();
      const t = build(d, editing);
      const c = T.computeCryptoTrade(t, App.cryptoOpts());
      const a = acc();
      const ccy = cur();
      const own = App.ccomputed().filter((x) => x.accountId === d.accountId && (!editing || x.id !== editing.id));
      const balance = a ? T.ledger(a, own).balance : 0;
      const qty = c.qty;
      const conv = $('#size-conv');
      if (qty && c.entry) conv.textContent = d.sizeMode === 'coin' ? `= ${fmt.money(qty * c.entry, ccy, { d: 2 })} position` : `= ${fmt.qty(qty)} ${T.parsePair(c.pair).base || 'coins'}`;
      else conv.textContent = d.sizeMode === 'quote' ? 'Enter the entry price to get the coin quantity' : '';
      const pr = App.prices && App.prices.get(c.pair);
      const un = c.open && pr ? T.unrealizedPnl(c, pr.price) : null;
      const warns = [];
      if (c.stop != null && c.entry != null && T.validateTrade(Object.assign({}, t, { qty: qty || 1 })).some((e) => /stop/i.test(e))) warns.push(`The stop is on the wrong side of the entry for a ${d.side}.`);
      if (c.liq != null && c.stop != null && (c.side === 'long' ? c.liq >= c.stop : c.liq <= c.stop)) warns.push(`Liquidation (~${fmt.price(c.liq)}) comes before your stop.`);
      if (c.margin != null && a && c.margin > balance && balance > 0) warns.push(`Margin ${fmt.money(c.margin, ccy, { d: 0 })} is more than the account balance (${fmt.money(balance, ccy, { d: 0 })}).`);
      const pctAcct = c.netUsd != null && balance > 0 ? c.netUsd / balance : null;
      const riskPct = c.riskUsd != null && balance > 0 ? c.riskUsd / balance : null;
      calc.innerHTML = `
        <div class="calc crypto-calc">
          <div class="kpi"><div class="label">Position</div><div class="value">${c.notional != null ? fmt.money(c.notional, ccy, { unit: false, d: c.notional >= 1000 ? 0 : 2 }) : '—'}</div><div class="sub">${esc(ccy)}</div></div>
          <div class="kpi"><div class="label">${c.market === 'perp' ? 'Margin' : 'Cost'}</div><div class="value">${c.margin != null ? fmt.money(c.margin, ccy, { unit: false, d: c.margin >= 1000 ? 0 : 2 }) : '—'}</div><div class="sub">${c.market === 'perp' ? fmt.num(c.leverage, 0) + 'x · isolated' : esc(ccy)}</div></div>
          <div class="kpi"><div class="label">Liq. price</div><div class="value ${c.liq != null ? 'neg' : ''}">${c.liq != null ? (Math.abs(c.liq) >= 10000 ? fmt.num(c.liq, 0) : fmt.price(c.liq)) : '—'}</div><div class="sub">${c.market === 'perp' ? '~ MMR ' + fmt.num(st.cryptoMmr, 2) + '%' : 'spot: none'}</div></div>
          <div class="kpi"><div class="label">Risk</div><div class="value">${c.riskUsd != null ? fmt.money(c.riskUsd, ccy, { unit: false }) : '—'}</div><div class="sub">${riskPct != null ? fmt.pct(riskPct, 2) + ' of account' : 'needs a stop'}</div></div>
          <div class="kpi"><div class="label">R multiple</div><div class="value ${c.r != null ? App.cls(c.r) : ''}">${c.r != null ? fmt.r(c.r) : c.plannedR != null ? fmt.num(c.plannedR, 2) + 'R' : '—'}</div><div class="sub">${c.r != null ? 'from the stop' : c.plannedR != null ? 'planned (TP)' : 'needs a stop'}</div></div>
          <div class="kpi"><div class="label">Fees</div><div class="value">${fmt.money(c.fees, ccy, { unit: false, d: c.fees < 1 ? 4 : 2 })}</div><div class="sub">${d.feeMode === 'pct' && t.feeSpec ? fmt.num(t.feeSpec.entryPct, 3) + '% + ' + (c.open ? 'exit later' : fmt.num(t.feeSpec.exitPct, 3) + '%') : esc(ccy)}</div></div>
        </div>
        ${
          c.open
            ? `<div class="calc-foot"><div><small>Open position</small><div class="net ${un != null ? App.cls(un) : 'flat'}">${un != null ? fmt.money(un, ccy, { sign: true }) : 'No P&L yet'}</div></div><span class="badge neutral" style="font-size:14px;padding:6px 10px">OPEN</span></div>
               <p class="section-note">${un != null ? `Unrealized at ${fmt.price(pr.price)} (${esc(App.ago(pr.ts))}). ` : ''}Save without an exit price to track it under Open positions; tap Close when you exit.</p>`
            : `<div class="calc-foot"><div><small>Net P&amp;L after fees${c.funding ? ' & funding' : ''}</small><div class="net ${App.cls(c.netUsd)}">${c.netUsd != null ? fmt.money(c.netUsd, ccy, { sign: true }) : '—'}</div></div>
                ${c.outcome ? `<span class="badge ${c.outcome.toLowerCase()}" style="font-size:14px;padding:6px 10px">${c.outcome === 'BE' ? 'BREAKEVEN' : c.outcome}</span>` : ''}</div>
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
    App.seg(form, '#seg-market', d.market, (v) => {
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
    App.seg(form, '#seg-size', d.sizeMode, (v) => {
      // Convert what is typed so the position stays the same.
      const q = qtyOf(d);
      const e = App.parseNum(d.entry);
      d.sizeMode = v;
      if (q && e) d.size = v === 'coin' ? String(+q.toPrecision(8)) : String(Math.round(q * e * 100) / 100);
      $('[data-k="size"]').value = d.size;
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

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const a = acc();
      if (!a || !App.isCrypto(a)) return App.toast('Pick a crypto account');
      const t = build(d, editing);
      const errs = T.validateTrade(t);
      if (errs.length) {
        App.toast(errs[0]);
        const map = { pair: /pair/i, entry: /entry/i, size: /quantity|size/i, exit: /exit/i, stop: /stop/i, leverage: /leverage/i, datetime: /date/i };
        App.$$('[data-k]', form).forEach((i) => i.classList.toggle('invalid', !!map[i.dataset.k] && errs.some((m) => map[i.dataset.k].test(m))));
        return;
      }
      if (t.closedAt && t.closedAt < t.datetime) return App.toast('Close time is before the entry');
      if (!App.guardSecrets(t.notes, t.setup, t.link, d.pair)) return;
      const trade = Object.assign({}, editing || {}, t, { id: editing ? editing.id : App.uid() });
      if (!t.feeSpec) delete trade.feeSpec;
      if (!t.closedAt) delete trade.closedAt;
      if (t.exit != null) delete trade.pnl;
      if (editing) {
        const i = App.state.ctrades.findIndex((x) => x.id === editing.id);
        App.state.ctrades[i] = trade;
      } else App.state.ctrades.push(trade);
      if (trade.setup) st.lastSetup = trade.setup;
      st.cryptoPair = trade.pair;
      st.cryptoMarket = trade.market;
      if (trade.market === 'perp') st.cryptoLeverage = trade.leverage;
      App.saveSettings();
      if (!App.saveCTrades()) return;
      if (!editing) {
        App.state.view.lastAccount = trade.accountId;
        App.saveView();
      }
      const c = T.computeCryptoTrade(trade, App.cryptoOpts());
      App.toast(c.open ? `Open position saved to ${a.name}` : `Saved to ${a.name} · ${fmt.money(c.netUsd, cur(), { sign: true })} ${c.outcome}`);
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
