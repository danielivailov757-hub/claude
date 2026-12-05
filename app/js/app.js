/* app.js — hash router, sample data, service worker + update prompt. Loaded last. */
(function () {
  'use strict';
  const App = window.App;
  const S = window.TradeStats;
  const A = window.TradeAccounts;
  const fmt = App.fmt;
  const viewEl = document.getElementById('view');
  const titleEl = document.getElementById('view-title');

  App.setTitle = function (t) {
    titleEl.textContent = t;
    document.title = t + ' · Trade Analytics';
  };

  function parseHash() {
    const h = location.hash.replace(/^#\/?/, '');
    const parts = h.split('?');
    const params = {};
    if (parts[1]) new URLSearchParams(parts[1]).forEach((v, k) => (params[k] = v));
    const name = App.views[parts[0]] ? parts[0] : 'dashboard';
    return { name, params };
  }

  let current = null;
  function route(keepScroll) {
    const { name, params } = parseHash();
    const view = App.views[name];
    if (current && current !== view && current.leave) current.leave();
    current = view;
    const y = window.scrollY;
    App.charts.destroyAll();
    const tab = view.tab || name;
    App.$$('.tab').forEach((a) => {
      const on = a.dataset.tab === tab;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    App.setTitle(view.title);
    // Dashboard, Trades and Prop Sim show the account switcher in the top bar.
    if (view.scoped) App.accountSwitcher();
    else document.getElementById('topbar-slot').innerHTML = '';
    viewEl.innerHTML = '';
    try {
      view.render(viewEl, params);
    } catch (e) {
      console.error(e);
      viewEl.innerHTML = `<section class="card empty"><h2>Something went wrong</h2><p>${App.esc(e.message)}</p></section>`;
    }
    window.scrollTo(0, keepScroll ? y : 0);
  }

  App.rerender = () => route(true);
  window.addEventListener('hashchange', () => route(false));

  /**
   * 1,000 sample trades, always into a sample-type account (created if missing),
   * never into a real one. Then shows that account.
   */
  App.generateSamples = async function () {
    const st = App.state.settings;
    const r = A.ensureSampleAccount(App.state.accounts, { uid: App.uid });
    const acc = r.account;
    if (acc.archived) acc.archived = false;
    const existing = App.state.trades.filter((t) => t.accountId === acc.id).length;
    if (
      existing &&
      !(await App.confirm({
        title: `Replace the sample data?`,
        message: `“${acc.name}” already has ${fmt.int(existing)} trades. They will be replaced with 1,000 new sample trades. Your other accounts are not touched.`,
        ok: 'Replace sample trades',
      }))
    )
      return;
    if (r.created) App.state.accounts = r.accounts;
    const instrument = st.instruments.MNQ ? 'MNQ' : st.defaultInstrument;
    const trades = S.generateSampleTrades(1000, { instrument, contracts: 5, setups: st.setups.slice(0, 5) }).map((t) => Object.assign(t, { accountId: acc.id }));
    App.state.trades = App.state.trades.filter((t) => t.accountId !== acc.id).concat(trades);
    App.saveAccounts();
    if (!App.saveTrades()) return;
    App.setAccount(acc.id);
    for (const k of Object.keys(App.propResults || {})) delete App.propResults[k];
    App.toast(`Added 1,000 sample trades to ${acc.name}`);
    if (location.hash === '#/dashboard') App.rerender();
    else location.hash = '#/dashboard';
  };

  /** Delete every trade in sample-type accounts, after asking. Resolves true if deleted. */
  App.clearSampleData = async function () {
    const st = App.state;
    const totals = App.totals();
    const accs = st.accounts.filter((a) => A.isSampleAccount(a) && totals[a.id] && totals[a.id].n);
    const n = accs.reduce((s, a) => s + totals[a.id].n, 0);
    if (!n) {
      App.toast('No sample trades to clear');
      return false;
    }
    const ok = await App.confirm({
      title: `Clear ${fmt.int(n)} sample trades?`,
      message: `Deletes every trade in ${accs.map((a) => '“' + a.name + '”').join(', ')} (sample account${accs.length > 1 ? 's' : ''}). Trades in your other accounts stay. This can’t be undone.`,
      ok: 'Clear sample data',
      danger: true,
    });
    if (!ok) return false;
    st.trades = A.clearSample(st.trades, st.accounts).trades;
    if (!App.saveTrades()) return false;
    App.toast(`Cleared ${fmt.int(n)} sample trades`);
    App.rerender();
    return true;
  };

  /* ---------------- Service worker & updates ---------------- */

  function showUpdate(worker) {
    const banner = document.getElementById('update-banner');
    banner.hidden = false;
    const btn = banner.querySelector('button');
    btn.onclick = () => {
      App.updating = true;
      btn.disabled = true;
      worker.postMessage({ type: 'SKIP_WAITING' });
    };
  }

  App.checkForUpdate = async function () {
    const reg = App.swReg;
    if (!reg) return App.toast('Updates are available once the app is served online');
    try {
      await reg.update();
    } catch (e) {
      return App.toast('Offline — try again later');
    }
    if (reg.waiting) showUpdate(reg.waiting);
    else if (reg.installing) App.toast('Downloading update…');
    else App.toast('You have the latest version');
  };

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('sw.js')
        .then((reg) => {
          App.swReg = reg;
          if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
          reg.addEventListener('updatefound', () => {
            const w = reg.installing;
            if (!w) return;
            w.addEventListener('statechange', () => {
              if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdate(w);
            });
          });
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') reg.update().catch(() => {});
          });
        })
        .catch((err) => console.warn('Service worker registration failed', err));

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (App.updating) location.reload();
      });
      if (navigator.serviceWorker.controller) {
        const ch = new MessageChannel();
        ch.port1.onmessage = (e) => {
          App.buildId = e.data;
          const b = document.getElementById('build');
          if (b) b.textContent = 'Version: ' + e.data;
        };
        navigator.serviceWorker.controller.postMessage({ type: 'VERSION' }, [ch.port2]);
      }
    });
  }

  route(false);
  App.showMigrationNote();
})();
