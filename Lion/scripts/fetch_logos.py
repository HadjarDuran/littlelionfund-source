# Download company logos for every stock the fund holds or has held, shrink
# them, and write the list the site uses (public/js/logos.js).
#   python3 Lion/scripts/fetch_logos.py            (needs Pillow; skips logos already saved)
# Source: the public nvstly/icons collection on GitHub (white/light logos on a
# transparent background, made for dark UIs, so the site shows them on a
# dark tile). Logos are the companies' trademarks, used only to identify
# holdings. A ticker with no logo keeps the coloured letter tile.
import io, json, os, sys, urllib.request
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent / 'public'
OUT = ROOT / 'logos'; OUT.mkdir(exist_ok=True)
SRC = 'https://raw.githubusercontent.com/nvstly/icons/main/ticker_icons/{}.png'
SIZE = 96  # shown at up to ~40 px, so this is sharp on retina screens

L = json.load(open(ROOT / 'data' / 'ledger.json'))
tickers = set(L['securities'])
try:  # current holdings from the live site, if reachable
    req = urllib.request.Request('https://littlelionfunddashboard.dwu-4ce.workers.dev/api/holdings', headers={'User-Agent': 'Mozilla/5.0'})
    tickers |= {h['t'] for h in json.load(urllib.request.urlopen(req, timeout=30))}
except Exception as e:
    print('holdings not fetched:', e)
# Old tickers whose logo is filed under the company's current symbol
ALIAS = {'FB': 'META', 'PCLN': 'BKNG', 'KFT': 'MDLZ'}

have, miss = [], []
for t in sorted(tickers):
    f = OUT / f'{t}.png'
    if f.exists(): have.append(t); continue
    try:
        data = urllib.request.urlopen(urllib.request.Request(SRC.format(ALIAS.get(t, t)), headers={'User-Agent': 'Mozilla/5.0'}), timeout=30).read()
        im = Image.open(io.BytesIO(data)).convert('RGBA')
        bb = im.getbbox()  # trim empty margins so every logo fills its tile alike
        if bb: im = im.crop(bb)
        im.thumbnail((SIZE, SIZE), Image.LANCZOS)
        canvas = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
        canvas.paste(im, ((SIZE - im.width) // 2, (SIZE - im.height) // 2), im)
        canvas.save(f, optimize=True)
        have.append(t)
    except Exception as e:
        miss.append(t)
(ROOT / 'js' / 'logos.js').write_text(
    '// Tickers with a logo in /logos/<T>.png (written by scripts/fetch_logos.py).\n'
    f'const LOGOS = new Set({json.dumps(sorted(have))});\n')
print(len(have), 'logos;', len(miss), 'without:', ' '.join(miss))
