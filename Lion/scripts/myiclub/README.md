# Rebuilding the fund's history from myICLUB

These scripts turn the myICLUB **Transaction Summary** PDF (every trade,
dividend, split, member deposit and withdrawal since May 2012) into the
three static files the dashboard reads:

| File | What it is |
|---|---|
| `Lion/public/data/ledger.json` | Every transaction, member row and cash item, with its PDF page; open positions; units outstanding; where each stock's prices come from; the parser's checks and flags. |
| `Lion/public/data/fund.json` | The fund rebuilt for every trading day: `[date, unit value, total value, cash, units]`. This is the line on every "Unit value" chart and the returns table. |
| `Lion/public/data/prices/<T>.json` | Daily closes for stocks the live price feed can't serve (delisted, or the ticker now belongs to another company). |

## Run it

Needs Python 3, `pdfplumber`, `pdftotext` (poppler-utils), and `openpyxl`
only for the optional spreadsheet comparison. Network access to
`query1.finance.yahoo.com` and `raw.githubusercontent.com`.

```bash
pip install pdfplumber openpyxl
```

```bash
MYICLUB_DATE=2026-12-07 bash Lion/scripts/myiclub/run.sh "Transaction Summary.pdf" /tmp/llf-work "Little_Lion_Fund_Live_Spreadsheet.xlsx"
```

Use the date printed on the PDF for `MYICLUB_DATE`. The spreadsheet argument
is optional. The work folder keeps downloaded prices, so a re-run only fetches
new tickers. Set `DATA=/some/folder` to write the output somewhere other than
`Lion/public/data` first.

Then:

1. Read the `pass` / `FAIL` lines from `build.py`. They tie the parsed rows
   back to the PDF's own totals, row counts and running share balances. On the
   12/7/2026 export, 31 of 36 pass. The 5 that fail are a 1–4 cent rounding
   difference in myICLUB's totals and four tiny reinvested-dividend leftovers
   (COP, D, NYT, V). All of them are explained in `ledger.json` → `warnings`.
2. Read `<work>/rebuild/report.txt`. It shows, per stock, which price source was
   used and the largest gap between a recorded trade price and that day's
   close (`maxdev`).
3. If you passed the spreadsheet, check the comparison. Through Oct 2024 the
   rebuilt month-ends match the spreadsheet's with a median gap of 0.02%.
4. `npm test` in `Lion/` (the last test checks the three files agree with
   each other), then commit the files in `Lion/public/data/`.

## The steps (what `run.sh` does)

| Step | Script | Output |
|---|---|---|
| 1 | `dump.py` | every word on every PDF page with its position (`txparse/words.json`) |
| 2 | `pdftotext -layout` | the same PDF as text, used as an independent second reading |
| 3 | `build.py` (+ `rows.py`, `tickers.py`) | `txparse/ledger_pdf.json`: the checked ledger. Both readings must agree row for row. |
| 4 | `yahoo.py` | daily closes since 2010, as actually traded (later splits undone) |
| 5 | `fetch_archives.sh` (`ghfetch.sh`) | archived closes for delisted stocks from public GitHub datasets |
| 6 | `rebuild.py` | `rebuild/fund.json` (the daily walk) and `rebuild/prices.json` |
| 7 | `compare.py` (optional) | rebuilt vs. spreadsheet month-ends and vs. myICLUB's own member valuations |
| 8 | `export_app.py` | the three app files |

## Conventions worth knowing

- **Buys:** Cost = Price + fee. **Sells:** STCG + LTCG = Price − cost − fee.
- **Splits:** the PDF's "Shares" column holds the shares *added*. A
  distribution with shares > 0 was reinvested, so no cash moves.
- **Member withdrawals** appear twice: a "valued" row moves units and a "paid"
  row moves cash, usually a few days apart. The cash leaves on the valuation
  date, so the unit value doesn't jump in between.
- **Price sources** are checked against the club's own trade prices. An
  archived file is rescaled only when every trade agrees on the same factor
  (spread < 3%), and is "un-split" with the club's split records when that
  fits the trades better. Thermon (THI) and Primus Telecom (PTGI) have no
  daily history anywhere we could find, so they use a straight line between
  the club's trade prices. Both were small, short holdings in 2012–2013, and
  they are marked as estimated on the Data page.
- **Reused tickers:** Priceline is valued from BKNG. TSL (Trina Solar) and
  SIX (Six Flags) use archives, because today's TSL and SIX are other
  companies.
