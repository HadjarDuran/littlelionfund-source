# Parse the myICLUB "Transaction Summary" into a checked ledger.
#   python3 build.py <work>/txparse <work>/tx.txt [previous public/data/ledger.json]
# Needs <work>/txparse/words.json (from dump.py). Writes <work>/txparse/ledger_pdf.json and share_hist.json.
# Set MYICLUB_DATE=YYYY-MM-DD to the export's date (printed on the PDF).
import sys, os, json, re, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
EXPORT = os.environ.get('MYICLUB_DATE', '2026-12-07')
from rows import pdf_rows, split_row, text_rows, num
from tickers import MAP

BASE = sys.argv[1]
rows, totals, extra = pdf_rows(BASE + '/words.json')
trows = text_rows(sys.argv[2])
# Optional: the app's previous ledger.json, to list what changed. Skipped when not given.
OLD = json.load(open(sys.argv[3])) if len(sys.argv) > 3 else None

checks = []
flags = []
def check(name, ok, **kw):
    checks.append(dict(check=name, result='pass' if ok else 'FAIL', **kw))
def flag(msg, **kw):
    flags.append(dict(msg=msg, **kw))

def iso(d):
    m, dd, yy = d.split('/')
    return f"20{yy}-{m}-{dd}"

def r2(x): return round(x + 0.0, 2)
def r6(x): return round(x + 0.0, 6)

parsed = [split_row(r) for r in rows]
for p, r in zip(parsed, rows): p['sec'] = r['sec']

# ---------------- line-by-line match PDF (pdfplumber) vs pdftotext ----------------
by_sec_pdf = collections.defaultdict(list)
by_sec_txt = collections.defaultdict(list)
for p in parsed: by_sec_pdf[p['sec']].append(p)
for t in trows: by_sec_txt[t['sec']].append(t)
mism = []
for sec in ['trades', 'dist', 'corp', 'members', 'cash']:
    P, T = by_sec_pdf[sec], by_sec_txt[sec]
    for i, (p, t) in enumerate(zip(P, T)):
        tparts = t['parts']
        tnums = [x for x in tparts if re.match(r'^\(?\$?-?[\d,]*\.\d+\)?$', x)]
        pnums = [x for x, _ in p['nums']]
        p['line'] = t['line']
        if sec == 'corp':  # pair-level $0.00 line sits on a separate line; compare shares only
            pnums = pnums[:1]; tnums = tnums[:1]
        ok = p['d'] == tparts[0] and pnums == tnums[:len(pnums)] and len(pnums) == len(tnums)
        if sec in ('trades', 'dist', 'corp'):
            ok = ok and p['name'] == tparts[1] and p['type'] == tparts[2]
        if sec == 'members':
            ok = ok and p['type'] == tparts[1]
        if sec == 'cash':
            ok = ok and p['acct'] in tparts
        if not ok:
            mism.append({'sec': sec, 'i': i, 'pdf': [p['d'], p['name'], p['type'], pnums], 'txt_line': t['line'], 'txt': tparts})
    check(f'row count {sec}: pdfplumber dated rows == pdftotext dated lines', len(P) == len(T), pdf_rows=len(P), text_lines=len(T))
check('row-by-row content match pdfplumber vs pdftotext (date, name, type, all numbers)', not mism, mismatches=mism[:50], n_mismatch=len(mism))

def tick(name):
    if name not in MAP:
        flag('UNMAPPED security name', name=name)
        return '?' + name
    return MAP[name][0]

securities = {}
for name, (t, h, st, note, unsure) in MAP.items():
    s = securities.setdefault(t, {'name': name, 'names': [], 'hist_ticker': h, 'status': st, 'note': note, 'uncertain': False})
    s['names'].append(name)
    if unsure: s['uncertain'] = True
    if h and not s.get('hist_ticker'): s['hist_ticker'] = h
# META: primary name is Meta Platforms, Facebook kept as alias
if 'META' in securities:
    securities['META'].update({'name': 'Meta Platforms Inc', 'hist_ticker': 'FB', 'status': 'renamed', 'note': 'Facebook Inc (FB) renamed Meta Platforms 10/2021, ticker META 6/2022; PDF carries both names as separate securities'})

# ---------------- trades ----------------
trades = []
for p in by_sec_pdf['trades']:
    raw = dict(zip(['shares', 'cost', 'price', 'fee', 'stcg', 'ltcg'], [x for x, _ in p['nums']]))
    v = {k: num(x) for k, x in raw.items()}
    typ = {'Buy security': 'buy', 'Sell security': 'sell'}.get(p['type'], p['type'])
    sh = abs(v['shares'])
    rec = {'d': iso(p['d']), 't': tick(p['name']), 'name': p['name'], 'type': typ, 'sh': r6(sh)}
    if typ == 'buy':
        rec.update(amt=r2(v['cost']), gross=r2(v['price']), px=round(v['price'] / sh, 6) if sh else None, fee=r2(v['fee']))
        if abs(v['cost'] - v['price'] - v['fee']) > 0.005:
            flag('buy: Cost != Price + Comm/Fees', d=rec['d'], t=rec['t'], page=p['page'], cost=v['cost'], price=v['price'], fee=v['fee'])
        if v['shares'] <= 0: flag('buy with non-positive shares', d=rec['d'], t=rec['t'], page=p['page'])
    elif typ == 'sell':
        rec.update(amt=r2(v['price'] - v['fee']), gross=r2(v['price']), px=round(v['price'] / sh, 6) if sh else None,
                   fee=r2(v['fee']), basis=r2(-v['cost']), st=r2(v['stcg']), lt=r2(v['ltcg']))
        if v['shares'] >= 0: flag('sell with non-negative shares', d=rec['d'], t=rec['t'], page=p['page'])
    else:
        flag('unexpected trade type', type=p['type'], page=p['page'])
    rec['raw'] = raw; rec['page'] = p['page']; rec['line'] = p['line']
    trades.append(rec)

# ---------------- distributions ----------------
DTYPE = {'Dividend': 'dividend', 'Foreign Tax': 'foreign_tax', 'Return of Capital': 'return_of_capital',
         'Long Term Capital Gain': 'cap_gain_lt', 'Short Term Capital Gain': 'cap_gain_st', 'Interest': 'interest'}
dists = []
for p in by_sec_pdf['dist']:
    raw = dict(zip(['shares', 'dividends', 'interest', 'stcg', 'ltcg', 'fees_tax'], [x for x, _ in p['nums']]))
    v = {k: num(x) for k, x in raw.items()}
    typ = DTYPE.get(p['type'])
    if typ is None:
        flag('unexpected distribution type', type=p['type'], page=p['page']); typ = p['type']
    if typ == 'dividend': amt = v['dividends']
    elif typ == 'foreign_tax': amt = v['fees_tax']
    elif typ == 'return_of_capital': amt = v['fees_tax']
    elif typ == 'cap_gain_lt': amt = v['ltcg']
    elif typ == 'cap_gain_st': amt = v['stcg']
    elif typ == 'interest': amt = v['interest']
    else: amt = None
    rec = {'d': iso(p['d']), 't': tick(p['name']), 'name': p['name'], 'type': typ, 'amt': r2(amt),
           'reinvest_sh': r6(v['shares']), 'reinvested': v['shares'] != 0, 'raw': raw, 'page': p['page'], 'line': p['line']}
    dists.append(rec)

# ---------------- corporate ----------------
CTYPE = {'Split security': 'split', 'Spinoff': 'spinoff', 'Merger': 'merger'}
corp = []
for p in by_sec_pdf['corp']:
    nums = [x for x, _ in p['nums']]
    raw = {'shares': nums[0]}
    rest = nums[1:]
    for c in p['cont']:
        rest += [x for x, _ in c['nums']]
    if rest:
        raw.update(dict(zip(['cash_received', 'stcg', 'ltcg'], rest)))
    typ = CTYPE.get(p['type'], p['type'])
    sh = num(nums[0])
    if typ == 'split' and sh < 0: typ = 'reverse_split'
    rec = {'d': iso(p['d']), 't': tick(p['name']), 'name': p['name'], 'type': typ, 'sh_delta': r6(sh), 'raw': raw, 'page': p['page'], 'line': p['line']}
    corp.append(rec)
# link pairs (same date, spinoff/merger)
for i, c in enumerate(corp):
    if c['type'] in ('spinoff', 'merger'):
        partner = [o for o in corp if o is not c and o['d'] == c['d'] and o['type'] == c['type']]
        if len(partner) == 1:
            o = partner[0]
            if c['type'] == 'spinoff':
                parent, child = (c, o) if c['sh_delta'] == 0 else (o, c)
            else:
                parent, child = (c, o) if c['sh_delta'] < 0 else (o, c)
            c['from'] = parent['t']; c['to'] = child['t']
        else:
            flag('spinoff/merger row without a unique partner', d=c['d'], t=c['t'], page=c['page'])

# ---------------- members ----------------
MTYPE = {'Deposit cash': 'deposit', 'Withdrawal': 'withdrawal', 'Withdrawal announced/valued': 'withdrawal_valued', 'Withdrawal paid': 'withdrawal_paid'}
members = []
for p in by_sec_pdf['members']:
    raw = dict(zip(['cash', 'units', 'wd_fee', 'stock_value'], [x for x, _ in p['nums']]))
    v = {k: num(x) for k, x in raw.items()}
    typ = MTYPE.get(p['type'])
    if typ is None: flag('unexpected member type', type=p['type'], page=p['page']); typ = p['type']
    rec = {'d': iso(p['d']), 'type': typ, 'cash': r2(v['cash']), 'units': r6(v['units']),
           'unit_value': round(v['cash'] / v['units'], 6) if v['cash'] and v['units'] else None,
           'wd_fee': r2(v['wd_fee']), 'stock_value': r2(v['stock_value']), 'raw': raw, 'page': p['page'], 'line': p['line']}
    members.append(rec)
# pair announced/valued with following paid row
pending = []
for m in members:
    if m['type'] == 'withdrawal_valued': pending.append(m)
    elif m['type'] == 'withdrawal_paid':
        if pending:
            a = pending.pop(0)
            m['paired_valued_date'] = a['d']; m['paired_units'] = a['units']
            m['unit_value_paired'] = round(m['cash'] / a['units'], 6)
            a['paid_date'] = m['d']; a['paid_cash'] = m['cash']; a['unit_value_paired'] = m['unit_value_paired']
        else:
            flag('withdrawal_paid without a preceding announced/valued row', d=m['d'], page=m['page'])
for a in pending: flag('withdrawal announced/valued never paid', d=a['d'], page=a['page'])

# ---------------- cash income / expenses ----------------
cash_flows = []
for p in by_sec_pdf['cash']:
    raw = dict(zip(['income', 'expense', 'interest', 'dividends'], [x for x, _ in p['nums']]))
    v = {k: num(x) for k, x in raw.items()}
    lines = [(p['top'], p['type'])] if p['type'] else []
    lines += [(c['top'], c['text']) for c in p['cont'] if c['text']]
    lines.sort()
    texts = [t for _, t in lines]
    typ = texts[0] if texts else None
    memo = ' '.join(texts[1:]) if len(texts) > 1 else None
    raw['type_cell'] = texts
    rec = {'d': iso(p['d']), 'type': typ.lower() if typ else None, 'memo': memo, 'account': p['acct'],
           'income': r2(v['income']), 'expense': r2(v['expense']), 'interest': r2(v['interest']), 'dividends': r2(v['dividends']),
           'raw': raw, 'page': p['page'], 'line': p['line']}
    if typ not in ('Expense', 'Interest'): flag('cash row with unexpected type', d=rec['d'], type=typ, page=p['page'])
    cash_flows.append(rec)

# ---------------- totals ----------------
def tot(sec): return [num(x) for x in totals[sec]['vals']]
T = tot('trades')
st = sum(num(t['raw']['stcg']) for t in trades); lt = sum(num(t['raw']['ltcg']) for t in trades)
check('totals trades STCG', abs(st - T[0]) < 0.005, parsed=r2(st), pdf=T[0])
check('totals trades LTCG', abs(lt - T[1]) < 0.005, parsed=r2(lt), pdf=T[1])
# extra (no printed total): fees, buys, sells
check('info trades sums (no PDF total printed)', True, buy_cost=r2(sum(t['amt'] for t in trades if t['type'] == 'buy')),
      sell_gross=r2(sum(t['gross'] for t in trades if t['type'] == 'sell')), fees=r2(sum(t['fee'] for t in trades)),
      sell_basis=r2(sum(t['basis'] for t in trades if t['type'] == 'sell')),
      n_buy=sum(t['type'] == 'buy' for t in trades), n_sell=sum(t['type'] == 'sell' for t in trades))
T = tot('dist')
for k, i in [('dividends', 0), ('interest', 1), ('stcg', 2), ('ltcg', 3), ('fees_tax', 4)]:
    s = sum(num(d['raw'][k]) for d in dists)
    check(f'totals distributions {k}', abs(s - T[i]) < 0.005, parsed=r2(s), pdf=T[i])
T = tot('corp')
for k, i in [('cash_received', 0), ('stcg', 1), ('ltcg', 2)]:
    s = sum(num(c['raw'][k]) for c in corp if k in c['raw'])
    check(f'totals corporate {k}', abs(s - T[i]) < 0.005, parsed=r2(s), pdf=T[i])
T = tot('members')
s = sum(m['cash'] for m in members); u = sum(num(m['raw']['units']) for m in members)
check('totals members cash', abs(s - T[0]) < 0.005, parsed=r2(s), pdf=T[0])
check('totals members units (6dp)', abs(u - T[1]) < 5e-7, parsed=r6(u), pdf=T[1])
check('totals members W/D fee', abs(sum(m['wd_fee'] for m in members) - T[2]) < 0.005, parsed=r2(sum(m['wd_fee'] for m in members)), pdf=T[2])
check('totals members stock value', abs(sum(m['stock_value'] for m in members) - T[3]) < 0.005, parsed=r2(sum(m['stock_value'] for m in members)), pdf=T[3])
T = tot('cash')
for k, i in [('income', 0), ('expense', 1), ('interest', 2), ('dividends', 3)]:
    s = sum(c[k] for c in cash_flows)
    check(f'totals cash income/expense {k}', abs(s - T[i]) < 0.005, parsed=r2(s), pdf=T[i])

# ---------------- gains relation ----------------
exc = []
for t in trades:
    if t['type'] != 'sell': continue
    lhs = t['gross'] - t['basis'] - t['fee']; rhs = t['st'] + t['lt']
    if abs(lhs - rhs) > 0.015:
        exc.append({'d': t['d'], 't': t['t'], 'page': t['page'], 'price_minus_basis_minus_fee': r2(lhs), 'st_plus_lt': r2(rhs), 'diff': r2(lhs - rhs)})
check('gains: Price - |Cost| - Comm/Fees == STCG + LTCG on every sell (tolerance 1.5c)', not exc, exceptions=exc,
      n_sells=sum(t['type'] == 'sell' for t in trades))
exc = []
for t in trades:
    if t['type'] == 'buy' and abs(t['amt'] - t['gross'] - t['fee']) > 0.005: exc.append({'d': t['d'], 't': t['t'], 'page': t['page']})
check('buys: Cost == Price + Comm/Fees', not exc, exceptions=exc)

# ---------------- share balances ----------------
events = []
for t in trades: events.append((t['d'], 0, t['t'], t['sh'] if t['type'] == 'buy' else -t['sh'], 'trade_' + t['type'], t['page']))
for d in dists:
    if d['reinvest_sh']: events.append((d['d'], 1, d['t'], d['reinvest_sh'], 'dist_' + d['type'], d['page']))
for c in corp: events.append((c['d'], 2, c['t'], c['sh_delta'], 'corp_' + c['type'], c['page']))
events.sort(key=lambda e: (e[0], e[1]))
bal = collections.defaultdict(float); neg = []
hist = collections.defaultdict(list)
for d, _, t, dsh, kind, pg in events:
    bal[t] += dsh
    hist[t].append((d, kind, round(dsh, 6), round(bal[t], 6)))
    if bal[t] < -0.001: neg.append({'d': d, 't': t, 'balance': round(bal[t], 6), 'kind': kind, 'page': pg})
check('share balance never negative (same-day order: trades, then distributions, then corporate)', not neg, negatives=neg[:40])

# split check: shares added vs ratio
split_tests = []
EXPECT = {('AAPL', '2014-06-09'): 7, ('AAPL', '2020-08-28'): 4, ('NVDA', '2021-07-20'): 4, ('NVDA', '2024-06-10'): 10,
          ('KO', '2012-08-10'): 2, ('CELG', '2014-06-26'): 2, ('SBUX', '2015-04-09'): 2, ('IBB', '2017-12-01'): 3,
          ('ISRG', '2021-10-05'): 3, ('AMZN', '2022-06-06'): 20, ('GOOG', '2022-07-15'): 20, ('TSLA', '2022-08-25'): 3,
          ('SPCE', '2024-06-17'): 1 / 20, ('NFLX', '2025-11-17'): 10}
for c in corp:
    if c['type'] not in ('split', 'reverse_split'): continue
    # balance just before the split row
    before = None
    for d, kind, dsh, b in hist[c['t']]:
        if kind.startswith('corp_') and d == c['d']:
            before = b - dsh; break
    ratio = EXPECT.get((c['t'], c['d']))
    exp_added = before * (ratio - 1) if ratio and before is not None else None
    implied = (before + c['sh_delta']) / before if before else None
    c['balance_before'] = round(before, 6); c['balance_after'] = round(before + c['sh_delta'], 6)
    c['implied_ratio'] = round(implied, 4) if implied else None
    ok = exp_added is not None and abs(exp_added - c['sh_delta']) < 0.002
    split_tests.append({'t': c['t'], 'd': c['d'], 'sh_delta_pdf': c['sh_delta'], 'balance_before': round(before, 6),
                        'expected_ratio': ratio, 'expected_added': round(exp_added, 4) if exp_added is not None else None,
                        'implied_ratio': c['implied_ratio'], 'ok': ok})
check('splits: PDF Shares == shares ADDED (balance_before*(ratio-1), tol 0.002), not new total', all(s['ok'] for s in split_tests), tests=split_tests)

closed_resid = []
positions_open = {}
for t, b in sorted(bal.items()):
    if abs(b) <= 0.001: continue
    positions_open[t] = round(b, 6)
EXPECTED_OPEN = ['AAPL', 'ACHR', 'AMZN', 'AXP', 'CAT', 'CCJ', 'CEG', 'COF', 'COST', 'GEV', 'GOOG', 'GS', 'HOOD', 'LLY', 'META',
                 'MSFT', 'NFLX', 'NOC', 'NVDA', 'NYT', 'TSM', 'TTWO', 'WMT', 'RKLB']
# "exited" = the last sell took the balance to <= 0.001 (whatever happened afterwards)
exited = {}
for t in bal:
    run = 0.0; last_zero = None
    for d, kind, dsh, b in hist[t]:
        if kind == 'trade_sell' and abs(b) <= 0.001: last_zero = d
        if kind == 'trade_buy' and last_zero and b > 0.5: last_zero = None
    if last_zero: exited[t] = last_zero
for t, b in sorted(bal.items()):
    if (t in exited or abs(b) < 0.5) and abs(b) > 0.001:
        after = [(d, kind, dsh) for d, kind, dsh, _ in hist[t] if t in exited and d > exited[t]]
        closed_resid.append({'t': t, 'residual': round(b, 6), 'exited_on': exited.get(t), 'events_after_exit': after})
check('fully exited securities end at 0 (|bal|<=0.001)', not closed_resid, n_exited=len(exited), residuals=closed_resid)
tiny = {t: round(b, 8) for t, b in bal.items() if 0 < abs(b) <= 0.001}
check('info: exited positions with tiny non-zero residual (<=0.001, rounding of 4-dp split/DRIP shares)', True, residuals=tiny)
missing = [t for t in EXPECTED_OPEN if t not in positions_open or positions_open[t] < 0.5]
extra_open = sorted(t for t, b in positions_open.items() if t not in EXPECTED_OPEN and b >= 0.5)
check('expected open list vs PDF open positions (>=0.5 sh)', not missing, missing_or_residual_only=missing, open_not_on_list=extra_open)
# old ledger comparison
old_open = OLD['open'] if OLD else []; old_sh = {c['t']: c.get('ledger') for c in OLD['checks'] if 't' in c} if OLD else {}; old_sheet = {c['t']: c.get('sheet') for c in OLD['checks'] if 't' in c} if OLD else {}
diffs = []
for t in (sorted(set(old_open) | set(positions_open)) if OLD else []):
    a = positions_open.get(t); b = old_sh.get(t)
    if a is None or b is None or abs(a - b) > 0.001:
        diffs.append({'t': t, 'pdf': a, 'old_ledger': b, 'old_sheet_total': old_sheet.get(t), 'diff': round((a or 0) - (b or 0), 6)})
WHY = {
 'AAPL': 'PDF has 3 AAPL dividend reinvestments the old ledger lacks: 2026-06-02 0.0002, 2026-09-04 0.0130, 2026-09-10 0.0595 (the two Sept ones look mis-assigned, see flags). Without the Sept ones AAPL = 70.00635 (matches old).',
 'CCJ': 'Old ledger counted the 2023 lot (107.1229, sold 2023-06-01 per PDF) as still open; PDF 68.1253 equals the old sheet Total row.',
 'CEG': 'Old ledger has a 2026-09-08 CEG reinvestment of 0.0130 sh; PDF books 0.0130 sh under AAPL on 2026-09-04 instead.',
 'COST': 'PDF has a 2026-05-18 reinvestment 0.0126 sh (plus $0.86 cash 2026-05-15) not in the old ledger.',
 'MSFT': 'Old ledger has a 2026-09-11 MSFT reinvestment of 0.0595 sh; PDF books 0.0595 sh under AAPL on 2026-09-10 instead.',
 'NVDA': 'PDF has the 2026-10-02 reinvestment 0.1607 sh missing from the old ledger; the rest (-0.0029) is rounding of the old ledger\'s split-adjusted lots. PDF dates the 29-sh sell 2024-10-05 (Saturday) vs old 2024-10-01.',
 'NYT': 'PDF sells the whole 40.0771 sh on 2026-10-19; old ledger missed the sale. 0.1332 sh DRIP residual remains.',
 'TSM': 'PDF has the 2026-10-12 reinvestment 0.0362 sh, after the old ledger was built. (PDF dates the first buy 2025-10-07 vs old 2025-10-17.)',
 'LQDA': 'Old ledger skipped this lot as a suspected Total row; PDF shows a real buy 2026-06-01, still open.',
 'MCK': 'Old ledger skipped the 3.4725 row as a Total row; PDF: sold 3.3822 on 2026-02-06, bought 3.4689 on 2026-03-06, plus DRIP (incl. 2 likely duplicate 10/02/26 rows) = 3.48331.',
 'RKLB': 'Old ledger has the RKLB buy (2026-10-15) but left RKLB off its open list and checks.',
 'COP': 'DRIP residual after exit.', 'D': 'DRIP residual after exit.', 'V': 'DRIP residual after exit (incl. the suspicious 2026-03-02 $17.45 dividend).',
}
for x in diffs: x['why'] = WHY.get(x['t'])
check('open positions vs old ledger (open list + per-ticker shares, tol 0.001); PDF taken as right', not diffs, differences=diffs)

# ---------------- units ----------------
run = 0.0; uv = []
for m in sorted(members, key=lambda m: m['d']):
    run += m['units']
    m['units_after'] = r6(run)
    uv.append({'d': m['d'], 'type': m['type'], 'cash': m['cash'], 'units': m['units'],
               'unit_value': m['unit_value'] if m['unit_value'] else m.get('unit_value_paired'), 'units_outstanding_after': r6(run),
               'note': 'paired announced/paid' if not m['unit_value'] and m.get('unit_value_paired') else None})
check('units: running sum ends at 3,869.487092', abs(run - 3869.487092) < 5e-7, final=r6(run))
check('info: unit value history (cash/units per member row; withdrawal_paid uses its paired announced units)', True, history=[x for x in uv if x['unit_value']])

# ---------------- cash ----------------
cf = []
for m in members:
    if m['cash']: cf.append((m['d'], 'member_' + m['type'], m['cash']))
for t in trades:
    cf.append((t['d'], 'buy ' + t['t'], -t['amt']) if t['type'] == 'buy' else (t['d'], 'sell ' + t['t'], t['amt']))
for d in dists:
    if d['type'] == 'foreign_tax': cf.append((d['d'], 'foreign_tax ' + d['t'], -d['amt']))
    elif not d['reinvested']: cf.append((d['d'], 'cash_' + d['type'] + ' ' + d['t'], d['amt']))
for c in cash_flows:
    v = c['income'] + c['expense'] + c['interest'] + c['dividends']
    if v: cf.append((c['d'], 'cashbook_' + (c['type'] or '') + '_' + c['account'], v))
cf.sort(key=lambda x: x[0])
bal_c = 0.0; low = (None, 1e9); series = []; year_end = {}
dayend = {}
for d, k, v in cf:
    bal_c += v
    dayend[d] = bal_c
    year_end[d[:4]] = round(bal_c, 2)
    series.append((d, k, round(v, 2), round(bal_c, 2)))
for d, b in dayend.items():
    if b < low[1]: low = (d, b)
neg_days = [(d, round(b, 2)) for d, b in dayend.items() if b < -0.005]
reinv = [d for d in dists if d['reinvested'] and d['type'] != 'foreign_tax']
comp = {
    'member_cash_net': r2(sum(m['cash'] for m in members)),
    'buys_cost': r2(-sum(t['amt'] for t in trades if t['type'] == 'buy')),
    'sells_net_of_fee': r2(sum(t['amt'] for t in trades if t['type'] == 'sell')),
    'cash_dividends_not_reinvested': r2(sum(d['amt'] for d in dists if d['type'] == 'dividend' and not d['reinvested'])),
    'cash_capgain_dists_not_reinvested': r2(sum(d['amt'] for d in dists if d['type'] in ('cap_gain_lt', 'cap_gain_st') and not d['reinvested'])),
    'cash_return_of_capital_not_reinvested': r2(sum(d['amt'] for d in dists if d['type'] == 'return_of_capital' and not d['reinvested'])),
    'foreign_tax': r2(-sum(d['amt'] for d in dists if d['type'] == 'foreign_tax')),
    'cashbook_interest': r2(sum(c['interest'] for c in cash_flows)),
    'cashbook_expenses': r2(sum(c['expense'] for c in cash_flows)),
    'reinvested_distributions_excluded(cash-neutral)': r2(sum(d['amt'] for d in reinv)),
}
check('cash: estimated club cash (bank+broker), day-end balance never negative and final >= 0', bal_c > -1 and not neg_days,
      final=r2(bal_c), negative_day_ends=neg_days, bank_expenses=r2(sum(c['expense'] for c in cash_flows if c['account']=='Bank')),
      broker_expenses=r2(sum(c['expense'] for c in cash_flows if c['account']=='Broker')),
      logic='cash += member Cash column on every row (deposit +, Withdrawal -, Withdrawal paid -; Withdrawal announced/valued has $0 cash so it only moves units: no double count); -= buy Cost (incl fee); += sell Price - Comm/Fees; += Dividends/cap-gain/RoC amounts only when the Shares column is 0 (not reinvested; reinvested rows are cash-neutral); -= Foreign Tax (Fees/Tax col); += cashbook interest; += cashbook expenses (negative). Bank and broker accounts are combined (9 of 11 expenses are paid from the Bank account).', components=comp, lowest={'d': low[0], 'balance': r2(low[1])}, year_end=year_end)

# ---------------- analysis flags ----------------
def find(sec, **kw):
    return [r for r in sec if all(r.get(k) == v for k, v in kw.items())]
mck = find(dists, d='2026-10-02', t='MCK')
if len(mck) > 1:
    flag(f'MCK dividend 2026-10-02 ($3.26, 0.0036 sh) appears {len(mck)} times with identical values; likely duplicate entries in myICLUB (excess ${r2(3.26*(len(mck)-1))}, {r6(0.0036*(len(mck)-1))} sh). Kept as printed because the PDF Dividends total includes all of them.',
         pages=[m['page'] for m in mck], lines=[m['line'] for m in mck])
for x in find(dists, d='2026-03-02', t='V'):
    flag('V dividend 2026-03-02 $17.45 (reinvested 0.0547 sh) is booked after the full V sale on 2025-11-21 (27.06428 sh); its size implies ~26 sh held. The $0.03 dividend on 2026-03-03 fits the 0.0547 sh actually left. Probably an erroneous/duplicated entry; it causes most of the V residual.', page=x['page'], line=x['line'])
for t, b in sorted(positions_open.items()):
    if abs(b) < 0.5:
        last = [e for e in events if e[2] == t][-1]
        flag(f'{t}: fractional residual {b} sh left after the position was exited; comes from dividends reinvested after the final sell (last event {last[0]} {last[4]}).', page=last[5])
nyt = find(trades, t='NYT', type='sell')
if nyt:
    flag('NYT: PDF sells 40.0771 sh on 2026-10-19 (the whole position); old ledger still lists NYT as open with 40.0771 sh. Only a 0.1332 sh DRIP residual (2026-10-23 dividend) remains per the PDF.', page=nyt[0]['page'], line=nyt[0]['line'])
for x in dists:
    if x['type'] == 'foreign_tax' and num(x['raw']['dividends']) != 0:
        pass
ft = [x for x in dists if x['type'] == 'foreign_tax']
flag(f'Foreign Tax rows ({len(ft)}) print the tax both in the Dividends column and in Fees/Tax. So the PDF Dividends total $18,856.07 includes ${r2(sum(x["amt"] for x in ft))} of foreign tax; true gross dividends = ${r2(sum(x["amt"] for x in dists if x["type"]=="dividend"))}.')
roc = [x for x in dists if x['type'] == 'return_of_capital']
flag(f'Return of Capital rows ({len(roc)}, ${r2(sum(x["amt"] for x in roc))}) carry their amount in the Fees/Tax column and a non-zero Shares value (reinvested). Fees/Tax total $978.42 = foreign tax $42.85 + RoC $935.57. Largest: Prims Telcom 2013-08-28 $778.06 = $8.50/sh on 91.5361 sh, which added 194.515 sh (needed for the 286.0511 sh sale to balance).', pages=sorted({x['page'] for x in roc}))
flag('Trades Totals row does not equal the sum of the printed rows: STCG printed rows sum to ($1,561.09) vs Totals ($1,561.05); LTCG $88,683.96 vs $88,683.95. Sum of (Price - |Cost| - Fees) over sells = $87,122.89, sum of printed STCG+LTCG = $87,122.87, Totals combined = $87,122.90. 12 sells have a 1-cent gap between Price-|Cost|-Fees and STCG+LTCG; myICLUB evidently totals unrounded values. No missing or misread row (pdfplumber and pdftotext agree on every row).', page=17)
for t in trades:
    import datetime as _dt
    if _dt.date.fromisoformat(t['d']).weekday() >= 5:
        flag(f'trade dated on a weekend: {t["d"]} {t["t"]} {t["type"]} {t["sh"]} sh', page=t['page'], line=t['line'])
amz = find(trades, d='2025-01-01', t='AMZN')
for x in amz: flag('AMZN sell of 0.0004 sh dated 2025-01-01 (market holiday); fractional cleanup', page=x['page'], line=x['line'])
flag('Splits/Spinoffs: spinoff and merger pairs print the Cash received/STCG/LTCG values ($0.00) on a separate line between (or, for Pfizer/VTRS, under) the two rows; those values are attached to one row of the pair in raw. Mondelez, Biogen and Pfizer show 0.0000 shares (parent keeps its shares); Tesoro (21.8747) is removed and Andeavor +21.8747 added (rename booked as merger).', page=49)
flag('Cash Income and Expenses: the Type cell is two lines (type above, memo below) vertically centred on the row, so pdftotext puts the memo on the date line for some rows (e.g. 06/20/13 "Wire Transfer Fee $25"). Parsed from pdfplumber positions: type = first line, memo = second.', pages=[52, 53])
flag('Member rows 12/30/19 Withdrawals ($1,953.55, $1,510.25) and 01/01/20 Deposits of the same amounts, and 10/31/20 Withdrawal/Deposit $1,451.35, look like transfers of capital between member accounts (net $0 cash). Counted as printed (they net to zero in cash).', page=51)
flag('Distribution dividends with Shares = 0 (cash, not reinvested): heavy in 2021-2025 (~300 rows); in 2012 and 2024-2026 several reinvestments were booked as a cash dividend plus a separate small Buy. Both treatments are cash-consistent.')
for c in corp:
    if c['type'] in ('split', 'reverse_split') and c.get('implied_ratio'):
        pass

aapl_bad = [x for x in dists if x['t'] == 'AAPL' and x['d'] in ('2026-09-04', '2026-09-10')]
for x in aapl_bad:
    guess = 'CEG (same size as CEG 6/08 $3.94; old ledger has CEG 0.013 sh on 2026-09-08)' if x['d'] == '2026-09-04' else 'MSFT (same size as MSFT 6/12 $29.55; implied price $497/sh is not Apple; old ledger has MSFT 0.0595 sh on 2026-09-11)'
    flag(f'AAPL dividend {x["d"]} ${x["amt"]} / {x["reinvest_sh"]} sh is probably mis-assigned in myICLUB: Apple pays in Feb/May/Aug/Nov, not September. Likely {guess}. Kept as printed.', page=x['page'], line=x['line'])
for x in dists:
    if x['t'] == 'DIS' and x['d'] == '2016-01-11':
        flag('DIS dividend 2016-01-11 is printed as $0.01 but reinvested 0.2089 sh (implied $0.05/sh; DIS ~$100). Old ledger: $21.14 for 0.2089 sh on 2016-01-12. Dividend income likely understated by ~$21.13 (cash-neutral since reinvested). Kept as printed ($0.01) because the PDF total uses it.', page=x['page'], line=x['line'])
adj = {'AAPL': -sum(x['reinvest_sh'] for x in aapl_bad), 'CEG': sum(x['reinvest_sh'] for x in aapl_bad if x['d'] == '2026-09-04'),
       'MSFT': sum(x['reinvest_sh'] for x in aapl_bad if x['d'] == '2026-09-10'), 'MCK': -0.0072, 'V': -0.0547}
positions_open_if_flags_fixed = {t: round(b + adj.get(t, 0), 6) for t, b in positions_open.items()}
byd = collections.defaultdict(list)
for m in members:
    if m['unit_value']: byd[m['d']].append(m)
for dd, ms in byd.items():
    vals = [m['unit_value'] for m in ms]
    if max(vals) / min(vals) > 1.001:
        flag(f'member rows on {dd} imply different unit values the same day: ' + ', '.join(f"{m['type']} ${m['cash']} / {m['units']} u = {m['unit_value']}" for m in ms), page=ms[0]['page'], lines=[m['line'] for m in ms])
# securities: add final shares, first/last dates
for t, sdat in securities.items():
    ev = [e for e in events if e[2] == t]
    allr = [r for r in trades + dists + corp if r['t'] == t]
    sdat['final_shares'] = round(bal.get(t, 0.0), 6)
    sdat['first'] = min((r['d'] for r in allr), default=None); sdat['last'] = max((r['d'] for r in allr), default=None)
    sdat['seen_in_pdf'] = bool(allr)
unused = [t for t, sdat in securities.items() if not sdat['seen_in_pdf']]
if unused: flag('ticker map entries not seen in PDF', tickers=unused)
positions_open_material = {t: b for t, b in positions_open.items() if b >= 0.5}
uncertain = {t: securities[t]['note'] for t in securities if securities[t]['uncertain']}

out = {
    'source': f'myICLUB Transaction Summary {int(EXPORT[5:7])}-{int(EXPORT[8:])}-{EXPORT[:4]} (PDF)', 'generated': EXPORT,
    'range': [min(x['d'] for x in trades + dists + members + cash_flows + corp), max(x['d'] for x in trades + dists + members + cash_flows + corp)],
    'report_range': ['2012-05-01', '2026-12-07'],
    'counts': {'trades': len(trades), 'buys': sum(t['type'] == 'buy' for t in trades), 'sells': sum(t['type'] == 'sell' for t in trades),
               'distributions': len(dists), 'corporate': len(corp), 'members': len(members), 'cash_flows': len(cash_flows)},
    'conventions': {
        'trades': 'buy: amt = Cost (paid incl fee), gross = Price (before fee), px = gross/sh. sell: gross = Price (gross proceeds), amt = gross - fee (net cash received), basis = -Cost, st/lt = STCG/LTCG; relation st+lt = gross - basis - fee.',
        'distributions': 'amt: dividend=Dividends col; foreign_tax=Fees/Tax col (PDF also repeats it in the Dividends col); return_of_capital=Fees/Tax col; cap_gain_lt=LTCG col; cap_gain_st=STCG col. reinvest_sh = Shares col (shares added).',
        'corporate': 'sh_delta = Shares col = shares added (removed if negative), verified against running balances.',
        'members': 'cash>0 deposit, <0 withdrawal; withdrawal_valued moves units only, withdrawal_paid moves cash only; unit_value = cash/units when both nonzero, unit_value_paired = paid cash / announced units.',
    },
    'securities': securities, 'trades': trades, 'distributions': dists, 'corporate': corp, 'members': members,
    'cash_flows': cash_flows, 'positions_open': positions_open, 'positions_open_material': positions_open_material, 'positions_open_if_flags_fixed': positions_open_if_flags_fixed, 'uncertain_tickers': uncertain, 'unit_value_history': [x for x in uv if x['unit_value']], 'checks': checks, 'flags': flags,
    'cash_series': [{'d': d, 'what': k, 'amt': v, 'bal': b} for d, k, v, b in series],
}
json.dump(out, open(BASE + '/ledger_pdf.json', 'w'), indent=1)
json.dump({'hist': hist}, open(BASE + '/share_hist.json', 'w'), indent=0)
for c in checks:
    print(c['result'], c['check'], {k: v for k, v in c.items() if k not in ('check', 'result', 'history', 'tests')})
print('FLAGS', len(flags))
for f in flags: print(f)
print(positions_open)
