/* ui.js — in-app dialogs (confirm, pick, form) and the account switcher. Replaces alert/confirm/prompt. */
(function () {
  'use strict';
  const App = window.App;
  const A = window.TradeAccounts;
  const fmt = App.fmt;
  const esc = App.esc;

  let seq = 0;
  const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  /**
   * Modal dialog in the black theme: a bottom sheet on phones, centred on wide screens.
   * opts: {
   *   title, message (plain text), html (extra body HTML),
   *   actions: [{ label, value, kind: 'primary' | 'danger' | 'ghost' | '' }],
   *   cancelValue (returned on backdrop tap / Escape; default null),
   *   onMount(api), onAction(value, api) → false keeps it open, anything else but undefined replaces the result
   * }
   * Resolves with the chosen action's value. api: { root, close(value) }.
   */
  App.dialog = function (opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const id = 'mdl-' + ++seq;
      const prev = document.activeElement;
      const root = document.createElement('div');
      root.className = 'modal-root';
      const actions = opts.actions || [];
      root.innerHTML = `
        <div class="modal-backdrop"></div>
        <div class="modal" role="dialog" aria-modal="true" ${opts.title ? `aria-labelledby="${id}-t"` : 'aria-label="Dialog"'} ${opts.message ? `aria-describedby="${id}-m"` : ''} tabindex="-1">
          <div class="modal-grip" aria-hidden="true"></div>
          ${opts.title ? `<h2 class="modal-title" id="${id}-t">${esc(opts.title)}</h2>` : ''}
          ${opts.message ? `<p class="modal-msg" id="${id}-m">${esc(opts.message)}</p>` : ''}
          ${opts.html || ''}
          ${
            actions.length
              ? `<div class="modal-actions">${actions
                  .map((a, i) => `<button type="button" class="btn btn-block${a.kind ? ' btn-' + a.kind : ''}" data-act="${i}">${esc(a.label)}</button>`)
                  .join('')}</div>`
              : ''
          }
        </div>`;
      document.body.appendChild(root);
      document.body.classList.add('modal-open');
      const box = root.querySelector('.modal');
      let done = false;

      const close = (value) => {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        root.classList.remove('open');
        root.classList.add('closing');
        setTimeout(() => {
          root.remove();
          if (!document.querySelector('.modal-root')) document.body.classList.remove('modal-open');
        }, 160);
        if (prev && prev.focus && document.contains(prev)) prev.focus({ preventScroll: true });
        resolve(value);
      };
      const api = { root, box, close };
      const cancel = () => close(opts.cancelValue === undefined ? null : opts.cancelValue);

      function onKey(e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          cancel();
        } else if (e.key === 'Tab') {
          const els = Array.from(box.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null);
          if (!els.length) return;
          const first = els[0];
          const last = els[els.length - 1];
          if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
      document.addEventListener('keydown', onKey, true);
      root.querySelector('.modal-backdrop').addEventListener('click', cancel);
      root.querySelectorAll('[data-act]').forEach((b) =>
        b.addEventListener('click', () => {
          const value = actions[+b.dataset.act].value;
          if (opts.onAction) {
            const r = opts.onAction(value, api);
            if (r === false) return;
            if (r !== undefined) return close(r);
          }
          close(value);
        })
      );
      if (opts.onMount) opts.onMount(api);
      requestAnimationFrame(() => root.classList.add('open'));
      const auto = box.querySelector('[autofocus]');
      (auto || box).focus({ preventScroll: true });
    });
  };

  /** Yes/no question. Resolves true or false. */
  App.confirm = function (o) {
    return App.dialog({
      title: o.title,
      message: o.message,
      html: o.html,
      actions: [
        { label: o.ok || 'OK', value: true, kind: o.danger ? 'danger-solid' : 'primary' },
        { label: o.cancel || 'Cancel', value: false, kind: 'ghost' },
      ],
      cancelValue: false,
    }).then((v) => v === true);
  };

  /**
   * Choose one item from a list. items: [{ value, label, sub, dot (html), right (html), on }].
   * Resolves with the value, or null if cancelled.
   */
  App.pick = function (o) {
    const rows = o.items
      .map(
        (it, i) => `
      <button type="button" class="pick-row${it.on ? ' on' : ''}${it.archived ? ' dim' : ''}" data-i="${i}"${it.disabled ? ' disabled' : ''}>
        ${it.dot || ''}<span class="pr-main"><b>${esc(it.label)}</b>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>${it.right || ''}${it.on ? '<span class="pr-check" aria-label="selected">✓</span>' : ''}
      </button>`
      )
      .join('');
    return App.dialog({
      title: o.title,
      message: o.message,
      html: `<div class="pick-list">${rows}</div>${o.html || ''}`,
      actions: [{ label: o.cancel || 'Cancel', value: null, kind: 'ghost' }],
      onMount(api) {
        api.root.querySelectorAll('.pick-row').forEach((b) => b.addEventListener('click', () => api.close(o.items[+b.dataset.i].value)));
        if (o.onMount) o.onMount(api);
      },
    });
  };

  /**
   * Small form. fields: [{ key, label, value, type: 'text' | 'num' | 'select', options, placeholder, inputmode, required }]
   * validate(values) → error text or ''. Resolves with { key: value } or null.
   */
  App.form = function (o) {
    const input = (f, i) => {
      const common = `data-key="${esc(f.key)}" id="ff-${i}"${i === 0 ? ' autofocus' : ''}`;
      if (f.type === 'select') return `<select ${common}>${App.options(f.options || [], f.value)}</select>`;
      return `<input ${common} value="${esc(f.value == null ? '' : f.value)}"${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''} inputmode="${f.type === 'num' ? 'decimal' : f.inputmode || 'text'}" autocomplete="off" enterkeyhint="done"${f.caps ? ` autocapitalize="${f.caps}"` : ''}>`;
    };
    const html = `<form class="modal-form stack" novalidate>${o.fields
      .map((f, i) => `<label class="field" for="ff-${i}"><span>${esc(f.label)}</span>${input(f, i)}</label>`)
      .join('')}<p class="modal-err" role="alert" hidden></p><button type="submit" hidden></button></form>`;
    const collect = (root) => {
      const out = {};
      o.fields.forEach((f) => {
        const el = root.querySelector(`[data-key="${f.key}"]`);
        out[f.key] = f.type === 'num' ? App.parseNum(el.value) : el.value.trim();
      });
      return out;
    };
    return App.dialog({
      title: o.title,
      message: o.message,
      html,
      actions: [
        { label: o.ok || 'Save', value: 'ok', kind: 'primary' },
        { label: 'Cancel', value: null, kind: 'ghost' },
      ],
      onMount(api) {
        api.root.querySelector('form').addEventListener('submit', (e) => {
          e.preventDefault();
          api.root.querySelector('[data-act="0"]').click();
        });
      },
      onAction(v, api) {
        if (v !== 'ok') return null;
        const vals = collect(api.root);
        const missing = o.fields.find((f) => f.required && (vals[f.key] == null || vals[f.key] === ''));
        const err = missing ? `Enter ${missing.label.toLowerCase()}` : o.validate ? o.validate(vals) : '';
        if (err) {
          const p = api.root.querySelector('.modal-err');
          p.textContent = err;
          p.hidden = false;
          return false;
        }
        return vals;
      },
    });
  };

  /* ---------------- Accounts in dialogs ---------------- */

  const typeLine = (a) => A.TYPE_LABELS[a.type] + (a.firm ? ' · ' + a.firm : '') + (a.archived ? ' · archived' : '');
  App.accountTypeLine = typeLine;

  /** Row data for an account in a pick list (count + net on the right). */
  App.accountItem = function (a, on) {
    const t = App.totals()[a.id] || { n: 0, net: 0 };
    return {
      value: a.id,
      label: a.name,
      sub: typeLine(a) + ' · ' + fmt.int(t.n) + ' trade' + (t.n === 1 ? '' : 's'),
      dot: App.accountDot(a),
      right: t.n ? `<span class="pr-net ${App.cls(t.net)}">${fmt.usd(t.net, { sign: true, d: 0 })}</span>` : '',
      on,
    };
  };

  /** Ask for a new account's name and type; creates it. Resolves with the account or null. */
  App.newAccountDialog = async function (o) {
    o = o || {};
    const vals = await App.form({
      title: 'New account',
      ok: 'Create account',
      fields: [
        { key: 'name', label: 'Name', placeholder: 'e.g. Apex 50K #2', required: true, caps: 'words' },
        { key: 'type', label: 'Type', type: 'select', value: o.type || 'evaluation', options: A.TYPES.map((t) => [t, A.TYPE_LABELS[t]]) },
        { key: 'firm', label: 'Prop firm (optional)', placeholder: 'e.g. Apex, Topstep', caps: 'words' },
        { key: 'size', label: 'Account size $', type: 'num', value: App.state.settings.accountSize },
      ],
      validate: (v) =>
        App.state.accounts.some((a) => a.name.toLowerCase() === v.name.toLowerCase())
          ? 'You already have an account with that name'
          : !(v.size > 0)
            ? 'Enter the account size'
            : '',
    });
    if (!vals) return null;
    // A standard size (25K/50K/100K/150K) starts with that preset's prop-firm rules; edit them in Settings.
    const preset = Object.values(window.TradeStats.PROP_PRESETS).find((p) => p.startBalance === vals.size);
    if (preset) vals.rules = { maxDrawdown: preset.maxDrawdown, profitTarget: preset.profitTarget, dailyLossLimit: preset.dailyLossLimit, ddType: 'eod' };
    const acc = App.createAccount(vals);
    App.toast('Created ' + acc.name);
    return acc;
  };

  /* ---------------- Account switcher (top bar) ---------------- */

  App.accountSwitcher = function () {
    const slot = document.getElementById('topbar-slot');
    if (!slot) return;
    const cur = App.currentAccount();
    const name = App.scopeName();
    slot.innerHTML = `<button type="button" class="acct-pill" id="acct-pill" aria-haspopup="dialog" aria-label="Account: ${esc(name)}. Change account">${App.accountDot(cur)}<span class="acct-name">${esc(name)}</span>${App.icons.chevron}</button>`;
    slot.querySelector('#acct-pill').addEventListener('click', () => App.openAccountSheet());
  };

  App.openAccountSheet = function () {
    const st = App.state;
    const v = st.view;
    const totals = App.totals();
    const allLine = () => {
      const accs = A.scopeAccounts(st.accounts, { account: A.ALL, includeSample: v.includeSample });
      let n = 0;
      let net = 0;
      for (const a of accs) {
        const t = totals[a.id];
        if (t) {
          n += t.n;
          net += t.net;
        }
      }
      return { sub: `${accs.length} account${accs.length === 1 ? '' : 's'} · ${fmt.int(n)} trades${v.includeSample ? ' · incl. sample' : ' · sample excluded'}`, net, n };
    };
    const al = allLine();
    const active = st.accounts.filter((a) => !a.archived);
    const archived = st.accounts.filter((a) => a.archived);
    const items = [
      {
        value: A.ALL,
        label: 'All accounts (combined)',
        sub: al.sub,
        dot: App.accountDot(null),
        right: al.n ? `<span class="pr-net ${App.cls(al.net)}">${fmt.usd(al.net, { sign: true, d: 0 })}</span>` : '',
        on: v.account === A.ALL,
      },
    ]
      .concat(active.map((a) => App.accountItem(a, v.account === a.id)))
      .concat(archived.map((a) => Object.assign(App.accountItem(a, v.account === a.id), { archived: true })));

    const hasSample = st.accounts.some(A.isSampleAccount);
    App.pick({
      title: 'Show account',
      items,
      html: `
        ${hasSample ? `<label class="check switch-row"><input type="checkbox" id="inc-sample"${v.includeSample ? ' checked' : ''}> Include sample accounts in “All accounts”</label>` : ''}
        <button type="button" class="btn btn-block" id="manage-acc">Manage accounts</button>`,
      cancel: 'Close',
      onMount(api) {
        // Divider before the first single account and an "Archived" heading.
        const rows = api.root.querySelectorAll('.pick-row');
        if (rows[1]) rows[1].classList.add('sep');
        if (archived.length) rows[1 + active.length].insertAdjacentHTML('beforebegin', '<div class="pick-group">Archived</div>');
        const inc = api.root.querySelector('#inc-sample');
        if (inc)
          inc.addEventListener('change', () => {
            v.includeSample = inc.checked;
            App.saveView();
            const l = allLine();
            const row = rows[0];
            row.querySelector('small').textContent = l.sub;
            const net = row.querySelector('.pr-net');
            if (net) {
              net.textContent = fmt.usd(l.net, { sign: true, d: 0 });
              net.className = 'pr-net ' + App.cls(l.net);
            }
            row.querySelector('.acct-dot').outerHTML = App.accountDot(null);
            if (v.account === A.ALL) App.rerender();
          });
        api.root.querySelector('#manage-acc').addEventListener('click', () => {
          api.close(null);
          location.hash = '#/settings?focus=accounts';
        });
      },
    }).then((id) => {
      if (id == null) return;
      if (id !== v.account) {
        App.setAccount(id);
        // Simulator results belong to the trades they were run on.
        for (const k of Object.keys(App.propResults || {})) delete App.propResults[k];
        App.rerender();
      }
    });
  };

  /** One-time note after the upgrade to accounts. */
  App.showMigrationNote = function () {
    const m = App.migrated;
    if (!m) return;
    App.migrated = null;
    const parts = [];
    if (m.main) parts.push(`${fmt.int(m.main)} trade${m.main === 1 ? '' : 's'} → Main`);
    if (m.sample) parts.push(`${fmt.int(m.sample)} sample → Sample`);
    App.toast('Accounts added · ' + parts.join(' · '), 4500);
  };
})();
