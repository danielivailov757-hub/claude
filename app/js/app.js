/* app.js — hash router, sample data, service worker + update prompt. Loaded last. */
(function () {
  'use strict';
  const App = window.App;
  const S = window.TradeStats;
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

  function route(keepScroll) {
    const { name, params } = parseHash();
    const view = App.views[name];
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

  App.generateSamples = function () {
    const st = App.state.settings;
    const existing = App.state.trades.filter((t) => t.sample).length;
    if (existing && !confirm(`Replace the ${existing} existing sample trades with 1,000 new ones?`)) return;
    const instrument = st.instruments.MNQ ? 'MNQ' : st.defaultInstrument;
    const trades = S.generateSampleTrades(1000, { instrument, contracts: 5, setups: st.setups.slice(0, 5) });
    App.state.trades = App.state.trades.filter((t) => !t.sample).concat(trades);
    if (!App.saveTrades()) return;
    App.toast('Added 1,000 sample trades');
    if (location.hash === '#/dashboard') App.rerender();
    else location.hash = '#/dashboard';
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
})();
