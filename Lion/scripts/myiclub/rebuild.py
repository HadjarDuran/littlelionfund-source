# Rebuild the fund's day-by-day value from the myICLUB ledger + daily closes.
#   python3 -I rebuild.py <scratchpad>
# Writes <scratchpad>/rebuild/{prices.json, fund.json, report.txt}
import json, sys, os, csv, bisect, statistics, datetime as D
SP = sys.argv[1]
L = json.load(open(f'{SP}/txparse/ledger_pdf.json'))
OUT = f'{SP}/rebuild'; os.makedirs(OUT, exist_ok=True)
rep = []
def say(*a):
    s = ' '.join(str(x) for x in a); rep.append(s); print(s)

# ---------- price sources ----------
def yahoo(t):
    j = json.load(open(f'{SP}/px/yahoo/{t}.json'))
    return [(r[0], r[1]) for r in j['rows']], j['splits'], 'Yahoo Finance'

def ghcsv(fn, dcol, ccol, datefmt=None, skip_header=True):
    rows = {}
    with open(f'{SP}/px/gh/{fn}') as f:
        r = csv.reader(f)
        if skip_header: next(r)
        for x in r:
            try:
                d = x[dcol].strip(); c = float(x[ccol])
            except (ValueError, IndexError):
                continue
            if datefmt == 'ymd8': d = f'{d[:4]}-{d[4:6]}-{d[6:8]}'
            d = d[:10]
            if c > 0: rows[d] = c
    return sorted(rows.items())

GH = {  # ticker -> (file, date col, close col, fmt, source label)
    'TWX':  ('qq_TWX.csv', 0, 5, 'ymd8', 'QuantQuote S&P 500 daily (GitHub mirror)', False),
    'KRFT': ('qq_KRFT.csv', 0, 5, 'ymd8', 'QuantQuote S&P 500 daily (GitHub mirror)', False),
    'GMCR': ('bigmovers_GMCR.csv', 1, 5, None, 'Yahoo archive (GitHub: willhjw/big_movers)', True),
    'CELG': ('bigmovers_CELG.csv', 1, 5, None, 'Yahoo archive (GitHub: willhjw/big_movers)', True),
    'CEO':  ('bigmovers_CEO.csv', 1, 5, None, 'Yahoo archive (GitHub: willhjw/big_movers)', True),
    'ANDV': ('bigmovers_ANDV.csv', 1, 5, None, 'Yahoo archive (GitHub: willhjw/big_movers)', True),
    'TSO':  ('bigmovers_ANDV.csv', 1, 5, None, 'Yahoo archive (GitHub: willhjw/big_movers; Tesoro = Andeavor before the 2017 rename)', True),
    'EXPR': ('deamoner_EXPR.csv', 0, 3, None, 'Yahoo archive (GitHub: Deamoner dataset)', True),
    'BIVV': ('micro_BIVV.csv', 0, 1, None, 'Yahoo archive (GitHub: MateoBodon/microalpha)', True),
    'TSL':  ('ac_TSL.csv', 1, 3, None, 'Yahoo archive (GitHub: antoinecarme/TimeSeriesData)', True),
    'SIX':  ('stonks_SIX.csv', 0, 4, None, 'Stonks archive (GitHub: Stonks/tickers)', True),
    'AAWW': ('stonks_AAWW.csv', 0, 4, None, 'Stonks archive (GitHub: Stonks/tickers)', True),
}
YAHOO_AS = {'BKNG': 'BKNG'}  # Priceline is booked as BKNG; Yahoo carries PCLN history under BKNG

# trade prices per ticker for calibration / sanity
tpx = {}
for x in L['trades']:
    if x['sh'] > 0.5 and x['px'] > 0:
        tpx.setdefault(x['t'], []).append((x['d'], (x.get('gross') or x['amt']) / x['sh'] if x['type'] == 'buy' else x['gross'] / x['sh']))

def at(series, d):
    ds = [r[0] for r in series]
    i = bisect.bisect_right(ds, d) - 1
    return (series[i][1], series[i][0]) if i >= 0 else (None, None)

tickers = sorted(L['securities'])
prices, meta, ysplits = {}, {}, {}
for t in tickers:
    s = L['securities'][t]
    if t in GH:
        fn, dc, cc, fmt, label, hdr = GH[t]
        ser = ghcsv(fn, dc, cc, fmt, hdr); spl = []
    elif os.path.exists(f'{SP}/px/yahoo/{YAHOO_AS.get(t, t)}.json') and t not in ('THI', 'PTGI'):
        ser, spl, label = yahoo(YAHOO_AS.get(t, t))
    else:
        ser, spl, label = [], [], None
    ysplits[t] = spl
    pts = [(d, p) for d, p in tpx.get(t, [])]
    # archive files may already be split-adjusted: undo the club's recorded splits if that fits trades better
    if t in GH and ser:
        spl_l = [(x['d'], x['implied_ratio']) for x in L['corporate'] if x['t'] == t and x['type'] == 'split' and x.get('implied_ratio')]
        if spl_l:
            def unadj(sr): return [(d, c * __import__('math').prod(r for sd, r in spl_l if sd > d)) for d, c in sr]
            def dev(sr):
                rs = []
                for d, p in pts:
                    c, cd = at(sr, d)
                    if c: rs.append(abs(p / c - 1))
                return statistics.median(rs) if rs else 9
            alt = unadj(ser)
            if dev(alt) < dev(ser): ser = alt; spl = [[sd, r] for sd, r in spl_l]; label += ' (split-adjusted file, unadjusted with the club\'s split records)'
    ratios = []
    for d, p in pts:
        c, cd = at(ser, d) if ser else (None, None)
        if c and cd and (D.date.fromisoformat(d) - D.date.fromisoformat(cd)).days <= 5:
            ratios.append(p / c)
    factor = 1.0
    if ser and ratios:
        med = statistics.median(ratios)
        if t in GH and abs(med - 1) > 0.05 and max(abs(r / med - 1) for r in ratios) < 0.03:
            factor = med  # source is adjusted (dividends or later splits); rescale to traded prices
        spread = max(abs(r / med - 1) for r in ratios)
    else:
        spread = None
    if ser:
        ser = [(d, round(c * factor, 4)) for d, c in ser]
    if not ser or not ratios:
        # last resort: straight line between the club's own trade prices
        if pts:
            pts2 = sorted(pts)
            ser = [(d, round(p, 4)) for d, p in pts2]
            label = 'Estimated: straight line between the club\'s own trade prices (no daily history found)'
            factor = None
    prices[t] = ser
    meta[t] = {'src': label, 'factor': None if factor is None else round(factor, 5), 'checks': len(ratios),
               'maxdev': None if spread is None else round(spread, 4), 'first': ser[0][0] if ser else None,
               'last': ser[-1][0] if ser else None, 'held': [s['first'], s['last']]}
    flag = '' if spread is None or spread < 0.05 else '  <-- trade prices disagree with this source'
    say(f'{t:6} {str(label)[:60]:60} trades={len(ratios):3} factor={meta[t]["factor"]} maxdev={meta[t]["maxdev"]}{flag}')

# ---------- events ----------
ev = {}  # date -> list of (kind, ...)
def add(d, e): ev.setdefault(d, []).append(e)
for x in L['trades']:
    if x['type'] == 'buy': add(x['d'], ('sh', x['t'], x['sh'])); add(x['d'], ('cash', -x['amt'], 'buy'))
    elif x['type'] == 'sell': add(x['d'], ('sh', x['t'], -x['sh'])); add(x['d'], ('cash', x['amt'], 'sell'))
    else: say('UNKNOWN TRADE', x)
for x in L['distributions']:
    if x['type'] == 'foreign_tax':
        add(x['d'], ('cash', -abs(x['amt']), 'tax'))
    elif x.get('reinvest_sh'):
        add(x['d'], ('sh', x['t'], x['reinvest_sh']))
    else:
        add(x['d'], ('cash', x['amt'], 'div'))
for x in L['corporate']:
    d = x['d']
    if x['type'] in ('split', 'reverse_split'):
        # move the split to the date the price series applies it, so value doesn't jump for a day
        for sd, r in ysplits.get(x['t'], []):
            if abs((D.date.fromisoformat(sd) - D.date.fromisoformat(d)).days) <= 10: d = sd
    if x.get('sh_delta'): add(d, ('sh', x['t'], x['sh_delta']))
# members: a withdrawal valued on one day and paid a day or so later is owed from the valuation date
mem = sorted(L['members'], key=lambda m: m['d'])
pending = []
for m in mem:
    if m['type'] == 'withdrawal_valued':
        pending.append(m); add(m['d'], ('units', m['units']))
    elif m['type'] == 'withdrawal_paid':
        v = pending.pop(0) if pending else None
        add(v['d'] if v else m['d'], ('cash', m['cash'], 'member'))
    else:
        add(m['d'], ('units', m['units'])); add(m['d'], ('cash', m['cash'], 'member'))
for x in L['cash_flows']:
    amt = (x.get('income') or 0) + (x.get('expense') or 0) + (x.get('interest') or 0) + (x.get('dividends') or 0)
    add(x['d'], ('cash', amt, x['type']))

# ---------- daily walk on the market calendar ----------
spy, _, _ = yahoo('SPY')
cal = [d for d, _ in spy if d >= '2012-05-22']
evd = sorted(ev)
start = evd[0]
days = sorted(set(cal) | {start})
sh, cash, units = {}, 0.0, 0.0
ei = 0; out = []; stale = {}
for d in days:
    while ei < len(evd) and evd[ei] <= d:
        for e in ev[evd[ei]]:
            if e[0] == 'sh': sh[e[1]] = sh.get(e[1], 0) + e[2]
            elif e[0] == 'cash': cash += e[1]
            elif e[0] == 'units': units += e[1]
        ei += 1
    eq = 0.0; parts = 0
    for t, n in sh.items():
        if abs(n) < 1e-3: continue
        ser = prices.get(t) or []
        ds = [r[0] for r in ser]
        i = bisect.bisect_right(ds, d) - 1
        if i < 0:
            # before the first known price: use the first one (only happens for straight-line estimates)
            p = ser[0][1] if ser else 0; stale.setdefault(t, set()).add(d)
        else:
            p = ser[i][1]
            if meta[t]['factor'] is None and i + 1 < len(ser):  # straight line between trade prices
                d0, p0 = ser[i]; d1, p1 = ser[i + 1]
                a = (D.date.fromisoformat(d) - D.date.fromisoformat(d0)).days / max(1, (D.date.fromisoformat(d1) - D.date.fromisoformat(d0)).days)
                p = p0 + (p1 - p0) * a
            elif (D.date.fromisoformat(d) - D.date.fromisoformat(ser[i][0])).days > 6:
                stale.setdefault(t, set()).add(d)
        eq += n * p
    nav = eq + cash
    out.append({'d': d, 'eq': round(eq, 2), 'cash': round(cash, 2), 'nav': round(nav, 2), 'units': round(units, 6),
                'uv': round(nav / units, 4) if units else None})

for t, s in stale.items():
    s = sorted(s); say(f'STALE PRICE {t}: {len(s)} days, {s[0]} .. {s[-1]}')

json.dump({t: {'meta': meta[t], 'rows': prices[t]} for t in prices}, open(f'{OUT}/prices.json', 'w'))
json.dump(out, open(f'{OUT}/fund.json', 'w'))
say('days', len(out), out[0], out[-1])
say('final holdings', {t: round(n, 4) for t, n in sh.items() if abs(n) > 1e-3})
open(f'{OUT}/report.txt', 'w').write('\n'.join(rep))
