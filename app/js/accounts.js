/*
 * accounts.js — trading accounts ("portfolios") and the storage schema, as pure functions.
 *
 * Every trade carries an accountId. Accounts have a type (personal, evaluation,
 * funded, sample or crypto), an optional prop firm, a size, a colour tag and their own
 * prop-firm rules. "All accounts" leaves out sample-type accounts unless asked.
 *
 * Crypto accounts also have an exchange/wallet name, a base currency (USDT, USD or USDC),
 * a starting balance and date, and a cash-flow log. Their trades are kept in a separate
 * list ("ctrades"), so futures trades and crypto trades never mix in one account.
 * No account field ever holds a seed phrase, private key or API secret.
 *
 * Browser: window.TradeAccounts. Node: module.exports (tested in tests/accounts.test.js).
 * Nothing in here touches the DOM or localStorage, and no function mutates its input.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TradeAccounts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** Layout of accounts + futures trades (and of backup files). migrate() knows the steps. */
  const SCHEMA_VERSION = 2;
  /**
   * Layout of everything in storage. 3 = schema 2 + crypto trades in their own list.
   * The step 2 -> 3 only adds things: accounts and futures trades are left exactly as they were.
   */
  const STORAGE_SCHEMA = 3;

  const ALL = 'all';
  const MAIN_ID = 'acc-main';
  const SAMPLE_ID = 'acc-sample';
  const TYPES = ['personal', 'evaluation', 'funded', 'sample', 'crypto'];
  const TYPE_LABELS = { personal: 'Personal', evaluation: 'Evaluation', funded: 'Funded', sample: 'Sample', crypto: 'Crypto' };
  const CURRENCIES = ['USDT', 'USD', 'USDC'];
  const FLOW_TYPES = ['deposit', 'withdrawal', 'transfer', 'adjustment'];
  const DD_TYPES = ['eod', 'intraday', 'static'];
  /** Colour tags. Green and red are left out on purpose: they mean win and loss everywhere else. */
  const COLORS = ['#3B82F6', '#8B5CF6', '#06B6D4', '#F59E0B', '#EC4899', '#F97316', '#FFFFFF', '#A3A3A3'];
  const SAMPLE_COLOR = '#A3A3A3';
  const DEFAULT_SIZE = 50000;
  const DEFAULT_RULES = { maxDrawdown: 2000, ddType: 'eod', profitTarget: 3000, dailyLossLimit: 1000 };

  /** Ids the sample generator has always used: 's-<run tag>-<n>'. */
  const SAMPLE_ID_RE = /^s-[0-9a-z]+-\d+$/;
  const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function defaultUid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function num(v, fallback) {
    if (v === null || v === undefined || v === '') return fallback;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  }

  /* ------------------------------------------------------------------ */
  /* Accounts                                                            */
  /* ------------------------------------------------------------------ */

  /** Cash-flow entries of a crypto account: valid type, signed amount (+ in, − out), an id. */
  function normalizeFlows(list) {
    return (Array.isArray(list) ? list : [])
      .filter((f) => f && typeof f === 'object')
      .map((f, i) => {
        const type = FLOW_TYPES.includes(f.type) ? f.type : 'deposit';
        let amount = Number(f.amount);
        if (!Number.isFinite(amount)) amount = 0;
        if (type === 'deposit') amount = Math.abs(amount);
        if (type === 'withdrawal') amount = -Math.abs(amount);
        return Object.assign({}, f, {
          id: String(f.id || 'f' + i + '-' + String(f.datetime || '').replace(/\D/g, '')),
          type,
          amount,
          datetime: String(f.datetime || ''),
          note: String(f.note == null ? '' : f.note),
        });
      });
  }

  /** A complete account object from partial fields. Unknown extra fields are kept. */
  function makeAccount(fields, index) {
    const a = fields || {};
    const i = index || 0;
    const type = TYPES.includes(a.type) ? a.type : 'personal';
    const r = a.rules || {};
    const crypto =
      type === 'crypto'
        ? {
            exchange: String(a.exchange == null ? '' : a.exchange).trim(),
            currency: CURRENCIES.includes(a.currency) ? a.currency : 'USDT',
            startBalance: num(a.startBalance, 0),
            startDate: DATE_RE.test(a.startDate || '') ? a.startDate : '',
            cashflow: normalizeFlows(a.cashflow),
          }
        : null;
    return Object.assign({}, a, crypto, {
      id: String(a.id || ''),
      name: String(a.name == null ? '' : a.name).trim() || (type === 'sample' ? 'Sample' : 'Account ' + (i + 1)),
      type,
      firm: String(a.firm == null ? '' : a.firm).trim(),
      size: num(a.size, DEFAULT_SIZE) || DEFAULT_SIZE,
      color: COLOR_RE.test(a.color || '') ? a.color : type === 'sample' ? SAMPLE_COLOR : COLORS[i % COLORS.length],
      rules: {
        maxDrawdown: num(r.maxDrawdown, DEFAULT_RULES.maxDrawdown),
        ddType: DD_TYPES.includes(r.ddType) ? r.ddType : DEFAULT_RULES.ddType,
        profitTarget: num(r.profitTarget, DEFAULT_RULES.profitTarget),
        dailyLossLimit: num(r.dailyLossLimit, DEFAULT_RULES.dailyLossLimit),
      },
      archived: !!a.archived,
    });
  }

  /** The two accounts every new install starts with. */
  function defaultAccounts(opts) {
    const size = num(opts && opts.size, DEFAULT_SIZE) || DEFAULT_SIZE;
    return [
      makeAccount({ id: MAIN_ID, name: 'Main', type: 'personal', size, color: COLORS[0] }),
      makeAccount({ id: SAMPLE_ID, name: 'Sample', type: 'sample', size: DEFAULT_SIZE, color: SAMPLE_COLOR }),
    ];
  }

  /** Clean a stored account list: valid fields, unique non-empty ids. Never returns an empty list. */
  function normalizeAccounts(list, opts) {
    const uid = (opts && opts.uid) || defaultUid;
    const seen = new Set();
    const out = [];
    (Array.isArray(list) ? list : []).forEach((a) => {
      if (!a || typeof a !== 'object') return;
      let id = String(a.id || '');
      if (!id || seen.has(id)) id = 'acc-' + uid();
      seen.add(id);
      out.push(makeAccount(Object.assign({}, a, { id }), out.length));
    });
    return out.length ? out : defaultAccounts(opts);
  }

  const isSampleAccount = (a) => !!a && a.type === 'sample';
  const isCryptoAccount = (a) => !!a && a.type === 'crypto';
  /** Futures accounts and crypto accounts keep different trades: moves stay in one family. */
  const sameFamily = (a, b) => !!a && !!b && isCryptoAccount(a) === isCryptoAccount(b);

  /** A trade made by the sample generator: the `sample` flag, or its id pattern (kept even after an edit). */
  function isSampleTrade(t) {
    return !!t && (t.sample === true || SAMPLE_ID_RE.test(String(t.id || '')));
  }

  function freeId(accounts, base, uid) {
    if (!accounts.some((a) => a.id === base)) return base;
    return 'acc-' + (uid || defaultUid)();
  }

  /** "Sample", or "Sample 2", "Sample 3"… if the name is taken (case-insensitive). */
  function uniqueName(accounts, base, exceptId) {
    const taken = new Set(accounts.filter((a) => a.id !== exceptId).map((a) => a.name.trim().toLowerCase()));
    if (!taken.has(base.trim().toLowerCase())) return base;
    for (let n = 2; ; n++) if (!taken.has((base + ' ' + n).toLowerCase())) return base + ' ' + n;
  }

  /** Find the account sample trades go into, creating "Sample" if there is none. */
  function ensureSampleAccount(accounts, opts) {
    const found = accounts.find((a) => isSampleAccount(a) && !a.archived) || accounts.find(isSampleAccount);
    if (found) return { accounts, account: found, created: false };
    const account = makeAccount({
      id: freeId(accounts, SAMPLE_ID, opts && opts.uid),
      name: uniqueName(accounts, 'Sample'),
      type: 'sample',
      color: SAMPLE_COLOR,
    });
    return { accounts: accounts.concat(account), account, created: true };
  }

  /** Prop Sim parameters taken from an account. */
  function propRules(account) {
    const a = makeAccount(account);
    return {
      startBalance: a.size,
      maxDrawdown: a.rules.maxDrawdown,
      ddType: a.rules.ddType,
      profitTarget: a.rules.profitTarget,
      dailyLossLimit: a.rules.dailyLossLimit,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Migration                                                           */
  /* ------------------------------------------------------------------ */

  /**
   * Upgrade stored data to SCHEMA_VERSION. Pure: returns new objects, never mutates the input.
   *
   * data: { schemaVersion?, trades, accounts?, settings? }
   *   v1 (no accounts): creates "Main" (personal) and "Sample" (sample). Trades made by the
   *   sample generator go into Sample, every other trade goes into Main.
   *   v2: keeps every trade's accountId; a trade whose account is missing is re-homed the same way.
   * Returns { schemaVersion, accounts, trades, report: { from, to, main, sample, kept } }.
   */
  function migrate(data, opts) {
    data = data || {};
    const settings = data.settings || {};
    const uid = (opts && opts.uid) || defaultUid;
    const hasAccounts = Array.isArray(data.accounts) && data.accounts.length > 0;
    const from = Number(data.schemaVersion) || (hasAccounts ? 2 : 1);
    let accounts = hasAccounts ? normalizeAccounts(data.accounts, { uid }) : defaultAccounts({ size: settings.accountSize });
    const known = new Set(accounts.map((a) => a.id));
    const report = { from, to: SCHEMA_VERSION, main: 0, sample: 0, kept: 0 };

    let mainId = null;
    let sampleId = null;
    const home = (sample) => {
      if (sample) {
        if (!sampleId) {
          const r = ensureSampleAccount(accounts, { uid });
          accounts = r.accounts;
          sampleId = r.account.id;
        }
        return sampleId;
      }
      if (!mainId) {
        const real = accounts.filter((a) => !isSampleAccount(a));
        const m = real.find((a) => a.id === MAIN_ID) || real.find((a) => !a.archived) || real[0];
        if (m) mainId = m.id;
        else {
          const acc = makeAccount({ id: freeId(accounts, MAIN_ID, uid), name: uniqueName(accounts, 'Main'), type: 'personal', size: settings.accountSize, color: COLORS[0] });
          accounts = accounts.concat(acc);
          mainId = acc.id;
        }
      }
      return mainId;
    };

    const trades = (Array.isArray(data.trades) ? data.trades : [])
      .filter((t) => t && typeof t === 'object')
      .map((t) => {
        if (t.accountId && known.has(t.accountId)) {
          report.kept++;
          return t;
        }
        const sample = isSampleTrade(t);
        if (sample) report.sample++;
        else report.main++;
        return Object.assign({}, t, { accountId: home(sample) });
      });
    return { schemaVersion: SCHEMA_VERSION, accounts, trades, report };
  }

  /** Crypto trades that can be read: objects with a date and an entry price. Missing ids are filled in. */
  function cleanCryptoTrades(list, uid) {
    return (Array.isArray(list) ? list : [])
      .filter((t) => t && typeof t === 'object' && t.datetime && t.entry != null && t.entry !== '')
      .map((t) => (t.id ? t : Object.assign({ id: uid() }, t)));
  }

  /**
   * Upgrade everything in storage to STORAGE_SCHEMA. Pure: never mutates the input.
   * data: { schema, accounts, trades, ctrades, settings }
   *   1 -> 2: accounts are created (see migrate()).
   *   2 -> 3: crypto trades get their own list. Nothing else changes: the accounts and
   *           futures trades come back exactly as they went in.
   *   3:      a crypto trade whose account is gone moves to a crypto account
   *           (one named "Crypto" is created if there is none), so nothing is lost.
   * Returns { schema, accounts, trades, ctrades, report: { from, to, main, sample, kept, crypto, rehomed } }.
   */
  function migrateStorage(data, opts) {
    data = data || {};
    const uid = (opts && opts.uid) || defaultUid;
    const from = Number(data.schema) || 0;
    const m = migrate({ schemaVersion: from >= 2 ? 2 : from || undefined, accounts: data.accounts, trades: data.trades, settings: data.settings }, { uid });
    let accounts = m.accounts;
    const report = Object.assign({}, m.report, { from: from || m.report.from, to: STORAGE_SCHEMA, crypto: 0, rehomed: 0 });
    const cryptoIds = new Set(accounts.filter(isCryptoAccount).map((a) => a.id));
    let homeId = null;
    const ctrades = cleanCryptoTrades(data.ctrades, uid).map((t) => {
      report.crypto++;
      if (cryptoIds.has(t.accountId)) return t;
      if (!homeId) {
        const found = accounts.find((a) => isCryptoAccount(a) && !a.archived) || accounts.find(isCryptoAccount);
        if (found) homeId = found.id;
        else {
          const acc = makeAccount({ id: freeId(accounts, 'acc-crypto', uid), name: uniqueName(accounts, 'Crypto'), type: 'crypto' }, accounts.length);
          accounts = accounts.concat(acc);
          homeId = acc.id;
        }
      }
      report.rehomed++;
      return Object.assign({}, t, { accountId: homeId });
    });
    return { schema: STORAGE_SCHEMA, accounts, trades: m.trades, ctrades, report };
  }

  /* ------------------------------------------------------------------ */
  /* Selection, totals and bulk operations                               */
  /* ------------------------------------------------------------------ */

  /**
   * Trades visible for a selection. view: { account: 'all' | accountId, includeSample }.
   * "All" leaves out sample-type accounts unless includeSample is true.
   * An unknown account id falls back to "All".
   */
  function scopeTrades(trades, accounts, view) {
    view = view || {};
    const sel = view.account;
    if (sel && sel !== ALL && accounts.some((a) => a.id === sel)) return trades.filter((t) => t.accountId === sel);
    if (view.includeSample) return trades;
    const sample = new Set(accounts.filter(isSampleAccount).map((a) => a.id));
    return sample.size ? trades.filter((t) => !sample.has(t.accountId)) : trades;
  }

  /** The accounts behind a selection (for labels and the account size). */
  function scopeAccounts(accounts, view) {
    view = view || {};
    const one = view.account && view.account !== ALL && accounts.find((a) => a.id === view.account);
    if (one) return [one];
    return view.includeSample ? accounts.slice() : accounts.filter((a) => !isSampleAccount(a));
  }

  /** Trade count per account id. */
  function countByAccount(trades) {
    const out = {};
    for (const t of trades) out[t.accountId] = (out[t.accountId] || 0) + 1;
    return out;
  }

  /** { [accountId]: { n, net } } from computed trades (which carry netUsd). */
  function accountTotals(computed) {
    const out = {};
    for (const t of computed) {
      const o = out[t.accountId] || (out[t.accountId] = { n: 0, net: 0 });
      o.n++;
      o.net += Number(t.netUsd) || 0;
    }
    return out;
  }

  /**
   * Move the trades with these ids to another account. Trades moved into a non-sample
   * account lose the old `sample` flag, so they count as real from then on.
   */
  function moveTrades(trades, ids, toId, accounts) {
    const set = ids instanceof Set ? ids : new Set(ids);
    const target = accounts ? accounts.find((a) => a.id === toId) : null;
    if (accounts && !target) throw new Error('That account does not exist');
    let moved = 0;
    const out = trades.map((t) => {
      if (!set.has(t.id) || t.accountId === toId) return t;
      moved++;
      const n = Object.assign({}, t, { accountId: toId });
      if (target && !isSampleAccount(target)) delete n.sample;
      return n;
    });
    return { trades: out, moved };
  }

  function deleteTrades(trades, ids) {
    const set = ids instanceof Set ? ids : new Set(ids);
    const out = trades.filter((t) => !set.has(t.id));
    return { trades: out, deleted: trades.length - out.length };
  }

  /** Delete every trade in sample-type accounts. The accounts themselves stay. */
  function clearSample(trades, accounts) {
    const sample = new Set(accounts.filter(isSampleAccount).map((a) => a.id));
    const out = trades.filter((t) => !sample.has(t.accountId));
    return { trades: out, removed: trades.length - out.length };
  }

  /**
   * Delete an account. opts.trades: 'delete' (its trades go too) or 'move' (to opts.to).
   * Throws if it is the last account or the choice is incomplete.
   */
  function removeAccount(state, id, opts) {
    opts = opts || {};
    const acc = state.accounts.find((a) => a.id === id);
    if (!acc) throw new Error('Account not found');
    if (state.accounts.length <= 1) throw new Error('Keep at least one account');
    // A crypto account's trades are in the crypto list; they can only move to another crypto account.
    const key = isCryptoAccount(acc) ? 'ctrades' : 'trades';
    const list = state[key] || [];
    const own = list.filter((t) => t.accountId === id).map((t) => t.id);
    let out = list;
    let moved = 0;
    let deleted = 0;
    if (own.length) {
      if (opts.trades === 'move') {
        const to = opts.to && opts.to !== id ? state.accounts.find((a) => a.id === opts.to) : null;
        if (!to) throw new Error('Pick another account to move the trades to');
        if (!sameFamily(acc, to)) throw new Error(isCryptoAccount(acc) ? 'Crypto trades can only move to another crypto account' : 'Futures trades cannot move into a crypto account');
        const r = moveTrades(list, own, opts.to, state.accounts);
        out = r.trades;
        moved = r.moved;
      } else if (opts.trades === 'delete') {
        const r = deleteTrades(list, own);
        out = r.trades;
        deleted = r.deleted;
      } else throw new Error('Choose what happens to the trades');
    }
    return {
      accounts: state.accounts.filter((a) => a.id !== id),
      trades: key === 'trades' ? out : state.trades,
      ctrades: key === 'ctrades' ? out : state.ctrades || [],
      moved,
      deleted,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Backup files                                                        */
  /* ------------------------------------------------------------------ */

  /** JSON backup of everything, or of one account when opts.accountId is set. */
  function exportPayload(state, opts) {
    opts = opts || {};
    const one = opts.accountId ? state.accounts.find((a) => a.id === opts.accountId) : null;
    if (opts.accountId && !one) throw new Error('Account not found');
    const ct = state.ctrades || [];
    const out = {
      app: 'futures-trade-analytics',
      version: SCHEMA_VERSION,
      schemaVersion: SCHEMA_VERSION,
      storageSchema: STORAGE_SCHEMA,
      scope: one ? 'account' : 'all',
      exportedAt: opts.now || new Date().toISOString(),
      settings: state.settings,
      accounts: one ? [one] : state.accounts,
      trades: one ? state.trades.filter((t) => t.accountId === one.id) : state.trades,
      ctrades: one ? ct.filter((t) => t.accountId === one.id) : ct,
    };
    if (!one) out.prop = state.prop;
    return out;
  }

  /**
   * Read any backup this app ever wrote: a v1 file (no accounts; migrated like stored data),
   * a full v2 file, or a single-account v2 file (with crypto accounts and trades from
   * storage schema 3 on).
   * Returns { kind: 'legacy' | 'full' | 'account', accounts, trades, ctrades, settings, prop, report }.
   */
  function readBackup(data, opts) {
    if (!data || typeof data !== 'object' || !Array.isArray(data.trades)) throw new Error('Not a backup file (no "trades" list).');
    const uid = (opts && opts.uid) || defaultUid;
    const hasAccounts = Array.isArray(data.accounts) && data.accounts.length > 0;
    const clean = data.trades
      .filter((t) => t && typeof t === 'object' && t.datetime && t.entry != null && t.exit != null)
      .map((t) => (t.id ? t : Object.assign({ id: uid() }, t)));
    const m = migrateStorage(
      { schema: hasAccounts ? 3 : 1, trades: clean, ctrades: hasAccounts ? data.ctrades : [], accounts: hasAccounts ? data.accounts : null, settings: data.settings },
      { uid }
    );
    return {
      kind: !hasAccounts ? 'legacy' : data.scope === 'account' ? 'account' : 'full',
      accounts: m.accounts,
      trades: m.trades,
      ctrades: m.ctrades,
      settings: data.settings || null,
      prop: data.prop || null,
      report: Object.assign({}, m.report, { from: hasAccounts ? Number(data.schemaVersion) || 2 : 1, to: SCHEMA_VERSION }),
    };
  }

  /**
   * Combine a read backup with the current data.
   *  merge:   adds accounts it doesn't have (by id) and trades (same id = overwritten).
   *           From a v1 file only the accounts that receive trades are added.
   *  replace: full/legacy file → becomes all your accounts and trades.
   *           single-account file → replaces just that account and its trades.
   */
  function mergeBackup(state, backup, mode) {
    const inCrypto = backup.ctrades || [];
    if (mode === 'replace' && backup.kind !== 'account') {
      return { accounts: backup.accounts.slice(), trades: backup.trades.slice(), ctrades: inCrypto.slice(), accountsAdded: backup.accounts.length, tradesIn: backup.trades.length + inCrypto.length };
    }
    const have = new Set(state.accounts.map((a) => a.id));
    const used = new Set(backup.trades.map((t) => t.accountId).concat(inCrypto.map((t) => t.accountId)));
    let accounts = state.accounts.slice();
    let accountsAdded = 0;
    for (const a of backup.accounts) {
      if (have.has(a.id)) {
        if (mode === 'replace') accounts = accounts.map((x) => (x.id === a.id ? a : x));
        else if (isCryptoAccount(a)) {
          // Merge: keep your account, add the cash-flow entries it doesn't have yet.
          accounts = accounts.map((x) => {
            if (x.id !== a.id || !isCryptoAccount(x)) return x;
            const ids = new Set((x.cashflow || []).map((f) => f.id));
            const extra = (a.cashflow || []).filter((f) => !ids.has(f.id));
            return extra.length ? Object.assign({}, x, { cashflow: (x.cashflow || []).concat(extra) }) : x;
          });
        }
        continue;
      }
      if (backup.kind === 'legacy' && !used.has(a.id)) continue;
      accounts.push(Object.assign({}, a, { name: uniqueName(accounts, a.name) }));
      accountsAdded++;
    }
    const ids = new Set(backup.accounts.map((a) => a.id));
    const combine = (mine, theirs) => {
      const base = mode === 'replace' ? mine.filter((t) => !ids.has(t.accountId)) : mine;
      const byId = new Map(base.map((t) => [t.id, t]));
      for (const t of theirs) byId.set(t.id, t);
      return Array.from(byId.values());
    };
    return {
      accounts,
      trades: combine(state.trades, backup.trades),
      ctrades: combine(state.ctrades || [], inCrypto),
      accountsAdded,
      tradesIn: backup.trades.length + inCrypto.length,
    };
  }

  return {
    SCHEMA_VERSION,
    STORAGE_SCHEMA,
    ALL,
    MAIN_ID,
    SAMPLE_ID,
    TYPES,
    TYPE_LABELS,
    CURRENCIES,
    FLOW_TYPES,
    DD_TYPES,
    COLORS,
    SAMPLE_COLOR,
    DEFAULT_RULES,
    makeAccount,
    defaultAccounts,
    normalizeAccounts,
    isSampleAccount,
    isCryptoAccount,
    sameFamily,
    normalizeFlows,
    isSampleTrade,
    uniqueName,
    ensureSampleAccount,
    propRules,
    migrate,
    migrateStorage,
    cleanCryptoTrades,
    scopeTrades,
    scopeAccounts,
    countByAccount,
    accountTotals,
    moveTrades,
    deleteTrades,
    clearSample,
    removeAccount,
    exportPayload,
    readBackup,
    mergeBackup,
  };
});
