/*
 * CSV import with a column-mapping screen. Mappings are remembered per format.
 * Into a crypto account: Bybit / Binance presets (round trips or fills paired into
 * round trips) and a generic mapper. Imports go into the selected account only.
 */
(function () {
  'use strict';
  const App = window.App;
  const S = window.TradeStats;
  const CSV = window.TradeCSV;
  const T = window.TradeCrypto;
  const fmt = App.fmt;
  const esc = App.esc;

  // Parsed file and target account survive re-renders while you tweak the mapping.
  let file = null; // { name, headers, records }
  let target = null; // account id to import into
  const NEW_ACCOUNT = '__new__';

  function render(el) {
    const st = App.state.settings;
    const format = CSV.FORMATS[st.csvFormat] ? st.csvFormat : 'tradovate';
    const F = CSV.FORMATS[format];
    App.setTitle('Import CSV');
    if (!target || !App.account(target) || App.account(target).archived) target = App.defaultAddAccount({ real: true });
    const accOptions = App.activeAccounts()
      .map((a) => [a.id, a.name + ' · ' + App.A.TYPE_LABELS[a.type]])
      .concat([[NEW_ACCOUNT, '+ New account…']]);
    if (App.isCrypto(target)) return renderCrypto(el, accOptions);

    el.innerHTML = `
      <section class="card stack">
        <h2>1 · Account</h2>
        <label class="field"><span>Import into <span id="imp-dot"></span></span><select id="imp-acc">${App.options(accOptions, target)}</select></label>
        <p class="section-note" style="margin:0" id="imp-acc-note"></p>
      </section>
      <section class="card stack">
        <h2>2 · Format</h2>
        <div class="seg small" id="seg-fmt"><button data-v="tradovate">Tradovate</button><button data-v="ninjatrader">NinjaTrader</button><button data-v="generic">Generic</button></div>
        ${file && T.detectCryptoFormat(file.headers) ? `<div class="callout warn">This looks like a ${esc(T.CRYPTO_FORMATS[T.detectCryptoFormat(file.headers)].label.split(' · ')[0])} export. Pick a crypto account above to import it as crypto trades.</div>` : ''}
        <p class="section-note" style="margin:0">${esc(F.hint)}</p>
        <label class="btn btn-primary btn-block" for="csv-file">${file ? 'Choose a different file' : 'Choose CSV file'}</label>
        <input type="file" id="csv-file" accept=".csv,.txt,text/csv,text/plain" hidden>
        ${file ? `<small>${esc(file.name)} · ${fmt.int(file.records.length)} rows · ${file.headers.length} columns</small>` : ''}
      </section>
      <div id="map-area">${
        file
          ? ''
          : `<section class="card empty">${App.emptyIcon('upload')}<h2>Choose a CSV to start</h2><p>Export closed trades from your broker. You'll check the column mapping and preview every trade before anything is saved.</p></section>`
      }</div>`;

    const accSel = App.$('#imp-acc', el);
    const paintAcc = () => {
      const a = App.account(target);
      App.$('#imp-dot', el).innerHTML = App.accountDot(a);
      const n = (App.totals()[a.id] || { n: 0 }).n;
      App.$('#imp-acc-note', el).textContent =
        `${a.name} has ${fmt.int(n)} trade${n === 1 ? '' : 's'}. Trades already in it are skipped as duplicates.` +
        (App.A.isSampleAccount(a) ? ' It is a sample account, so these trades stay out of “All accounts”.' : '');
    };
    accSel.addEventListener('change', async () => {
      if (accSel.value === NEW_ACCOUNT) {
        accSel.value = target;
        const acc = await App.newAccountDialog();
        if (!acc) return;
        target = acc.id;
      } else target = accSel.value;
      App.rerender();
    });
    paintAcc();

    App.seg(el, '#seg-fmt', format, (v) => {
      st.csvFormat = v;
      App.saveSettings();
      App.rerender();
    });
    App.$('#csv-file', el).addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      const text = await f.text();
      const parsed = CSV.toRecords(CSV.parseCSV(text));
      if (!parsed.headers.length || !parsed.records.length) return App.toast('No rows found in that file');
      file = { name: f.name, headers: parsed.headers, records: parsed.records };
      // Auto-pick the format whose required columns match best
      const score = (fmtKey) => {
        const m = CSV.guessMapping(fmtKey, parsed.headers, st.csvMappings[fmtKey]);
        return CSV.FORMATS[fmtKey].fields.filter((x) => x.required && m[x.key]).length / CSV.FORMATS[fmtKey].fields.filter((x) => x.required).length;
      };
      if (score(st.csvFormat) < 1) {
        const best = ['tradovate', 'ninjatrader', 'generic'].find((k) => score(k) === 1);
        if (best && best !== st.csvFormat) {
          st.csvFormat = best;
          App.saveSettings();
          App.toast('Looks like a ' + CSV.FORMATS[best].label.split(' (')[0] + ' file');
        }
      }
      App.rerender();
    });

    if (file) renderMapping(App.$('#map-area', el), format);
  }

  /* ---------------- Crypto ---------------- */

  function wireAccount(el) {
    const accSel = App.$('#imp-acc', el);
    const a = App.account(target);
    App.$('#imp-dot', el).innerHTML = App.accountDot(a);
    const n = App.tradesOf(a.id).length;
    App.$('#imp-acc-note', el).textContent = App.isCrypto(a)
      ? `${a.name}${a.exchange ? ' (' + a.exchange + ')' : ''} has ${fmt.int(n)} crypto trade${n === 1 ? '' : 's'}. Trades already in it are skipped as duplicates. Amounts are read as ${App.currency(a)}.`
      : `${a.name} has ${fmt.int(n)} trade${n === 1 ? '' : 's'}.`;
    accSel.addEventListener('change', async () => {
      if (accSel.value === NEW_ACCOUNT) {
        accSel.value = target;
        const acc = await App.newAccountDialog({ type: 'crypto' });
        if (!acc) return;
        target = acc.id;
      } else target = accSel.value;
      App.rerender();
    });
  }

  function readFile(el, onDone) {
    App.$('#csv-file', el).addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      const text = await f.text();
      const parsed = CSV.toRecords(CSV.parseCSV(text));
      if (!parsed.headers.length || !parsed.records.length) return App.toast('No rows found in that file');
      file = { name: f.name, headers: parsed.headers, records: parsed.records };
      onDone(parsed);
      App.rerender();
    });
  }

  function renderCrypto(el, accOptions) {
    const st = App.state.settings;
    const format = T.CRYPTO_FORMATS[st.cryptoCsvFormat] ? st.cryptoCsvFormat : 'bybitClosed';
    const F = T.CRYPTO_FORMATS[format];
    el.innerHTML = `
      <section class="card stack">
        <h2>1 · Account</h2>
        <label class="field"><span>Import into <span id="imp-dot"></span></span><select id="imp-acc">${App.options(accOptions, target)}</select></label>
        <p class="section-note" style="margin:0" id="imp-acc-note"></p>
      </section>
      <section class="card stack">
        <h2>2 · Format</h2>
        <label class="field"><span>Export from</span><select id="cfmt">${App.options(Object.keys(T.CRYPTO_FORMATS).map((k) => [k, T.CRYPTO_FORMATS[k].label]), format)}</select></label>
        <p class="section-note" style="margin:0">${esc(F.hint)}</p>
        <label class="btn btn-primary btn-block" for="csv-file">${file ? 'Choose a different file' : 'Choose CSV file'}</label>
        <input type="file" id="csv-file" accept=".csv,.txt,text/csv,text/plain" hidden>
        ${file ? `<small>${esc(file.name)} · ${fmt.int(file.records.length)} rows · ${file.headers.length} columns</small>` : ''}
        <p class="section-note" style="margin:0">Only export files. Never upload or paste API keys — this app doesn’t connect to your exchange account.</p>
      </section>
      <div id="map-area">${
        file
          ? ''
          : `<section class="card empty">${App.emptyIcon('upload')}<h2>Choose a CSV to start</h2><p>Export your trade history or closed P&amp;L from the exchange. You'll check the columns and preview every trade before anything is saved.</p></section>`
      }</div>`;
    wireAccount(el);
    App.$('#cfmt', el).addEventListener('change', (e) => {
      st.cryptoCsvFormat = e.target.value;
      App.saveSettings();
      App.rerender();
    });
    readFile(el, (parsed) => {
      const guess = T.detectCryptoFormat(parsed.headers);
      if (guess && guess !== st.cryptoCsvFormat) {
        st.cryptoCsvFormat = guess;
        App.saveSettings();
        App.toast('Looks like ' + T.CRYPTO_FORMATS[guess].label);
      }
    });
    if (file) renderCryptoMapping(App.$('#map-area', el), format);
  }

  function renderCryptoMapping(host, format) {
    const st = App.state.settings;
    const F = T.CRYPTO_FORMATS[format];
    const mapping = T.guessCryptoMapping(format, file.headers, st.cryptoCsvMappings[format]);
    const saved = (st.cryptoCsvDefaults || {})[format] || {};
    const opts = {
      pair: saved.pair || st.cryptoPair || 'BTCUSDT',
      market: F.market || saved.market || 'perp',
      leverage: saved.leverage || st.cryptoLeverage || 10,
      setup: saved.setup || '',
      utc: saved.utc != null ? saved.utc : !!F.utc,
    };
    const headerOpts = [['', '— not mapped —']].concat(file.headers);
    const sample = (h) => {
      const r = file.records.find((x) => x[h]);
      return r ? r[h] : '';
    };
    const acc = App.account(target);
    const cur = App.currency(acc);
    host.innerHTML = `
      <section class="card">
        <h2>3 · Map columns</h2>
        <div id="map-rows">
          ${F.fields
            .map(
              (f) => `
            <div class="map-row">
              <div class="ml">${esc(f.label)}${f.required ? ' <em>*</em>' : ''}<br><small class="ex" data-ex="${f.key}">${esc(mapping[f.key] ? sample(mapping[f.key]).slice(0, 28) : '')}</small></div>
              <select data-map="${f.key}">${App.options(headerOpts, mapping[f.key] || '')}</select>
            </div>`
            )
            .join('')}
        </div>
      </section>

      <section class="card stack">
        <h2>4 · Defaults</h2>
        <div class="grid2">
          ${format === 'generic' ? `<label class="field"><span>Pair if missing</span><input data-o="pair" value="${esc(opts.pair)}" autocapitalize="characters" spellcheck="false"></label>` : ''}
          ${F.market ? '' : `<label class="field"><span>Market</span><select data-o="market">${App.options([['perp', 'Perpetual'], ['spot', 'Spot']], opts.market)}</select></label>`}
          <label class="field"><span>Leverage (perps)</span><div class="input-suffix"><input data-o="leverage" inputmode="decimal" value="${esc(opts.leverage)}"><em>x</em></div></label>
          <label class="field"><span>Setup tag</span><select data-o="setup">${App.options([['', '— none —']].concat(App.allSetups()), opts.setup)}</select></label>
        </div>
        <label class="check"><input type="checkbox" data-o="utc"${opts.utc ? ' checked' : ''}> Times in the file are UTC (convert to my time)</label>
        <p class="section-note" style="margin:0">${F.kind === 'fills' ? 'Fills are paired into round trips per symbol: a position opens when it leaves flat and closes when it is flat again. Positions still open at the end of the file are imported as open positions.' : 'Exchange exports rarely include leverage or the stop, so leverage comes from here (used for margin, ROE and liquidation) and R needs a stop added later.'}</p>
      </section>

      <section class="card" id="preview"></section>
      <div class="savebar"><button class="btn btn-primary btn-block" id="do-import" disabled>Import</button></div>`;

    let rows = [];
    function preview() {
      const existing = new Set(App.state.ctrades.filter((t) => t.accountId === acc.id).map(T.cryptoTradeKey));
      const missing = F.fields.filter((f) => f.required && !mapping[f.key]).map((f) => f.label);
      let r = { trades: [], errors: [], unmatched: 0, feeUnconverted: 0, open: 0 };
      if (!missing.length) r = T.importRecords(format, file.records, mapping, opts);
      const seen = new Set();
      let dupes = 0;
      rows = r.trades.filter((t) => {
        const k = T.cryptoTradeKey(t);
        if (existing.has(k) || seen.has(k)) {
          dupes++;
          return false;
        }
        seen.add(k);
        return true;
      });
      const openN = rows.filter((t) => t.exit == null && t.pnl == null).length;
      const computed = T.computeCryptoTrades(rows.slice(0, 8), App.cryptoOpts());
      const notes = [];
      if (r.unmatched) notes.push(`${fmt.int(r.unmatched)} fill${r.unmatched === 1 ? '' : 's'} closed a position opened before the file starts — skipped`);
      if (r.feeUnconverted) notes.push(`${fmt.int(r.feeUnconverted)} fee${r.feeUnconverted === 1 ? '' : 's'} paid in another coin (e.g. BNB) not counted`);
      App.$('#preview', host).innerHTML = `
        <h2>5 · Preview</h2>
        ${missing.length ? `<div class="callout warn">Map the required columns: ${missing.map(esc).join(', ')}</div>` : ''}
        <p class="section-note"><b class="${rows.length ? 'pos' : ''}">${fmt.int(rows.length)} trades ready</b>${openN ? ` · ${fmt.int(openN)} open` : ''}${dupes ? ` · ${fmt.int(dupes)} duplicates skipped` : ''}${r.errors.length ? ` · ${fmt.int(r.errors.length)} rows skipped` : ''}</p>
        ${notes.map((n) => `<p class="section-note">${esc(n)}.</p>`).join('')}
        ${
          computed.length
            ? `<div class="preview-table"><table class="t"><thead><tr><th>Date</th><th>Pair</th><th>Side</th><th>Qty</th><th>Entry</th><th>Exit</th><th>Net</th></tr></thead><tbody>
          ${computed
            .map(
              (t) =>
                `<tr><td>${esc(t.datetime.replace('T', ' '))}</td><td>${esc(t.pair)}${t.market === 'perp' ? ' <small>' + fmt.num(t.leverage, 0) + 'x</small>' : ''}</td><td>${t.side === 'long' ? 'L' : 'S'}</td><td>${fmt.qty(t.qty)}</td><td>${fmt.price(t.entry)}</td><td>${t.exit != null ? fmt.price(t.exit) : t.open ? 'open' : '—'}</td><td class="${App.cls(t.netUsd)}">${t.netUsd != null ? fmt.money(t.netUsd, cur, { sign: true, unit: false }) : '—'}</td></tr>`
            )
            .join('')}</tbody></table></div>`
            : ''
        }
        ${r.errors.length ? `<ul class="err-list">${r.errors.slice(0, 5).map((e) => `<li>Row ${e.row + 1}: ${esc(e.error)}</li>`).join('')}${r.errors.length > 5 ? `<li>…and ${r.errors.length - 5} more</li>` : ''}</ul>` : ''}`;
      const btn = App.$('#do-import', host);
      btn.disabled = !rows.length;
      btn.textContent = rows.length ? `Import ${fmt.int(rows.length)} trades into ${acc.name}` : 'Nothing to import';
    }

    App.$$('[data-map]', host).forEach((sel) =>
      sel.addEventListener('change', () => {
        mapping[sel.dataset.map] = sel.value;
        if (!sel.value) delete mapping[sel.dataset.map];
        App.$(`[data-ex="${sel.dataset.map}"]`, host).textContent = sel.value ? sample(sel.value).slice(0, 28) : '';
        preview();
      })
    );
    App.$$('[data-o]', host).forEach((inp) =>
      inp.addEventListener(inp.tagName === 'SELECT' || inp.type === 'checkbox' ? 'change' : 'input', () => {
        const k = inp.dataset.o;
        opts[k] = inp.type === 'checkbox' ? inp.checked : k === 'leverage' ? App.parseNum(inp.value) : inp.value;
        preview();
      })
    );
    App.$('#do-import', host).addEventListener('click', () => {
      if (!rows.length) return;
      const imported = rows.map((t) => Object.assign({ id: App.uid() }, t, { accountId: acc.id }));
      App.state.ctrades = App.state.ctrades.concat(imported);
      for (const t of imported) if (t.setup && !st.setups.includes(t.setup)) st.setups.push(t.setup);
      st.cryptoCsvMappings[format] = Object.assign({}, mapping);
      st.cryptoCsvDefaults = Object.assign({}, st.cryptoCsvDefaults, { [format]: Object.assign({}, opts) });
      App.saveSettings();
      if (!App.saveCTrades()) return;
      file = null;
      App.state.view.lastAccount = acc.id;
      App.setAccount(acc.id);
      App.toast(`Imported ${fmt.int(imported.length)} trades into ${acc.name}`);
      location.hash = '#/trades';
    });
    preview();
  }

  function renderMapping(host, format) {
    const st = App.state.settings;
    const F = CSV.FORMATS[format];
    const mapping = CSV.guessMapping(format, file.headers, st.csvMappings[format]);
    const defaults = Object.assign(
      { instrument: st.defaultInstrument, contracts: st.defaultContracts, stopPts: null, setup: '' },
      st.csvDefaults[format] || {}
    );
    const headerOpts = [['', '— not mapped —']].concat(file.headers);
    const instruments = Object.keys(st.instruments);
    const sample = (h) => {
      const r = file.records.find((x) => x[h]);
      return r ? r[h] : '';
    };

    host.innerHTML = `
      <section class="card">
        <h2>3 · Map columns</h2>
        <div id="map-rows">
          ${F.fields
            .map(
              (f) => `
            <div class="map-row">
              <div class="ml">${esc(f.label)}${f.required ? ' <em>*</em>' : ''}<br><small class="ex" data-ex="${f.key}">${esc(mapping[f.key] ? sample(mapping[f.key]).slice(0, 28) : '')}</small></div>
              <select data-map="${f.key}">${App.options(headerOpts, mapping[f.key] || '')}</select>
            </div>`
            )
            .join('')}
        </div>
      </section>

      <section class="card stack">
        <h2>4 · Defaults for missing values</h2>
        <div class="grid2">
          <label class="field"><span>Instrument</span><select data-d="instrument">${App.options(instruments, defaults.instrument)}</select></label>
          <label class="field"><span>Contracts</span><input data-d="contracts" inputmode="numeric" value="${esc(defaults.contracts)}"></label>
          <label class="field"><span>Stop distance (pts)</span><input data-d="stopPts" inputmode="decimal" placeholder="none" value="${esc(defaults.stopPts == null ? '' : defaults.stopPts)}"></label>
          <label class="field"><span>Setup tag</span><select data-d="setup">${App.options([['', '— none —']].concat(App.allSetups()), defaults.setup)}</select></label>
        </div>
        <p class="section-note" style="margin:0">Broker exports have no stop price, so R can't be calculated. Set a stop distance to estimate it (e.g. 18 pts), or leave blank.</p>
      </section>

      <section class="card" id="preview"></section>
      <div class="savebar"><button class="btn btn-primary btn-block" id="do-import" disabled>Import</button></div>`;

    const acc = App.account(target);
    let rows = [];
    function preview() {
      // Duplicates are checked within the target account only: copy-traded accounts can hold identical fills.
      const existing = new Set(App.state.trades.filter((t) => t.accountId === acc.id).map(CSV.tradeKey));
      const seen = new Set();
      const ok = [];
      const errors = [];
      let dupes = 0;
      file.records.forEach((rec, i) => {
        const r = CSV.recordToTrade(format, rec, mapping, defaults, st.instruments);
        if (r.error) return errors.push(`Row ${i + 2}: ${r.error}`);
        // Never store something that looks like a seed phrase, private key or API secret.
        if (T.looksLikeSecret(r.trade.notes)) r.trade.notes = '';
        if (T.looksLikeSecret(r.trade.setup)) r.trade.setup = '';
        const key = CSV.tradeKey(r.trade);
        if (existing.has(key) || seen.has(key)) return dupes++;
        seen.add(key);
        ok.push(r.trade);
      });
      rows = ok;
      const missing = F.fields.filter((f) => f.required && !mapping[f.key]).map((f) => f.label);
      const computed = S.computeTrades(ok.slice(0, 8), st);
      const prev = App.$('#preview', host);
      prev.innerHTML = `
        <h2>5 · Preview</h2>
        ${missing.length ? `<div class="callout warn">Map the required columns: ${missing.map(esc).join(', ')}</div>` : ''}
        <p class="section-note"><b class="${ok.length ? 'pos' : ''}">${fmt.int(ok.length)} trades ready</b>${dupes ? ` · ${fmt.int(dupes)} duplicates skipped` : ''}${errors.length ? ` · ${fmt.int(errors.length)} rows skipped` : ''}</p>
        ${
          computed.length
            ? `<div class="preview-table"><table class="t"><thead><tr><th>Date</th><th>Inst</th><th>Side</th><th>Qty</th><th>Entry</th><th>Exit</th><th>Pts</th><th>Net</th></tr></thead><tbody>
          ${computed
            .map(
              (t) =>
                `<tr><td>${esc(t.datetime.replace('T', ' '))}</td><td>${esc(t.instrument)}</td><td>${t.side === 'long' ? 'L' : 'S'}</td><td>${t.contracts}</td><td>${fmt.num(t.entry, 2)}</td><td>${fmt.num(t.exit, 2)}</td><td class="${App.cls(t.resultPts)}">${fmt.pts(t.resultPts, 2)}</td><td class="${App.cls(t.netUsd)}">${fmt.usd(t.netUsd, { sign: true })}</td></tr>`
            )
            .join('')}</tbody></table></div>`
            : ''
        }
        ${errors.length ? `<ul class="err-list">${errors.slice(0, 5).map((e) => `<li>${esc(e)}</li>`).join('')}${errors.length > 5 ? `<li>…and ${errors.length - 5} more</li>` : ''}</ul>` : ''}`;
      const btn = App.$('#do-import', host);
      btn.disabled = !ok.length;
      btn.textContent = ok.length ? `Import ${fmt.int(ok.length)} trades into ${acc.name}` : 'Nothing to import';
    }

    App.$$('[data-map]', host).forEach((sel) =>
      sel.addEventListener('change', () => {
        mapping[sel.dataset.map] = sel.value;
        if (!sel.value) delete mapping[sel.dataset.map];
        const ex = App.$(`[data-ex="${sel.dataset.map}"]`, host);
        ex.textContent = sel.value ? sample(sel.value).slice(0, 28) : '';
        preview();
      })
    );
    App.$$('[data-d]', host).forEach((inp) =>
      inp.addEventListener(inp.tagName === 'SELECT' ? 'change' : 'input', () => {
        const k = inp.dataset.d;
        defaults[k] = k === 'contracts' || k === 'stopPts' ? App.parseNum(inp.value) : inp.value;
        preview();
      })
    );
    App.$('#do-import', host).addEventListener('click', () => {
      if (!rows.length) return;
      const imported = rows.map((t) => Object.assign({ id: App.uid() }, t, { accountId: acc.id }));
      App.state.trades = App.state.trades.concat(imported);
      for (const t of imported) if (t.setup && !st.setups.includes(t.setup)) st.setups.push(t.setup);
      st.csvMappings[format] = Object.assign({}, mapping);
      st.csvDefaults[format] = Object.assign({}, defaults);
      App.saveSettings();
      if (!App.saveTrades()) return;
      file = null;
      App.state.view.lastAccount = acc.id;
      App.setAccount(acc.id);
      App.toast(`Imported ${fmt.int(imported.length)} trades into ${acc.name}`);
      location.hash = '#/trades';
    });
    preview();
  }

  App.views.import = { title: 'Import CSV', tab: 'settings', render };
})();
