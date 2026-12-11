# Trade Analytics: futures (MNQ / NQ) and crypto

A mobile-first trading journal and analytics app for futures and crypto (spot and perpetuals). It is plain HTML/CSS/JavaScript with no build step, it installs on your phone as an app (PWA) and it works offline. Your trades never leave your device: everything is stored in the browser's `localStorage`.

> **Security:** the app never asks for, and refuses to save, seed phrases, private keys or API secrets. It doesn't connect to your exchange account: crypto trades come from manual entry or CSV exports. Text that looks like a 12/24-word recovery phrase, a private key (hex, WIF, xprv) or an API secret is rejected in every text field you type in (account names, notes, setups, cash-flow notes, links) before anything is stored, and a CSV import blanks a note or setup that looks like one.

```
app/                 ← the website (this folder is what gets deployed)
  index.html, sw.js, manifest.webmanifest, css/, icons/
  js/stats.js        ← all the math, as pure functions (tested)
  js/csv.js          ← CSV parsing + Tradovate / NinjaTrader / generic mapping (tested)
  js/crypto.js       ← crypto math (P&L, fees, liquidation, position size), the balance ledger,
                       crypto CSV presets and the secret guard, as pure functions (tested)
  js/bip39-english.js← the public BIP39 word list, used only to recognise a seed phrase and refuse it
  js/accounts.js     ← accounts, the storage migration and backup files, as pure functions (tested)
  js/ui.js           ← in-app dialogs and the account switcher
  js/prices.js       ← optional read-only live prices (Binance public ticker, CoinGecko fallback)
  js/views/*.js      ← Dashboard, Trades, Add, Prop Sim, Settings, Import, Account editor, crypto views
tests/*.test.js      ← Node tests: the math (hand-computed examples), accounts + migration, crypto
.github/workflows/pages.yml ← runs the tests, then deploys app/ to GitHub Pages on every push to main
```

## Using it

- **Accounts:** every trade belongs to an account. An account has a name, a type (Personal, Evaluation, Funded, Sample or Crypto), an optional prop firm, a size, a colour tag and its own prop-firm rules (max drawdown $, drawdown type, profit target, daily loss limit). New installs start with **Main** (Personal) and **Sample** (Sample).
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
- **Settings:** edit instruments ($/pt and commission per contract per side), the default instrument and contract count, the breakeven band (default ±2 pts per contract, applied to the net result after commissions), the BE-analysis target (default +50 pts) and your setup tags. Settings → Crypto has the crypto breakeven band: ± USDT (default 0.5) or ± R (default 0.05R).

### Crypto

- **Crypto accounts:** Settings → Accounts → **Crypto account** (or pick the *Crypto* type in the account editor). Give it a name (e.g. Bybit, Binance, Wallet), the exchange or wallet name, a base currency (USDT by default, or USD / USDC), a starting balance, a start date and a colour. Futures trades and crypto trades never mix: each stays in an account of its own kind.
- **Balance and cash flow:** the crypto Dashboard shows the balance, and **Deposit**, **Withdraw**, **Transfer** (between two of your crypto accounts, logged on both) and **Adjust** buttons. Tap an entry in the cash-flow list to edit or delete it.
  - Balance = starting balance + deposits − withdrawals ± transfers + adjustments + net realized P&L − fees − funding.
  - Deposits, withdrawals and transfers are **never** counted as profit. The Dashboard shows **Net P&L** (trading only) next to **Balance change** (including cash flow), and ROI = net P&L ÷ (starting balance + deposits + transfers in).
  - **Adjust balance:** type what the exchange shows (wallet balance, or equity when your open positions have a live price). The difference is logged as an adjustment, which changes the balance but not the P&L.
- **Add a crypto trade (+ tab with a crypto account selected):**
  - **P&L, at the top of the form:** *Calculate from prices* (P&L from entry, exit and size) or *Enter P&L from exchange* (type the realized P&L Bybit or Binance shows, choose Profit or Loss, and add the fees if you know them). In exchange mode that number is the truth. Tick *Fees not included* if it is before fees, and the fees are then taken off it. Prices and size become optional and are only used for R, ROE and the stats by coin and leverage. The form remembers which mode you used last.
  - **The trade:** date and time; coin or pair (search the list of 50 popular pairs, tap a chip, or type any symbol such as `PEPE` or `WIF/USDC`); Spot or Perpetual; long or short; leverage 1–125x (perps); entry and exit; stop loss and take profit.
  - **Size:** enter it as *Quantity* (coins), *Position value* (USDT) or *Margin* (USDT, perps only; position value = margin × leverage). The label says which one is active, and the other two are shown under the field. Switching modes converts the number, so the position stays the same.
  - **Fees:** maker/taker % (defaults in Settings → Crypto) or an amount.
  - **Advanced (collapsed):** funding, as *Paid* or *Received* plus a positive amount (default 0). Funding is usually well under 1% of the position. If it is more than 1%, the form shows *"This looks too big for funding. Did you mean to enter profit?"* and asks again before saving (*Fix funding* or *Save anyway*). The Close dialog for open positions works the same way.
  - **Setup, notes** and a screenshot link.
  - **What it shows:** P&L in USDT and %, the R multiple (and the net R after costs), ROE on margin and % of the account, the margin used and an approximate isolated liquidation price. A line spells out every number: *Gross P&L +X · Fees −Y · Funding −Z = Net*. It warns when liquidation comes before your stop or the margin is bigger than the balance.
  - **WIN / BREAKEVEN / LOSS** comes from the final net P&L, after fees and funding (see *Breakeven* below). A trade can't show WIN with a negative net.
  - **Editing a saved trade** recalculates it, and the Dashboard and Trades stats update straight away.
- **Open positions:** leave the exit empty to save the trade as **Open**. Open positions have their own section on the Dashboard and at the top of the Trades list. **Close** asks for the exit price (pre-filled with the live price), the close time, funding (Paid / Received and an amount) and the exit fee. Their fees count against the balance straight away; their P&L counts once closed.
- **Live prices (optional, read-only):** with *Live prices* on (Settings → Crypto), open positions get a price from Binance's public ticker (perpetuals ask Binance Futures first), with CoinGecko as the fallback. The app then shows unrealized P&L and equity. Prices refresh when you open the Dashboard or Trades, with **Refresh**, and when you pull down at the top of the page. Offline, the app shows the last price and when it was fetched. Only the pair symbol is sent (e.g. `ETHUSDT`): no account data, balances, cookies or referrer.
- **Crypto Dashboard:** balance, equity, net P&L, ROI and balance change; a balance curve with deposit ▲, withdrawal ▼, transfer ◆ and adjustment ● markers; Win / BE / Loss %, expectancy, profit factor, average leverage, max drawdown % (cash flow ignored), average ROE and streaks; P&L by coin, long vs short, leverage bucket (1x, 2–5x, 6–10x, 11–20x, 21–50x, 51x+), weekday and hour; the cash-flow log; and a **position size calculator** (balance, risk %, entry, stop, leverage → quantity, position size and margin, optionally with taker fees counted in the risk; *Use in a new trade* fills the form).
- **Import crypto CSVs:** choose a crypto account on the Import screen, then pick a preset — **Bybit Closed P&L**, **Bybit trade history (fills)**, **Binance futures trade history**, **Binance spot trade history** — or the **Generic** mapper (it also understands Notion-style journal exports). The format is detected from the headers. Fill exports are grouped into round trips (flat → flat per pair and side), times read as UTC are converted to your local time, and re-importing the same file skips duplicates. Bybit's Closed P&L is kept exactly as Bybit reports it (after fees and funding).
- **All accounts:** futures (USD) and crypto (USDT) totals stay separate. When both have trades, a *Futures · USD / Crypto · USDT* switch picks which dashboard you see. Tick **Combine** (on the Totals card or in the account switcher) to add them up, counting 1 USDT as $1.
- **Prop Sim** replays futures trades against prop-firm rules, so with a crypto account selected it points you to *What-if*, which works for any win rate and R.

## Backing up your data

Data lives only in this browser on this device. Deleting the home-screen app or clearing Safari/Chrome site data **erases it**.

- **Back up:** Settings → **Export JSON backup** (all accounts, futures and crypto trades, cash-flow logs and settings). **Export one account…** saves a single account with its trades. On a phone this opens the share sheet, so you can pick *Save to Files*, AirDrop or email it to yourself. Do this regularly.
- **Restore or move to a new phone:** Settings → **Import JSON backup**, then choose **Merge** (adds missing accounts and the trades; same-ID trades get overwritten) or **Replace all**. A one-account file can be added, or can replace just that account. Backups from before accounts existed still import: your trades go into Main and sample trades into Sample.

**Upgrading to the crypto version:** your accounts, trades and settings are not rewritten. The update only sets `ta.schema` to `"3"` and adds an empty crypto trade list (`ta.ctrades.v3`).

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
npm test          # node --test on tests/stats.test.js, tests/accounts.test.js and tests/crypto.test.js (no dependencies)
npm start         # serves app/ at http://localhost:8000
```

When you run it locally, the service worker caches files under the version `__BUILD_ID__`. Hard-reload, or unregister the worker in DevTools, to see your edits. On deploy, the workflow replaces that string with the commit SHA. For a visual redesign or a data-layout change, also bump `CACHE_VERSION` at the top of `app/sw.js`: the new worker then deletes every older `ta-*` cache, including the cached Chart.js and fonts, so phones load the new look cleanly.

### How the numbers are defined

- **R** = result pts ÷ initial risk pts (|entry − stop| on the losing side). Trades without a valid stop have no R.
- **Fees** = commission × contracts × 2. A fee column in an import overrides this. **Net** = gross − fees. Dollar stats use net.
- **WIN / BREAKEVEN / LOSS** comes from the net result after commissions, in points per contract: net $ ÷ ($/pt × contracts). Within ±X pts (X is set in Settings, default 2) it is BREAKEVEN, above it a WIN, below it a LOSS. A trade that made a few points but lost money after fees is never a WIN. Loss streaks treat BE as a streak breaker, and "non-win" streaks count BE as a non-win.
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

#### Crypto

- **Gross P&L** = direction × (exit − entry) × quantity (direction +1 long, −1 short). **Net** = gross − fees − funding. Funding paid lowers the net; funding received raises it.
- **P&L from the exchange:** net = the P&L you typed, or that P&L − fees when *Fees not included* is ticked. Gross is then worked back as net + fees + funding. Imported trades that carry a P&L column and no exit work the same way.
- **Fees** in % mode = entry price × qty × entry rate + exit price × qty × exit rate, so they follow the prices when you edit or close a trade. Defaults: perpetual maker 0.02% / taker 0.055%, spot 0.1% / 0.1%.
- **Position size (notional)** = entry × qty. **Margin** = notional ÷ leverage (spot: the full cost). **ROE** = net ÷ margin. **% of account** = net ÷ balance.
- **R** = direction × (exit − entry) ÷ |entry − stop|. **Net R** = net P&L ÷ risk, where risk = |entry − stop| × quantity; that is the R after fees and funding.
- **Liquidation (isolated, approximate):** long = entry × (1 − 1/leverage + MMR), short = entry × (1 + 1/leverage − MMR), with the maintenance margin rate MMR from Settings (default 0.5%). Exchanges use tiered rates and fees, so treat it as a guide. Spot has none.
- **WIN / BREAKEVEN / LOSS** comes from the net P&L (after fees and funding). BREAKEVEN when the net is within ± the band, WIN above it, LOSS below it. The band is set in Settings → Crypto: ± USDT (default 0.5 USDT) or ± R (default 0.05R, i.e. net within 0.05 × the risk; a trade without a stop then falls back to the USDT band).
- **Size modes:** quantity = position value ÷ entry; position value = margin × leverage (spot: leverage 1).
- **Funding check:** the form asks again before saving when |funding| > 1% of the position value.
- **Position size calculator:** risk = balance × risk %; quantity = risk ÷ (|entry − stop| + taker fees on both sides, if ticked); position = quantity × entry; margin = position ÷ leverage.
- **Max drawdown %** uses the balance curve with deposits, withdrawals, transfers and adjustments taken out, so moving money never looks like a drawdown.

### Stored data (schema 3)

`localStorage` holds `ta.schema` (`"3"`), `ta.accounts.v2` (the accounts; crypto accounts also carry `exchange`, `currency`, `startBalance`, `startDate` and their `cashflow` log), `ta.trades.v2` (futures trades, each with an `accountId`), `ta.ctrades.v3` (crypto trades), `ta.prices.v1` (the last live prices), `ta.settings.v1`, `ta.filters.v1`, `ta.prop.v1` and `ta.view.v1` (the selected account). Schema 2 → 3 only adds `ta.ctrades.v3`. A crypto trade stores `funding` signed (+ paid, − received) and `sizeMode` (`coin`, `quote` or `margin`, so it reopens the way you entered it). A trade entered with the exchange's P&L also has `pnlMode: "exchange"`, `pnl` (the signed realized P&L) and `pnlExFees` (true when the fees still have to come off). These fields are optional, so older trades need no migration. The old `cryptoBePct` setting is ignored and replaced by `cryptoBeMode`, `cryptoBeUsd` and `cryptoBeR`. If you change this layout, bump `STORAGE_SCHEMA` in `app/js/accounts.js`, add the step to `migrateStorage()` and cover it in the tests. Backup files keep `schemaVersion: 2` and add `storageSchema: 3` and `ctrades`, so older builds can still read their futures part.
