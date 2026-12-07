# Turn the parsed myICLUB ledger + the rebuilt daily series into the app's static data files.
#   python3 -I export_app.py <work dir> <Lion/public/data>
# Reads  <work>/txparse/ledger_pdf.json, <work>/rebuild/{fund.json,prices.json}, <work>/rebuild/compare.json (optional)
# Writes <data>/ledger.json, <data>/fund.json, <data>/prices/<T>.json (tickers the live price feed can't serve)
import json, sys, os, glob
W, OUT = sys.argv[1], sys.argv[2]
L = json.load(open(f'{W}/txparse/ledger_pdf.json'))
F = json.load(open(f'{W}/rebuild/fund.json'))
P = json.load(open(f'{W}/rebuild/prices.json'))
CMP = json.load(open(f'{W}/rebuild/compare.json')) if os.path.exists(f'{W}/rebuild/compare.json') else None

# Tickers the live feed (/api/hist → Yahoo) can't serve correctly: delisted, or the symbol now
# belongs to a different company. Their history ships as static files.
STATIC = sorted(t for t, v in P.items() if v['meta']['src'] and not v['meta']['src'].startswith('Yahoo Finance'))
STATIC = sorted(set(STATIC) | {'TSL', 'SIX'})

def r(x, n=4): return None if x is None else round(x, n)
tx = []
for x in L['trades']:
    o = {'d': x['d'], 't': x['t'], 'type': x['type'], 'sh': r(x['sh']), 'px': r(x['gross'] / x['sh'] if x['sh'] else None),
         'amt': r(x['amt'], 2), 'fee': r(x['fee'], 2), 'pg': x['page']}
    if x['type'] == 'sell':
        o.update(basis=r(x['basis'], 2), st=r(x['st'], 2), lt=r(x['lt'], 2), gain=r((x['st'] or 0) + (x['lt'] or 0), 2))
    tx.append(o)
LABEL = {'dividend': 'Dividend', 'cap_gain_lt': 'Long-term capital gain distribution', 'cap_gain_st': 'Short-term capital gain distribution',
         'return_of_capital': 'Return of capital', 'foreign_tax': 'Foreign tax withheld', 'interest': 'Interest'}
for x in L['distributions']:
    lab = LABEL.get(x['type'], x['type'].replace('_', ' ').capitalize())
    if x['type'] == 'foreign_tax':
        tx.append({'d': x['d'], 't': x['t'], 'type': 'dividend', 'amt': -abs(r(x['amt'], 2)), 'memo': lab, 'pg': x['page']})
    elif x.get('reinvest_sh'):
        tx.append({'d': x['d'], 't': x['t'], 'type': 'buy', 'drip': True, 'sh': r(x['reinvest_sh']), 'amt': r(x['amt'], 2),
                   'px': r(x['amt'] / x['reinvest_sh']) if x['amt'] else None, 'memo': lab + ' reinvested', 'pg': x['page']})
    else:
        tx.append({'d': x['d'], 't': x['t'], 'type': 'dividend', 'amt': r(x['amt'], 2), 'memo': lab, 'pg': x['page']})
for x in L['corporate']:
    o = {'d': x['d'], 't': x['t'], 'pg': x['page']}
    if x['type'] in ('split', 'reverse_split'):
        k = x.get('implied_ratio') or 1
        ratio = f'{round(k)}:1' if k >= 1 else f'1:{round(1 / k)}'
        o.update(type='split', sh=r(x['sh_delta']), ratio=ratio, memo=f'Stock split {ratio}')
    elif x['type'] == 'spinoff':
        if x.get('sh_delta'):
            o.update(type='spinoff', sh=r(x['sh_delta']), memo=f"{x['t']} shares received in a spinoff" + (f" from {x['from']}" if x.get('from') else ''))
        else:
            o.update(type='note', memo=f"Spinoff" + (f" of {x['to']}" if x.get('to') else ''))
    elif x['type'] == 'merger':
        o.update(type='merger', sh=r(x['sh_delta']), memo=('Shares converted in a merger' + (f" into {x['to']}" if x.get('to') else '') + (f" from {x['from']}" if x.get('from') else '')))
    else:
        o.update(type='note', memo=x['type'])
    tx.append(o)
ORDER = {'split': 0, 'spinoff': 0, 'merger': 0, 'note': 0, 'sell': 1, 'buy': 2, 'dividend': 3}
tx.sort(key=lambda o: (o['d'], ORDER.get(o['type'], 9), o['t']))
for i, o in enumerate(tx, 1): o['id'] = i
for o in tx:
    for k in [k for k, v in o.items() if v is None]: del o[k]

members = [{'d': m['d'], 'type': m['type'], 'cash': m['cash'], 'units': m['units'],
            **({'uv': r(m.get('unit_value') or m.get('unit_value_paired'))} if (m.get('unit_value') or m.get('unit_value_paired')) else {})}
           for m in L['members']]
cash = [{'d': c['d'], 'type': c['type'], 'memo': c.get('memo') or '', 'account': c.get('account'),
         'amt': round((c.get('income') or 0) + (c.get('expense') or 0) + (c.get('interest') or 0) + (c.get('dividends') or 0), 2)} for c in L['cash_flows']]
units = round(sum(m['units'] for m in L['members']), 6)
material = {t: r(n) for t, n in L['positions_open'].items() if n > 0.5}
sources = {t: {'src': v['meta']['src'], 'est': v['meta']['factor'] is None, 'first': v['meta']['first'], 'last': v['meta']['last'],
               'held': v['meta']['held'], 'static': t in STATIC, 'maxdev': v['meta']['maxdev']} for t, v in P.items()}
ledger = {
    'source': L['source'], 'generated': L['generated'], 'range': [tx[0]['d'], tx[-1]['d']],
    'counts': {'buys': sum(1 for o in tx if o['type'] == 'buy' and not o.get('drip')), 'sells': sum(1 for o in tx if o['type'] == 'sell'),
               'reinvested': sum(1 for o in tx if o.get('drip')), 'dividends': sum(1 for o in tx if o['type'] == 'dividend'),
               'events': sum(1 for o in tx if o['type'] in ('split', 'spinoff', 'merger', 'note')), 'tickers': len({o['t'] for o in tx}),
               'members': len(members), 'cash': len(cash)},
    'open': sorted(material), 'positions': material, 'units': units, 'cashEnd': F[-1]['cash'],
    'securities': {t: {k: s.get(k) for k in ('name', 'status', 'note', 'hist_ticker')} for t, s in L['securities'].items()},
    'priceSources': sources,
    'checks': [{'check': c.get('check'), 'result': c.get('result'), **{k: v for k, v in c.items() if k not in ('check', 'result') and isinstance(v, (int, float, str))}} for c in L['checks']],
    'warnings': [{'msg': f['msg'], 'pg': f.get('page') or (f.get('pages') or [None])[0]} for f in L['flags']],
    'rebuildCheck': CMP,
    'txns': tx, 'members': members, 'cash': cash,
}
os.makedirs(OUT, exist_ok=True)
json.dump(ledger, open(f'{OUT}/ledger.json', 'w'), separators=(',', ':'))
# Daily fund record: [date, unit value, total value, cash, units]
json.dump({'generated': L['generated'], 'source': 'Rebuilt day by day from the myICLUB transaction record and daily closing prices',
           'cols': ['d', 'uv', 'nav', 'cash', 'units'],
           'rows': [[f['d'], f['uv'], f['nav'], f['cash'], f['units']] for f in F if f['uv']]},
          open(f'{OUT}/fund.json', 'w'), separators=(',', ':'))
os.makedirs(f'{OUT}/prices', exist_ok=True)
for old in glob.glob(f'{OUT}/prices/*.json'): os.remove(old)
for t in STATIC:
    json.dump([{'date': d, 'close': c} for d, c in P[t]['rows']], open(f'{OUT}/prices/{t}.json', 'w'), separators=(',', ':'))
print('txns', len(tx), ledger['counts'], 'units', units, 'static prices', STATIC)
for f in ['ledger.json', 'fund.json']: print(f, os.path.getsize(f'{OUT}/{f}'))
