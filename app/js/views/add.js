/* Add / edit a trade — one-handed form with live calculations. */
(function () {
  'use strict';
  const App = window.App;
  const S = window.TradeStats;
  const fmt = App.fmt;
  const esc = App.esc;

  function nowLocal() {
    return S.formatLocalDateTime(new Date());
  }

  function newDraft(prev) {
    const st = App.state.settings;
    return {
      datetime: nowLocal(),
      instrument: (prev && prev.instrument) || st.defaultInstrument,
      side: (prev && prev.side) || 'long',
      contracts: (prev && prev.contracts) || st.defaultContracts,
      entry: '',
      stop: '',
      exit: '',
      setup: (prev && prev.setup) || st.lastSetup || '',
      notes: '',
      mfe: '',
      movedToBE: false,
      // An account picked in the form sticks for the next trade; otherwise follow the switcher.
      accountId: prev && prev.accountPicked ? prev.accountId : null,
      accountPicked: !!(prev && prev.accountPicked),
    };
  }

  const NEW_ACCOUNT = '__new__';
  /** futuresOnly: when editing a futures trade, crypto accounts are not offered. */
  function accountOptions(keep, futuresOnly) {
    return App.activeAccounts(keep)
      .filter((a) => !futuresOnly || !App.isCrypto(a))
      .map((a) => [a.id, a.name + ' · ' + App.A.TYPE_LABELS[a.type] + (a.archived ? ' (archived)' : '')])
      .concat([[NEW_ACCOUNT, '+ New account…']]);
  }

  /** Point the Add tab at an account (a crypto account shows the crypto form). */
  App.setAddTarget = function (id, picked) {
    if (!App.addDraft) App.addDraft = newDraft();
    App.addDraft.accountId = id;
    App.addDraft.accountPicked = picked !== false;
  };

  function toForm(t) {
    const out = Object.assign({}, t);
    ['entry', 'stop', 'exit', 'mfe'].forEach((k) => (out[k] = t[k] == null ? '' : String(t[k])));
    return out;
  }

  function render(el, params) {
    const st = App.state.settings;
    if (params.id) {
      const ct = App.state.ctrades.find((t) => t.id === params.id);
      if (ct) return App.cryptoForm(el, ct);
    }
    const editing = params.id ? App.state.trades.find((t) => t.id === params.id) : null;
    if (params.id && !editing) {
      el.innerHTML = '<section class="card empty"><h2>Trade not found</h2><p>It may have been deleted.</p><a class="btn" href="#/trades">Back to trades</a></section>';
      return;
    }
    if (!editing && !App.addDraft) App.addDraft = newDraft();
    const d = editing ? toForm(editing) : App.addDraft;
    if (!st.instruments[d.instrument]) d.instrument = st.defaultInstrument;
    if (!editing) {
      const picked = d.accountPicked && App.account(d.accountId);
      if (!picked || picked.archived) {
        d.accountId = App.defaultAddAccount();
        d.accountPicked = false;
      }
      if (!App.account(d.accountId)) d.accountId = App.state.accounts[0].id;
    } else if (!App.account(d.accountId) || App.isCrypto(d.accountId)) d.accountId = App.defaultAddAccount({ crypto: false }) || d.accountId;
    // A crypto account gets the crypto form (spot / perps, leverage, fees in %…).
    if (!editing && App.isCrypto(d.accountId)) return App.cryptoForm(el, null);
    const instruments = Object.keys(st.instruments);
    const setups = App.allSetups();
    if (d.setup && !setups.includes(d.setup)) setups.push(d.setup);

    App.setTitle(editing ? 'Edit trade' : 'Add trade');
    el.innerHTML = `
      <form id="trade-form" autocomplete="off" novalidate>
        <section class="card stack">
          <div>
            <label class="field"><span>Account <span id="acc-dot"></span></span><select id="acc-sel" aria-describedby="acc-warn">${App.options(accountOptions(d.accountId, !!editing), d.accountId)}</select></label>
            <div class="warnline" id="acc-warn" hidden></div>
          </div>
          <label class="field"><span>Date &amp; time</span><input type="datetime-local" data-k="datetime" required></label>
          <div class="seg" id="seg-inst">${instruments.map((i) => `<button type="button" data-v="${esc(i)}">${esc(i)}</button>`).join('')}</div>
          <div class="seg side" id="seg-side"><button type="button" data-v="long">LONG</button><button type="button" data-v="short">SHORT</button></div>
          <div class="field"><span class="field-label">Contracts</span>
            <div class="stepper"><button type="button" data-step="-1" aria-label="Fewer contracts">−</button><input data-k="contracts" data-type="int" inputmode="numeric" aria-label="Contracts"><button type="button" data-step="1" aria-label="More contracts">+</button></div>
          </div>
        </section>

        <section class="card">
          <div class="grid3">
            <label class="field"><span>Entry</span><input class="big price" data-k="entry" inputmode="decimal" placeholder="0.00"></label>
            <label class="field"><span>Stop</span><input class="big price" data-k="stop" inputmode="decimal" placeholder="0.00"></label>
            <label class="field"><span>Exit</span><input class="big price" data-k="exit" inputmode="decimal" placeholder="0.00"></label>
          </div>
          <div class="chips">
            <button type="button" class="chip" data-quick="stop">Exit = stop</button>
            <button type="button" class="chip" data-quick="be">Exit = entry</button>
            <button type="button" class="chip" data-quick="target">Exit = +${fmt.num(st.mfeTarget, 0)} pts</button>
          </div>
          <div id="calc" class="mt"></div>
        </section>

        <section class="card stack">
          <label class="field"><span>Setup <a href="#/settings?focus=setups" style="float:right;font-weight:500">Edit list</a></span>
            <select data-k="setup">${App.options([['', '— none —']].concat(setups), d.setup)}</select></label>
          <label class="field"><span>MFE — max points in your favor before exit (optional)</span>
            <div class="input-suffix"><input data-k="mfe" inputmode="decimal" placeholder="e.g. 62"><em>pts</em></div></label>
          <label class="check"><input type="checkbox" data-k="movedToBE"> Moved stop to breakeven</label>
          <label class="field"><span>Notes</span><textarea data-k="notes" rows="3" placeholder="What happened?"></textarea></label>
        </section>

        <div class="savebar"><button class="btn btn-primary btn-block" type="submit">${editing ? 'Save changes' : 'Save trade'}</button></div>
        ${editing ? `<div class="btn-row mt"><a class="btn" href="#/trades">Cancel</a><button type="button" class="btn btn-danger" id="del">${App.icons.trash.replace('<svg', '<svg width="18" height="18"')} Delete</button></div>` : ''}
      </form>`;

    const form = App.$('#trade-form', el);
    const calc = App.$('#calc', el);

    function update() {
      const t = S.computeTrade(
        {
          datetime: d.datetime,
          instrument: d.instrument,
          side: d.side,
          contracts: d.contracts,
          entry: App.parseNum(d.entry),
          stop: App.parseNum(d.stop),
          exit: App.parseNum(d.exit),
          fees: editing ? editing.fees : undefined,
          mfe: App.parseNum(d.mfe),
        },
        st
      );
      const entry = App.parseNum(d.entry);
      const exit = App.parseNum(d.exit);
      const stop = App.parseNum(d.stop);
      const ready = entry != null && exit != null;
      let warn = '';
      if (stop != null && entry != null && t.riskPts == null) {
        warn = `Stop is on the wrong side of entry for a ${d.side} — R can’t be calculated. Use your initial stop.`;
      }
      calc.innerHTML = `
        <div class="calc">
          <div class="kpi"><div class="label">Risk</div><div class="value">${t.riskPts != null ? fmt.num(t.riskPts, 2) : '—'}</div><div class="sub">${t.riskUsd != null ? fmt.usd(t.riskUsd) : 'pts / $'}</div></div>
          <div class="kpi"><div class="label">Result</div><div class="value ${ready ? App.cls(t.resultPts) : ''}">${ready ? fmt.pts(t.resultPts, 2) : '—'}</div><div class="sub">${ready ? fmt.usd(t.grossUsd, { sign: true }) + ' gross' : 'pts / $'}</div></div>
          <div class="kpi"><div class="label">R multiple</div><div class="value ${ready && t.r != null ? App.cls(t.r) : ''}">${ready && t.r != null ? fmt.r(t.r) : '—'}</div><div class="sub">fees ${fmt.usd(t.fees)}</div></div>
        </div>
        <div class="calc-foot">
          <div><small>Net after fees</small><div class="net ${ready ? App.cls(t.netUsd) : ''}">${ready ? fmt.usd(t.netUsd, { sign: true }) : '—'}</div></div>
          ${ready ? `<span class="badge ${t.outcome.toLowerCase()}" style="font-size:14px;padding:6px 10px">${t.outcome === 'BE' ? 'BREAKEVEN' : t.outcome}</span>` : ''}
        </div>
        ${warn ? `<div class="warnline">⚠ ${esc(warn)}</div>` : ''}`;
    }

    const accSel = App.$('#acc-sel', form);
    function paintAccount() {
      const a = App.account(d.accountId);
      App.$('#acc-dot', form).innerHTML = a ? App.accountDot(a) : '';
      const w = App.$('#acc-warn', form);
      w.hidden = !(a && App.A.isSampleAccount(a));
      w.textContent = 'Sample account: left out of “All accounts”, and Clear sample data deletes its trades.';
    }
    accSel.addEventListener('change', async () => {
      if (accSel.value === NEW_ACCOUNT) {
        accSel.value = d.accountId;
        const acc = await App.newAccountDialog(editing ? { only: 'futures' } : {});
        if (!acc) return;
        d.accountId = acc.id;
        accSel.innerHTML = App.options(accountOptions(acc.id, !!editing), acc.id);
      } else d.accountId = accSel.value;
      d.accountPicked = true;
      if (!editing && App.isCrypto(d.accountId)) {
        App.rerender();
        return;
      }
      paintAccount();
    });
    paintAccount();

    App.bind(form, d, () => update());
    App.seg(form, '#seg-inst', d.instrument, (v) => {
      d.instrument = v;
      update();
    });
    App.seg(form, '#seg-side', d.side, (v) => {
      d.side = v;
      update();
    });
    App.$$('[data-step]', form).forEach((b) =>
      b.addEventListener('click', () => {
        const inp = App.$('[data-k="contracts"]', form);
        d.contracts = Math.max(1, (parseInt(inp.value, 10) || 0) + parseInt(b.dataset.step, 10));
        inp.value = d.contracts;
        update();
      })
    );
    App.$$('[data-quick]', form).forEach((b) =>
      b.addEventListener('click', () => {
        const entry = App.parseNum(d.entry);
        if (entry == null) {
          App.toast('Enter the entry price first');
          return;
        }
        const dir = d.side === 'short' ? -1 : 1;
        let v = null;
        if (b.dataset.quick === 'stop') v = App.parseNum(d.stop);
        if (b.dataset.quick === 'be') v = entry;
        if (b.dataset.quick === 'target') v = entry + dir * st.mfeTarget;
        if (v == null) {
          App.toast('Enter the stop price first');
          return;
        }
        d.exit = String(S.round(v, 4));
        App.$('[data-k="exit"]', form).value = d.exit;
        if (b.dataset.quick === 'be') {
          d.movedToBE = true;
          App.$('[data-k="movedToBE"]', form).checked = true;
        }
        update();
      })
    );
    update();

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const entry = App.parseNum(d.entry);
      const exit = App.parseNum(d.exit);
      const stop = App.parseNum(d.stop);
      const mfe = App.parseNum(d.mfe);
      const contracts = Math.round(Number(d.contracts) || 0);
      const bad = [];
      if (!App.account(d.accountId)) return App.toast('Pick an account');
      if (App.isCrypto(d.accountId)) return App.toast('Pick a futures account');
      if (!App.guardSecrets(d.notes, d.setup)) return;
      if (!d.datetime) bad.push('datetime');
      if (entry == null) bad.push('entry');
      if (exit == null) bad.push('exit');
      if (contracts < 1) bad.push('contracts');
      App.$$('[data-k]', form).forEach((i) => i.classList.toggle('invalid', bad.includes(i.dataset.k)));
      if (bad.length) {
        App.toast('Fill in ' + bad.join(', '));
        return;
      }
      const trade = Object.assign({}, editing || {}, {
        id: editing ? editing.id : App.uid(),
        accountId: d.accountId,
        datetime: d.datetime,
        instrument: d.instrument,
        side: d.side,
        contracts,
        entry,
        stop,
        exit,
        setup: d.setup || '',
        notes: (d.notes || '').trim(),
        mfe: mfe == null ? null : Math.abs(mfe),
        movedToBE: !!d.movedToBE,
      });
      if (editing) {
        delete trade.sample;
        const i = App.state.trades.findIndex((t) => t.id === editing.id);
        App.state.trades[i] = trade;
      } else App.state.trades.push(trade);
      if (trade.setup) st.lastSetup = trade.setup;
      App.saveSettings();
      if (!App.saveTrades()) return;
      if (!editing) {
        App.state.view.lastAccount = trade.accountId;
        App.saveView();
      }
      const c = S.computeTrade(trade, st);
      App.toast(`Saved to ${App.account(trade.accountId).name} · ${fmt.usd(c.netUsd, { sign: true })} ${c.outcome}`);
      if (editing) {
        history.back();
      } else {
        App.addDraft = newDraft(d);
        App.rerender();
        window.scrollTo(0, 0);
      }
    });

    const del = App.$('#del', el);
    if (del) {
      del.addEventListener('click', async () => {
        const ok = await App.confirm({ title: 'Delete this trade?', message: 'This can’t be undone.', ok: 'Delete trade', danger: true });
        if (!ok) return;
        App.state.trades = App.state.trades.filter((t) => t.id !== editing.id);
        App.saveTrades();
        App.toast('Trade deleted');
        location.hash = '#/trades';
      });
    }
  }

  App.views.add = { title: 'Add trade', render };
})();
