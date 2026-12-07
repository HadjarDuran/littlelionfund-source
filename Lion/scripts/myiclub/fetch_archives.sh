#!/usr/bin/env bash
# Archived daily prices for stocks Yahoo no longer serves (delisted, or the
# symbol now belongs to another company). rebuild.py's GH table says which
# file is used for each ticker and how it was checked against trade prices.
#   bash fetch_archives.sh <work>
set -u
W=$1; G="$(dirname "$0")/ghfetch.sh"; mkdir -p "$W/px/gh"; cd "$W"
bash "$G" px/gh/qq_TWX.csv        philipxjm/Deep-Convolution-Stock-Technical-Analysis data/daily/table_twx.csv
bash "$G" px/gh/qq_KRFT.csv       philipxjm/Deep-Convolution-Stock-Technical-Analysis data/daily/table_krft.csv
for t in GMCR CELG CEO ANDV; do bash "$G" px/gh/bigmovers_$t.csv willhjw/big_movers collected_stocks/$t.csv; done
bash "$G" px/gh/deamoner_EXPR.csv Deamoner/ultimate-stock-machine-learning-training-dataset full_history/EXPR.csv
bash "$G" px/gh/micro_BIVV.csv    MateoBodon/microalpha data_sp500/BIVV.csv
bash "$G" px/gh/ac_TSL.csv        antoinecarme/TimeSeriesData YahooFinance/nysecomp/yahoo_TSL.csv
bash "$G" px/gh/stonks_SIX.csv    Stonks/tickers tickers/nyse/SIX.csv
bash "$G" px/gh/stonks_AAWW.csv   Stonks/tickers tickers/nasdaq/AAWW.csv
