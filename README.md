# Little Lion Fund dashboard

The live dashboard for the Little Lion Fund, the student-run investment fund
at State College Area High School. Read [CONTEXT.md](CONTEXT.md) first for
*why* it exists and who it's for.

Plain HTML/CSS/JS with no build step, served by a **Cloudflare Worker** that
also answers every `/api/*` route. Data lives in Upstash Redis. Everything
deployable lives in `Lion/`. Deploy and secrets setup:
[Lion/CLOUDFLARE_SETUP.md](Lion/CLOUDFLARE_SETUP.md).

## Run it on your laptop

**Preview with realistic data (no secrets needed):**

```bash
node Lion/scripts/dev-server.cjs
```

Open http://localhost:5173. Every `/api/*` route is mocked. Fund data
(holdings, cost basis, cash, units, sector targets, unit value history) comes
from `Lion/scripts/dev-fixture.json`, a snapshot of the live spreadsheet.
**Prices are simulated** (pinned to the sheet's current price, its price one
year ago and every real trade price, but made up in between), so never use a
preview chart as real data. The password for every lock is `dev`.

To refresh the snapshot from a newer copy of the spreadsheet:

```bash
python3 Lion/scripts/make_dev_fixture.py "path/to/Little Lion Fund Live Spreadsheet.xlsx"
```

**The real Worker against the real database:** copy `Lion/.dev.vars.example`
to `Lion/.dev.vars`, fill it in, then `cd Lion && npm install && npm run dev`.
This reads and writes the live data.

**Tests:** `cd Lion && npm test`.

## Where things live

| Path | What it is |
|---|---|
| `Lion/public/index.html` | Page shell. Loads the CSS and scripts below, in order. |
| `Lion/public/css/app.css` | The design system: light/dark colour tokens at the top, then layout, components, motion. Change colours only in the token blocks. |
| `Lion/public/js/icons.js` | Bundled [Lucide](https://lucide.dev) icons (ISC licence). `icon('chart-line')`. No icon CDN. |
| `Lion/public/js/util.js` | Formatting, dates, safe HTML escaping, local storage, count-up animation. |
| `Lion/public/js/data.js` | **All data and maths**: loading from `/api`, sectors and benchmarks, positions, totals, realized gains, the time series behind every chart. Also the "never save what didn't load" guard. |
| `Lion/public/js/chart.js` | The chart engine (plain SVG): line chart with crosshair, drag-to-measure, $/% mode, linear/log scale, y-range control, trade markers. Plus sparkline, donut, bar chart. |
| `Lion/public/js/ui.js` | Shared UI: toasts, modals, popovers, lock screen, sortable tables, and `chartCard()`, the full chart panel with range/compare/axis/table controls. |
| `Lion/public/js/views/*.js` | One file per page. Each registers itself in `VIEWS`. (`debrief.js` = Sector debrief.) |
| `Lion/public/js/app.js` | Routing (`#/performance`, `#/stock/AAPL` …), the left navigation rail, theme, ⌘K search, boot and background refresh. |
| `Lion/public/data/` | Built from the myICLUB Transaction Summary by `Lion/scripts/myiclub/` (don't hand-edit): `ledger.json` (every trade, dividend, split and member deposit/withdrawal since 2012), `fund.json` (the fund rebuilt for every trading day), `prices/` (delisted stocks' daily closes). |
| `Lion/src/worker.js` | The Worker: routes `/api/*` to `src/routes/*.js`, runs the daily NAV snapshot (cron). |
| `Lion/src/lib/` | Auth tokens, Redis client, holdings diff, transaction validation (all unit-tested in `Lion/test/`). |
| `Lion/public/logos/` | Company logos (96 px PNG) for the stocks the fund holds or held, listed in `js/logos.js`. Refresh with `python3 Lion/scripts/fetch_logos.py` after buying a new stock. A stock without one gets a coloured letter tile. |
| `Lion/scripts/` | Developer tools (`myiclub/` rebuild, preview server, fixture builder, CI deploy). Not served: only `public/` is. |
| `.github/workflows/` | Tests, deploy, live-site verification, and repair tools (restore holdings, rebuild NAV days). |

### Pages

| Page | Route | Who |
|---|---|---|
| Overview | `#/` | Everyone: fund value, KPIs, performance vs S&P, returns table, holdings heatmap (box = weight, colour = today, 1M, YTD or since bought; by stock or by sector), positions, allocation, movers, recent trades |
| Performance | `#/performance` | Everyone: big chart with all controls, returns vs benchmarks, holdings grid |
| Stock detail | `#/stock/TICKER` | Everyone: price chart with the fund's buy/sell markers, position stats, full trade history. Works for past holdings too |
| Sectors | `#/sectors`, `#/sectors/Name` | Everyone: each sector vs its SPDR sector ETF and vs target weight |
| Sector debrief | `#/debrief/<sector>/<ticker>` | Everyone. Built for the morning meeting. **One at a time**: step through each stock in a sector (↑/↓) while the whole sector stays on screen, weighted by value (weight now vs. target vs. S&P, $ to rebalance, returns vs. the sector ETF, a composition bar sized by each stock's share). **Whole sector (draft)**: the sector's line plus a small chart for every holding on one page. ←/→ change sector; "Present" goes full screen |
| Activity | `#/activity` | Everyone: every trade since 2012, realized gains by year, past holdings, data-quality notes |
| Holdings | `#/holdings` | Managers (password): Add transaction, edit positions, cash and units |
| Weightings | `#/weightings` | Everyone can view sector targets vs actual vs S&P, with $ to rebalance. Editing needs the weightings password. A target can be blank; "Clear all targets" blanks them all, and the site then shows actual vs. S&P only |
| Data | `#/data` | Everyone: the raw numbers behind every chart (the rebuilt daily record, typed-in month-ends next to the rebuilt ones, member deposits and withdrawals, daily snapshots, every trade with its myICLUB page, where each price history comes from, holdings vs. myICLUB, data checks), each downloadable as CSV. Read-only, except that a manager can apply the myICLUB record to Holdings and units from Checks |
| Unit Value | `#/unitvalue` | Everyone can view the official month-end unit value record (flags missing months and likely typos). Adding or correcting months needs the holdings password |

Keyboard: `⌘K` or `/` search, `1`–`9` switch pages, `[` collapse the nav. On Sector debrief: `↑`/`↓` (or `K`/`J`) stocks, `←`/`→` sectors.

Read-only mode is only the visible part of the protection: every write route in `Lion/src/routes/` checks the password token on the server, so nothing can be changed without the password even by calling the API directly.

## API (`Lion/src/routes/`)

| Route | Read | Write (needs a manager token) |
|---|---|---|
| `/api/holdings` | current positions `[{t, n, s, sh, ac, d, vlSafety?, vlTimeliness?}]` | replace all (refuses an empty list; appends a diff to `holdings_log`) |
| `/api/cash` | `{bank, brokerage}` | replace |
| `/api/units` | `{units}` | replace |
| `/api/weightings` | `[{s, p, sp}]` | replace (weightings password) |
| `/api/unitvalue` | `[{d: "M/D/YYYY", u, sp}]` month-end record | replace |
| `/api/transactions` | trades recorded in the app since the import | `{action:'add', txn}` / `{action:'delete', id}` |
| `/api/auth` | — | `POST {pwd, type}` → 12-hour token (`GET ?pwd=` still accepted for the verify workflow) |
| `/api/quote?ticker=` | Finnhub live quote | — |
| `/api/intraday?ticker=&range=1d\|5d` | short-term bars for the 1D / 1W views: 5-min (today) or 15-min (last 5 sessions) from Yahoo Finance. Cached a few minutes in Redis; every copy expires after 24 hours | — |
| `/api/hist?ticker=` | daily closes (Stooq, Yahoo fallback), last good copy kept in Redis | — |
| `/api/nav-history` | daily NAV snapshots written by the cron | correct specific days |
| `/api/holdings-log` | holdings change log | — |

Worker secrets (set in Cloudflare, never in the repo): `HOLDINGS_PWD`,
`WEIGHTINGS_PWD`, `FINNHUB_KEY`, `KV_REST_API_URL` / `KV_REST_API_TOKEN` (or
the `LION_` prefixed versions), `SESSION_SECRET` (recommended).

## Updating the history from myICLUB

The unit value history, Activity, realized gains, past holdings and chart
trade markers all come from the myICLUB **Transaction Summary** export. To
update after new transactions, export a new PDF covering May 2012 to today
and follow `Lion/scripts/myiclub/README.md`. In short:

```bash
MYICLUB_DATE=<date on the PDF> bash Lion/scripts/myiclub/run.sh "Transaction Summary.pdf" /tmp/llf-work
```

Then commit `Lion/public/data/` and deploy. Anything that doesn't add up (in
the PDF itself, or between myICLUB and the app's Holdings, cash, units or
typed-in month-ends) is listed on **Data → Checks**. A manager can bring
Holdings and units in line with myICLUB from there in one step.

Trades recorded with **Holdings → Add transaction** are stored separately in
Redis (`/api/transactions`) and shown alongside the myICLUB history, so a new
export never wipes them. Once a new export includes a trade that was also
recorded in the app, delete the app copy from the Holdings page.

## How the numbers work (worth knowing before changing them)

- **Fund performance** = the unit value **rebuilt for every trading day
  since May 2012** from the myICLUB record: the shares held that day (every
  buy, sale, reinvested dividend and split) × that day's close, plus cash,
  ÷ units outstanding (every member deposit and withdrawal). It includes
  cash, fees and every past holding, so the returns table, "Since 2012" and
  every performance chart use it. It matches the spreadsheet's month-ends
  to a median 0.02%. Where a typed-in month-end differs by more than 1%
  (Oct 2025 $67.88 vs. $59.40 rebuilt, for example), the rebuilt value is
  used and the month is listed on Data → Checks.
- **After the myICLUB export date** the line continues from the daily
  snapshots, chained by their day-to-day change (`chainNav()`), and ends at
  today's live value.
- **Units outstanding** = myICLUB's member record (3,869.487092 as of
  12/7/2026), unless a manager has saved a units count on Holdings since that
  export (for a deposit recorded after it).
- **Returns table** shows the total return for each period and, for periods
  over a year, the compounded rate per year under it.
- **"Today's holdings (what-if)"** re-prices the current portfolio back in
  time. Over long ranges it's hindsight (everything sold along the way, and
  the cash, is left out), so it's labelled as a what-if and warns past a year.
  See `docs/numbers-review-2026-11.md`.
- **Holdings line, %** = time-weighted return of *today's* holdings: a new
  purchase adds value but not "performance", so the line doesn't jump when
  cash is invested. **Holdings line, $** = market value of today's holdings
  from each purchase date. "Purchase date" = when the current position was
  bought according to the trade history (MCK: Mar 2026, after a sale in
  Feb), used only when the trade history's share count agrees with Holdings. That one does step up at purchases, and it says so.
- **Benchmarks** are ETFs (SPY, QQQ, DIA, IWM, VTI, sector SPDRs), price
  return only (no dividends), always drawn from their own daily closes, never
  resampled onto the main line's dates. In $ mode they're rebased to the main
  line's starting value; in % mode everything starts at 0%. One y-axis, always.
- **Every compared line starts on the main line's first date**, from its own
  close on that date (or the last close before it, never after):
  `alignSeries()` in `chart.js`. The chart, the legend %, the table and
  drag-to-measure all use that same window. Tooltips and measuring read each
  line's value on that date or the last one before it, never a later one.
- **Monthly windows** start on the recorded month-end nearest the range start
  (`nearestPoint()`), in both the unit value chart and the returns table.
- **Gaps in the data** (a step much longer than the series' usual spacing,
  e.g. months with no unit value recorded) are drawn as a faint dashed line and
  named under the chart, so a straight line never stands in for missing data.
- The chart and series maths is unit-tested against hand-computed answers
  (`Lion/test/chartMath.test.js`, which runs the real browser files).
- **Matches the live spreadsheet.** Portfolio weight = market value ÷
  invested total (cash excluded). "Annual %" = total % gain ÷ (days held ÷
  360), the formula behind the sheet's "Annual % Gain or Loss" column. It's a
  simple average, not compounded; the stock page shows the compounded rate
  next to it. Weightings' "Target $" and "To rebalance" are the sheet's
  "Proposed $" and "Change $".
- **Past holdings** = tickers the trade history shows being sold. A ticker
  bought, never sold and missing from Holdings is a data check, not a sale.
- **Daily snapshot**: if a quote fails, the stock is valued at its last good
  price (`nav_last_prices` in Redis), never $0.
- **"Since 2012"** compares today's live unit value with the first recorded
  month (May 2012). The ROI tab in the spreadsheet uses a different method
  (gain ÷ weighted invested capital ÷ years), so its "annualized" figure is
  much higher than the compounded one here. Neither is wrong; they answer
  different questions.
- **Price histories** come from Stooq, then Yahoo, and the last good copy
  is kept in Redis. A download is only accepted if it reaches the last few
  days (a source once served an S&P file that stopped in mid-October). If
  every source is behind, charts say "thru <date>" on that line and the
  returns table shows "prices thru <date>" instead of a wrong number. To
  preview that state: `STALE=SPY node Lion/scripts/dev-server.cjs`.
- **1D and 1W views** use short-term prices (5- or 15-minute bars, regular
  hours, shown in New York time) and squeeze out nights and weekends. On 1D the
  previous close is the starting point, so % change matches the day change
  elsewhere. These prices are never kept: Redis copies expire within a day.
  The unit value (monthly) has no 1D/1W view.
- **Dividends** come from myICLUB as recorded: reinvested ones add shares
  (marked "reinvested" in Activity), cash ones add cash. Chart markers and the
  Trades tab show the shares and price as traded. Markers also give the
  split-adjusted equivalent, because charts are drawn split-adjusted.
- **Sector debrief**: a stock is compared with the market's sector ETF
  (blended equally when a sector maps to two, e.g. XLE + XLU) and,
  separately, with the fund's *other* holdings in that sector. Never with a
  line that includes the stock itself: that line would just track the stock.
