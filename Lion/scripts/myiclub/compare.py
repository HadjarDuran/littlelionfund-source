# Compare the rebuilt unit value with the live spreadsheet's month-ends and myICLUB's member valuations.
#   python3 compare.py <work>     (needs <work>/livexlsx/live.xlsx; read-only)
import json, sys, bisect, openpyxl, datetime as D, statistics
SP = sys.argv[1]
F = json.load(open(f'{SP}/rebuild/fund.json')); ds = [r['d'] for r in F]
def at(d):
    i = bisect.bisect_right(ds, d) - 1; return F[i] if i >= 0 else None
wb = openpyxl.load_workbook(f'{SP}/livexlsx/live.xlsx', data_only=True)
uv = [(r[0].date().isoformat(), r[1]) for r in wb['Unit Value by Month'].iter_rows(min_row=3, values_only=True) if isinstance(r[0], D.datetime) and isinstance(r[1], (int, float))]
devs = []
print('month       sheet   rebuilt   diff%   (nav, units)')
for d, u in uv:
    f = at(d)
    if not f or not f['uv']: continue
    dv = f['uv'] / u - 1; devs.append((d, dv))
    if d[5:7] in ('06', '12') or abs(dv) > 0.03 or d >= '2024-09':
        print(d, f'{u:8.3f} {f["uv"]:8.3f} {dv*100:7.2f}%  ({f["nav"]:.0f}, {f["units"]:.2f})')
a = [abs(x) for d, x in devs if d < '2024-11']
print('through Oct 2024: median |diff| %.2f%%, 90th pct %.2f%%, max %.2f%%' % (statistics.median(a)*100, sorted(a)[int(len(a)*.9)]*100, max(a)*100))
L = json.load(open(f'{SP}/txparse/ledger_pdf.json'))
print('\nPDF member valuations vs rebuilt month-end before the row:')
for m in L['members']:
    v = m.get('unit_value') or m.get('unit_value_paired')
    if not v: continue
    me = (D.date.fromisoformat(m['d']).replace(day=1) - D.timedelta(days=1)).isoformat()
    f = at(me); f2 = at(m['d'])
    print(m['d'], m['type'][:10].ljust(10), f'{v:8.4f}', ' rebuilt prev month-end %.4f (%+.2f%%)  same day %.4f' % (f['uv'], (f['uv']/v-1)*100, f2['uv']) if f and f['uv'] else '')
