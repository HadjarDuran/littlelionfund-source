#!/usr/bin/env bash
# Download one CSV from a public GitHub repo (archived prices for delisted stocks).
# usage: ghfetch.sh outname owner/repo path   (tries master, main, HEAD)
out=$1; repo=$2; path=$3
for b in master main HEAD; do
  code=$(curl -sSL -m 60 -o "$out" -w "%{http_code}" "https://raw.githubusercontent.com/$repo/$b/$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "$path")")
  if [ "$code" = 200 ]; then n=$(wc -l < "$out"); echo "OK $out $repo/$path ($b) lines=$n"; head -2 "$out" | cut -c1-120; sed -n '2p;$p' "$out" | cut -c1-60; exit 0; fi
done
echo "MISS $repo/$path"; rm -f "$out"
