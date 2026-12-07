// ---------------------------------------------------------------------------
// data.js — everything the views read: app state, loading from /api, the
// imported trade ledger, benchmarks, and the derived numbers (positions,
// totals, returns, realized gains). Views never fetch on their own; they
// call these functions.
// ---------------------------------------------------------------------------

// Sector colours avoid the red and green hue bands on purpose: a red or
// green sector line would read as "losing/making money" regardless of its
// real trend. `etf` = the SPDR sector fund used as that sector's benchmark.
const SECTORS = {
  'Information Technology': { color: '#3b82f6', etf: ['XLK'], short: 'Tech' },
  'Communication Services': { color: '#8b5cf6', etf: ['XLC'], short: 'Comm.' },
  'Consumer Staples': { color: '#eab308', etf: ['XLP'], short: 'Staples' },
  'Consumer Discretionary': { color: '#f97316', etf: ['XLY'], short: 'Discretionary' },
  'Health Care': { color: '#d946ef', etf: ['XLV'], short: 'Health Care' },
  'Industrials': { color: '#06b6d4', etf: ['XLI'], short: 'Industrials' },
  'Financials': { color: '#0ea5e9', etf: ['XLF'], short: 'Financials' },
  'Energy + Utilities': { color: '#14b8a6', etf: ['XLE', 'XLU'], short: 'Energy + Util.' },
};
const sectorColor = s => (SECTORS[s] || { color: '#94a3b8' }).color;

// Benchmarks offered in every "Compare" picker. All are ETFs (so they come
// from the same /api/hist price source as holdings) and are price return,
// i.e. dividends not included — said so in the UI wherever returns show.
const BENCHMARKS = {
  SPY: { name: 'S&P 500', group: 'Market' },
  QQQ: { name: 'Nasdaq-100', group: 'Market' },
  DIA: { name: 'Dow Jones', group: 'Market' },
  IWM: { name: 'Russell 2000', group: 'Market' },
  VTI: { name: 'Total US Market', group: 'Market' },
  XLK: { name: 'Technology (XLK)', group: 'Sector' },
  XLC: { name: 'Communication (XLC)', group: 'Sector' },
  XLP: { name: 'Consumer Staples (XLP)', group: 'Sector' },
  XLY: { name: 'Consumer Discr. (XLY)', group: 'Sector' },
  XLV: { name: 'Health Care (XLV)', group: 'Sector' },
  XLI: { name: 'Industrials (XLI)', group: 'Sector' },
  XLF: { name: 'Financials (XLF)', group: 'Sector' },
  XLE: { name: 'Energy (XLE)', group: 'Sector' },
  XLU: { name: 'Utilities (XLU)', group: 'Sector' },
};
const benchName = t => (BENCHMARKS[t] ? BENCHMARKS[t].name : t);

// Old tickers in the ledger → the symbol their price history lives under now.
const TICKER_ALIASES = { FB: 'META', PCLN: 'BKNG', KFT: 'MDLZ', GOOGL: 'GOOGL' };

const DEFAULT_UNITS = 4111.03;
// A sector target can be left blank ("not set"). When every target is blank,
// targets are paused: the site shows actual vs. S&P weights only, with no
// target ticks, drift or rebalancing amounts.
const targetOf = w => (w && w.p != null && w.p !== '' && isFinite(+w.p) ? +w.p : null);
const targetsSet = () => (S.weightings || []).some(w => targetOf(w) != null);
// Units outstanding. The myICLUB member record (deposits and withdrawals,
// with the units each one bought or redeemed) is the official count, so it
// wins over the number saved in the app, unless the app's number was saved
// after that record was exported (e.g. a new deposit entered since).
function fundUnits() {
  const L = S.ledger;
  if (L && L.units > 0 && !(S.unitsAsOf && S.unitsAsOf > L.generated)) return L.units;
  return S.units;
}
const unitsSource = () => (fundUnits() === S.units && !(S.ledger?.units === S.units) ? 'app' : 'myICLUB');
const S = {
  hold: [], cashBank: 0, cashBrok: 0, units: DEFAULT_UNITS, unitsAsOf: null, weightings: [], uv: [],
  fundDaily: null, navDaily: [],
  prices: {}, hist: {}, histErr: {}, ledger: null, added: [],
  auth: { holdings: null, weightings: null },
  lastUpdate: null, offline: false, loadingHist: false,
  // Set only once each record has actually been read from the server. Saves
  // are refused until then: a failed load leaves empty defaults behind, and
  // saving those would overwrite the real data (this wiped all 25 holdings
  // once, on 2026-09-24). Data painted from the local cache doesn't count.
  loaded: { holdings: false, cash: false, weightings: false, unitvalue: false, units: false },
};
// Unlocks survive a page refresh within the same tab (the server token
// itself expires after 12 hours).
try { Object.assign(S.auth, JSON.parse(sessionStorage.getItem('llf_auth') || '{}')); } catch (e) { }
const isUnlocked = scope => !!S.auth[scope === 'unitvalue' ? 'holdings' : scope];

// ---------------------------------------------------------------- fetching
async function fetchJSON(url, { timeout = 10000, ...opts } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { cache: 'no-store', ...opts, signal: ctl.signal });
    if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(timer); }
}

async function parallelLimit(items, limit, fn) {
  let i = 0;
  const worker = async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// Core fund records: small, fast, needed before anything can render.
async function loadCore() {
  const get = (u, fb) => fetchJSON(u).catch(e => { console.warn(e); S.offline = true; return fb; });
  const [hold, cash, w, uv, units, added, ledger, fund, nav] = await Promise.all([
    get('/api/holdings', null), get('/api/cash', null), get('/api/weightings', null),
    get('/api/unitvalue', null), get('/api/units', null), get('/api/transactions', null),
    S.ledger ? Promise.resolve(S.ledger) : fetchJSON('/data/ledger.json', { cache: 'default' }).catch(() => null),
    S.fundDaily ? Promise.resolve(null) : fetchJSON('/data/fund.json', { cache: 'default' }).catch(() => null),
    fetchJSON('/api/nav-history').catch(() => null),
  ]);
  if (Array.isArray(hold)) { S.hold = hold; S.loaded.holdings = true; }
  if (cash && typeof cash === 'object' && !cash.error) { S.cashBank = +cash.bank || 0; S.cashBrok = +cash.brokerage || 0; S.loaded.cash = true; }
  if (Array.isArray(w)) { S.weightings = w; S.loaded.weightings = true; }
  if (Array.isArray(uv)) { if (uv.length) S.uv = uv; S.loaded.unitvalue = true; }
  if (units && units.units > 0) { S.units = units.units; S.unitsAsOf = units.asOf || null; S.loaded.units = true; }
  if (Array.isArray(added)) S.added = added;
  if (ledger && Array.isArray(ledger.txns)) S.ledger = ledger;
  if (fund && Array.isArray(fund.rows)) S.fundDaily = fund;
  if (Array.isArray(nav)) S.navDaily = nav.filter(r => r && r.date && r.totalEquity > 0 && r.unitValue > 0).sort((a, b) => a.date.localeCompare(b.date));
  invalidate();
}

async function loadQuote(t) {
  try {
    const d = await fetchJSON(`/api/quote?ticker=${encodeURIComponent(t)}`, { timeout: 7000 });
    if (d && d.c > 0) { S.prices[t] = { c: d.c, pc: d.pc || d.c, hi: d.h, lo: d.l }; return true; }
  } catch (e) { }
  return false;
}
async function loadQuotes(onProgress) {
  let done = 0;
  await parallelLimit(S.hold.map(h => h.t), 5, async t => { await loadQuote(t); done++; onProgress && onProgress(done, S.hold.length); });
  invalidate();
}

// Price history, fetched once per ticker per page load and shared by every
// chart. Returns [{date, close}] or null. Concurrent callers share one request.
const _histInflight = {};
function getHist(t) {
  t = TICKER_ALIASES[t] || t;
  if (S.hist[t]) return Promise.resolve(S.hist[t]);
  // Don't hammer a ticker with no data, but do try again after a minute: a
  // slow first load must not leave a benchmark blank for the whole visit.
  if (S.histErr[t] && Date.now() - S.histErr[t] < 60000) return Promise.resolve(null);
  if (_histInflight[t]) return _histInflight[t];
  // Delisted stocks (and old symbols that now belong to another company)
  // can't come from the live feed: their history ships with the site.
  const stat = `/data/prices/${encodeURIComponent(t)}.json`;
  const live = `/api/hist?ticker=${encodeURIComponent(t)}`;
  const ok = d => Array.isArray(d) && d.length > 5;
  const first = staticPrices(t) ? stat : live;
  return (_histInflight[t] = fetchJSON(first, { timeout: 20000, cache: 'default' })
    .catch(() => null)
    .then(d => (ok(d) || first === stat ? d : fetchJSON(stat, { cache: 'default' }).catch(() => null)))
    .then(d => {
      if (ok(d)) { S.hist[t] = d; invalidate(true); return d; }
      S.histErr[t] = Date.now(); return null;
    })
    .finally(() => { delete _histInflight[t]; }));
}
const histOf = t => S.hist[TICKER_ALIASES[t] || t] || null;
const staticPrices = t => !!S.ledger?.priceSources?.[t]?.static;
const priceSource = t => S.ledger?.priceSources?.[TICKER_ALIASES[t] || t] || null;

async function loadAllHist(onProgress) {
  S.loadingHist = true;
  let done = 0;
  const tickers = S.hold.map(h => h.t);
  await parallelLimit(tickers, 5, async t => { await getHist(t); done++; onProgress && onProgress(done, tickers.length); });
  S.loadingHist = false;
}

// ---- writes (only ever triggered by an explicit manager action) ----
function authHeaders(scope) {
  const h = { 'Content-Type': 'application/json' };
  if (S.auth[scope]) h.Authorization = 'Bearer ' + S.auth[scope];
  return h;
}
// Returns the server's JSON on success, null on failure. The reason for the
// last failure is kept in api.lastError so the UI can say what went wrong.
async function post(url, scope, body, needs) {
  api.lastError = null;
  if (needs && !S.loaded[needs]) {
    api.lastError = `Not saved: the ${needs === 'unitvalue' ? 'unit value history' : needs} didn't load from the server, so saving now could overwrite the real data. Reload the page and try again.`;
    return null;
  }
  try {
    const r = await fetch(url, { method: 'POST', headers: authHeaders(scope), body: JSON.stringify(body) });
    if (r.status === 401) { S.auth[scope] = null; persistAuth(); api.lastError = 'Your manager session expired. Unlock again and retry.'; return null; }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { api.lastError = d.error || `Save failed (HTTP ${r.status})`; return null; }
    return d || {};
  } catch (e) { api.lastError = 'Could not reach the server. Check your connection.'; return null; }
}
const saveError = () => api.lastError || 'Save failed';
const api = {
  lastError: null,
  saveHoldings: () => post('/api/holdings', 'holdings', S.hold, 'holdings'),
  saveCash: () => post('/api/cash', 'holdings', { bank: S.cashBank, brokerage: S.cashBrok }, 'cash'),
  saveUnits: () => post('/api/units', 'holdings', { units: S.units, asOf: S.unitsAsOf || dt.today() }, 'units'),
  saveUV: () => post('/api/unitvalue', 'holdings', S.uv, 'unitvalue'),
  saveWeightings: () => post('/api/weightings', 'weightings', S.weightings.map(({ s, p, sp }) => ({ s, p, sp })), 'weightings'),
  addTxn: txn => post('/api/transactions', 'holdings', { action: 'add', txn }),
  deleteTxn: id => post('/api/transactions', 'holdings', { action: 'delete', id }),
};
function persistAuth() { try { sessionStorage.setItem('llf_auth', JSON.stringify(S.auth)); } catch (e) { } }
async function unlock(type, pwd) {
  try {
    const r = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd, type }) });
    const d = await r.json();
    if (!d.ok) return false;
    S.auth[type === 'weightings' ? 'weightings' : 'holdings'] = d.token;
    persistAuth();
    return true;
  } catch (e) { return false; }
}
function lockAll() { S.auth = { holdings: null, weightings: null }; persistAuth(); }

// ---- instant repaint cache: last good state, so a reload paints at once ----
const SNAP_KEY = 'llf_snapshot_v2';
function saveSnapshot() {
  store.set(SNAP_KEY, { ts: Date.now(), hold: S.hold, cashBank: S.cashBank, cashBrok: S.cashBrok, units: S.units, unitsAsOf: S.unitsAsOf,
    weightings: S.weightings, uv: S.uv, prices: S.prices, added: S.added });
}
function loadSnapshot() {
  const s = store.get(SNAP_KEY);
  if (!s || Date.now() - s.ts > 24 * 3600 * 1000) return false;
  Object.assign(S, { hold: s.hold || [], cashBank: s.cashBank || 0, cashBrok: s.cashBrok || 0, units: s.units || DEFAULT_UNITS, unitsAsOf: s.unitsAsOf || null,
    weightings: s.weightings || [], uv: s.uv || [], prices: s.prices || {}, added: s.added || [] });
  S.lastUpdate = new Date(s.ts);
  invalidate();
  return true;
}

// ------------------------------------------------------------ derived data
// Memoised per "data version": anything that changes inputs calls
// invalidate(), and every derived getter recomputes lazily on next read.
let _ver = 0, _memo = {};
const histListeners = new Set();
function invalidate(histOnly) {
  _ver++; _memo = {};
  if (histOnly) histListeners.forEach(fn => fn());
}
function memo(key, fn) { return key in _memo ? _memo[key] : (_memo[key] = fn()); }

function positions() {
  return memo('pos', () => {
    // Portfolio weight = share of invested money (cash excluded), the same
    // as the fund's spreadsheet ("Portfolio Weight" column on the LLF tab).
    const eq = S.hold.reduce((s, h) => s + (S.prices[h.t]?.c || 0) * h.sh, 0);
    return S.hold.map(h => {
      const q = S.prices[h.t] || {};
      const price = q.c || 0, pc = q.pc || price;
      const val = price * h.sh, cost = h.ac * h.sh;
      const held = h.d ? dt.days(h.d, dt.today()) : null;
      const out = {
        ...h, price, pc, val, cost, pnl: val - cost, pnlPct: cost ? (val - cost) / cost * 100 : 0,
        dayChg: (price - pc) * h.sh, dayPct: pc ? (price - pc) / pc * 100 : 0,
        weight: eq ? val / eq * 100 : 0, held, hasPrice: price > 0, since: heldSince(h),
      };
      // "Annual %" exactly as the fund spreadsheet computes it: total % gain
      // divided by years held, counting a year as 360 days. It's a simple
      // average, not compounded, so it reads high for long-held winners.
      out.annual = price > 0 && cost > 0 && held > 0 ? out.pnlPct / (held / 360) : null;
      // Compounded (CAGR), shown alongside on the stock page after a full year.
      out.cagr = price > 0 && cost > 0 && held >= 365 ? (Math.pow(val / cost, 365 / held) - 1) * 100 : null;
      out.ttm = trailingReturn(h.t, price, 12);
      return out;
    });
  });
}
function trailingReturn(t, price, months) {
  const h = histOf(t);
  if (!h || !price) return null;
  const target = dt.addMonths(h[h.length - 1].date, -months);
  const i = bisectDate(h, target, 'date');
  if (i < 0 || dt.days(h[i].date, target) > 7) return null; // not enough history
  return (price - h[i].close) / h[i].close * 100;
}
function totals() {
  return memo('tot', () => {
    const pos = positions();
    const equity = pos.reduce((s, p) => s + p.val, 0);
    const cost = pos.reduce((s, p) => s + p.cost, 0);
    const day = pos.reduce((s, p) => s + p.dayChg, 0);
    const prevEquity = pos.reduce((s, p) => s + p.pc * p.sh, 0);
    const cash = S.cashBank + S.cashBrok;
    const total = equity + cash;
    return {
      equity, cost, cash, total, pnl: equity - cost, pnlPct: cost ? (equity - cost) / cost * 100 : 0,
      day, dayPct: prevEquity ? day / (prevEquity + cash) * 100 : 0, unit: fundUnits() ? total / fundUnits() : 0, units: fundUnits(),
      priced: pos.filter(p => p.hasPrice).length, count: pos.length,
    };
  });
}
function bySector() {
  return memo('sec', () => {
    const t = totals(), out = {};
    for (const p of positions()) {
      const k = p.s || 'Other';
      const o = out[k] || (out[k] = { s: k, val: 0, cost: 0, day: 0, n: 0, pos: [] });
      o.val += p.val; o.cost += p.cost; o.day += p.dayChg; o.n++; o.pos.push(p);
    }
    return Object.values(out).map(o => ({ ...o, pnl: o.val - o.cost, pnlPct: o.cost ? (o.val - o.cost) / o.cost * 100 : 0,
      weight: t.equity ? o.val / t.equity * 100 : 0 })).sort((a, b) => b.val - a.val);
  });
}

// ---- transactions: imported ledger + trades added in the app ----
function allTxns() {
  return memo('txns', () => {
    const base = (S.ledger?.txns || []).map(x => ({ ...x, src: 'ledger' }));
    const added = (S.added || []).map(x => ({ ...x, src: 'app' }));
    const all = base.concat(added);
    // Reinvested dividends are marked in the myICLUB record itself (drip).
    all.sort((a, b) => (a.d || '').localeCompare(b.d || '') || (+a.id || 0) - (+b.id || 0));
    return all.reverse(); // newest first
  });
}
// How many of today's shares one share bought on date d became, from the
// split records (AAPL bought in 2012 = 28 shares today after 7:1 and 4:1).
// Price charts are split-adjusted; trades are recorded as they happened.
function splitFactorAfter(t, d) {
  let f = 1;
  for (const x of S.ledger?.txns || []) {
    if (x.type !== 'split' || x.t !== t || !(x.d > d) || !x.ratio) continue;
    const [a, b] = String(x.ratio).split(':').map(Number);
    if (a > 0 && b > 0) f *= a / b;
  }
  return f;
}
// "Bought 6.24 sh @ $578.63 (= 174.66 sh @ $20.66 split-adjusted)"
function tradeText(x) {
  const verb = x.type === 'buy' ? (x.drip ? 'Reinvested' : 'Bought') : 'Sold';
  const f = splitFactorAfter(TICKER_ALIASES[x.t] || x.t, x.d);
  const adj = f !== 1 && x.px ? ` (= ${fmt.shares(x.sh * f)} sh @ ${fmt.usd(x.px / f)} split-adjusted)` : '';
  return `${verb} ${fmt.shares(x.sh)} sh${x.px ? ' @ ' + fmt.usd(x.px) : ''}${adj}`;
}
function txnsFor(t) { return allTxns().filter(x => x.t === t || TICKER_ALIASES[x.t] === t); }

function realized() {
  return memo('realized', () => {
    const years = {};
    let all = 0, st = 0, lt = 0, proceeds = 0;
    for (const x of allTxns()) {
      if (x.type !== 'sell' || x.gain == null) continue;
      const y = x.d.slice(0, 4);
      const o = years[y] || (years[y] = { y, gain: 0, st: 0, lt: 0, n: 0, proceeds: 0 });
      o.gain += x.gain; o.n++; o.proceeds += x.amt || 0;
      // App-added sells don't know their lots; count them as short-term
      // unless the matching position was held more than a year.
      o.st += x.st ?? x.gain; o.lt += x.lt ?? 0;
      all += x.gain; st += x.st ?? x.gain; lt += x.lt ?? 0; proceeds += x.amt || 0;
    }
    const list = Object.values(years).sort((a, b) => a.y.localeCompare(b.y));
    const ytd = years[dt.today().slice(0, 4)]?.gain || 0;
    return { years: list, all, st, lt, proceeds, ytd };
  });
}

// Closed positions = tickers the fund no longer holds AND that the trade
// history shows being sold. A ticker that was bought, never sold and isn't in
// current holdings is NOT a past holding: it's a gap between the two records
// (see holdingChecks), so it's never shown as "sold for $0".
function pastHoldings() {
  return memo('past', () => pastAll().filter(o => o.sells));
}
function pastAll() {
  return memo('pastAll', () => {
    const cur = new Set(S.hold.map(h => h.t));
    const m = {};
    for (const x of allTxns()) {
      if (!x.t || cur.has(x.t) || cur.has(TICKER_ALIASES[x.t])) continue;
      const o = m[x.t] || (m[x.t] = { t: x.t, first: x.d, last: x.d, invested: 0, proceeds: 0, gain: 0, buys: 0, sells: 0, missing: false });
      if (x.d && x.d < o.first) o.first = x.d;
      if (x.d && x.d > o.last) o.last = x.d;
      if (x.type === 'buy') { o.invested += x.amt || 0; o.buys++; }
      if (x.type === 'sell') { o.proceeds += x.amt || 0; o.gain += x.gain || 0; o.sells++; if (x.noPx) o.missing = true; }
      if (x.type === 'merger' && x.sh < 0) o.sells++; // shares converted away in a merger count as closing it
    }
    return Object.values(m).filter(o => o.buys || o.sells).map(o => ({ ...o, ret: o.invested ? o.gain / o.invested * 100 : null }))
      .sort((a, b) => b.last.localeCompare(a.last));
  });
}

// Where the current position in a ticker started, according to the trade
// history: the first buy after the last sale that emptied it. (MCK was sold
// in Feb 2026 and bought back in March, so its position starts in March,
// whatever an older "purchase date" says.)
function ledgerPositions() {
  return memo('ledgerPos', () => {
    const m = {};
    const list = [...allTxns()].reverse(); // oldest first
    for (const x of list) {
      const t = TICKER_ALIASES[x.t] || x.t;
      if (!t) continue;
      // Splits, spinoffs and mergers change the share count (x.sh = shares added or removed).
      if (x.type === 'split' || x.type === 'spinoff' || x.type === 'merger') {
        if (!x.sh) continue;
        const o = m[t] || (m[t] = { t, open: 0, since: null, lastBuy: null, buys: 0, sells: 0 });
        if (o.open <= 0.0001 && x.sh > 0 && x.type !== 'split') { o.since = x.d; o.buys++; }
        o.open = Math.max(0, o.open + x.sh);
        continue;
      }
      if (x.type !== 'buy' && x.type !== 'sell') continue;
      const o = m[t] || (m[t] = { t, open: 0, since: null, lastBuy: null, buys: 0, sells: 0 });
      if (x.type === 'buy' && x.drip) { o.open += x.sh || 0; continue; } // reinvested dividend
      if (x.type === 'buy') {
        if (o.open <= 0.05 || !o.since) o.since = x.d;
        o.open += x.sh || 0; o.lastBuy = x.d; o.buys++;
      } else {
        const before = o.open;
        o.open -= x.sh || 0; o.sells++;
        if (o.open < 0.05 || o.open < before * 0.01) { o.open = 0; o.since = null; }
      }
    }
    return m;
  });
}

// Disagreements between current Holdings and the trade history, so a gap in
// one record is shown instead of quietly turning into a wrong number.
function holdingChecks() {
  return memo('checks', () => {
    if (!S.ledger) return [];
    const out = [];
    const lp = ledgerPositions();
    for (const o of pastAll()) {
      if (o.sells) continue;
      const recent = o.last >= dt.addMonths(dt.today(), -24);
      out.push({ t: o.t, kind: 'not-held', recent, d: o.last,
        msg: `${o.t}: bought ${dt.long(o.last)} (${fmt.usd(o.invested, 0)}), no sale on record, but not in current Holdings.` +
          (recent ? ' If the fund still owns it, add it on the Holdings page (or use Sync on this page); if it was sold, the sale is missing from myICLUB.' : ' Probably sold, merged or spun off without a sale in myICLUB.') });
    }
    for (const h of S.hold) {
      const o = lp[TICKER_ALIASES[h.t] || h.t];
      if (!o || !o.buys) { out.push({ t: h.t, kind: 'no-trades', msg: `${h.t}: in current Holdings but there's no purchase of it in myICLUB.` }); continue; }
      if (Math.abs(o.open - h.sh) > Math.max(0.02, h.sh * 0.01))
        out.push({ t: h.t, kind: 'shares',
          msg: `${h.t}: Holdings has ${fmt.shares(h.sh)} shares; myICLUB adds up to ${fmt.shares(o.open)}. Holdings is used for today's value; Sync on this page fixes it.` });
      else if (h.d && o.since && Math.abs(dt.days(h.d, o.since)) > 31)
        out.push({ t: h.t, kind: 'date', d: o.since,
          msg: `${h.t}: Holdings says purchased ${dt.long(h.d)}; myICLUB says the current position was bought ${dt.long(o.since)}. Charts use the myICLUB date.` });
    }
    return out;
  });
}
// What would change to bring the app's Holdings and unit count in line with
// the myICLUB record (positions as of the export). Shares only: names,
// sectors and average costs typed in the app are kept. A stock the app
// doesn't have yet is added with its cost from the record; one the record
// shows as sold out is removed. Applied only by a manager (Data → Checks).
const NEW_HOLDING_SECTOR = { RKLB: 'Industrials' };
function syncPlan() {
  const L = S.ledger;
  if (!L?.positions || !S.loaded.holdings) return null;
  const pos = L.positions, lp = ledgerPositions();
  const changes = [], next = [];
  for (const h of S.hold) {
    const t = TICKER_ALIASES[h.t] || h.t, sh = pos[t];
    if (sh == null) { changes.push({ t: h.t, kind: 'remove', msg: `Remove ${h.t} (${fmt.shares(h.sh)} sh in the app): myICLUB shows it sold.` }); continue; }
    if (Math.abs(sh - h.sh) > 0.00005) changes.push({ t: h.t, kind: 'shares', msg: `${h.t}: ${fmt.shares(h.sh)} → ${fmt.shares(sh)} shares` });
    next.push({ ...h, sh });
  }
  for (const [t, sh] of Object.entries(pos)) {
    if (S.hold.some(h => (TICKER_ALIASES[h.t] || h.t) === t)) continue;
    const since = lp[t]?.since || null;
    const cost = (L.txns || []).filter(x => x.t === t && x.type === 'buy' && (!since || x.d >= since)).reduce((a, x) => a + (x.amt || 0), 0);
    const h = { t, n: (L.securities?.[t]?.name || t).replace(/\s+(Inc|Corp|Co|Ltd|USA Inc)\.?$/i, ''), sh, ac: +(cost / sh).toFixed(4), s: NEW_HOLDING_SECTOR[t] || 'Industrials', d: since };
    next.push(h);
    changes.push({ t, kind: 'add', msg: `Add ${t}: ${fmt.shares(sh)} sh, avg cost ${fmt.usd(h.ac)}, bought ${since ? dt.long(since) : '—'} (sector: ${h.s}; change it on Holdings if needed)` });
  }
  const unitsOff = Math.abs((S.units || 0) - L.units) > 0.0005;
  if (unitsOff) changes.push({ kind: 'units', msg: `Units outstanding: ${fmt.shares(S.units)} → ${fmt.shares(L.units)} (sum of every deposit and withdrawal in myICLUB)` });
  return { changes, next, units: L.units, unitsOff };
}
async function applySync(plan) {
  const prev = { hold: S.hold, units: S.units, asOf: S.unitsAsOf };
  S.hold = plan.next; invalidate();
  if (!await api.saveHoldings()) { S.hold = prev.hold; invalidate(); return false; }
  if (plan.unitsOff) {
    S.units = plan.units; S.unitsAsOf = dt.today(); invalidate();
    // Holdings are already saved; only the units roll back.
    if (!await api.saveUnits()) { S.units = prev.units; S.unitsAsOf = prev.asOf; invalidate(); return false; }
  }
  return true;
}
// The date the current position started: trade history first, Holdings' own
// date as the fallback.
// Only trusted when the trade history's share count matches Holdings (CCJ's
// history is missing a sale, so its own date is kept).
function heldSince(h) {
  const o = S.ledger && ledgerPositions()[TICKER_ALIASES[h.t] || h.t];
  const agrees = o && o.since && Math.abs(o.open - h.sh) <= Math.max(0.02, h.sh * 0.01);
  return (agrees && o.since) || h.d || null;
}

// ---- time series for charts. A series is [{d:'YYYY-MM-DD', v:number}] ----

// The fund's real, hand-recorded month-end unit value since 2012. This is the
// honest long-run performance record: it includes cash, fees, and every past
// holding, which a re-pricing of today's holdings can't.
// The daily job also keeps the current month's row up to date, dated at the
// month's last day; that row is re-dated to today so nothing claims a future
// date. When every holding has a live price, today's live unit value is
// added as the latest point, so "since inception" is always current.
// Month-end rows that jump more than 10% and fall back more than 10% the
// next month (Oct 2025: $58.12 → $67.88 → $58.12). Almost certainly typos, so
// they're left out of every return and chart and flagged on the Unit Value
// page until someone corrects them.
function uvSpikes() {
  return memo('uvSpikes', () => {
    const rows = S.uv.map(r => ({ d: dt.fromMDY(r.d), u: r.u })).filter(r => r.u > 0).sort((a, b) => a.d.localeCompare(b.d));
    const out = [];
    rows.forEach((r, k) => {
      const a = rows[k - 1], b = rows[k + 1];
      if (!a || !b) return;
      const up = r.u / a.u - 1, back = b.u / r.u - 1;
      if (Math.abs(up) > 0.1 && Math.abs(back) > 0.1 && Math.sign(up) !== Math.sign(back)) out.push(r);
    });
    return out;
  });
}
function fundSeries() {
  return memo('fund', () => {
    const today = dt.today();
    const t = totals();
    let s;
    if (S.fundDaily?.rows?.length) {
      // Daily unit value rebuilt from the myICLUB transaction record (every
      // trade, dividend, deposit and withdrawal since May 2012, valued at each
      // day's closing prices). Checked against the recorded month-ends.
      s = S.fundDaily.rows.map(r => ({ d: r[0], v: r[1] }));
      // After that record ends, continue with the app's own daily snapshots,
      // chained by their day-to-day change (see chainNav) so a difference in
      // cash or unit count between the two records can't show up as a jump.
      const tail = chainNav(s[s.length - 1]);
      s = s.concat(tail);
      const last = s[s.length - 1];
      const anchorNav = S.navDaily.length ? S.navDaily[S.navDaily.length - 1] : null;
      if (t.count && t.priced === t.count && t.total > 0 && anchorNav && last.d < today && anchorNav.date === (tail.length ? tail[tail.length - 1].d : last.d)) {
        s.push({ d: today, v: +(last.v * t.total / anchorNav.totalEquity).toFixed(4), live: true });
      }
      return s;
    }
    // Fallback (static record not loaded): the hand-recorded month-ends.
    const skip = new Set(uvSpikes().map(r => r.d));
    s = S.uv.map(r => ({ d: dt.fromMDY(r.d), v: r.u })).filter(p => p.v > 0 && !skip.has(p.d))
      .map(p => (p.d > today ? { ...p, d: today } : p)).sort((a, b) => a.d.localeCompare(b.d));
    if (s.length && t.count && t.priced === t.count && t.unit > 0) {
      const last = s[s.length - 1];
      if (last.d < today) s.push({ d: today, v: +t.unit.toFixed(4), live: true });
      else s[s.length - 1] = { d: today, v: +t.unit.toFixed(4), live: true };
    }
    return s;
  });
}
// Daily snapshots after `anchor` (the last day of the rebuilt record), as unit
// values continuing from it. Each day moves by the snapshot's own unit value
// change. On a day the unit count changes by a lot (a correction of the count,
// not a deposit) the move is taken from total value instead.
// The rebuilt daily unit value on a date (or the last trading day before it).
// The rebuilt record's row for a day (the latest trading day on or before it):
// {d, uv, nav, cash, units}. Null outside the record.
function fundAt(iso) {
  const rows = S.fundDaily?.rows; if (!rows?.length || iso < rows[0][0] || dt.days(rows[rows.length - 1][0], iso) > 5) return null;
  let lo = 0, hi = rows.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (rows[m][0] <= iso) lo = m; else hi = m - 1; }
  const r = rows[lo]; return { d: r[0], uv: r[1], nav: r[2], cash: r[3], units: r[4] };
}
const rebuiltAt = iso => fundAt(iso)?.uv ?? null;
function chainNav(anchor) {
  const nav = S.navDaily;
  // Start from the snapshot on the record's last day (or the latest one in the
  // few days before it, if that day's snapshot is missing).
  let i0 = -1;
  for (let i = 0; i < nav.length && nav[i].date <= anchor.d; i++) i0 = i;
  if (i0 < 0 || dt.days(nav[i0].date, anchor.d) > 5) return [];
  const out = []; let v = anchor.v;
  for (let i = i0 + 1; i < nav.length; i++) {
    const a = nav[i - 1], b = nav[i];
    if (b.date <= anchor.d) continue;
    const ua = a.totalEquity / a.unitValue, ub = b.totalEquity / b.unitValue;
    const r = Math.abs(ub / ua - 1) > 0.02 ? b.totalEquity / a.totalEquity : b.unitValue / a.unitValue;
    v *= r;
    out.push({ d: b.date, v: +v.toFixed(4) });
  }
  return out;
}
function priceSeries(t) {
  const h = histOf(t);
  return h ? h.map(x => ({ d: x.date, v: x.close })) : null;
}

// Value of a set of holdings over time, using TODAY's share counts from each
// holding's purchase date onward. Each holding's last known price is carried
// forward over dates its feed hasn't caught up on, so a lagging feed doesn't
// read as a crash. The full calendar is built first and windowed afterwards
// (slicing first lets a position "switch on" mid-window as a fake spike).
function holdingsValueSeries(list) {
  const key = 'hv:' + list.map(p => p.t + p.sh).join(',');
  return memo(key, () => {
    const parts = list.map(p => ({ p, h: histOf(p.t) })).filter(x => x.h);
    if (!parts.length) return [];
    const dates = new Set();
    parts.forEach(({ h }) => h.forEach(x => dates.add(x.date)));
    const cal = [...dates].sort();
    const out = [];
    const idx = parts.map(() => 0);
    for (const d of cal) {
      let v = 0, any = false;
      parts.forEach(({ p, h }, k) => {
        const from = p.since || p.d;
        if (from && d < from) return;
        while (idx[k] < h.length - 1 && h[idx[k] + 1].date <= d) idx[k]++;
        if (h[idx[k]].date <= d) { v += h[idx[k]].close * p.sh; any = true; }
      });
      if (any) out.push({ d, v: +v.toFixed(2) });
    }
    return out;
  });
}

// Same holdings, as a time-weighted return index (starts at 100). Each day's
// return only counts positions held on BOTH days, so buying a new position
// adds value but not "performance" — no step-jumps when cash is deployed.
// This is the line to compare against benchmarks.
function holdingsReturnIndex(list) {
  const key = 'hr:' + list.map(p => p.t + p.sh).join(',');
  return memo(key, () => {
    const parts = list.map(p => ({ p, h: histOf(p.t) })).filter(x => x.h);
    if (!parts.length) return [];
    const dates = new Set();
    parts.forEach(({ h }) => h.forEach(x => dates.add(x.date)));
    const cal = [...dates].sort();
    const idx = parts.map(() => -1);
    const prevPx = parts.map(() => null);
    let level = 100; const out = [];
    for (const d of cal) {
      let num = 0, den = 0, live = false;
      parts.forEach(({ p, h }, k) => {
        while (idx[k] < h.length - 1 && h[idx[k] + 1].date <= d) idx[k]++;
        const px = idx[k] >= 0 ? h[idx[k]].close : null;
        const from = p.since || p.d;
        const held = !from || d >= from;
        if (held && px != null) {
          live = true;
          if (prevPx[k] != null) { num += px * p.sh; den += prevPx[k] * p.sh; }
          prevPx[k] = px;
        } else prevPx[k] = null;
      });
      if (!live) continue;
      if (den > 0) level *= num / den;
      out.push({ d, v: +level.toFixed(4) });
    }
    return out;
  });
}

// Blend of several benchmarks with equal daily weights (used for the
// "Energy + Utilities" sector, benchmarked against XLE and XLU together).
function blendIndex(tickers) {
  const hs = tickers.map(t => priceSeries(t));
  if (hs.some(h => !h)) return null;
  if (hs.length === 1) return hs[0];
  const maps = hs.map(h => new Map(h.map(x => [x.d, x.v])));
  const dates = hs[0].map(x => x.d).filter(d => maps.every(m => m.has(d)));
  let lvl = 100; const out = [];
  dates.forEach((d, i) => {
    if (i > 0) {
      const r = maps.reduce((s, m) => s + m.get(d) / m.get(dates[i - 1]), 0) / maps.length;
      lvl *= r;
    }
    out.push({ d, v: +lvl.toFixed(4) });
  });
  return out;
}

// ---- ranges & returns ----
const RANGES = ['1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y', 'MAX'];
const RANGE_LABEL = { '1M': '1 month', '3M': '3 months', '6M': '6 months', YTD: 'Year to date', '1Y': '1 year', '3Y': '3 years', '5Y': '5 years', MAX: 'All time' };
function rangeStart(range, end) {
  if (!end) return null;
  switch (range) {
    case '1M': return dt.addMonths(end, -1);
    case '3M': return dt.addMonths(end, -3);
    case '6M': return dt.addMonths(end, -6);
    case 'YTD': return dt.addDays(end.slice(0, 4) + '-01-01', -1);
    case '1Y': return dt.addMonths(end, -12);
    case '3Y': return dt.addMonths(end, -36);
    case '5Y': return dt.addMonths(end, -60);
    default: return null;
  }
}
function sliceSeries(series, from, to) {
  if (!series || !series.length) return [];
  let i0 = 0;
  if (from) {
    const i = bisectDate(series, from);
    i0 = Math.max(0, i); // include the last point at/before `from` as the base
  }
  const i1 = to ? bisectDate(series, to) : series.length - 1;
  return series.slice(i0, i1 + 1);
}
// % change between the value at/before `from` and the value at/before `to`.
function periodReturn(series, from, to) {
  if (!series || series.length < 2) return null;
  const j = to ? bisectDate(series, to) : series.length - 1;
  if (j < 0) return null;
  let i = from ? bisectDate(series, from) : 0;
  if (i < 0) return null; // series doesn't reach back that far
  if (from && dt.days(series[i].d, from) > 40) return null;
  if (i >= j) return null;
  return (series[j].v / series[i].v - 1) * 100;
}
// For a monthly record: the recorded date closest to `target` (either side,
// within `maxDays`), so a window starts on the month-end nearest its start
// instead of reaching back a month or more. Ties go to the earlier date.
// The returns table and the unit value chart both use this.
function nearestPoint(series, target, maxDays = 40) {
  if (!series || !series.length || !target) return null;
  const i = bisectDate(series, target);
  const c = [series[i], series[i + 1]].filter(x => x && !x.live && Math.abs(dt.days(x.d, target)) <= maxDays);
  c.sort((a, b) => Math.abs(dt.days(a.d, target)) - Math.abs(dt.days(b.d, target)) || (a.d < b.d ? -1 : 1));
  return c.length ? c[0].d : null;
}
function annualize(pct, from, to) {
  const yrs = dt.days(from, to) / 365.25;
  if (pct == null || yrs < 1) return pct;
  return (Math.pow(1 + pct / 100, 1 / yrs) - 1) * 100;
}


// ---- intraday (1D / 1W views) ----------------------------------------------
// Short-term bars from /api/intraday, loaded only when someone picks 1D or
// 1W. Kept in memory for a couple of minutes; never saved in the browser.
const INTRA_RANGE = { '1D': '1d', '1W': '5d' };
const INTRA_TTL = { '1d': 2 * 60e3, '5d': 10 * 60e3 };
const isIntraRange = r => r === '1D' || r === '1W';
RANGE_LABEL['1D'] = '1 day (5-minute prices)';
RANGE_LABEL['1W'] = '1 week (15-minute prices)';
const _intra = {};
const _intraQueue = [];
let _intraActive = 0;
function _intraPump() {
  while (_intraActive < 6 && _intraQueue.length) {
    const job = _intraQueue.shift(); _intraActive++;
    job().finally(() => { _intraActive--; _intraPump(); });
  }
}
const _intraKey = (t, range) => (INTRA_RANGE[range] || range) + ':' + (TICKER_ALIASES[t] || t);
function getIntraday(t, range) {
  const r = INTRA_RANGE[range] || range, sym = TICKER_ALIASES[t] || t, key = r + ':' + sym;
  const c = _intra[key];
  if (c && (c.p || Date.now() - c.at < INTRA_TTL[r])) return c.p || Promise.resolve(c.data);
  const entry = _intra[key] = { at: 0, data: c ? c.data : null, p: null, err: false };
  entry.p = new Promise(resolve => {
    _intraQueue.push(() => fetchJSON(`/api/intraday?ticker=${encodeURIComponent(sym)}&range=${r}`, { timeout: 12000, cache: 'default' })
      .then(d => { if (d && Array.isArray(d.points) && d.points.length > 1) entry.data = d; })
      .catch(() => { })
      .finally(() => { entry.err = !entry.data; entry.at = Date.now(); entry.p = null; invalidate(true); resolve(entry.data); }));
    _intraPump();
  });
  return entry.p;
}
const intradayOf = (t, range) => (_intra[_intraKey(t, range)] || {}).data || null;
function ensureIntraday(tickers, range) { tickers.forEach(t => getIntraday(t, range)); }
function intradayStatus(tickers, range) {
  let done = 0, ok = 0;
  tickers.forEach(t => { const c = _intra[_intraKey(t, range)]; if (c && !c.p) { done++; if (c.data) ok++; } else if (c && c.data) { done++; ok++; } });
  return { done, ok, total: tickers.length };
}
// One ticker's bars as a chart series. On 1D the previous close is added as a
// first point just before the open, so % change reads "vs. yesterday's close"
// like the day change everywhere else in the app.
function intradaySeries(t, range) {
  const d = intradayOf(t, range);
  if (!d) return [];
  const pts = d.points.map(p => ({ d: p.t, v: p.c }));
  if (range === '1D' && d.prevClose > 0) pts.unshift({ d: new Date(Date.parse(pts[0].d) - 5 * 60e3).toISOString().replace('.000Z', 'Z'), v: d.prevClose, prev: true });
  return pts;
}
// Several ETFs in equal amounts from the start of the window (the intraday
// counterpart of blendIndex). Empty until every one of them has loaded.
function intradayBlend(tickers, range) {
  const list = tickers.map(t => { const s = intradaySeries(t, range); return s.length ? { t, sh: 100 / tickers.length / s[0].v } : null; });
  if (!list.length || list.some(x => !x)) return [];
  return list.length === 1 ? intradaySeries(tickers[0], range) : holdingsIntraday(list, range).points;
}
// Combined value of several holdings (shares × price) on the union of their
// bar times. A holding missing a bar keeps its last price.
function holdingsIntraday(list, range) {
  const key = 'hi:' + range + ':' + list.map(p => p.t + p.sh).join(',');
  return memo(key, () => {
    const parts = list.map(p => ({ p, s: intradaySeries(p.t, range) })).filter(x => x.s.length);
    if (!parts.length) return { points: [], n: 0 };
    const times = [...new Set(parts.flatMap(x => x.s.map(q => q.d)))].sort();
    const idx = parts.map(() => 0);
    const points = times.map(d => {
      let v = 0;
      parts.forEach((x, k) => {
        while (idx[k] < x.s.length - 1 && x.s[idx[k] + 1].d <= d) idx[k]++;
        v += x.s[idx[k]].v * x.p.sh; // before its first bar, a holding counts at its first price
      });
      return { d, v: +v.toFixed(2) };
    });
    const prevOk = parts.every(x => x.s[0].prev);
    return { points, n: parts.length, prevClose: prevOk ? points[0].v : null };
  });
}
