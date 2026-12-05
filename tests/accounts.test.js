/*
 * Accounts ("portfolios") and the v1 → v2 storage migration.
 * Run with:  npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../app/js/accounts.js');
const S = require('../app/js/stats.js');

let n = 0;
const uid = () => 'u' + ++n;

/** What a phone running the previous version has in localStorage ('ta.trades.v1'). */
function v1Trades() {
  const samples = S.generateSampleTrades(5, { seed: 7, endDate: '2025-03-01' });
  // Editing a sample trade in v1 removed its `sample` flag but kept the generator's id.
  const edited = Object.assign({}, samples[0], { notes: 'edited' });
  delete edited.sample;
  return [
    { id: 'm1abc123', datetime: '2025-02-03T09:45', instrument: 'MNQ', side: 'long', contracts: 5, entry: 21000, stop: 20982, exit: 21054, setup: 'ORB', notes: 'mine', mfe: 60, movedToBE: false },
    { id: 'm1abc124', datetime: '2025-02-03T10:10', instrument: 'NQ', side: 'short', contracts: 1, entry: 21100, stop: 21118, exit: 21118, setup: '', notes: '', mfe: null, movedToBE: false, fees: 4.5 },
    edited,
  ].concat(samples.slice(1));
}

/* ------------------------------------------------------------------ */
/* Migration                                                           */
/* ------------------------------------------------------------------ */

test('migrate v1: real trades go to Main, sample-generator trades (flag or id) go to Sample', () => {
  const trades = v1Trades();
  const m = A.migrate({ trades, settings: { accountSize: 100000 } });

  assert.equal(m.schemaVersion, A.SCHEMA_VERSION);
  assert.equal(m.schemaVersion, 2);
  assert.deepEqual(m.accounts.map((a) => [a.id, a.name, a.type]), [
    ['acc-main', 'Main', 'personal'],
    ['acc-sample', 'Sample', 'sample'],
  ]);
  assert.equal(m.accounts[0].size, 100000, 'Main takes the old "account size" setting');

  const byId = Object.fromEntries(m.trades.map((t) => [t.id, t.accountId]));
  assert.equal(byId.m1abc123, 'acc-main');
  assert.equal(byId.m1abc124, 'acc-main');
  for (const t of trades.slice(2)) assert.equal(byId[t.id], 'acc-sample', t.id);
  assert.deepEqual(m.report, { from: 1, to: 2, main: 2, sample: 5, kept: 0 });
});

test('migrate v1 keeps every trade and every field, and does not touch the input', () => {
  const trades = v1Trades();
  const before = JSON.stringify(trades);
  const m = A.migrate({ trades });
  assert.equal(JSON.stringify(trades), before, 'input unchanged');
  assert.equal(m.trades.length, trades.length);
  trades.forEach((t, i) => {
    const { accountId, ...rest } = m.trades[i];
    assert.deepEqual(rest, t, 'same fields, same order');
    assert.ok(accountId);
  });
  // The math is unchanged: same net P&L before and after.
  const settings = { instruments: S.DEFAULT_INSTRUMENTS, beThreshold: 2 };
  const net = (list) => S.summarize(S.computeTrades(list, settings)).netPnl;
  assert.equal(net(m.trades), net(trades));
});

test('migrate on a fresh install creates the default Main and Sample accounts', () => {
  const m = A.migrate({ trades: [] });
  assert.deepEqual(m.accounts.map((a) => a.name), ['Main', 'Sample']);
  assert.deepEqual(m.accounts.map((a) => a.type), ['personal', 'sample']);
  assert.deepEqual(m.trades, []);
  assert.deepEqual(A.migrate(null).accounts.map((a) => a.id), ['acc-main', 'acc-sample']);
});

test('migrate is idempotent on v2 data and re-homes orphaned trades', () => {
  const once = A.migrate({ trades: v1Trades() });
  const twice = A.migrate({ schemaVersion: 2, accounts: once.accounts, trades: once.trades });
  assert.deepEqual(twice.trades, once.trades);
  assert.deepEqual(twice.accounts, once.accounts);
  assert.equal(twice.report.kept, once.trades.length);

  // A trade pointing at a deleted account lands in Main (or Sample if it is sample data).
  const orphans = A.migrate({
    schemaVersion: 2,
    accounts: [{ id: 'x1', name: 'Topstep', type: 'evaluation' }],
    trades: [
      { id: 'a', accountId: 'gone', datetime: '2025-01-02T09:30', entry: 1, exit: 2 },
      { id: 's-k9-3', accountId: 'gone', datetime: '2025-01-02T09:30', entry: 1, exit: 2 },
    ],
  }, { uid });
  assert.equal(orphans.trades[0].accountId, 'x1', 'only real account is the home for real trades');
  const sample = orphans.accounts.find((a) => a.type === 'sample');
  assert.ok(sample, 'Sample account created on demand');
  assert.equal(orphans.trades[1].accountId, sample.id);
});

test('isSampleTrade recognises the flag and the generator id pattern only', () => {
  assert.equal(A.isSampleTrade({ id: 'x', sample: true }), true);
  assert.equal(A.isSampleTrade({ id: 's-1abc2-17' }), true);
  assert.equal(A.isSampleTrade({ id: 'mx8a1b2c3d' }), false);
  assert.equal(A.isSampleTrade({ id: 's-my-trade' }), false);
  for (const t of S.generateSampleTrades(20, { seed: 3 })) assert.equal(A.isSampleTrade(Object.assign({}, t, { sample: undefined })), true);
});

/* ------------------------------------------------------------------ */
/* Selection                                                           */
/* ------------------------------------------------------------------ */

const accounts = [
  A.makeAccount({ id: 'main', name: 'Main', type: 'personal' }),
  A.makeAccount({ id: 'eval', name: 'Apex 50K', type: 'evaluation', firm: 'Apex' }),
  A.makeAccount({ id: 'smp', name: 'Sample', type: 'sample' }),
];
const trades = [
  { id: 't1', accountId: 'main' },
  { id: 't2', accountId: 'eval' },
  { id: 't3', accountId: 'smp' },
  { id: 't4', accountId: 'main' },
];
const ids = (list) => list.map((t) => t.id);

test('"All accounts" excludes sample accounts unless the toggle is on', () => {
  assert.deepEqual(ids(A.scopeTrades(trades, accounts, { account: 'all' })), ['t1', 't2', 't4']);
  assert.deepEqual(ids(A.scopeTrades(trades, accounts, { account: 'all', includeSample: true })), ['t1', 't2', 't3', 't4']);
  assert.deepEqual(ids(A.scopeTrades(trades, accounts, {})), ['t1', 't2', 't4']);
  assert.deepEqual(A.scopeAccounts(accounts, { account: 'all' }).map((a) => a.id), ['main', 'eval']);
});

test('a single account shows only its trades, sample or not; unknown ids fall back to All', () => {
  assert.deepEqual(ids(A.scopeTrades(trades, accounts, { account: 'main' })), ['t1', 't4']);
  assert.deepEqual(ids(A.scopeTrades(trades, accounts, { account: 'smp' })), ['t3']);
  assert.deepEqual(ids(A.scopeTrades(trades, accounts, { account: 'deleted' })), ['t1', 't2', 't4']);
});

test('accountTotals counts trades and sums net per account', () => {
  const tot = A.accountTotals([
    { accountId: 'main', netUsd: 100 },
    { accountId: 'main', netUsd: -40.5 },
    { accountId: 'eval', netUsd: 12 },
  ]);
  assert.deepEqual(tot, { main: { n: 2, net: 59.5 }, eval: { n: 1, net: 12 } });
  assert.deepEqual(A.countByAccount(trades), { main: 2, eval: 1, smp: 1 });
});

/* ------------------------------------------------------------------ */
/* Bulk operations                                                     */
/* ------------------------------------------------------------------ */

test('moveTrades moves only the chosen trades; moving out of Sample drops the sample flag', () => {
  const list = [
    { id: 'a', accountId: 'smp', sample: true },
    { id: 'b', accountId: 'smp', sample: true },
    { id: 'c', accountId: 'main' },
  ];
  const r = A.moveTrades(list, ['a', 'c'], 'main', accounts);
  assert.equal(r.moved, 1, 'c was already in main');
  assert.deepEqual(r.trades.map((t) => t.accountId), ['main', 'smp', 'main']);
  assert.equal(r.trades[0].sample, undefined);
  assert.equal(list[0].accountId, 'smp', 'input unchanged');
  assert.throws(() => A.moveTrades(list, ['a'], 'nope', accounts), /does not exist/);
});

test('clearSample deletes every trade in sample-type accounts and nothing else', () => {
  const r = A.clearSample(trades, accounts);
  assert.equal(r.removed, 1);
  assert.deepEqual(ids(r.trades), ['t1', 't2', 't4']);
});

test('removeAccount: delete its trades, or move them to another account', () => {
  const state = { accounts, trades };
  const del = A.removeAccount(state, 'main', { trades: 'delete' });
  assert.deepEqual(del.accounts.map((a) => a.id), ['eval', 'smp']);
  assert.deepEqual(ids(del.trades), ['t2', 't3']);
  assert.equal(del.deleted, 2);

  const mv = A.removeAccount(state, 'main', { trades: 'move', to: 'eval' });
  assert.deepEqual(mv.trades.map((t) => t.accountId), ['eval', 'eval', 'smp', 'eval']);
  assert.equal(mv.moved, 2);

  assert.throws(() => A.removeAccount(state, 'main', {}), /Choose what happens/);
  assert.throws(() => A.removeAccount(state, 'main', { trades: 'move', to: 'main' }), /another account/);
  assert.throws(() => A.removeAccount({ accounts: [accounts[0]], trades: [] }, 'main', {}), /at least one/);
  // An empty account needs no choice.
  assert.equal(A.removeAccount({ accounts, trades: [] }, 'eval').accounts.length, 2);
});

test('ensureSampleAccount reuses a sample account or creates "Sample"', () => {
  assert.equal(A.ensureSampleAccount(accounts).account.id, 'smp');
  const r = A.ensureSampleAccount([accounts[0]]);
  assert.equal(r.created, true);
  assert.equal(r.account.type, 'sample');
  assert.equal(r.account.name, 'Sample');
  assert.equal(r.accounts.length, 2);
});

test('uniqueName and propRules', () => {
  assert.equal(A.uniqueName(accounts, 'Main'), 'Main 2');
  assert.equal(A.uniqueName(accounts, 'main', 'main'), 'main', 'renaming an account to itself is fine');
  assert.equal(A.uniqueName(accounts, 'Funded'), 'Funded');
  const acc = A.makeAccount({ name: 'Apex', size: 100000, rules: { maxDrawdown: 3000, ddType: 'intraday', profitTarget: 6000, dailyLossLimit: 0 } });
  assert.deepEqual(A.propRules(acc), { startBalance: 100000, maxDrawdown: 3000, ddType: 'intraday', profitTarget: 6000, dailyLossLimit: 0 });
});

test('makeAccount fills defaults and rejects bad values', () => {
  const a = A.makeAccount({ id: 'z', name: '  ', type: 'weird', size: -5, color: 'red', rules: { ddType: 'nope', maxDrawdown: 'x' } });
  assert.equal(a.type, 'personal');
  assert.equal(a.name, 'Account 1');
  assert.equal(a.size, 50000);
  assert.match(a.color, /^#[0-9A-F]{6}$/i);
  assert.deepEqual(a.rules, A.DEFAULT_RULES);
});

/* ------------------------------------------------------------------ */
/* Backups                                                             */
/* ------------------------------------------------------------------ */

test('a v1 JSON backup is migrated on import (merge adds only the accounts it needs)', () => {
  const file = { app: 'futures-trade-analytics', version: 1, settings: {}, trades: v1Trades().slice(0, 2) };
  const b = A.readBackup(file, { uid });
  assert.equal(b.kind, 'legacy');
  assert.deepEqual(b.trades.map((t) => t.accountId), ['acc-main', 'acc-main']);

  const current = { accounts: A.defaultAccounts().map((a) => (a.id === 'acc-main' ? Object.assign({}, a, { name: 'My main' }) : a)), trades: [] };
  const m = A.mergeBackup(current, b, 'merge');
  assert.equal(m.accountsAdded, 0, 'Main already exists (renamed is fine)');
  assert.equal(m.accounts.find((a) => a.id === 'acc-main').name, 'My main');
  assert.equal(m.trades.length, 2);

  const empty = { accounts: [A.makeAccount({ id: 'only', name: 'Only' })], trades: [] };
  const m2 = A.mergeBackup(empty, b, 'merge');
  assert.deepEqual(m2.accounts.map((a) => a.name), ['Only', 'Main'], 'Sample not added: no sample trades in the file');
});

test('full export round-trips accounts and trades; a single-account export holds only that account', () => {
  const state = { accounts, trades: trades.map((t) => Object.assign({ datetime: '2025-01-02T09:30', entry: 1, exit: 2 }, t)), settings: { beThreshold: 2 }, prop: { tab: 'eval' } };
  const full = A.exportPayload(state, { now: 'X' });
  assert.equal(full.schemaVersion, 2);
  assert.equal(full.scope, 'all');
  const back = A.readBackup(JSON.parse(JSON.stringify(full)));
  assert.equal(back.kind, 'full');
  assert.deepEqual(back.trades, state.trades);
  assert.deepEqual(back.accounts.map((a) => a.id), ['main', 'eval', 'smp']);
  const replaced = A.mergeBackup({ accounts: [], trades: [] }, back, 'replace');
  assert.equal(replaced.trades.length, 4);

  const one = A.exportPayload(state, { accountId: 'eval' });
  assert.equal(one.scope, 'account');
  assert.deepEqual(one.accounts.map((a) => a.id), ['eval']);
  assert.deepEqual(ids(one.trades), ['t2']);
  assert.equal(one.prop, undefined);

  // Importing it on another phone adds the account; "replace" swaps only that account's trades.
  const b1 = A.readBackup(JSON.parse(JSON.stringify(one)));
  assert.equal(b1.kind, 'account');
  const other = { accounts: [A.makeAccount({ id: 'main', name: 'Main' })], trades: [{ id: 'keep', accountId: 'main' }] };
  const merged = A.mergeBackup(other, b1, 'merge');
  assert.deepEqual(merged.accounts.map((a) => a.id), ['main', 'eval']);
  assert.deepEqual(ids(merged.trades), ['keep', 't2']);
  const withOld = { accounts: merged.accounts, trades: merged.trades.concat({ id: 'old', accountId: 'eval' }) };
  assert.deepEqual(ids(A.mergeBackup(withOld, b1, 'replace').trades), ['keep', 't2']);
});

test('readBackup rejects files without a trades list and drops incomplete trades', () => {
  assert.throws(() => A.readBackup({ foo: 1 }), /Not a backup/);
  const b = A.readBackup({ trades: [{ datetime: '2025-01-02T09:30', entry: 1, exit: 2 }, { datetime: '2025-01-02T09:30', entry: 1 }, null] }, { uid });
  assert.equal(b.trades.length, 1);
  assert.ok(b.trades[0].id, 'missing ids are filled in');
});
