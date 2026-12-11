/*
 * Crypto: dashboard for crypto accounts (balance, cash flow, open positions, stats,
 * position size calculator), the list items and the Close-position dialog used by the
 * Trades tab, and the "All accounts" totals card.
 *
 * Money is shown in the account's currency (USDT by default). Deposits, withdrawals,
 * transfers and balance adjustments change the balance but never count as P&L.
 * The app never asks for seed phrases, private keys or API secrets.
 */
(function () {
  'use strict';
  const App = window.App;
  const S = window.TradeStats;
  const A = window.TradeAccounts;
  const T = window.TradeCrypto;
  const fmt = App.fmt;
  const esc = App.esc;

  const curOf = (accounts) => {
    const set = new Set(accounts.map((a) => App.currency(a)));
    return set.size === 1 ? Array.from(set)[0] : 'USDT';
  };
  const money = (v, cur, o) => fmt.money(v, cur, o);
  const kpi = (label, value, cls, sub) =>
    `<div class="kpi"><div class="label">${label}</div><div class="value ${cls || ''}">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
  const nowLocal = () => S.formatLocalDateTime(new Date());

  /* ---------------- Live prices ---------------- */

  let lastTry = 0;
  let ptrOff = null;

  /** Open positions to price: [{ pair, market }]. */
  const priceItems = (open) => open.map((t) => ({ pair: t.pair, market: t.market }));

  /** Fetch prices for these open positions, then re-render if anything changed. force: ignore throttling. */
  App.refreshCryptoPrices = function (open, force) {
    if (!App.prices || !App.prices.enabled() || !open.length) return Promise.resolve(null);
    const pairs = open.map((t) => t.pair);
    if (!force && (App.prices.isFresh(pairs) || Date.now() - lastTry < 30000)) return Promise.resolve(null);
    lastTry = Date.now();
    const hash = location.hash;
    App.$$('[data-price-status]').forEach((e) => (e.innerHTML = '<span class="spinner"></span> Updating prices…'));
    return App.prices.refresh(priceItems(open)).then((r) => {
      if (force && r) {
        if (r.offline) App.toast('Offline — showing the last prices');
        else if (r.failed.length) App.toast('No price for ' + r.failed.join(', '));
        else App.toast('Prices updated');
      }
      if (location.hash === hash && (r.updated || force)) App.rerender();
      return r;
    });
  };

  /** Pull-to-refresh while a crypto screen with open positions is showing. */
  App.cryptoPull = function (open) {
    if (ptrOff) ptrOff();
    ptrOff = null;
    if (!open || !open.length || !App.prices || !App.prices.enabled() || !App.pullToRefresh) return;
    ptrOff = App.pullToRefresh(() => App.refreshCryptoPrices(open, true));
  };
  App.cryptoLeave = function () {
    if (ptrOff) ptrOff();
    ptrOff = null;
  };

  /** "Binance · 2 min ago", or the offline note. */
  function priceLine(open) {
    if (!open.length) return '';
    if (!App.prices.enabled()) return 'Live prices are off (Settings → Crypto).';
    const pairs = Array.from(new Set(open.map((t) => t.pair)));
    const known = pairs.filter((p) => App.prices.get(p));
    if (!known.length) return navigator.onLine === false ? 'Offline — no price yet for these positions.' : 'Fetching prices…';
    const ts = Math.min.apply(null, known.map((p) => App.prices.get(p).ts));
    const src = Array.from(new Set(known.map((p) => App.prices.get(p).source))).join(' / ');
    const off = navigator.onLine === false;
    return `${off ? 'Offline · last price ' : ''}${esc(src)} · ${esc(App.ago(ts))}${known.length < pairs.length ? ` · no price for ${pairs.length - known.length}` : ''}`;
  }

  /* ---------------- Open positions & list items ---------------- */

  /** One crypto trade in a list. Open positions show unrealized P&L and a Close button. */
  App.cryptoItem = function (t, o) {
    o = o || {};
    const acc = o.showAcct ? App.account(t.accountId) : null;
    const cur = App.currency(App.account(t.accountId));
    const lev = t.market === 'perp' ? `Perp ${fmt.num(t.leverage, t.leverage % 1 ? 1 : 0)}x` : 'Spot';
    const time = ((t.open ? t.datetime : t.closedAt || t.datetime) || '').split('T')[1] || '';
    const picked = o.selected;
    const href = `#/add?id=${encodeURIComponent(t.id)}`;
    if (t.open) {
      const pr = App.prices.get(t.pair);
      const u = pr ? T.unrealizedPnl(t, pr.price) : null;
      const roe = u != null && t.margin ? u / t.margin : null;
      return `
      <li class="open-li"><a class="trade-item open-pos${picked ? ' sel' : ''}" href="${href}" data-id="${esc(t.id)}"${o.selecting ? ` role="checkbox" aria-checked="${!!picked}"` : ''}>
        <span class="ti-check" aria-hidden="true"></span>
        <div class="ti-top"><span class="badge ${t.side}">${t.side === 'long' ? 'LONG' : 'SHORT'}</span>${esc(t.pair)}<span class="setup">· ${lev}${t.setup ? ' · ' + esc(t.setup) : ''}</span></div>
        <div class="ti-net ${u != null ? App.cls(u) : 'flat'}">${u != null ? money(u, cur, { sign: true }) : 'OPEN'}</div>
        <div class="ti-sub">${acc ? `<span class="ti-acct">${App.accountDot(acc)}<span>${esc(acc.name)}</span></span> · ` : ''}${fmt.qty(t.qty)} @ ${fmt.price(t.entry)}${pr ? ` · now ${fmt.price(pr.price)}` : ''}${t.liq != null ? ` · liq ${fmt.price(t.liq)}` : ''}</div>
        <div class="ti-r">${roe != null ? fmt.signed(roe * 100, 1) + '% ROE ' : ''}<span class="badge neutral">OPEN</span></div>
      </a>${o.selecting ? '' : `<button type="button" class="btn btn-sm close-btn" data-close="${esc(t.id)}" aria-label="Close ${esc(t.side)} ${esc(t.pair)} position">Close</button>`}</li>`;
    }
    return `
      <li><a class="trade-item ${t.outcome}${picked ? ' sel' : ''}" href="${href}" data-id="${esc(t.id)}"${o.selecting ? ` role="checkbox" aria-checked="${!!picked}"` : ''}>
        <span class="ti-check" aria-hidden="true"></span>
        <div class="ti-top"><span class="badge ${t.side}">${t.side === 'long' ? 'LONG' : 'SHORT'}</span>${esc(t.pair)}<span class="setup">· ${lev}${t.setup ? ' · ' + esc(t.setup) : ''}</span></div>
        <div class="ti-net ${App.cls(t.netUsd)}">${money(t.netUsd, cur, { sign: true })}</div>
        <div class="ti-sub">${acc ? `<span class="ti-acct">${App.accountDot(acc)}<span>${esc(acc.name)}</span></span> · ` : ''}${esc(time)}${t.exit != null && t.entry != null ? ` · ${fmt.price(t.entry)} → ${fmt.price(t.exit)} · ${fmt.signed(t.movePct * 100, 2)}%` : ''}${t.pnlSource === 'exchange' ? ' · P&L from exchange' : t.pnlSource === 'import' ? ' · P&L imported' : ''}${t.roe != null && t.market === 'perp' ? ` · ROE ${fmt.signed(t.roe * 100, 1)}%` : ''}</div>
        <div class="ti-r">${t.r != null ? fmt.r(t.r) + ' ' : ''}<span class="badge ${t.outcome.toLowerCase()}">${t.outcome}</span></div>
      </a></li>`;
  };

  /** Wire the Close buttons inside a list. */
  App.wireCloseButtons = function (root) {
    App.$$('[data-close]', root).forEach((b) =>
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const t = App.state.ctrades.find((x) => x.id === b.dataset.close);
        if (t) App.closePositionDialog(t);
      })
    );
  };

  /** Ask for the exit price (and time, funding) of an open position, then close it. */
  /** Form validator: keep the dialog open (and the text out of storage) when a note looks like a secret. */
  const secretNote = (v) => (T.looksLikeSecret(v.note) ? 'That note looks like a seed phrase, private key or API secret — it is never saved. Remove it.' : '');

  /** The warning shown before saving funding above 1% of the position value. */
  App.FUNDING_WARNING = 'This looks too big for funding. Did you mean to enter profit?';

  App.closePositionDialog = async function (trade, prev) {
    const c = T.computeCryptoTrade(trade, App.cryptoOpts());
    const acc = App.account(trade.accountId);
    const cur = App.currency(acc);
    const pr = App.prices.get(c.pair);
    const p = prev || {};
    const val = (k, fallback) => (p[k] != null ? String(p[k]) : fallback);
    const fields = [
      { key: 'exit', label: 'Exit price', type: 'num', value: val('exit', pr ? String(+pr.price.toPrecision(8)) : ''), required: true, placeholder: fmt.price(c.entry) },
      { key: 'closedAt', label: 'Closed at', type: 'datetime', value: val('closedAt', nowLocal()) },
    ];
    if (c.market === 'perp') {
      // Funding is a cost when paid and income when received; the amount is always positive.
      const f = Number(trade.funding) || 0;
      fields.push(
        { key: 'fundingDir', label: 'Funding', type: 'select', value: val('fundingDir', f < 0 ? 'received' : 'paid'), options: [['paid', 'Paid (a cost)'], ['received', 'Received (income)']] },
        { key: 'funding', label: `Funding amount ${cur}`, type: 'num', value: val('funding', f ? String(Math.abs(f)) : ''), placeholder: '0' }
      );
    }
    if (trade.feeSpec) {
      fields.push({
        key: 'exitKind',
        label: 'Exit order',
        type: 'select',
        value: trade.feeSpec.exit || 'taker',
        options: [
          ['taker', `Taker (market) · ${fmt.num(T.feeRate(App.state.settings, c.market, 'taker'), 3)}%`],
          ['maker', `Maker (limit) · ${fmt.num(T.feeRate(App.state.settings, c.market, 'maker'), 3)}%`],
        ],
      });
    } else fields.push({ key: 'fees', label: `Total fees ${cur} (entry + exit)`, type: 'num', value: trade.fees ? String(trade.fees) : '', placeholder: '0' });
    const vals = await App.form({
      title: `Close ${c.side} ${c.pair}`,
      message: `${fmt.qty(c.qty)} @ ${fmt.price(c.entry)}${c.market === 'perp' ? ` · ${fmt.num(c.leverage, 0)}x` : ''}${pr ? ` · last price ${fmt.price(pr.price)}` : ''}`,
      ok: 'Close position',
      fields,
      validate: (v) =>
        !(v.exit > 0) ? 'Enter the exit price' : v.closedAt && v.closedAt < trade.datetime ? 'Close time is before the entry' : v.funding != null && v.funding < 0 ? 'Enter funding as a positive amount, then pick Paid or Received' : '',
    });
    if (!vals) return false;
    const next = Object.assign({}, trade, { exit: vals.exit, closedAt: vals.closedAt || nowLocal() });
    if (c.market === 'perp') next.funding = (vals.fundingDir === 'received' ? -1 : 1) * Math.abs(vals.funding || 0);
    if (trade.feeSpec) {
      const kind = vals.exitKind === 'maker' ? 'maker' : 'taker';
      next.feeSpec = Object.assign({}, trade.feeSpec, { exit: kind, exitPct: T.feeRate(App.state.settings, c.market, kind) });
      next.fees = T.feesFromPct(next.entry, next.exit, next.qty, next.feeSpec.entryPct, next.feeSpec.exitPct);
    } else if (vals.fees != null) next.fees = Math.abs(vals.fees);
    if (T.fundingLooksWrong(T.computeCryptoTrade(next, App.cryptoOpts()))) {
      const go = await App.confirm({
        title: 'Check the funding',
        message: `${App.FUNDING_WARNING} Funding of ${money(Math.abs(next.funding), cur, { d: 2 })} is more than 1% of the ${money(c.notional, cur, { d: 0 })} position. Profit comes from the exit price.`,
        ok: 'Save anyway',
        cancel: 'Go back',
      });
      if (!go) return App.closePositionDialog(trade, vals);
    }
    const i = App.state.ctrades.findIndex((t) => t.id === trade.id);
    if (i < 0) return false;
    App.state.ctrades[i] = next;
    if (!App.saveCTrades()) return false;
    const done = T.computeCryptoTrade(next, App.cryptoOpts());
    App.toast(`Closed ${done.pair} · ${money(done.netUsd, cur, { sign: true })} ${done.outcome}`);
    App.rerender();
    return true;
  };

  /* ---------------- Cash flow ---------------- */

  const flowLabel = (f) =>
    f.type === 'transfer' ? (f.amount >= 0 ? 'Transfer in' : 'Transfer out') + (f.peerName ? (f.amount >= 0 ? ' from ' : ' to ') + f.peerName : '') : T.FLOW_LABELS[f.type];

  function saveAccount(acc) {
    const i = App.state.accounts.findIndex((a) => a.id === acc.id);
    App.state.accounts[i] = A.makeAccount(acc, i);
    return App.saveAccounts();
  }

  /** Deposit or withdrawal. */
  App.cashFlowDialog = async function (acc, type) {
    const cur = App.currency(acc);
    const vals = await App.form({
      title: type === 'deposit' ? `Deposit to ${acc.name}` : `Withdraw from ${acc.name}`,
      message: 'Cash flow changes the balance, never the P&L.',
      ok: type === 'deposit' ? 'Add deposit' : 'Add withdrawal',
      fields: [
        { key: 'amount', label: `Amount ${cur}`, type: 'num', required: true, placeholder: '0.00' },
        { key: 'datetime', label: 'Date & time', type: 'datetime', value: nowLocal() },
        { key: 'note', label: 'Note (optional)', placeholder: type === 'deposit' ? 'e.g. from bank' : 'e.g. to bank' },
      ],
      validate: (v) => (!(v.amount > 0) ? 'Enter an amount above 0' : !S.parseLocalDateTime(v.datetime) ? 'Set the date' : secretNote(v)),
    });
    if (!vals || !App.guardSecrets(vals.note)) return;
    const f = T.makeFlow({ type, amount: vals.amount, datetime: vals.datetime, note: vals.note }, App.uid);
    saveAccount(Object.assign({}, acc, { cashflow: (acc.cashflow || []).concat(f) }));
    App.toast(`${T.FLOW_LABELS[type]} ${money(Math.abs(f.amount), cur)} logged`);
    App.rerender();
  };

  /** Transfer between two crypto accounts: two linked entries. */
  App.transferDialog = async function (acc) {
    const others = App.cryptoAccounts().filter((a) => a.id !== acc.id);
    const cur = App.currency(acc);
    if (!others.length) {
      const go = await App.confirm({ title: 'No other crypto account', message: 'A transfer moves money between two of your crypto accounts (for example from Binance to a wallet). Create another crypto account first.', ok: 'New crypto account' });
      if (go) location.hash = '#/account?new=1&type=crypto';
      return;
    }
    const vals = await App.form({
      title: 'Transfer',
      message: 'Moves money between your crypto accounts. Neither side counts it as P&L.',
      ok: 'Log transfer',
      fields: [
        { key: 'dir', label: 'Direction', type: 'select', value: 'out', options: [['out', `From ${acc.name} to…`], ['in', `Into ${acc.name} from…`]] },
        { key: 'peer', label: 'Other account', type: 'select', value: others[0].id, options: others.map((a) => [a.id, a.name + (a.exchange ? ' · ' + a.exchange : '')]) },
        { key: 'amount', label: `Amount ${cur}`, type: 'num', required: true, placeholder: '0.00' },
        { key: 'datetime', label: 'Date & time', type: 'datetime', value: nowLocal() },
        { key: 'note', label: 'Note (optional)', placeholder: 'e.g. network fee 1 USDT' },
      ],
      validate: (v) => (!(v.amount > 0) ? 'Enter an amount above 0' : !S.parseLocalDateTime(v.datetime) ? 'Set the date' : secretNote(v)),
    });
    if (!vals || !App.guardSecrets(vals.note)) return;
    const peer = App.account(vals.peer);
    if (!peer) return;
    const tid = 'x' + App.uid();
    const sign = vals.dir === 'in' ? 1 : -1;
    const mine = T.makeFlow({ type: 'transfer', amount: sign * vals.amount, datetime: vals.datetime, note: vals.note, peerId: peer.id, peerName: peer.name, transferId: tid }, App.uid);
    const theirs = T.makeFlow({ type: 'transfer', amount: -sign * vals.amount, datetime: vals.datetime, note: vals.note, peerId: acc.id, peerName: acc.name, transferId: tid }, App.uid);
    saveAccount(Object.assign({}, acc, { cashflow: (acc.cashflow || []).concat(mine) }));
    saveAccount(Object.assign({}, peer, { cashflow: (peer.cashflow || []).concat(theirs) }));
    App.toast(`Transfer ${money(vals.amount, cur)} ${sign < 0 ? 'to' : 'from'} ${peer.name} logged`);
    App.rerender();
  };

  /** Enter what the exchange shows; the difference is logged as an adjustment. */
  App.adjustBalanceDialog = async function (acc) {
    const cur = App.currency(acc);
    const own = App.ccomputed().filter((t) => t.accountId === acc.id);
    const l = T.ledger(acc, own);
    const open = own.filter((t) => t.open);
    const un = T.unrealized(open, App.prices.map());
    const canEquity = open.length > 0 && un.priced === open.length;
    const fields = [{ key: 'reported', label: `Balance the exchange shows (${cur})`, type: 'num', required: true, value: String(Math.round(l.balance * 100) / 100) }];
    if (canEquity) fields.push({ key: 'basis', label: 'That number is', type: 'select', value: 'balance', options: [['balance', 'Wallet balance (without open P&L)'], ['equity', 'Equity (with open P&L)']] });
    fields.push({ key: 'datetime', label: 'As of', type: 'datetime', value: nowLocal() }, { key: 'note', label: 'Note (optional)', placeholder: 'e.g. missed funding, airdrop' });
    const vals = await App.form({
      title: 'Adjust balance',
      message: `The app shows ${money(l.balance, cur, { d: 2 })}${canEquity ? ` (equity ${money(l.balance + un.total, cur, { d: 2 })})` : ''}. Enter what ${acc.exchange || acc.name} shows; the difference is logged as an adjustment, not as P&L.`,
      ok: 'Match the exchange',
      fields,
      validate: (v) => (v.reported == null || v.reported < 0 ? 'Enter the balance' : secretNote(v)),
    });
    if (!vals || !App.guardSecrets(vals.note)) return;
    const current = vals.basis === 'equity' ? l.balance + un.total : l.balance;
    const diff = T.adjustmentFor(current, vals.reported);
    if (!diff || Math.abs(diff) < 0.005) {
      App.toast('Already matches — nothing to adjust');
      return;
    }
    const f = T.makeFlow({ type: 'adjustment', amount: diff, datetime: vals.datetime || nowLocal(), note: vals.note, reported: vals.reported }, App.uid);
    saveAccount(Object.assign({}, acc, { cashflow: (acc.cashflow || []).concat(f) }));
    App.toast(`Adjusted by ${money(diff, cur, { sign: true, d: 2 })}`);
    App.rerender();
  };

  /** Edit or delete one cash-flow entry (both legs of a transfer change together). */
  async function editFlow(acc, id) {
    const f = (acc.cashflow || []).find((x) => x.id === id);
    if (!f) return;
    const cur = App.currency(acc);
    const legs = (f.transferId ? App.cryptoAccounts(true) : [acc])
      .map((a) => ({ a, f: (a.cashflow || []).find((x) => (f.transferId ? x.transferId === f.transferId : x.id === id)) }))
      .filter((x) => x.f);
    const choice = await App.dialog({
      title: flowLabel(f),
      message: `${fmt.dateTime(f.datetime)} · ${money(f.amount, cur, { sign: true, d: 2 })}${f.note ? ' · ' + f.note : ''}`,
      actions: [
        { label: 'Edit', value: 'edit', kind: 'primary' },
        { label: f.transferId ? 'Delete (both sides)' : 'Delete', value: 'del', kind: 'danger' },
        { label: 'Cancel', value: null, kind: 'ghost' },
      ],
    });
    if (choice === 'del') {
      if (!(await App.confirm({ title: 'Delete this entry?', message: 'The balance changes by the same amount. This can’t be undone.', ok: 'Delete', danger: true }))) return;
      for (const leg of legs) saveAccount(Object.assign({}, App.account(leg.a.id), { cashflow: App.account(leg.a.id).cashflow.filter((x) => x.id !== leg.f.id) }));
      App.toast('Entry deleted');
      App.rerender();
    } else if (choice === 'edit') {
      const vals = await App.form({
        title: 'Edit ' + flowLabel(f).toLowerCase(),
        fields: [
          { key: 'amount', label: `Amount ${cur}${f.type === 'adjustment' || f.type === 'transfer' ? ' (+ in, − out)' : ''}`, type: 'num', required: true, value: String(f.type === 'withdrawal' ? Math.abs(f.amount) : f.amount) },
          { key: 'datetime', label: 'Date & time', type: 'datetime', value: f.datetime },
          { key: 'note', label: 'Note', value: f.note || '' },
        ],
        validate: (v) => (!v.amount ? 'Enter an amount' : !S.parseLocalDateTime(v.datetime) ? 'Set the date' : secretNote(v)),
      });
      if (!vals || !App.guardSecrets(vals.note)) return;
      for (const leg of legs) {
        const a = App.account(leg.a.id);
        const amount = leg.f.id === f.id ? vals.amount : -vals.amount;
        const next = T.makeFlow(Object.assign({}, leg.f, { amount, datetime: vals.datetime, note: vals.note }));
        saveAccount(Object.assign({}, a, { cashflow: a.cashflow.map((x) => (x.id === leg.f.id ? next : x)) }));
      }
      App.toast('Entry updated');
      App.rerender();
    }
  }

  function cashFlowCard(acc) {
    const cur = App.currency(acc);
    const list = (acc.cashflow || []).slice().sort((a, b) => (a.datetime < b.datetime ? 1 : a.datetime > b.datetime ? -1 : 0));
    const rows = list
      .map(
        (f) => `<button type="button" class="flow-row" data-flow="${esc(f.id)}">
          <span class="flow-ico ${f.type}${f.amount < 0 ? ' out' : ''}" aria-hidden="true"></span>
          <span class="flow-main"><b>${esc(flowLabel(f))}</b><small>${esc(fmt.dateTime(f.datetime))}${f.note ? ' · ' + esc(f.note) : ''}</small></span>
          <span class="flow-amt ${f.type === 'adjustment' ? 'flat' : f.amount >= 0 ? 'pos' : ''}">${money(f.amount, cur, { sign: true, d: 2 })}</span>
        </button>`
      )
      .join('');
    return `
      <section class="card" id="cashflow">
        <div class="card-head"><h2>Cash flow</h2><small>${fmt.int(list.length)} entr${list.length === 1 ? 'y' : 'ies'} · tap to edit</small></div>
        <div class="kv"><span>Starting balance${acc.startDate ? ' · ' + esc(fmt.dateTime(acc.startDate)) : ''}</span><b>${money(acc.startBalance || 0, cur, { d: 2 })}</b></div>
        ${rows ? `<div class="flow-list">${rows}</div>` : '<p class="section-note">No deposits or withdrawals yet. They change the balance, never the P&L.</p>'}
      </section>`;
  }

  /* ---------------- Position size calculator ---------------- */

  const calc = { balance: null, riskPct: null, entry: '', stop: '', leverage: null, market: null, fees: true };

  function calcCard(acc, balance) {
    const st = App.state.settings;
    if (calc.riskPct == null) calc.riskPct = st.cryptoRiskPct;
    if (calc.leverage == null) calc.leverage = st.cryptoLeverage;
    if (calc.market == null) calc.market = st.cryptoMarket === 'spot' ? 'spot' : 'perp';
    const bal = calc.balance != null ? calc.balance : Math.max(0, Math.round(balance * 100) / 100);
    return `
      <section class="card" id="sizer">
        <div class="card-head"><h2>Position size</h2><small>risk-based</small></div>
        <div class="seg small" id="pc-market"><button type="button" data-v="perp">Perpetual</button><button type="button" data-v="spot">Spot</button></div>
        <div class="grid2 mt">
          <label class="field"><span>Balance</span><input id="pc-bal" inputmode="decimal" value="${esc(bal)}"></label>
          <label class="field"><span>Risk %</span><div class="input-suffix"><input id="pc-risk" inputmode="decimal" value="${esc(calc.riskPct)}"><em>%</em></div></label>
          <label class="field"><span>Entry</span><input id="pc-entry" inputmode="decimal" value="${esc(calc.entry)}" placeholder="0.00"></label>
          <label class="field"><span>Stop</span><input id="pc-stop" inputmode="decimal" value="${esc(calc.stop)}" placeholder="0.00"></label>
          <label class="field pc-lev"><span>Leverage</span><div class="input-suffix"><input id="pc-lev" inputmode="decimal" value="${esc(calc.leverage)}"><em>x</em></div></label>
          <label class="check"><input type="checkbox" id="pc-fees"${calc.fees ? ' checked' : ''}> Include taker fees</label>
        </div>
        <div id="pc-out" class="mt" aria-live="polite"></div>
      </section>`;
  }

  function wireCalc(root, acc) {
    const box = App.$('#sizer', root);
    if (!box) return;
    const out = App.$('#pc-out', box);
    const cur = App.currency(acc);
    const st = App.state.settings;
    const paint = () => {
      App.$('.pc-lev', box).hidden = calc.market === 'spot';
      const r = T.positionSize({
        balance: App.parseNum(App.$('#pc-bal', box).value),
        riskPct: App.parseNum(App.$('#pc-risk', box).value),
        entry: App.parseNum(App.$('#pc-entry', box).value),
        stop: App.parseNum(App.$('#pc-stop', box).value),
        leverage: App.parseNum(App.$('#pc-lev', box).value) || 1,
        market: calc.market,
        feePct: calc.fees ? T.feeRate(st, calc.market, 'taker') : 0,
        mmr: st.cryptoMmr,
      });
      if (!r) {
        out.innerHTML = '<p class="section-note">Enter entry and stop — the stop side tells long from short.</p>';
        return;
      }
      const warns = [];
      if (r.stopBeyondLiq) warns.push(`Liquidation (~${fmt.price(r.liq)}) comes before your stop. Lower the leverage.`);
      if (r.marginTooBig) warns.push(calc.market === 'spot' ? `The position (${money(r.notional, cur)}) is bigger than the balance — use a wider stop or less risk.` : `Margin needed is more than the balance. Use at least ${fmt.num(Math.ceil(r.minLeverage), 0)}x.`);
      out.innerHTML = `
        <div class="calc">
          ${kpi('Quantity', fmt.qty(r.qty), '', r.side === 'long' ? 'LONG' : 'SHORT')}
          ${kpi('Position', money(r.notional, cur, { unit: false }), '', cur)}
          ${kpi(calc.market === 'spot' ? 'Cost' : 'Margin', money(r.margin, cur, { unit: false }), '', calc.market === 'spot' ? cur : fmt.num(r.leverage, 0) + 'x')}
        </div>
        <div class="kv mt"><span>Risk at the stop</span><b>${money(r.riskAmt, cur, { d: 2 })} · ${fmt.pct(r.distPct, 2)} move</b></div>
        ${calc.fees ? `<div class="kv"><span>Fees in that risk</span><b>${money(r.feesEst, cur, { d: 2 })}</b></div>` : ''}
        ${r.liq != null ? `<div class="kv"><span>Liquidation (isolated)</span><b class="${r.stopBeyondLiq ? 'neg' : ''}">~${fmt.price(r.liq)}</b></div>` : ''}
        ${warns.map((w) => `<div class="warnline">⚠ ${esc(w)}</div>`).join('')}
        <button type="button" class="btn btn-block mt" id="pc-use">Use in a new trade</button>`;
      App.$('#pc-use', out).addEventListener('click', () => {
        App.cryptoDraft = Object.assign(App.cryptoDraft || {}, {
          accountId: acc.id,
          accountPicked: true,
          market: calc.market,
          side: r.side,
          leverage: calc.market === 'perp' ? r.leverage : App.state.settings.cryptoLeverage,
          entry: App.$('#pc-entry', box).value,
          stop: App.$('#pc-stop', box).value,
          size: String(+r.qty.toPrecision(6)),
          sizeMode: 'coin',
          exit: '',
        });
        App.setAddTarget(acc.id);
        location.hash = '#/add';
      });
    };
    App.seg(box, '#pc-market', calc.market, (v) => {
      calc.market = v;
      paint();
    });
    const keep = { 'pc-bal': 'balance', 'pc-risk': 'riskPct', 'pc-entry': 'entry', 'pc-stop': 'stop', 'pc-lev': 'leverage' };
    Object.keys(keep).forEach((id) =>
      App.$('#' + id, box).addEventListener('input', (e) => {
        const k = keep[id];
        calc[k] = k === 'entry' || k === 'stop' ? e.target.value : App.parseNum(e.target.value);
        paint();
      })
    );
    App.$('#pc-fees', box).addEventListener('change', (e) => {
      calc.fees = e.target.checked;
      paint();
    });
    paint();
  }

  /* ---------------- Dashboard ---------------- */

  /**
   * Crypto dashboard for one account, or for every crypto account in "All accounts".
   * Balance, equity and the curve use all of the accounts' history; the stats below
   * follow the filter bar.
   */
  App.cryptoDashboard = function (el, accounts) {
    const single = accounts.length === 1 ? accounts[0] : null;
    const cur = curOf(accounts);
    const ids = new Set(accounts.map((a) => a.id));
    const all = App.ccomputed().filter((t) => ids.has(t.accountId));
    const led = T.ledger(accounts, all);
    const open = all.filter((t) => t.open);
    const un = T.unrealized(open, App.prices.map());
    const equity = led.balance + un.total;
    const curve = T.balanceCurve(accounts, all);
    const filtered = S.filterTrades(all, App.resolveFilters(null, true));
    const closed = filtered.filter((t) => !t.open && t.netUsd != null);
    const s = T.cryptoStats(closed, curve);
    const st = App.state.settings;
    const hasHistory = all.length > 0 || accounts.some((a) => (a.cashflow || []).length);

    const hero = `
      <section class="card hero no-spark crypto-hero">
        <div class="card-head"><div class="label">${single ? esc(single.exchange || single.name) + ' · ' : ''}Balance</div>${open.length ? `<button type="button" class="btn btn-sm btn-ghost" data-refresh>Refresh</button>` : ''}</div>
        <div class="hero-value">${money(led.balance, cur, { d: 2, unit: false })}<span class="unit">${esc(cur)}</span></div>
        <div class="hero-sub">${
          open.length
            ? `Equity <b class="${App.cls(un.total)}">${money(equity, cur, { d: 2 })}</b> · open P&amp;L ${un.priced ? `<span class="${App.cls(un.total)}">${money(un.total, cur, { sign: true, d: 2 })}</span>` : '—'}`
            : `Started with ${money(led.start, cur, { d: 2 })}${single && single.startDate ? ' on ' + esc(fmt.dateTime(single.startDate)) : ''}`
        }</div>
        <div class="kpis k2 mt">
          ${kpi('Net P&amp;L', money(led.netPnl, cur, { sign: true, unit: false }), App.cls(led.netPnl), `trading only · ROI <b class="${App.cls(led.roi)}">${led.roi != null ? fmt.signed(led.roi * 100, 1) + '%' : '—'}</b>`)}
          ${kpi('Balance change', money(led.balanceChange, cur, { sign: true, unit: false }), App.cls(led.balanceChange), 'with deposits &amp; withdrawals')}
        </div>
        ${open.length ? `<p class="price-line" data-price-status>${priceLine(open)}</p>` : ''}
        ${
          single
            ? `<div class="flow-actions">
          <button type="button" class="btn btn-sm" data-flow-act="deposit">Deposit</button>
          <button type="button" class="btn btn-sm" data-flow-act="withdrawal">Withdraw</button>
          <button type="button" class="btn btn-sm" data-flow-act="transfer">Transfer</button>
          <button type="button" class="btn btn-sm" data-flow-act="adjust">Adjust</button>
        </div>`
            : ''
        }
        <div class="kv-mini">
          <span>In ${money(led.deposits + led.transfersIn, cur, { d: 0 })}</span><span>Out ${money(led.withdrawals + led.transfersOut, cur, { d: 0 })}</span><span>Fees ${money(led.fees, cur, { d: 2 })}</span>${led.funding ? `<span>Funding ${money(-led.funding, cur, { sign: true, d: 2 })}</span>` : ''}${led.adjustments ? `<span>Adj. ${money(led.adjustments, cur, { sign: true, d: 2 })}</span>` : ''}
        </div>
      </section>`;

    const openCard = open.length
      ? `
      <section class="card" id="open-positions">
        <div class="card-head"><h2>Open positions</h2><small>${fmt.int(open.length)} · margin ${money(led.marginUsed, cur, { d: 0 })}</small></div>
        <ul class="trade-list">${open.map((t) => App.cryptoItem(t, { showAcct: !single })).join('')}</ul>
      </section>`
      : '';

    const multiList = !single
      ? `<section class="card"><h2>Accounts</h2>${accounts
          .map((a) => {
            const l = T.ledger(a, all.filter((t) => t.accountId === a.id));
            return `<a class="kv acct-kv" href="#/account?id=${encodeURIComponent(a.id)}"><span>${App.accountDot(a)}${esc(a.name)}${a.exchange ? ' · ' + esc(a.exchange) : ''}</span><b>${money(l.balance, App.currency(a), { d: 2 })} <small class="${App.cls(l.netPnl)}">${money(l.netPnl, App.currency(a), { sign: true, unit: false })}</small></b></a>`;
          })
          .join('')}</section>`
      : '';

    const empty = !all.length
      ? `<section class="card empty">${App.emptyIcon('chart')}<h2>No crypto trades yet</h2><p>Log a spot or perpetual trade, save an open position, or import a Bybit / Binance CSV${single ? ' into ' + esc(single.name) : ''}.</p>
          <div class="stack"><a class="btn btn-primary btn-block" href="#/add">Add a crypto trade</a><a class="btn btn-block" href="#/import">Import CSV</a></div></section>`
      : '';

    let stats = '';
    if (all.some((t) => !t.open)) {
      const k = s.streaks;
      stats = closed.length
        ? `
      <section class="card">
        <h2>Outcomes</h2>
        <div class="outcome-bar" role="img" aria-label="Win ${fmt.pct(s.winPct)}, breakeven ${fmt.pct(s.bePct)}, loss ${fmt.pct(s.lossPct)}">
          <span class="win" style="flex:${s.wins}"></span><span class="be" style="flex:${s.bes}"></span><span class="loss" style="flex:${s.losses}"></span>
        </div>
        <div class="outcome-legend">
          <div><span class="dot win"></span>Win<b>${fmt.pct(s.winPct)}</b><small>${fmt.int(s.wins)} trades</small></div>
          <div><span class="dot be"></span>Breakeven<b>${fmt.pct(s.bePct)}</b><small>${fmt.int(s.bes)} · net ±${st.cryptoBeMode === 'r' ? fmt.num(st.cryptoBeR, 2) + 'R' : money(st.cryptoBeUsd, cur, { d: 2 })}</small></div>
          <div><span class="dot loss"></span>Loss<b>${fmt.pct(s.lossPct)}</b><small>${fmt.int(s.losses)} trades</small></div>
        </div>
      </section>

      <section class="card">
        <h2>Edge</h2>
        <div class="kpis">
          ${kpi('Expectancy', money(s.expectancyUsd, cur, { sign: true, unit: false }), App.cls(s.expectancyUsd), `${esc(cur)} per trade · ${fmt.r(s.expectancyR)}`)}
          ${kpi('Profit factor', fmt.ratio(s.profitFactor), s.profitFactor >= 1 ? 'pos' : 'neg', `${fmt.moneyCompact(s.grossProfit, cur)} / ${fmt.moneyCompact(s.grossLoss, cur)}`)}
          ${kpi('Avg leverage', s.avgLeverage != null ? fmt.num(s.avgLeverage, 1) + 'x' : '—', '', `${fmt.int(closed.filter((t) => t.market === 'perp').length)} perp · ${fmt.int(closed.filter((t) => t.market === 'spot').length)} spot`)}
          ${kpi('Max drawdown', fmt.pct(s.maxDDPct, 1), s.maxDD > 0 ? 'neg' : '', `${money(-s.maxDD, cur, { d: 0 })} · cash flow ignored`)}
          ${kpi('Avg ROE', s.avgRoe != null ? fmt.signed(s.avgRoe * 100, 1) + '%' : '—', App.cls(s.avgRoe), 'net P&L on margin')}
          ${kpi('Payoff ratio', fmt.ratio(s.payoffRatio), '', 'avg win ÷ avg loss')}
          ${kpi('Largest win', money(s.largestWin, cur, { sign: true, unit: false }), 'pos', esc(cur))}
          ${kpi('Largest loss', money(s.largestLoss, cur, { unit: false }), 'neg', esc(cur))}
        </div>
      </section>

      <section class="card">
        <h2>Longest streaks</h2>
        <div class="kpis">
          ${kpi('Wins', fmt.int(k.win), 'pos', 'BE breaks the streak')}
          ${kpi('Losses', fmt.int(k.loss), 'neg', 'BE breaks the streak')}
          ${kpi('Non-wins', fmt.int(k.nonWin), 'neg', 'losses + BE in a row')}
          ${kpi('Current streak', k.current ? k.current.count + ' ' + k.current.type : '—', k.current ? { WIN: 'pos', LOSS: 'neg', BE: 'flat' }[k.current.type] : '')}
        </div>
      </section>`
        : `<section class="card empty">${App.emptyIcon('filter')}<h2>No closed trades match</h2><p>Widen the date range or tap Reset filters. Balance and the curve always show everything.</p></section>`;
    }

    const charts = closed.length
      ? `
      <section class="card"><div class="card-head"><h2>P&amp;L by coin</h2><small>${esc(cur)}</small></div><div class="chart-box" id="coin-box"><canvas id="c-coin" role="img" aria-label="Net P&L by coin"></canvas></div></section>
      <section class="card"><h2>Long vs short</h2><div class="chart-box short-box"><canvas id="c-side" role="img" aria-label="Net P&L long versus short"></canvas></div></section>
      <section class="card"><div class="card-head"><h2>P&amp;L by leverage</h2><small>perps; spot = 1x</small></div><div class="chart-box"><canvas id="c-lev" role="img" aria-label="Net P&L by leverage"></canvas></div></section>
      <section class="card"><h2>P&amp;L by day of week</h2><div class="chart-box"><canvas id="c-cdow" role="img" aria-label="Net P&L by day of week"></canvas></div></section>
      <section class="card"><div class="card-head"><h2>P&amp;L by hour</h2><small>entry hour, local time</small></div><div class="chart-box"><canvas id="c-chour" role="img" aria-label="Net P&L by hour"></canvas></div></section>`
      : '';

    el.innerHTML = `
      <div id="dash-filters"></div>
      ${hero}
      ${openCard}
      ${multiList}
      ${
        hasHistory
          ? `<section class="card">
        <div class="card-head"><h2>Balance curve</h2><small>all time · trades + cash flow</small></div>
        <div class="chart-box tall"><canvas id="c-balance" role="img" aria-label="Balance over time with deposit and withdrawal markers"></canvas></div>
        <div class="legend"><span><span class="mk dep"></span>deposit</span><span><span class="mk wd"></span>withdrawal</span><span><span class="mk tr"></span>transfer</span><span><span class="mk adj"></span>adjustment</span></div>
      </section>`
          : ''
      }
      ${empty}
      ${stats}
      ${charts}
      ${single ? calcCard(single, led.balance) : ''}
      ${single ? cashFlowCard(single) : ''}
      ${single ? `<p class="section-note center">Never store seed phrases, private keys or API secrets here — this app never asks for them. <a href="#/account?id=${encodeURIComponent(single.id)}">Edit account</a></p>` : ''}`;

    App.filterBar(App.$('#dash-filters', el), () => App.rerender(), fmt.int(closed.length) + ' closed', { crypto: true });
    if (hasHistory && curve.points.length > 1) App.chartDefs.balanceCurve(App.$('#c-balance', el), curve, cur);
    else if (hasHistory) App.$('#c-balance', el).parentElement.innerHTML = '<div class="chart-missing">The curve starts with your first trade or deposit.</div>';
    if (closed.length) {
      const coins = T.byCoin(closed);
      App.$('#coin-box', el).style.height = Math.max(160, 34 * coins.length + 50) + 'px';
      App.chartDefs.pnlBars(App.$('#c-coin', el), coins, { horizontal: true, cur });
      App.chartDefs.pnlBars(App.$('#c-side', el), T.bySide(closed), { cur });
      App.chartDefs.pnlBars(App.$('#c-lev', el), T.byLeverage(closed), { cur });
      App.chartDefs.pnlBars(App.$('#c-cdow', el), S.pnlByDayOfWeek(closed), { cur });
      App.chartDefs.pnlBars(App.$('#c-chour', el), S.pnlByHour(closed), { cur });
    }
    App.$$('[data-flow-act]', el).forEach((b) =>
      b.addEventListener('click', () => {
        const a = App.account(single.id);
        const k = b.dataset.flowAct;
        if (k === 'deposit' || k === 'withdrawal') App.cashFlowDialog(a, k);
        else if (k === 'transfer') App.transferDialog(a);
        else App.adjustBalanceDialog(a);
      })
    );
    App.$$('[data-flow]', el).forEach((b) => b.addEventListener('click', () => editFlow(App.account(single.id), b.dataset.flow)));
    const refresh = App.$('[data-refresh]', el);
    if (refresh) refresh.addEventListener('click', () => App.refreshCryptoPrices(open, true));
    App.wireCloseButtons(el);
    if (single) wireCalc(el, single);
    App.cryptoPull(open);
    App.refreshCryptoPrices(open, false);
  };

  /* ---------------- "All accounts": totals and family switch ---------------- */

  /** Futures (USD) and crypto (USDT) totals, apart or combined as USDT = USD. */
  App.totalsCard = function () {
    const v = App.state.view;
    const fut = App.scoped();
    const cAccs = App.scopeCryptoAccounts().filter((a) => !a.archived);
    if (!cAccs.length) return '';
    const fNet = fut.reduce((n, t) => n + t.netUsd, 0);
    const cl = App.cledger(cAccs);
    const cTrades = App.cscoped().filter((t) => !t.open).length;
    const curs = Array.from(new Set(cAccs.map((a) => App.currency(a))));
    const cLabel = curs.join(' + ');
    const fAccs = A.scopeAccounts(App.state.accounts, v).filter((a) => !A.isCryptoAccount(a) && !a.archived);
    const fBal = fAccs.reduce((n, a) => n + (a.size || 0), 0) + fNet;
    return `
      <section class="card totals">
        <div class="card-head"><h2>Totals</h2><label class="check mini"><input type="checkbox" id="combine"${v.combineCurrencies ? ' checked' : ''}> Combine (USDT = USD)</label></div>
        ${
          v.combineCurrencies
            ? `<div class="hero-value ${App.cls(fNet + cl.netPnl)}">${fmt.usd(fNet + cl.netPnl, { sign: true, d: 2 })}</div>
               <div class="hero-sub">Net P&amp;L, futures + crypto, counting 1 ${esc(cLabel)} as $1 · value ${fmt.usd(fBal + cl.balance, { d: 0 })}</div>`
            : ''
        }
        <div class="tot-row"><span>${App.icons.chart.replace('<svg', '<svg width="16" height="16" aria-hidden="true"')}Futures <small>USD</small></span><b class="${App.cls(fNet)}">${fmt.usd(fNet, { sign: true, d: 2 })}</b><small>${fmt.int(fut.length)} trades · ${fmt.int(fAccs.length)} acct${fAccs.length === 1 ? '' : 's'}</small></div>
        <div class="tot-row"><span><span class="coin-ico" aria-hidden="true">₿</span>Crypto <small>${esc(cLabel)}</small></span><b class="${App.cls(cl.netPnl)}">${money(cl.netPnl, curs[0] === 'USD' && curs.length === 1 ? 'USD' : 'USDT', { sign: true, d: 2, unit: curs.length === 1 })}</b><small>balance ${money(cl.balance, curs.length === 1 ? curs[0] : 'USDT', { d: 0, unit: false })} · ${fmt.int(cTrades)} trades</small></div>
      </section>`;
  };

  App.wireTotals = function (el) {
    const c = App.$('#combine', el);
    if (c)
      c.addEventListener('change', () => {
        App.state.view.combineCurrencies = c.checked;
        App.saveView();
        App.rerender();
      });
    App.$$('[data-family]', el).forEach((b) =>
      b.addEventListener('click', () => {
        App.state.view.allFamily = b.dataset.family;
        App.saveView();
        App.rerender();
      })
    );
  };

  /** Futures | Crypto switch for "All accounts" when both have something to show. */
  App.familySeg = function (current) {
    if (App.currentAccount() || !App.bothFamilies()) return '';
    return `<div class="seg tabs family-seg" role="tablist" aria-label="Show">
      <button type="button" role="tab" data-family="futures" class="${current === 'futures' ? 'on' : ''}" aria-selected="${current === 'futures'}">Futures · USD</button>
      <button type="button" role="tab" data-family="crypto" class="${current === 'crypto' ? 'on' : ''}" aria-selected="${current === 'crypto'}">Crypto · USDT</button>
    </div>`;
  };
})();
