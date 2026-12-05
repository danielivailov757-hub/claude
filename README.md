# Futures Trade Analytics (MNQ / NQ)

A mobile-first trading journal and analytics app for futures. It is plain HTML/CSS/JavaScript with no build step, it installs on your phone as an app (PWA) and it works offline. Your trades never leave your device: everything is stored in the browser's `localStorage`.

```
app/                 ← the website (this folder is what gets deployed)
  index.html, sw.js, manifest.webmanifest, css/, icons/
  js/stats.js        ← all the math, as pure functions (tested)
  js/csv.js          ← CSV parsing + Tradovate / NinjaTrader / generic mapping (tested)
  js/accounts.js     ← accounts, the storage migration and backup files, as pure functions (tested)
  js/ui.js           ← in-app dialogs and the account switcher
  js/views/*.js      ← Dashboard, Trades, Add, Prop Sim, Settings, Import, Account editor
tests/*.test.js      ← Node tests: the math (hand-computed examples), and accounts + migration
.github/workflows/pages.yml ← runs the tests, then deploys app/ to GitHub Pages on every push to main
```

## Using it

- **Accounts:** every trade belongs to an account. An account has a name, a type (Personal, Evaluation, Funded or Sample), an optional prop firm, a size, a colour tag and its own prop-firm rules (max drawdown $, drawdown type, profit target, daily loss limit). New installs start with **Main** (Personal) and **Sample** (Sample).
  - The **account button at the top** of Dashboard, Trades and Prop Sim switches between one account and **All accounts (combined)**. "All accounts" leaves out sample-type accounts unless you tick *Include sample accounts*. The app remembers your choice.
  - **Settings → Accounts** lists each account with its trade count and net P&L. Tap one to rename it, change its colour, type or rules, archive it (hidden when adding or importing, still counted in "All accounts"), export it, delete all its trades, or delete it (you choose: delete its trades, or move them to another account).
  - **Moving trades:** on the Trades tab tap **Select**, tick trades (or *Select all*), then **Move to…** or **Delete**.
  - **Prop Sim → Load from an account** copies an account's size and rules into the simulator in one tap.
- **Add a trade (+ tab):** pick the instrument and LONG/SHORT, then enter entry, stop and exit. Risk, result (in points, $ and R), fees, net $ and the WIN / BREAKEVEN / LOSS label update as you type. The quick chips set the exit to your stop, to your entry (breakeven) or to +50 pts. MFE and "moved stop to BE" are optional, but the breakeven analysis needs them. Tap any trade in the Trades tab to edit or delete it.
- **Import (Settings → Import CSV):** choose the account to import into (or create one right there), pick Tradovate, NinjaTrader or Generic, choose the file, then check the column mapping and the preview. The app remembers your mapping for next time, and duplicates are skipped if you import the same file into the same account twice. Broker exports don't include a stop price, so set a "stop distance" there if you want R multiples.
- **Sample data:** *Generate 1,000 sample trades* (risk 15–20 pts, wins ≥ 50 pts, plus some BE trades) always fills the **Sample** account (it is re-created if you deleted it), never a real one. **Clear sample data** (Settings → Accounts) deletes every trade in sample-type accounts after you confirm.
- **Confirmations** (deleting, replacing, clearing) use the app's own dialogs; nothing is deleted without one.
- **Dashboard:** shows the selected account. The filters (date range, instrument, setup, long/short) apply to the Dashboard, the Trades list and the Prop Sim. Max drawdown % uses the selected account's size (Settings' account size for "All accounts").
- **Prop Sim:**
  - *Prop sim:* 10,000 Monte Carlo runs that resample your filtered trades at the contract size you choose.
  - *Position-size helper:* finds the largest contract count that keeps P(blow) under your limit.
  - *Multi-account:* the same trades copied across N accounts, with payouts.
  - *What-if:* projections from win %, BE %, average win and average loss.
- **Settings:** edit instruments ($/pt and commission per contract per side), the default instrument and contract count, the breakeven band (default ±2 pts), the BE-analysis target (default +50 pts) and your setup tags.

## Backing up your data

Data lives only in this browser on this device. Deleting the home-screen app or clearing Safari/Chrome site data **erases it**.

- **Back up:** Settings → **Export JSON backup** (all accounts, trades and settings). **Export one account…** saves a single account with its trades. On a phone this opens the share sheet, so you can pick *Save to Files*, AirDrop or email it to yourself. Do this regularly.
- **Restore or move to a new phone:** Settings → **Import JSON backup**, then choose **Merge** (adds missing accounts and the trades; same-ID trades get overwritten) or **Replace all**. A one-account file can be added, or can replace just that account. Backups from before accounts existed still import: your trades go into Main and sample trades into Sample.

**Upgrading from the version without accounts:** on the first start after the update, every existing trade moves into **Main**, and trades made by the sample generator (the `sample` flag, or the generator's `s-…` id, which an edited sample trade keeps) move into **Sample**. Nothing is deleted: the old `ta.trades.v1` copy stays in the browser untouched.

## Adding it to your home screen

- **iPhone:** open the site in **Safari** → tap **Share** → **Add to Home Screen**.
- **Android:** open the site in **Chrome** → **⋮** menu → **Install app** (or *Add to Home screen*).

It then opens full-screen like a normal app and works offline. After a new deploy, the app shows a **"A new version is ready — Reload"** banner. Settings → *Check for update* checks for one straight away.

## Turning on GitHub Pages

> **This repository is private.** On a free GitHub plan, Pages only works for **public** repos. You can upgrade to GitHub Pro (the repo can stay private), make this repo public (Settings → General → Danger Zone → Change visibility), or copy the `app/`, `tests/` and `.github/` folders into a new public repo. The published site is public either way, but your trade data never is, because it stays on your phone.

The workflow deploys on every push to `main`. This repo has no `main` branch yet, so do this once:

1. **Create `main`:** on the repo page, open the branch dropdown → **View all branches** → **New branch**. Name it `main` and pick `claude/modest-mccarthy-xye3jg` as the source.
2. **Make it the default:** **Settings → General → Default branch** → click the ⇄ icon → choose `main` → **Update**.
3. **Enable Pages:** **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. **Deploy:** **Actions** tab → *Test and deploy to GitHub Pages* → **Run workflow** (branch `main`). If the run that started when you created `main` failed, that's expected because Pages wasn't on yet.
5. When it turns green, the URL is shown in the run summary and under Settings → Pages. It will be `https://danielivailov757-hub.github.io/claude/`.

If the deploy fails with *"Branch main is not allowed to deploy to github-pages due to environment protection rules"*, go to **Settings → Environments → github-pages → Deployment branches and tags** and add `main`.

## Development

```bash
npm test          # node --test on tests/stats.test.js and tests/accounts.test.js (no dependencies to install)
npm start         # serves app/ at http://localhost:8000
```

When you run it locally, the service worker caches files under the version `__BUILD_ID__`. Hard-reload, or unregister the worker in DevTools, to see your edits. On deploy, the workflow replaces that string with the commit SHA. For a visual redesign or a data-layout change, also bump `CACHE_VERSION` at the top of `app/sw.js`: the new worker then deletes every older `ta-*` cache, including the cached Chart.js and fonts, so phones load the new look cleanly.

### How the numbers are defined

- **R** = result pts ÷ initial risk pts (|entry − stop| on the losing side). Trades without a valid stop have no R.
- **Fees** = commission × contracts × 2. A fee column in an import overrides this. **Net** = gross − fees. Dollar stats use net.
- **Breakeven** = result within ±X pts (X is set in Settings). Loss streaks treat BE as a streak breaker, and "non-win" streaks count BE as a non-win.
- **Max drawdown** = the largest peak-to-trough drop of closed-trade equity. The % is relative to the account size set in Settings.
- **Prop sim:** each run draws your trades at random (with replacement), groups them into days (trades/day defaults to your average) and applies the drawdown type:
  - EOD trailing updates the line at day end.
  - Intraday trailing also follows open profit, using MFE when you logged it.
  - Static never moves.
  - The daily loss limit (pause or fail) and the consistency rule (best day ≤ X% of profit) are applied too.
  - Runs that neither pass nor blow before the trade cap count as "neither".
- **Multi-account:**
  - All accounts trade the same sequence. Optionally, each account starts N days after the previous one.
  - Passing an evaluation starts a funded account under the same rules.
  - On each payout date, profit above max(start, max-loss line) + buffer is withdrawn, and you receive the split %.
  - "Same streak" means every account blew with no winning trade between the first blow-up and the last.
- **What-if:** every win is the average win and every loss is the average loss. The expected longest losing streak is computed exactly. The percentile bands come from 5,000 Monte Carlo runs.

### Stored data (schema 2)

`localStorage` holds `ta.schema` (`"2"`), `ta.accounts.v2` (the accounts), `ta.trades.v2` (trades, each with an `accountId`), `ta.settings.v1`, `ta.filters.v1`, `ta.prop.v1` and `ta.view.v1` (the selected account). If you change this layout, bump `SCHEMA_VERSION` in `app/js/accounts.js`, add the step to `migrate()` and cover it in `tests/accounts.test.js`.
