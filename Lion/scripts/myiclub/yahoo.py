# usage: python3 yahoo.py <work>/px/yahoo T1 T2 ...  (skips tickers already saved)
# Fetch full daily history (2010-01-01 → today) from Yahoo's chart API.
# Saves {t, src, first, last, splits:[[date, ratio]], divs:[[date, amt]], rows:[[date, close_raw, close_splitadj]]}
# close_raw = the price that actually traded that day (Yahoo's close is split-adjusted, so we undo later splits).
import json, sys, time, urllib.request, datetime, os
OUT = sys.argv[1]; tickers = sys.argv[2:]
os.makedirs(OUT, exist_ok=True)
P1 = int(datetime.datetime(2010, 1, 1).timestamp()); P2 = int(time.time()) + 86400
def get(t):
    for host in ('query1', 'query2'):
        url = f'https://{host}.finance.yahoo.com/v8/finance/chart/{t}?period1={P1}&period2={P2}&interval=1d&events=div%2Csplit&includeAdjustedClose=true'
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
            return json.load(urllib.request.urlopen(req, timeout=40))
        except Exception as e:
            err = e
    raise err
for t in tickers:
    fn = f'{OUT}/{t}.json'
    if os.path.exists(fn): continue
    try:
        j = get(t)['chart']['result'][0]
    except Exception as e:
        print('FAIL', t, e); continue
    ts = j.get('timestamp') or []
    q = j['indicators']['quote'][0]; cl = q.get('close') or []
    gmt = j['meta'].get('gmtoffset', 0)
    day = lambda s: datetime.datetime.utcfromtimestamp(s + gmt).strftime('%Y-%m-%d')
    ev = j.get('events', {})
    splits = sorted([[day(v['date']), v['numerator'] / v['denominator']] for v in ev.get('splits', {}).values()])
    divs = sorted([[day(v['date']), v['amount']] for v in ev.get('dividends', {}).values()])
    rows = []
    for s, c in zip(ts, cl):
        if c is None: continue
        d = day(s)
        f = 1.0
        for sd, r in splits:
            if sd > d: f *= r
        rows.append([d, round(c * f, 4), round(c, 4)])
    # de-dupe dates (Yahoo sometimes repeats the live bar)
    ded = {}
    for r in rows: ded[r[0]] = r
    rows = [ded[k] for k in sorted(ded)]
    json.dump({'t': t, 'src': 'yahoo', 'first': rows[0][0] if rows else None, 'last': rows[-1][0] if rows else None,
               'splits': splits, 'divs': divs, 'rows': rows}, open(fn, 'w'))
    print('ok', t, len(rows), rows[0][0] if rows else '-', rows[-1][0] if rows else '-', 'splits', splits)
    time.sleep(0.4)
