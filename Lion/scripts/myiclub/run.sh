#!/usr/bin/env bash
# Rebuild the fund's history from a myICLUB Transaction Summary PDF.
#   MYICLUB_DATE=2026-12-07 bash run.sh <tx.pdf> <work dir> [live.xlsx]
# Then review <work>/rebuild/report.txt and the build.py checks, and commit
# Lion/public/data/{ledger.json,fund.json,prices/}.
set -eu
PDF=$1; W=$2; XLSX=${3:-}
H="$(cd "$(dirname "$0")" && pwd)"; DATA=${DATA:-"$H/../../public/data"}
mkdir -p "$W/txparse" "$W/px/yahoo"
python3 "$H/dump.py" "$PDF" "$W/txparse/words.json"
pdftotext -layout "$PDF" "$W/tx.txt"
python3 "$H/build.py" "$W/txparse" "$W/tx.txt" "$DATA/ledger.json" | grep -E '^(pass|FAIL)' || true
TICKERS=$(python3 -c 'import json,sys; print(" ".join(sorted(json.load(open(sys.argv[1]))["securities"])))' "$W/txparse/ledger_pdf.json")
python3 "$H/yahoo.py" "$W/px/yahoo" SPY $TICKERS BKNG 2>&1 | grep -E '^(ok|FAIL)' || true
bash "$H/fetch_archives.sh" "$W" | grep -E '^(OK|MISS)'
python3 "$H/rebuild.py" "$W" | tail -5
if [ -n "$XLSX" ]; then mkdir -p "$W/livexlsx"; cp "$XLSX" "$W/livexlsx/live.xlsx"; python3 "$H/compare.py" "$W" | tail -25; fi
python3 "$H/export_app.py" "$W" "$DATA"
