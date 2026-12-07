# The fund rebuilt from myICLUB (December 2026)

On 12/7/2026 the dashboard switched its record of truth to the myICLUB
**Transaction Summary** (5/1/2012 – 12/7/2026, 52 pages). Every trade,
dividend, split, member deposit and withdrawal was parsed and checked against
the PDF's own totals. The fund was then valued for every trading day since
May 2012 using daily closing prices. This note covers what that found.

## What's in the record

| | Count |
|---|---|
| Buys / sells | 328 / 180 |
| Dividends reinvested / paid in cash | 612 / 369 |
| Splits, spinoffs, mergers | 22 |
| Member deposits and withdrawals | 61 |
| Stocks held at some point | 128 |
| Trading days rebuilt | 3,656 (5/22/2012 – 12/4/2026) |

The parser reads every page two independent ways (word positions and plain
text) and requires them to agree row for row. 31 of its 36 checks pass. The
other 5 are 1–4 cent rounding differences in myICLUB's own totals and four
tiny leftover fractions from reinvested dividends (COP, D, NYT, V).

Prices: 114 stocks come from Yahoo Finance, which supplies the price each
stock actually traded at, with later splits undone. 12 delisted stocks come
from archived daily files (Time Warner, Celgene, Kraft, Andeavor/Tesoro,
Green Mountain, CNOOC, Express, Bioverativ, Trina Solar, Six Flags, Atlas Air).
Every source is checked against the club's own trade prices. Thermon and
Primus Telecom have no daily history anywhere, so they are estimated with a
straight line between the club's trade prices. Both were small holdings in
2012–13.

## How well it matches the spreadsheet

The rebuilt month-end unit value matches the spreadsheet's "Unit Value by
Month" to a **median of 0.02%** through Oct 2024. It also matches the unit
values myICLUB itself used for member deposits and withdrawals to about 0.05%.
So the method is right, and the months that differ are worth a look:

| Month-end | Typed in | Rebuilt | Why |
|---|---|---|---|
| May 2017 | $16.10 | $16.60 | probably a typo |
| Apr 2025 | $50.94 | $46.50 | probably a typo (Mar $46.43, May $50.32) |
| Oct 2025 | $67.88 | $59.40 | typo (Sep and Nov both $58.12) |
| Sep 2026 | $56.06 | $59.68 | worked out with 4,111.03 units (see below) |
| Nov 2026 | $52.32 | $55.70 | worked out with 4,111.03 units |

Data → Checks lists every month more than 1% off, with the reason when it's
known.

## Findings to act on

1. **Units outstanding are 3,869.487092, not 4,111.03.** 4,111.03 is the
   count at the end of 2023. Withdrawals and deposits in 2024–2025 (net
   −241.50 units, the last on 7/3/2025) never reached the app or the
   spreadsheet's units cell. Dividing by the old number makes today's unit
   value about **6% too low**: about $54.46 rather than $51.2. The site now
   uses myICLUB's count. A manager can save it to the app with Data → Checks
   → Apply.
2. **Holdings differ from myICLUB.**
   - NYT was sold on 10/19/2026 (40.0771 sh) but is still in Holdings.
   - RKLB (74.7453 sh, bought 10/15/2026) is missing from Holdings.
   - 17 positions are off by a fraction of a share, from reinvested
     dividends.

   The same Apply button fixes these. Names, sectors, average costs and cash
   are left alone.
3. **Cash doesn't agree across three places.** myICLUB's transactions leave
   **$10,153.60**. The app has $11,482.75 (bank $265.24 + brokerage
   $11,217.51). The live spreadsheet has $15,422.39 (bank $2,765.24 +
   brokerage $12,657.15). A recent deposit, dividend or transfer is probably
   missing from one or more of them. Today's value uses the app's cash until
   someone reconciles it. Nothing was changed automatically.
4. **Entries in myICLUB that look wrong** (kept as printed, listed with page
   numbers on Data → Checks):
   - An MCK dividend of 10/2/2026 appears three times.
   - Two September 2026 dividends booked to AAPL belong to CEG and MSFT
     (Apple doesn't pay in September).
   - A $17.45 Visa dividend is booked after the whole position was sold.
   - A 2016 Disney dividend is printed as $0.01 but reinvested 0.2089 shares.
     It should be about $21.
   - An NVDA sale is dated on a Saturday (10/5/2024).

## Performance, rebuilt (as of 12/7/2026, live)

| | YTD | 1Y | 3Y | 5Y | Since May 2012 |
|---|---|---|---|---|---|
| Little Lion Fund | −6.8% | −6.6% | +52.0% (15.0%/yr) | +35.2% (6.2%/yr) | +444.6% (12.4%/yr) |
| S&P 500 (price only) | +6.8% | +6.5% | +58.9% (16.7%/yr) | +55.5% (9.2%/yr) | +450.7% (12.4%/yr) |

Since 2012 the fund has kept pace with the S&P 500's price return. The last
year and the last five years trail it.

## The sector debrief fix

Comparing CCJ with "Energy + Util. sector (weighted)" used to show two
almost identical lines. That line was the fund's own sector holdings, and CCJ
is two-thirds of them, so it mostly *was* CCJ. Now each stock is compared with
the market's sector ETF (XLE + XLU, blended equally). The fund's *other*
holdings in the sector (for CCJ, just CEG) are shown as a separate dashed line.
