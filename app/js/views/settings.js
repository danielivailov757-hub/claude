/* Settings: accounts, instruments, defaults, crypto, setup tags, backup / restore, sample data. */
(function () {
  'use strict';
  const App = window.App;
  const A = window.TradeAccounts;
  const T = window.TradeCrypto;
  const fmt = App.fmt;
  const esc = App.esc;

  function accountsCard() {
    const accs = App.state.accounts;
    const totals = App.totals();
    const sampleN = App.sampleTradeCount();
    const ordered = accs.filter((a) => !a.archived).concat(accs.filter((a) => a.archived));
    return `
      <section class="card" id="accounts">
        <div class="card-head"><h2>Accounts</h2><small>${fmt.int(accs.length)} account${accs.length === 1 ? '' : 's'}</small></div>
        <ul class="acct-list">
          ${ordered
            .map((a) => {
              const t = totals[a.id] || { n: 0, net: 0 };
              const cry = A.isCryptoAccount(a);
              const cur = cry ? App.currency(a) : 'USD';
              const size = cry ? fmt.money(t.balance != null ? t.balance : a.startBalance, cur, { d: 0 }) : fmt.usdCompact(a.size);
              return `<li><a class="acct-item${a.archived ? ' archived' : ''}" href="#/account?id=${encodeURIComponent(a.id)}">
                ${App.accountDot(a, 'lg')}
                <span class="ai-main"><b>${esc(a.name)}</b><small>${esc(App.accountTypeLine(a))} · ${size}</small></span>
                <span class="ai-right"><b class="${t.n ? App.cls(t.net) : 'muted'}">${t.n ? fmt.money(t.net, cur, { sign: true, d: 0 }) : '—'}</b><small>${fmt.int(t.n)} trade${t.n === 1 ? '' : 's'}</small></span>
                ${App.icons.chevron}</a></li>`;
            })
            .join('')}
        </ul>
        <div class="grid2">
          <a class="btn btn-block" href="#/account?new=1">${App.icons.plus.replace('<svg', '<svg width="18" height="18"')} Futures account</a>
          <a class="btn btn-block" href="#/account?new=1&type=crypto">${App.icons.plus.replace('<svg', '<svg width="18" height="18"')} Crypto account</a>
        </div>
        ${sampleN ? `<button class="btn btn-danger btn-block mt" id="clear-sample">Clear sample data · ${fmt.int(sampleN)} trades</button>` : ''}
        <p class="section-note">Tap an account to edit, archive or delete it. “All accounts” combines every account except sample ones; futures (USD) and crypto (USDT) totals stay apart unless you combine them in the account switcher.</p>
      </section>`;
  }

  function cryptoCard() {
    const st = App.state.settings;
    const pct = (label, k) => `<label class="field"><span>${label}</span><input data-k="${k}" data-type="num" inputmode="decimal"></label>`;
    const kindSel = (k) => `<select data-k="${k}">${App.options([['taker', 'Taker'], ['maker', 'Maker']], st[k])}</select>`;
    return `
      <section class="card stack" id="crypto">
        <h2>Crypto</h2>
        <span class="field-label">Fees, % of position size per side</span>
        <div class="fee-grid">
          <span></span><small>Maker %</small><small>Taker %</small>
          <b>Spot</b><input data-k="cryptoFees.spot.maker" data-type="num" inputmode="decimal" aria-label="Spot maker fee %"><input data-k="cryptoFees.spot.taker" data-type="num" inputmode="decimal" aria-label="Spot taker fee %">
          <b>Perpetual</b><input data-k="cryptoFees.perp.maker" data-type="num" inputmode="decimal" aria-label="Perpetual maker fee %"><input data-k="cryptoFees.perp.taker" data-type="num" inputmode="decimal" aria-label="Perpetual taker fee %">
        </div>
        <div class="grid2">
          <label class="field"><span>Entry fills as</span>${kindSel('cryptoFeeEntry')}</label>
          <label class="field"><span>Exit fills as</span>${kindSel('cryptoFeeExit')}</label>
          <label class="field"><span>Default leverage</span><input data-k="cryptoLeverage" data-type="num" inputmode="decimal"></label>
          ${pct('Risk per trade %', 'cryptoRiskPct')}
          ${pct('Maint. margin %', 'cryptoMmr')}
        </div>
        <div><span class="field-label">Breakeven band on net P&amp;L</span>
          <div class="seg small" id="seg-be"><button type="button" data-v="usd">± USDT</button><button type="button" data-v="r">± R</button></div></div>
        <div class="grid2">
          <label class="field" id="be-usd"><span>Band ± USDT</span><input data-k="cryptoBeUsd" data-type="num" inputmode="decimal"></label>
          <label class="field" id="be-r"><span>Band ± R</span><input data-k="cryptoBeR" data-type="num" inputmode="decimal"></label>
        </div>
        <label class="check rich"><input type="checkbox" data-k="livePrices"><span><b>Live prices</b><small>Read-only public prices from Binance (CoinGecko as fallback) for open positions. Only the pair symbol is sent — no account, balance, cookies or keys.</small></span></label>
        <p class="section-note">Fees default to ${T.DEFAULTS.fees.perp.maker}% / ${T.DEFAULTS.fees.perp.taker}% (perps) and ${T.DEFAULTS.fees.spot.maker}% (spot) — set your VIP tier’s rates. The maintenance margin is used for the approximate isolated liquidation price.</p>
        <p class="section-note">WIN / LOSS follows the final net P&amp;L after fees and funding: within ± the band it is BREAKEVEN (default ± ${T.DEFAULTS.beUsd} USDT). In ± R mode the band is a share of the trade’s risk; trades without a stop use the USDT band.</p>
        <p class="section-note">This app never asks for seed phrases, private keys or API keys and won’t save text that looks like one. Import trades from CSV exports instead.</p>
      </section>`;
  }

  function render(el, params) {
    const st = App.state.settings;
    const trades = App.state.trades;
    const ctrades = App.state.ctrades;
    const allN = trades.length + ctrades.length;
    const samples = App.sampleTradeCount();
    const instruments = Object.keys(st.instruments);
    const used = (sym) => trades.filter((t) => t.instrument === sym).length;

    el.innerHTML = `
      ${accountsCard()}

      <section class="card">
        <h2>Instruments</h2>
        <div class="inst-head"><span>Symbol</span><span>$ / point</span><span>Comm. / side</span><span></span></div>
        <div id="inst-rows">
          ${instruments
            .map(
              (sym) => `
            <div class="inst-row" data-sym="${esc(sym)}">
              <input value="${esc(sym)}" data-f="sym" aria-label="Symbol" autocapitalize="characters">
              <input value="${st.instruments[sym].pointValue}" data-f="pointValue" inputmode="decimal" aria-label="${esc(sym)} dollars per point">
              <input value="${st.instruments[sym].commission}" data-f="commission" inputmode="decimal" aria-label="${esc(sym)} commission per side">
              <button class="icon-btn" data-del title="Remove ${esc(sym)}" aria-label="Remove ${esc(sym)}">${App.icons.trash}</button>
            </div>`
            )
            .join('')}
        </div>
        <button class="btn btn-sm" id="add-inst">${App.icons.plus.replace('<svg', '<svg width="18" height="18"')} Add instrument</button>
        <p class="section-note">Commission is per contract per side. Round-trip fees = commission × contracts × 2.</p>
      </section>

      <section class="card stack">
        <h2>Defaults &amp; rules</h2>
        <div class="grid2">
          <label class="field"><span>Default instrument</span><select data-k="defaultInstrument">${App.options(instruments)}</select></label>
          <label class="field"><span>Default contracts</span><input data-k="defaultContracts" data-type="int" inputmode="numeric"></label>
          <label class="field"><span>Breakeven band ± pts</span><input data-k="beThreshold" data-type="num" inputmode="decimal"></label>
          <label class="field"><span>BE analysis target pts</span><input data-k="mfeTarget" data-type="num" inputmode="decimal"></label>
        </div>
        <label class="field"><span>Account size for drawdown %</span><input data-k="accountSize" data-type="num" inputmode="decimal"></label>
        <p class="section-note">A trade whose net result after commissions is within ± the band (points per contract) is BREAKEVEN; above it is a WIN, below it a LOSS. The BE analysis checks which trades reached the target (via MFE) before being stopped at BE. The account size is used for “All accounts”; a single account uses its own size.</p>
      </section>

      ${cryptoCard()}

      <section class="card list-edit" id="setups">
        <h2>Setup tags</h2>
        <div id="setup-rows">
          ${st.setups.length ? '' : '<p class="section-note" style="margin-top:0">No tags yet. Add the setups you trade (e.g. ORB, Pullback) so you can filter by them.</p>'}
          ${st.setups
            .map(
              (s, i) => `<div class="li" data-i="${i}"><input value="${esc(s)}" aria-label="Setup name"><button class="icon-btn" data-del aria-label="Remove ${esc(s)}">${App.icons.trash}</button></div>`
            )
            .join('')}
        </div>
        <div class="li"><input id="new-setup" placeholder="New setup name" enterkeyhint="done"><button class="icon-btn" id="add-setup" aria-label="Add setup">${App.icons.plus}</button></div>
        <p class="section-note">Renaming a tag also renames it on your existing trades.</p>
      </section>

      <section class="card stack">
        <h2>Data &amp; backup</h2>
        <p class="section-note" style="margin:0">${fmt.int(trades.length)} futures${ctrades.length ? ` and ${fmt.int(ctrades.length)} crypto` : ''} trades in ${fmt.int(App.state.accounts.length)} accounts${samples ? ` (${fmt.int(samples)} sample)` : ''} · ${fmt.num(App.storageBytes() / 1024, 0)} KB stored on this device only.</p>
        <button class="btn btn-primary btn-block" id="export">Export JSON backup (all accounts)</button>
        <button class="btn btn-block" id="export-one">Export one account…</button>
        <label class="btn btn-block" for="import-json">Import JSON backup</label>
        <input type="file" id="import-json" accept=".json,application/json" hidden>
        <a class="btn btn-block" href="#/import">Import CSV from your broker</a>
        <button class="btn btn-block" id="gen">Generate 1,000 sample trades</button>
        ${allN ? '<button class="btn btn-danger btn-block" id="del-all">Delete all trades</button>' : ''}
      </section>

      <section class="card">
        <h2>Install on your phone</h2>
        <div class="kv"><span>iPhone (Safari)</span><b>Share → Add to Home Screen</b></div>
        <div class="kv"><span>Android (Chrome)</span><b>⋮ menu → Install app</b></div>
        <p class="section-note">Data lives in this browser's storage. Export a backup regularly — deleting the app or clearing site data erases it.</p>
        <div class="row"><small id="build">Version: ${esc(App.buildId || 'dev')}</small><span class="spacer"></span><button class="btn btn-sm" id="check-update">Check for update</button></div>
      </section>`;

    /* Accounts */
    const cs = App.$('#clear-sample', el);
    if (cs) cs.addEventListener('click', () => App.clearSampleData());

    /* Instruments */
    function renameSym(sym, nsym) {
      const next = {};
      for (const k of Object.keys(st.instruments)) next[k === sym ? nsym : k] = st.instruments[k];
      st.instruments = next;
      App.state.trades.forEach((t) => t.instrument === sym && (t.instrument = nsym));
      if (st.defaultInstrument === sym) st.defaultInstrument = nsym;
      App.saveTrades();
      App.saveSettings();
      App.toast('Saved');
      App.rerender();
    }
    App.$$('.inst-row', el).forEach((row) => {
      const sym = row.dataset.sym;
      App.$$('input', row).forEach((inp) =>
        inp.addEventListener('change', () => {
          const f = inp.dataset.f;
          if (f === 'sym') {
            const nsym = inp.value.trim().toUpperCase();
            if (!nsym || nsym === sym) return (inp.value = sym);
            if (st.instruments[nsym]) {
              App.toast(nsym + ' already exists');
              return (inp.value = sym);
            }
            const n = used(sym);
            if (n) {
              App.confirm({ title: `Rename ${sym} to ${nsym}?`, message: `${fmt.int(n)} trades use ${sym}. They will be renamed to ${nsym} too.`, ok: 'Rename' }).then((ok) => {
                if (!ok) return (inp.value = sym);
                renameSym(sym, nsym);
              });
              return;
            }
            renameSym(sym, nsym);
            return;
          }
          const v = App.parseNum(inp.value);
          if (v == null || v < 0) return (inp.value = st.instruments[sym][f]);
          st.instruments[sym][f] = v;
          App.saveSettings();
          App.toast('Saved');
        })
      );
      App.$('[data-del]', row).addEventListener('click', () => {
        const n = used(sym);
        if (n) return App.toast(`${sym} is used by ${n} trades — can't remove`);
        if (Object.keys(st.instruments).length <= 1) return App.toast('Keep at least one instrument');
        delete st.instruments[sym];
        if (st.defaultInstrument === sym) st.defaultInstrument = Object.keys(st.instruments)[0];
        App.saveSettings();
        App.rerender();
      });
    });
    App.$('#add-inst', el).addEventListener('click', async () => {
      const v = await App.form({
        title: 'Add instrument',
        ok: 'Add instrument',
        fields: [
          { key: 'sym', label: 'Symbol', placeholder: 'e.g. M2K, RTY, MYM, YM, GC, MGC, CL', required: true, caps: 'characters' },
          { key: 'pointValue', label: '$ per point', type: 'num', value: '5', required: true },
          { key: 'commission', label: 'Commission per contract per side ($)', type: 'num', value: '0.62' },
        ],
        validate: (x) => (st.instruments[x.sym.toUpperCase()] ? x.sym.toUpperCase() + ' already exists' : x.pointValue < 0 ? '$ per point must be positive' : ''),
      });
      if (!v) return;
      const sym = v.sym.toUpperCase();
      st.instruments[sym] = { pointValue: v.pointValue, commission: v.commission == null ? 0 : Math.abs(v.commission) };
      App.saveSettings();
      App.rerender();
    });

    /* Defaults */
    const cryptoLimits = { cryptoLeverage: [1, T.MAX_LEVERAGE, T.DEFAULTS.leverage], cryptoRiskPct: [0, 100, T.DEFAULTS.riskPct], cryptoMmr: [0, 50, T.DEFAULTS.mmr], cryptoBeUsd: [0, 1e9, T.DEFAULTS.beUsd], cryptoBeR: [0, 10, T.DEFAULTS.beR] };
    const paintBe = () => {
      App.$('#be-usd', el).classList.toggle('dim', st.cryptoBeMode === 'r');
      App.$('#be-r', el).classList.toggle('dim', st.cryptoBeMode !== 'r');
    };
    App.seg(el, '#seg-be', st.cryptoBeMode, (v) => {
      st.cryptoBeMode = v;
      App.saveSettings();
      paintBe();
      App.toast(v === 'r' ? 'Breakeven band: ± R of the risk' : 'Breakeven band: ± USDT');
    });
    paintBe();
    App.bind(el, st, (k, v) => {
      if (k === 'beThreshold' && (v == null || v < 0)) st.beThreshold = 0;
      if (k.indexOf('cryptoFees.') === 0 && (v == null || v < 0)) {
        const [, m, kind] = k.split('.');
        st.cryptoFees[m][kind] = v == null ? T.DEFAULTS.fees[m][kind] : 0;
        App.$(`[data-k="${k}"]`, el).value = st.cryptoFees[m][kind];
      }
      if (cryptoLimits[k]) {
        const [lo, hi, def] = cryptoLimits[k];
        const n = v == null ? def : Math.min(hi, Math.max(lo, k === 'cryptoLeverage' ? Math.round(v) : v));
        if (n !== v) {
          st[k] = n;
          App.$(`[data-k="${k}"]`, el).value = n;
        }
      }
      App.saveSettings();
      if (k === 'livePrices') App.toast(v ? 'Live prices on' : 'Live prices off');
    });

    /* Setups */
    App.$$('#setup-rows .li', el).forEach((row) => {
      const i = +row.dataset.i;
      const inp = App.$('input', row);
      inp.addEventListener('change', () => {
        const old = st.setups[i];
        const nv = inp.value.trim();
        if (!nv) return (inp.value = old);
        if (!App.guardSecrets(nv)) return (inp.value = old);
        if (st.setups.includes(nv)) {
          App.toast('That tag already exists');
          return (inp.value = old);
        }
        st.setups[i] = nv;
        App.state.trades.forEach((t) => t.setup === old && (t.setup = nv));
        App.state.ctrades.forEach((t) => t.setup === old && (t.setup = nv));
        if (st.lastSetup === old) st.lastSetup = nv;
        App.saveSettings();
        App.saveTrades();
        App.saveCTrades();
        App.toast('Renamed');
      });
      App.$('[data-del]', row).addEventListener('click', () => {
        st.setups.splice(i, 1);
        App.saveSettings();
        App.rerender();
      });
    });
    const addSetup = () => {
      const inp = App.$('#new-setup', el);
      const v = inp.value.trim();
      if (!v) return;
      if (!App.guardSecrets(v)) return (inp.value = '');
      if (st.setups.includes(v)) return App.toast('That tag already exists');
      st.setups.push(v);
      App.saveSettings();
      App.rerender();
      setTimeout(() => {
        const n = document.getElementById('new-setup');
        if (n) n.focus();
      }, 0);
    };
    App.$('#add-setup', el).addEventListener('click', addSetup);
    App.$('#new-setup', el).addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), addSetup()));

    /* Backup */
    App.$('#export', el).addEventListener('click', () => App.exportJSON());
    App.$('#export-one', el).addEventListener('click', async () => {
      const id = await App.pick({
        title: 'Export one account',
        message: 'Saves a JSON file with this account and its trades. Import it on another phone to add the account there.',
        items: App.state.accounts.map((a) => App.accountItem(a, false)),
      });
      if (id) App.exportJSON(id);
    });
    App.$('#import-json', el).addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      let backup;
      try {
        backup = App.readBackup(JSON.parse(await file.text()));
      } catch (err) {
        return App.toast('That file is not a valid backup');
      }
      const nT = backup.trades.length + (backup.ctrades || []).length;
      const one = backup.kind === 'account' ? backup.accounts[0] : null;
      const counts = A.countByAccount(backup.trades.concat(backup.ctrades || []));
      const trd = (n) => fmt.int(n) + (n === 1 ? ' trade' : ' trades');
      const message =
        backup.kind === 'legacy'
          ? `${file.name} has ${trd(nT)} from before accounts existed. Your own trades go into Main and sample trades into Sample.`
          : one
            ? `${file.name} holds one account, “${one.name}”, with ${trd(nT)}.`
            : `${file.name} has ${trd(nT)} in ${fmt.int(backup.accounts.length)} accounts: ${backup.accounts.map((a) => a.name + ' (' + fmt.int(counts[a.id] || 0) + ')').join(', ')}.`;
      const choice = await App.dialog({
        title: 'Import backup',
        message: message + (one ? '' : ' Merge adds what is new; Replace all swaps everything on this phone for the file.'),
        actions: one
          ? [
              { label: 'Add to my data', value: 'merge', kind: 'primary' },
              { label: `Replace “${one.name}” with the file`, value: 'replace', kind: 'danger' },
              { label: 'Cancel', value: null, kind: 'ghost' },
            ]
          : [
              { label: 'Merge', value: 'merge', kind: 'primary' },
              { label: 'Replace all', value: 'replace', kind: 'danger' },
              { label: 'Cancel', value: null, kind: 'ghost' },
            ],
      });
      if (!choice) return;
      if (choice === 'replace') {
        const ok = await App.confirm({
          title: one ? `Replace “${one.name}”?` : 'Replace all your data?',
          message: one
            ? `Its current trades on this phone are deleted and replaced with the ${fmt.int(nT)} trades in the file. Other accounts are not touched.`
            : 'Every account, trade and setting on this phone is replaced with the backup. This can’t be undone.',
          ok: one ? 'Replace account' : 'Replace all',
          danger: true,
        });
        if (!ok) return;
      }
      try {
        const r = App.importBackup(backup, choice);
        App.toast(`Done · ${fmt.int(App.state.trades.length + App.state.ctrades.length)} trades${r.accountsAdded ? ` · ${r.accountsAdded} account${r.accountsAdded === 1 ? '' : 's'} added` : ''}`);
        App.rerender();
      } catch (err) {
        App.toast(err.message);
      }
    });
    App.$('#gen', el).addEventListener('click', () => App.generateSamples());
    const da = App.$('#del-all', el);
    if (da)
      da.addEventListener('click', async () => {
        const first = await App.confirm({
          title: `Delete all ${fmt.int(allN)} trades?`,
          message: `Every trade in every account, sample and real${ctrades.length ? ', futures and crypto' : ''}. Your accounts, crypto cash-flow logs and settings stay. Export a backup first if you might need them.`,
          ok: 'Continue',
          danger: true,
        });
        if (!first) return;
        const sure = await App.confirm({ title: 'Really delete everything?', message: 'This can’t be undone.', ok: `Delete ${fmt.int(allN)} trades`, danger: true });
        if (!sure) return;
        App.state.trades = [];
        App.state.ctrades = [];
        App.saveTrades();
        App.saveCTrades();
        App.toast('All trades deleted');
        App.rerender();
      });
    App.$('#check-update', el).addEventListener('click', () => App.checkForUpdate());

    if (params.focus) {
      const target = App.$('#' + params.focus, el);
      if (target) setTimeout(() => target.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
    }
  }

  App.views.settings = { title: 'Settings', render };
})();
