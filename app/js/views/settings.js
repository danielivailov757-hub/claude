/* Settings: instruments, defaults, setup tags, backup / restore, sample data. */
(function () {
  'use strict';
  const App = window.App;
  const fmt = App.fmt;
  const esc = App.esc;

  function render(el, params) {
    const st = App.state.settings;
    const trades = App.state.trades;
    const samples = trades.filter((t) => t.sample).length;
    const instruments = Object.keys(st.instruments);
    const used = (sym) => trades.filter((t) => t.instrument === sym).length;

    el.innerHTML = `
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
        <p class="section-note">A trade within ± the band is BREAKEVEN. The BE analysis checks which trades reached the target (via MFE) before being stopped at BE.</p>
      </section>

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
        <p class="section-note" style="margin:0">${fmt.int(trades.length)} trades${samples ? ` (${fmt.int(samples)} sample)` : ''} · ${fmt.num(App.storageBytes() / 1024, 0)} KB stored on this device only.</p>
        <button class="btn btn-primary btn-block" id="export">Export JSON backup</button>
        <label class="btn btn-block" for="import-json">Import JSON backup</label>
        <input type="file" id="import-json" accept=".json,application/json" hidden>
        <div id="import-choice" class="callout" hidden></div>
        <a class="btn btn-block" href="#/import">Import CSV from your broker</a>
        <button class="btn btn-block" id="gen">Generate 1,000 sample trades</button>
        ${samples ? `<button class="btn btn-block" id="del-samples">Delete ${fmt.int(samples)} sample trades</button>` : ''}
        ${trades.length ? '<button class="btn btn-danger btn-block" id="del-all">Delete all trades</button>' : ''}
      </section>

      <section class="card">
        <h2>Install on your phone</h2>
        <div class="kv"><span>iPhone (Safari)</span><b>Share → Add to Home Screen</b></div>
        <div class="kv"><span>Android (Chrome)</span><b>⋮ menu → Install app</b></div>
        <p class="section-note">Data lives in this browser's storage. Export a backup regularly — deleting the app or clearing site data erases it.</p>
        <div class="row"><small id="build">Version: ${esc(App.buildId || 'dev')}</small><span class="spacer"></span><button class="btn btn-sm" id="check-update">Check for update</button></div>
      </section>`;

    /* Instruments */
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
            if (n && !confirm(`Rename ${sym} to ${nsym} on ${n} trades too?`)) return (inp.value = sym);
            const next = {};
            for (const k of Object.keys(st.instruments)) next[k === sym ? nsym : k] = st.instruments[k];
            st.instruments = next;
            App.state.trades.forEach((t) => t.instrument === sym && (t.instrument = nsym));
            if (st.defaultInstrument === sym) st.defaultInstrument = nsym;
            App.saveTrades();
          } else {
            const v = App.parseNum(inp.value);
            if (v == null || v < 0) return (inp.value = st.instruments[sym][f]);
            st.instruments[sym][f] = v;
          }
          App.saveSettings();
          App.toast('Saved');
          if (f === 'sym') App.rerender();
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
    App.$('#add-inst', el).addEventListener('click', () => {
      const sym = (prompt('Symbol (e.g. M2K, RTY, MYM, YM, GC, MGC, CL)') || '').trim().toUpperCase();
      if (!sym) return;
      if (st.instruments[sym]) return App.toast(sym + ' already exists');
      const pv = App.parseNum(prompt('$ per point for ' + sym, '5'));
      if (pv == null) return;
      const comm = App.parseNum(prompt('Commission per contract per side ($)', '0.62'));
      st.instruments[sym] = { pointValue: pv, commission: comm == null ? 0 : comm };
      App.saveSettings();
      App.rerender();
    });

    /* Defaults */
    App.bind(el, st, (k, v) => {
      if (k === 'beThreshold' && (v == null || v < 0)) st.beThreshold = 0;
      App.saveSettings();
    });

    /* Setups */
    App.$$('#setup-rows .li', el).forEach((row) => {
      const i = +row.dataset.i;
      const inp = App.$('input', row);
      inp.addEventListener('change', () => {
        const old = st.setups[i];
        const nv = inp.value.trim();
        if (!nv) return (inp.value = old);
        if (st.setups.includes(nv)) {
          App.toast('That tag already exists');
          return (inp.value = old);
        }
        st.setups[i] = nv;
        App.state.trades.forEach((t) => t.setup === old && (t.setup = nv));
        if (st.lastSetup === old) st.lastSetup = nv;
        App.saveSettings();
        App.saveTrades();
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
    App.$('#import-json', el).addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
        if (!Array.isArray(data.trades)) throw new Error('no trades list');
      } catch (err) {
        return App.toast('That file is not a valid backup');
      }
      const box = App.$('#import-choice', el);
      box.hidden = false;
      box.innerHTML = `<b>${esc(file.name)}</b> has ${fmt.int(data.trades.length)} trades.
        <div class="btn-row mt"><button class="btn btn-sm" data-m="merge">Merge</button><button class="btn btn-sm btn-danger" data-m="replace">Replace all</button></div>
        <button class="btn btn-sm btn-ghost btn-block mt" data-m="cancel">Cancel</button>`;
      App.$$('[data-m]', box).forEach((b) =>
        b.addEventListener('click', () => {
          const m = b.dataset.m;
          if (m === 'cancel') return (box.hidden = true);
          if (m === 'replace' && !confirm('Replace ALL current trades and settings with this backup?')) return;
          try {
            const n = App.importJSON(data, m);
            App.toast(`Done · ${fmt.int(n)} trades`);
            App.rerender();
          } catch (err) {
            App.toast(err.message);
          }
        })
      );
    });
    App.$('#gen', el).addEventListener('click', () => App.generateSamples());
    const ds = App.$('#del-samples', el);
    if (ds)
      ds.addEventListener('click', () => {
        if (!confirm(`Delete ${samples} sample trades? Your own trades stay.`)) return;
        App.state.trades = App.state.trades.filter((t) => !t.sample);
        App.saveTrades();
        App.toast('Sample trades deleted');
        App.rerender();
      });
    const da = App.$('#del-all', el);
    if (da)
      da.addEventListener('click', () => {
        if (!confirm(`Delete ALL ${trades.length} trades? Export a backup first if you might need them.`)) return;
        if (!confirm('Really delete everything? This cannot be undone.')) return;
        App.state.trades = [];
        App.saveTrades();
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
