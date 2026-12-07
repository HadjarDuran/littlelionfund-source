// ---------------------------------------------------------------------------
// views/sources.js — "Data": the raw numbers behind every chart, so anyone can
// check them against the spreadsheets (and download them as CSV). Read-only.
//   How it's calculated · Fund record · Month-ends · Members · Daily snapshots
//   · Trades · Prices · Holdings · Checks (with the manager's "sync to myICLUB")
// ---------------------------------------------------------------------------

const dataState = { tab: 'how', q: '' };
let _navDaily = null;

const DATA_TABS = [
  ['how', 'How it\'s calculated'], ['fund', 'Fund record'], ['uv', 'Month-ends'], ['members', 'Members'], ['daily', 'Daily snapshots'],
  ['trades', 'Trades'], ['prices', 'Prices'], ['holdings', 'Holdings'], ['checks', 'Checks'],
];
const TXN_LABEL = x => x.type === 'buy' ? (x.drip ? (x.memo || 'Dividend reinvested') : 'Buy') : x.type === 'sell' ? 'Sell'
  : x.type === 'dividend' ? (x.memo || 'Dividend') : x.type === 'split' ? `Split ${x.ratio || ''}` : x.type === 'spinoff' ? 'Spinoff' : x.type === 'merger' ? 'Merger' : (x.memo || x.type);
const MEMBER_LABEL = { deposit: 'Deposit', withdrawal: 'Withdrawal', withdrawal_valued: 'Withdrawal (units valued)', withdrawal_paid: 'Withdrawal (paid)' };

// Column definitions: [header, value(row) for CSV, html(row) for the table (optional), align]
function dataTable(tab) {
  const num = (n, d = 2) => (n == null || !isFinite(n) ? '' : +(+n).toFixed(d));
  if (tab === 'uv') {
    const spike = new Set(uvSpikes().map(r => r.d));
    const rows = S.uv.map(r => ({ d: dt.fromMDY(r.d), u: +r.u, sp: r.sp })).filter(r => r.u > 0).sort((a, b) => b.d.localeCompare(a.d));
    rows.forEach((r, i) => { const p = rows[i + 1]; r.chg = p ? (r.u / p.u - 1) * 100 : null; r.used = !spike.has(r.d); r.rb = rebuiltAt(r.d); r.diff = r.rb ? (r.u / r.rb - 1) * 100 : null; });
    return {
      title: 'Month-end unit value, as typed in', file: 'llf-unit-value',
      sub: 'The month-ends typed into the spreadsheet and the Unit Value page, next to the same day in the record rebuilt from myICLUB. The charts and returns use the rebuilt record; a difference over 1% is flagged.',
      rows, cols: [
        ['Month-end', r => r.d, r => dt.long(r.d), 'left'],
        ['Unit value', r => num(r.u, 4), r => fmt.usd(r.u)],
        ['Change vs. prior month (%)', r => num(r.chg), r => `<span class="${signCls(r.chg)}">${fmt.pct(r.chg, 1)}</span>`],
        ['S&P 500 as recorded', r => r.sp ?? '', r => (r.sp ? fmt.int(r.sp) : '<span class="muted">—</span>')],
        ['Rebuilt from myICLUB', r => num(r.rb, 4), r => (r.rb ? fmt.usd(r.rb) : '<span class="muted">—</span>')],
        ['Difference (%)', r => num(r.diff), r => (r.diff == null ? '' : Math.abs(r.diff) > 1 ? `<span class="badge warn">${fmt.pct(r.diff, 1)}</span>` : `<span class="muted">${fmt.pct(r.diff, 2)}</span>`)],
      ],
    };
  }
  if (tab === 'fund') {
    const F = S.fundDaily;
    const rows = (F?.rows || []).map((r, i, a) => ({ d: r[0], uv: r[1], nav: r[2], cash: r[3], units: r[4], chg: i ? (r[1] / a[i - 1][1] - 1) * 100 : null })).reverse();
    return {
      title: 'Daily unit value, rebuilt from myICLUB', file: 'llf-fund-daily',
      sub: `Every trading day since May 2012: the shares the fund held that day (every buy, sale, reinvested dividend and split in the myICLUB record) × that day's closing price, plus cash, ÷ units outstanding (from every member deposit and withdrawal). ${F ? `Record exported ${dt.long(F.generated)}.` : 'Not loaded.'} This is the line on every "Unit value" chart and the returns table.`,
      loading: !F, rows, cols: [
        ['Date', r => r.d, r => dt.long(r.d), 'left'],
        ['Unit value', r => num(r.uv, 4), r => fmt.usd(r.uv)],
        ['Day change (%)', r => num(r.chg, 3), r => `<span class="${signCls(r.chg)}">${r.chg == null ? '—' : fmt.pct(r.chg, 2)}</span>`],
        ['Fund value', r => num(r.nav), r => fmt.usd(r.nav, 0)],
        ['Cash', r => num(r.cash), r => fmt.usd(r.cash, 0)],
        ['Units', r => num(r.units, 6), r => fmt.shares(r.units)],
      ],
    };
  }
  if (tab === 'members') {
    let run = 0;
    const rows = (S.ledger?.members || []).map(m => { run += m.units; return { ...m, after: run }; }).reverse();
    return {
      title: 'Member deposits and withdrawals', file: 'llf-members',
      sub: 'From myICLUB. Each deposit buys units at the unit value of the latest valuation; each withdrawal sells them. The units add up to the fund\'s units outstanding.',
      loading: !S.ledger, rows, cols: [
        ['Date', r => r.d, r => dt.long(r.d), 'left'],
        ['Type', r => MEMBER_LABEL[r.type] || r.type, r => esc(MEMBER_LABEL[r.type] || r.type), 'left'],
        ['Cash', r => num(r.cash), r => (r.cash ? `<span class="${signCls(r.cash)}">${fmt.usdSigned(r.cash)}</span>` : '<span class="muted">—</span>')],
        ['Units', r => num(r.units, 6), r => (r.units ? fmt.shares(r.units) : '<span class="muted">—</span>')],
        ['Unit value used', r => num(r.uv, 4), r => (r.uv ? fmt.usd(r.uv) : '<span class="muted">—</span>')],
        ['Units after', r => num(r.after, 6), r => fmt.shares(r.after)],
      ],
    };
  }
  if (tab === 'prices') {
    const P = S.ledger?.priceSources || {};
    const cur = new Set(S.hold.map(h => TICKER_ALIASES[h.t] || h.t));
    const rows = Object.entries(P).map(([t, v]) => ({ t, ...v, name: S.ledger.securities?.[t]?.name || '', now: cur.has(t) })).sort((a, b) => b.held[1].localeCompare(a.held[1]));
    return {
      title: 'Where each stock\'s price history comes from', file: 'llf-price-sources',
      sub: 'Used to value the fund every day it held the stock. Checked against the prices the fund actually traded at (the "fits trades" column is the largest gap). Delisted stocks ship with the site; the rest load live.',
      loading: !S.ledger, rows, search: r => r.t + ' ' + r.name, cols: [
        ['Ticker', r => r.t, r => `<a href="#/stock/${encodeURIComponent(r.t)}" class="strong">${esc(r.t)}</a>${r.now ? ' <span class="badge">held</span>' : ''}`, 'left'],
        ['Name', r => r.name, r => `<span class="muted">${esc(r.name)}</span>`, 'left'],
        ['Held', r => `${r.held[0]} to ${r.held[1]}`, r => `${dt.monYr(r.held[0])} – ${dt.monYr(r.held[1])}`, 'left'],
        ['Source', r => r.src || '', r => (r.est ? `<span class="badge warn">${esc(r.src || '')}</span>` : esc(r.src || '')), 'left'],
        ['Fits trades (max gap %)', r => (r.maxdev == null ? '' : num(r.maxdev * 100, 1)), r => (r.maxdev == null ? '<span class="muted">—</span>' : r.maxdev > 0.05 ? `<span class="badge warn" title="One trade's recorded price is this far from that day's close: usually a limit order or a trade booked a day off">${(r.maxdev * 100).toFixed(1)}%</span>` : `<span class="muted">${(r.maxdev * 100).toFixed(1)}%</span>`)],
      ],
    };
  }
  if (tab === 'daily') {
    const rows = (_navDaily || []).slice().sort((a, b) => b.date.localeCompare(a.date));
    return {
      title: 'Daily snapshots', file: 'llf-daily-snapshots',
      sub: 'Written automatically after each market close: holdings × closing prices + cash, ÷ units. Feeds the daily points of the unit value.',
      loading: !_navDaily, rows, cols: [
        ['Date', r => r.date, r => dt.long(r.date), 'left'],
        ['Unit value', r => num(r.unitValue, 4), r => fmt.usd(r.unitValue)],
        ['Fund value (holdings + cash)', r => num(r.totalEquity), r => fmt.usd(r.totalEquity, 0)],
        ['SPY close', r => num(r.spy), r => (r.spy ? fmt.usd(r.spy) : '—')],
        ['Prices missing that day', r => (r.missingQuotes || []).join(' '), r => ((r.missingQuotes || []).length ? `<span class="badge warn">${esc(r.missingQuotes.join(', '))}</span>` : '<span class="muted">none</span>')],
      ],
    };
  }
  if (tab === 'trades') {
    const rows = allTxns();
    const src = x => (x.src === 'app' ? 'Added in the app' : x.pg ? `myICLUB p. ${x.pg}` : 'myICLUB');
    const flags = x => [x.est && 'date estimated', x.noPx && 'sale price missing'].filter(Boolean);
    return {
      title: 'Every trade, dividend and corporate action', file: 'llf-trades',
      sub: 'From the myICLUB Transaction Summary (page numbers given), plus trades recorded in the app since. Shares and prices are as traded; charts are split-adjusted.',
      rows, search: x => x.t, cols: [
        ['Date', x => x.d, x => dt.long(x.d), 'left'],
        ['Ticker', x => x.t, x => `<a href="#/stock/${encodeURIComponent(x.t)}" class="strong">${esc(x.t)}</a>`, 'left'],
        ['Type', x => TXN_LABEL(x), x => esc(TXN_LABEL(x)), 'left'],
        ['Shares', x => num(x.sh, 4), x => (x.sh != null ? fmt.shares(x.sh) : '')],
        ['Price', x => num(x.px, 4), x => (x.px ? fmt.usd(x.px) : '—')],
        ['Amount', x => num(x.amt), x => (x.amt != null ? fmt.usd(x.amt) : '')],
        ['Realized gain', x => (x.type === 'sell' ? num(x.gain) : ''), x => (x.type === 'sell' && x.gain != null ? `<span class="${signCls(x.gain)}">${fmt.usdSigned(x.gain)}</span>` : '')],
        ['Source', src, x => `<span class="muted">${esc(src(x))}</span>`, 'left'],
        ['Notes', x => flags(x).join('; '), x => flags(x).map(f => `<span class="badge warn">${esc(f)}</span>`).join(' '), 'left'],
      ],
    };
  }
  if (tab === 'holdings') {
    const lp = S.ledger ? ledgerPositions() : {};
    const rows = positions().map(p => {
      const o = lp[TICKER_ALIASES[p.t] || p.t];
      return { ...p, lOpen: o ? o.open : null, lSince: o ? o.since : null };
    });
    return {
      title: 'Current holdings', file: 'llf-holdings',
      sub: 'What the Holdings page says the fund owns now, next to what the myICLUB record adds up to (buys, sales, reinvested dividends and splits). Prices are the latest quotes.',
      rows, search: p => p.t, cols: [
        ['Ticker', p => p.t, p => `<a href="#/stock/${encodeURIComponent(p.t)}" class="strong">${esc(p.t)}</a>`, 'left'],
        ['Sector', p => p.s, p => `<span class="muted">${esc(p.s || '')}</span>`, 'left'],
        ['Shares (Holdings)', p => num(p.sh, 4), p => fmt.shares(p.sh)],
        ['Shares (myICLUB)', p => num(p.lOpen, 4), p => (p.lOpen == null ? '<span class="badge warn">not in history</span>' : Math.abs(p.lOpen - p.sh) > 0.01 ? `<span class="badge warn">${fmt.shares(p.lOpen)}</span>` : fmt.shares(p.lOpen))],
        ['Avg cost', p => num(p.ac, 4), p => fmt.usd(p.ac)],
        ['Purchase date (Holdings)', p => p.d || '', p => (p.d ? dt.long(p.d) : '—')],
        ['Position started (myICLUB)', p => p.lSince || '', p => (p.lSince ? (p.d && Math.abs(dt.days(p.d, p.lSince)) > 31 ? `<span class="badge warn">${dt.long(p.lSince)}</span>` : dt.long(p.lSince)) : '—')],
        ['Price', p => num(p.price), p => (p.hasPrice ? fmt.usd(p.price) : '—')],
        ['Market value', p => num(p.val), p => fmt.usd(p.val, 0)],
      ],
    };
  }
  if (tab === 'checks') {
    const rows = recordChecks();
    return {
      title: 'Things that don\'t add up', file: 'llf-data-checks',
      sub: 'Found automatically by comparing the app\'s Holdings, cash and units with the myICLUB record, and the typed-in month-ends with the rebuilt ones. Nothing here changes any number on its own.',
      rows,
      cols: [['What', r => r.kind, r => `<span class="strong">${esc(r.kind)}</span>`, 'left'], ['Detail', r => r.msg, r => `<span style="white-space:normal">${esc(r.msg)}</span>`, 'left']],
    };
  }
  return null;
}

function recordChecks() {
  const L = S.ledger, out = [];
  if (L?.units && Math.abs(S.units - L.units) > 0.0005)
    out.push({ kind: 'Units outstanding', msg: `The app has ${fmt.shares(S.units)} units; the myICLUB member record adds up to ${fmt.shares(L.units)} (the 2024–2025 deposits and withdrawals are missing from the app's number). ${fundUnits() === L.units ? 'The site uses the myICLUB count.' : 'The app\'s number was saved more recently, so the site uses it.'}` });
  if (L?.cashEnd != null && S.loaded.cash) {
    const app = S.cashBank + S.cashBrok;
    if (Math.abs(app - L.cashEnd) > 50) out.push({ kind: 'Cash', msg: `The app has ${fmt.usd(app)} in cash (bank ${fmt.usd(S.cashBank)} + brokerage ${fmt.usd(S.cashBrok)}); myICLUB's transactions leave ${fmt.usd(L.cashEnd)} as of ${dt.long(L.generated)}. A deposit or dividend not yet entered in one of them? The site uses the app's cash for today's value.` });
  }
  holdingChecks().forEach(c => out.push({ kind: c.kind === 'not-held' ? 'In myICLUB, not in Holdings' : c.kind === 'date' ? 'Different purchase dates' : c.kind === 'shares' ? 'Different share counts' : 'Not in myICLUB', msg: c.msg }));
  for (const r of S.uv) {
    const d = dt.fromMDY(r.d), v = rebuiltAt(d);
    if (!(v && r.u > 0 && Math.abs(r.u / v - 1) > 0.01)) continue;
    // Typed in using the app's old units count? (fund value ÷ 4,111 instead of ÷ myICLUB's units)
    const fr = fundAt(d), oldU = fr && L?.units && Math.abs(S.units - fr.units) > 1 ? fr.nav / S.units : null;
    const why = oldU && Math.abs(r.u / oldU - 1) < 0.005 ? ` That is the fund's value ÷ ${fmt.shares(S.units)} units, so it was worked out with the app's old units count.` : '';
    out.push({ kind: 'Month-end unit value', msg: `${dt.long(d)}: typed in as ${fmt.usd(r.u)}; rebuilt from myICLUB ${fmt.usd(v)} (${fmt.pct((r.u / v - 1) * 100, 1)}).${why} The site uses the rebuilt value.` });
  }
  (L?.warnings || []).forEach(w => out.push({ kind: 'myICLUB record', msg: (w.pg ? `Page ${w.pg}: ` : '') + w.msg }));
  return out;
}

// Manager action: make the app's Holdings and units match the myICLUB record.
function syncCard() {
  const plan = syncPlan();
  if (!plan || !plan.changes.length) return '';
  const edit = isUnlocked('holdings');
  return `<div class="card-b" style="padding-top:0"><div class="note ${edit ? '' : 'warn'}" style="display:block">
    <div class="strong" style="margin-bottom:6px">${icon('refresh-cw', 'sm')} Bring the app in line with the myICLUB record (${dt.long(S.ledger.generated)})</div>
    <ul class="hint" style="margin:0 0 10px 18px;display:grid;gap:4px">${plan.changes.map(c => `<li>${esc(c.msg)}</li>`).join('')}</ul>
    ${edit ? `<button class="btn primary sm" id="sync-go">${icon('check', 'sm')}Apply ${plan.changes.length} change${plan.changes.length > 1 ? 's' : ''}</button> <span class="hint">Names, sectors, average costs and cash are left as they are.</span>`
      : `<div class="row" style="gap:8px">${editBtn('holdings', 'Unlock to apply')}<span class="hint">Needs the holdings password.</span></div>`}
  </div></div>`;
}

function toCSV(cols, rows) {
  const q = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [cols.map(c => q(c[0])).join(','), ...rows.map(r => cols.map(c => q(c[1](r))).join(','))].join('\n');
}
function downloadCSV(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = `${name}-${dt.today()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const HOW_ROWS = [
  ['Unit value history (every "Unit value" chart, the returns table)', 'Rebuilt for every trading day since May 2012 from the myICLUB Transaction Summary: the shares held that day × that day\'s closing price, plus cash, ÷ units outstanding', 'Fund record tab. It matches the typed-in month-ends to within 0.1% in almost every month (Month-ends tab)'],
  ['Units outstanding', 'Sum of every member deposit and withdrawal in myICLUB ({units} now)', 'Members tab'],
  ['Fund value, today', 'Holdings (shares × latest price) + bank and brokerage cash, as entered in the app', 'Holdings tab; Checks shows where the app and myICLUB differ'],
  ['Unit value, today', 'Fund value today ÷ units outstanding', 'After the myICLUB export, each day continues from the app\'s daily snapshot (Daily snapshots tab)'],
  ['Performance chart, "Today\'s holdings"', 'Today\'s holdings, each priced back to when the current position was bought', 'A what-if. It leaves out everything sold earlier and the cash, so over long ranges it looks much better than the fund really did'],
  ['Benchmarks (S&P 500, sector ETFs …)', 'Each ETF\'s own daily closing prices, from the same starting day', 'Price only; dividends not included'],
  ['Sector debrief: a stock vs. its sector', 'The stock vs. the market\'s sector ETF (e.g. XLE + XLU), and separately the fund\'s other holdings in that sector', 'Never against a line that includes the stock itself'],
  ['Activity, realized gains, past holdings', 'The myICLUB record (gains as myICLUB computed them) plus trades added in the app', 'Trades tab, with the myICLUB page for each'],
  ['Price history of each stock', 'Live feed for listed stocks; archived daily closes for delisted ones (Time Warner, Celgene, …)', 'Prices tab'],
];

VIEWS.data = {
  head: () => ({ title: 'Data', sub: 'The numbers behind every chart' }),
  render(el) {
    el.innerHTML = `<div class="view stack">
      <div class="card"><div class="card-h" style="row-gap:10px"><div id="data-tabs" style="max-width:100%;overflow-x:auto"></div><div class="spacer"></div><span id="data-tools" class="row" style="gap:8px"></span></div>
        <div id="data-body"></div></div>
    </div>`;
    const draw = () => {
      $('#data-tabs').innerHTML = seg('dtab', DATA_TABS, dataState.tab);
      onSeg(el, 'dtab', v => { dataState.tab = v; dataState.q = ''; draw(); });
      const body = $('#data-body'), tools = $('#data-tools');
      if (dataState.tab === 'how') {
        tools.innerHTML = '';
        body.innerHTML = `<div class="table-wrap"><table class="t how-t"><thead><tr><th class="left">Number or chart</th><th class="left">How it's calculated</th><th class="left">Where to check it</th></tr></thead><tbody>
          ${HOW_ROWS.map(([a, b, c]) => `<tr><td class="left strong" style="white-space:normal;min-width:200px">${esc(a)}</td><td class="left" style="white-space:normal">${esc(b)}</td><td class="left muted" style="white-space:normal">${esc(c.replace('{units}', fmt.shares(fundUnits())))}</td></tr>`).join('')}
          </tbody></table></div>
          <div class="chart-foot">${icon('info')}<span>Every tab here can be downloaded as a CSV and opened in Excel or Google Sheets. Nothing on this page can change the data.</span></div>`;
        return;
      }
      if (dataState.tab === 'daily' && !_navDaily) {
        fetchJSON('/api/nav-history').then(d => { _navDaily = Array.isArray(d) ? d : []; if (route.view === 'data' && dataState.tab === 'daily') draw(); })
          .catch(() => { _navDaily = []; if (route.view === 'data') draw(); });
      }
      const T = dataTable(dataState.tab);
      const q = dataState.q.trim().toUpperCase();
      const rows = q && T.search ? T.rows.filter(r => (T.search(r) || '').toUpperCase().includes(q)) : T.rows;
      const LIMIT = 400;
      tools.innerHTML = `${T.search ? `<div class="input-wrap" style="width:140px">${icon('search', 'sm')}<input class="input sm" id="data-q" placeholder="Ticker" value="${esc(dataState.q)}" style="text-transform:uppercase"/></div>` : ''}
        <button class="btn ghost sm" id="data-csv" ${T.rows.length ? '' : 'disabled'}>${icon('download', 'sm')}Download CSV</button>`;
      body.innerHTML = `<div class="card-b" style="padding-top:4px;padding-bottom:10px"><div class="strong">${esc(T.title)} <span class="muted" style="font-weight:500">· ${fmt.int(rows.length)} row${rows.length === 1 ? '' : 's'}</span></div><div class="hint" style="margin-top:2px">${esc(T.sub)}</div></div>
        ${T.loading ? '<div class="card-b"><div class="skel" style="height:200px"></div></div>' : rows.length ? `<div class="table-wrap" style="max-height:620px"><table class="t"><thead><tr>${T.cols.map(c => `<th class="${c[3] || ''}">${esc(c[0])}</th>`).join('')}</tr></thead><tbody>
          ${rows.slice(0, LIMIT).map(r => `<tr>${T.cols.map(c => `<td class="${c[3] || ''}">${(c[2] || (x => esc(String(c[1](x) ?? ''))))(r)}</td>`).join('')}</tr>`).join('')}
          </tbody></table></div>${rows.length > LIMIT ? `<div class="chart-foot">${icon('info')}Showing the first ${LIMIT} of ${fmt.int(rows.length)}. The CSV has all of them.</div>` : ''}`
        : `<div class="empty">${icon('circle-check')}<div>Nothing to show.</div></div>`}`;
      $('#data-csv').onclick = () => downloadCSV(T.file, toCSV(T.cols, rows));
      if (dataState.tab === 'checks') {
        body.insertAdjacentHTML('afterbegin', syncCard());
        const go = $('#sync-go');
        if (go) go.onclick = async () => {
          const plan = syncPlan(); if (!plan) return;
          if (!await confirmModal({ title: 'Apply the myICLUB record?', text: `${plan.changes.length} change${plan.changes.length > 1 ? 's' : ''} to Holdings${plan.unitsOff ? ' and units outstanding' : ''}. This saves to the live site.`, confirm: 'Apply' })) return;
          const ok = await withBusy(go, () => applySync(plan));
          if (ok) { toast('Holdings and units now match myICLUB'); saveSnapshot(); renderRail(); draw(); } else toast(saveError(), 'err', 5000);
        };
        const eb = body.querySelector('[data-edit]');
        if (eb) eb.onclick = async () => { if (await unlockModal('holdings', 'Holdings')) draw(); };
      }
      const qi = $('#data-q');
      if (qi) qi.oninput = debounce(() => { dataState.q = qi.value; draw(); const n = $('#data-q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 200);
    };
    draw();
  },
};
