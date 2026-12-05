/* Account editor: name, type, prop firm, size, colour, prop-firm rules; archive, export, clear, delete. */
(function () {
  'use strict';
  const App = window.App;
  const A = window.TradeAccounts;
  const S = window.TradeStats;
  const fmt = App.fmt;
  const esc = App.esc;

  /** Unsaved edits survive re-renders of the same account. */
  let draft = null;
  let draftKey = null;

  const DD_LABELS = { eod: 'EOD trailing', intraday: 'Intraday', static: 'Static' };

  function freshDraft(acc) {
    if (acc) return JSON.parse(JSON.stringify(acc));
    const used = new Set(App.state.accounts.map((a) => a.color));
    const color = A.COLORS.find((c) => !used.has(c)) || A.COLORS[0];
    return A.makeAccount({ name: '', type: 'evaluation', size: 50000, color, rules: A.DEFAULT_RULES });
  }

  const numField = (label, k) =>
    `<label class="field"><span>${label}</span><input data-k="${k}" data-type="num" inputmode="decimal"></label>`;

  function render(el, params) {
    const isNew = !!params.new;
    const acc = isNew ? null : App.account(params.id);
    if (!isNew && !acc) {
      el.innerHTML = `<section class="card empty">${App.emptyIcon('list')}<h2>Account not found</h2><p>It may have been deleted.</p><a class="btn" href="#/settings?focus=accounts">Back to accounts</a></section>`;
      return;
    }
    const key = isNew ? '__new__' : acc.id;
    if (draftKey !== key) {
      draft = freshDraft(acc);
      draftKey = key;
    }
    const d = draft;
    App.setTitle(isNew ? 'New account' : 'Edit account');
    const t = (!isNew && App.totals()[acc.id]) || { n: 0, net: 0 };
    const presetOn = Object.keys(S.PROP_PRESETS).find((k) => {
      const p = S.PROP_PRESETS[k];
      return p.startBalance === d.size && p.maxDrawdown === d.rules.maxDrawdown && p.profitTarget === d.rules.profitTarget && p.dailyLossLimit === d.rules.dailyLossLimit;
    });

    el.innerHTML = `
      <form id="acc-form" autocomplete="off" novalidate>
        <section class="card stack">
          <div class="acct-head"><span id="head-dot"></span><span class="ah-name" id="head-name"></span></div>
          <label class="field"><span>Name</span><input data-k="name" placeholder="e.g. Apex 50K #1" autocapitalize="words" maxlength="40"></label>
          <div><span class="field-label">Type</span>
            <div class="seg small wrap4" id="seg-type">${A.TYPES.map((x) => `<button type="button" data-v="${x}">${A.TYPE_LABELS[x]}</button>`).join('')}</div>
            <p class="section-note" id="type-note" style="margin-bottom:0"></p>
          </div>
          <div class="grid2">
            <label class="field"><span>Prop firm (optional)</span><input data-k="firm" placeholder="e.g. Apex" autocapitalize="words" maxlength="40"></label>
            ${numField('Account size $', 'size')}
          </div>
          <div><span class="field-label">Colour tag</span>
            <div class="swatches" id="swatches" role="radiogroup" aria-label="Colour tag">${A.COLORS.map(
              (c, i) => `<button type="button" class="swatch" role="radio" data-c="${c}" style="background:${c}" aria-label="Colour ${i + 1}"></button>`
            ).join('')}</div>
          </div>
        </section>

        <section class="card stack">
          <h2>Prop-firm rules</h2>
          <div class="seg small" id="seg-preset">${Object.keys(S.PROP_PRESETS).map((k) => `<button type="button" data-v="${k}">${k}</button>`).join('')}</div>
          <div class="grid2">
            ${numField('Max drawdown $', 'rules.maxDrawdown')}
            ${numField('Profit target $', 'rules.profitTarget')}
            ${numField('Daily loss limit $', 'rules.dailyLossLimit')}
          </div>
          <div><span class="field-label">Drawdown type</span>
            <div class="seg small" id="seg-dd">${A.DD_TYPES.map((x) => `<button type="button" data-v="${x}">${DD_LABELS[x]}</button>`).join('')}</div>
          </div>
          <p class="section-note" style="margin:0">Prop Sim → <b>Load from an account</b> copies these rules and the account size in one tap. Set the daily loss limit to 0 if there is none.</p>
        </section>

        <div class="savebar"><button class="btn btn-primary btn-block" type="submit">${isNew ? 'Create account' : 'Save changes'}</button></div>
      </form>

      ${
        isNew
          ? ''
          : `
      <section class="card stack" id="acc-data">
        <h2>Trades in this account</h2>
        <div class="kv"><span>${fmt.int(t.n)} trade${t.n === 1 ? '' : 's'}</span><b class="${t.n ? App.cls(t.net) : ''}">${t.n ? fmt.usd(t.net, { sign: true }) : '—'} net</b></div>
        <button class="btn btn-block" id="view-acc" type="button">Show on Dashboard</button>
        <button class="btn btn-block" id="export-acc" type="button">Export this account (JSON)</button>
        <button class="btn btn-block" id="archive-acc" type="button">${acc.archived ? 'Unarchive account' : 'Archive account'}</button>
        <p class="section-note" style="margin:0">${acc.archived ? 'Archived: hidden when adding or importing trades.' : 'Archiving hides it when adding or importing trades. Its trades stay, and still count in “All accounts”.'}</p>
        ${t.n ? `<button class="btn btn-danger btn-block" id="clear-acc" type="button">Delete all ${fmt.int(t.n)} trades in this account</button>` : ''}
        <button class="btn btn-danger btn-block" id="delete-acc" type="button">Delete account</button>
      </section>`
      }`;

    const form = App.$('#acc-form', el);
    function paint() {
      App.$('#head-dot', form).innerHTML = App.accountDot(d);
      App.$('#head-name', form).textContent = d.name.trim() || (isNew ? 'New account' : acc.name);
      App.$$('#swatches .swatch', form).forEach((b) => {
        const on = b.dataset.c === d.color;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', String(on));
      });
      App.$('#type-note', form).textContent = {
        personal: 'Your own money. Counts in “All accounts”.',
        evaluation: 'A prop-firm evaluation. Counts in “All accounts”.',
        funded: 'A funded prop-firm account. Counts in “All accounts”.',
        sample: 'Practice / demo data: left out of “All accounts”, and Clear sample data deletes its trades.',
      }[d.type];
    }
    App.bind(form, d, (k) => {
      if (k === 'size' || k.indexOf('rules.') === 0) App.$$('#seg-preset button', form).forEach((b) => b.classList.remove('on'));
      paint();
    });
    App.seg(form, '#seg-type', d.type, (v) => {
      d.type = v;
      paint();
    });
    App.seg(form, '#seg-dd', d.rules.ddType, (v) => (d.rules.ddType = v));
    App.seg(form, '#seg-preset', presetOn || '', (v) => {
      const p = S.PROP_PRESETS[v];
      d.size = p.startBalance;
      Object.assign(d.rules, { maxDrawdown: p.maxDrawdown, profitTarget: p.profitTarget, dailyLossLimit: p.dailyLossLimit });
      ['size', 'rules.maxDrawdown', 'rules.profitTarget', 'rules.dailyLossLimit'].forEach((k) => {
        const inp = App.$(`[data-k="${k}"]`, form);
        inp.value = k === 'size' ? d.size : d.rules[k.slice(6)];
      });
    });
    App.$$('#swatches .swatch', form).forEach((b) =>
      b.addEventListener('click', () => {
        d.color = b.dataset.c;
        paint();
      })
    );
    paint();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = String(d.name || '').trim();
      const bad = [];
      if (!name) bad.push('name');
      if (!(d.size > 0)) bad.push('size');
      ['maxDrawdown', 'profitTarget', 'dailyLossLimit'].forEach((k) => {
        if (d.rules[k] == null || d.rules[k] < 0) bad.push('rules.' + k);
      });
      App.$$('[data-k]', form).forEach((i) => i.classList.toggle('invalid', bad.includes(i.dataset.k)));
      if (bad.length) return App.toast(bad.includes('name') ? 'Give the account a name' : 'Check the highlighted numbers');
      if (App.state.accounts.some((a) => a.id !== (acc && acc.id) && a.name.trim().toLowerCase() === name.toLowerCase())) {
        App.$('[data-k="name"]', form).classList.add('invalid');
        return App.toast('You already have an account with that name');
      }
      if (acc && t.n && d.type !== acc.type && (d.type === 'sample') !== (acc.type === 'sample')) {
        const toSample = d.type === 'sample';
        const ok = await App.confirm({
          title: toSample ? 'Make this a sample account?' : 'Make this a real account?',
          message: toSample
            ? `Its ${fmt.int(t.n)} trades will be treated as sample data: left out of “All accounts”, and Clear sample data will delete them.`
            : `Its ${fmt.int(t.n)} trades will count as real trades in “All accounts”.`,
          ok: toSample ? 'Make it sample' : 'Make it real',
          danger: toSample,
        });
        if (!ok) return;
      }
      d.name = name;
      if (isNew) {
        const created = App.createAccount(d);
        draftKey = null;
        App.toast('Created ' + created.name);
        location.hash = '#/settings?focus=accounts';
        return;
      }
      const i = App.state.accounts.findIndex((a) => a.id === acc.id);
      App.state.accounts[i] = A.makeAccount(Object.assign({}, d, { id: acc.id, name }), i);
      App.saveAccounts();
      draftKey = null;
      App.toast('Saved ' + name);
      location.hash = '#/settings?focus=accounts';
    });

    if (isNew) return;
    const st = App.state;

    App.$('#view-acc', el).addEventListener('click', () => {
      App.setAccount(acc.id);
      location.hash = '#/dashboard';
    });
    App.$('#export-acc', el).addEventListener('click', () => App.exportJSON(acc.id));
    App.$('#archive-acc', el).addEventListener('click', () => {
      acc.archived = !acc.archived;
      d.archived = acc.archived;
      App.saveAccounts();
      App.toast(acc.archived ? 'Archived ' + acc.name : 'Unarchived ' + acc.name);
      App.rerender();
    });
    const clear = App.$('#clear-acc', el);
    if (clear)
      clear.addEventListener('click', async () => {
        const ok = await App.confirm({
          title: `Delete all ${fmt.int(t.n)} trades in “${acc.name}”?`,
          message: 'The account itself stays. Trades in your other accounts are not touched. This can’t be undone.',
          ok: `Delete ${fmt.int(t.n)} trades`,
          danger: true,
        });
        if (!ok) return;
        st.trades = st.trades.filter((x) => x.accountId !== acc.id);
        if (!App.saveTrades()) return;
        App.toast(`Deleted ${fmt.int(t.n)} trades from ${acc.name}`);
        App.rerender();
      });

    App.$('#delete-acc', el).addEventListener('click', async () => {
      if (st.accounts.length <= 1) return App.toast('Keep at least one account');
      const others = st.accounts.filter((a) => a.id !== acc.id);
      let opts = {};
      if (!t.n) {
        const ok = await App.confirm({ title: `Delete “${acc.name}”?`, message: 'It has no trades.', ok: 'Delete account', danger: true });
        if (!ok) return;
      } else {
        const preferred = others.find((a) => !a.archived && A.isSampleAccount(a) === A.isSampleAccount(acc)) || others.find((a) => !a.archived) || others[0];
        const res = await App.dialog({
          title: `Delete “${acc.name}”?`,
          message: `It has ${fmt.int(t.n)} trade${t.n === 1 ? '' : 's'}. What should happen to them?`,
          html: `<div class="choice" role="radiogroup">
            <label class="choice-opt"><input type="radio" name="fate" value="move" checked><span style="flex:1;min-width:0"><b>Move trades to another account</b><small>Keeps every trade.</small>
              <select id="move-to" aria-label="Move trades to">${App.options(others.map((a) => [a.id, a.name + ' · ' + A.TYPE_LABELS[a.type]]), preferred.id)}</select></span></label>
            <label class="choice-opt"><input type="radio" name="fate" value="delete"><span><b>Delete its trades</b><small>Deletes ${fmt.int(t.n)} trade${t.n === 1 ? '' : 's'}. This can’t be undone.</small></span></label>
          </div>`,
          actions: [
            { label: 'Delete account', value: 'go', kind: 'danger-solid' },
            { label: 'Cancel', value: null, kind: 'ghost' },
          ],
          onMount(api) {
            const sel = api.root.querySelector('#move-to');
            sel.addEventListener('change', () => (api.root.querySelector('input[value="move"]').checked = true));
          },
          onAction(v, api) {
            if (v !== 'go') return null;
            return { fate: api.root.querySelector('input[name="fate"]:checked').value, to: api.root.querySelector('#move-to').value };
          },
        });
        if (!res) return;
        opts = res.fate === 'move' ? { trades: 'move', to: res.to } : { trades: 'delete' };
      }
      try {
        const r = A.removeAccount({ accounts: st.accounts, trades: st.trades }, acc.id, opts);
        st.accounts = r.accounts;
        st.trades = r.trades;
        App.saveAccounts();
        App.saveTrades();
        App.saveView();
        draftKey = null;
        const to = opts.to && App.account(opts.to);
        App.toast(`Deleted ${acc.name}` + (r.moved ? ` · ${fmt.int(r.moved)} trades moved to ${to.name}` : r.deleted ? ` and ${fmt.int(r.deleted)} trades` : ''));
        location.hash = '#/settings?focus=accounts';
      } catch (err) {
        App.toast(err.message);
      }
    });
  }

  function leave() {
    draftKey = null;
  }

  App.views.account = { title: 'Account', tab: 'settings', render, leave };
})();
