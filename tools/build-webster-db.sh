#!/usr/bin/env bash
# Build the offline Webster's 1913 SQLite database shipped with Word Tap.
#
# Source: the Project Gutenberg text of "Webster's Unabridged Dictionary" (ebook #29765, released
# 2009-08-22, produced by Graham Lawrence). The dictionary itself (Webster's Revised Unabridged,
# 1913) is in the public domain; the Gutenberg text is distributed under the Project Gutenberg
# License, which permits redistribution. The file is pinned by SHA-256. The parser,
# tools/build-webster-db.py, is ours: it reads that text only. No other dictionary data or code is used.
#
# The bytes come from Project Gutenberg itself: www.gutenberg.org, or its official mirror
# gutenberg.pglaf.org (run by the Project Gutenberg Literary Archive Foundation), both serving the same
# file at /cache/epub/29765/pg29765.txt. The SHA-256 below pins that file as Project Gutenberg served it
# on 2026-12-17 (the text says "Most recently updated: July 6, 2025"); both hosts returned these exact
# bytes. Nothing else is downloaded. If Project Gutenberg republishes the ebook the hash will no longer
# match and the build stops: compare the new text with the old, then update the pin deliberately.
#
# Output: data/webster1913.sqlite.xz  (compressed, committed to the repo)
# The runtime decompresses it to a cache dir on first use; see dict-lookup.
#
# Re-run this only to regenerate the shipped database. Requires: curl, python3, sqlite3, xz.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
data_dir="$here/data"
mkdir -p "$data_dir"

sha256="86fb9c28c32008ea288ca4bcf34f4f0d3d11ccf9e0898294d98b73671497f1d3"
sources=(
  "https://www.gutenberg.org/cache/epub/29765/pg29765.txt"
  "https://gutenberg.pglaf.org/cache/epub/29765/pg29765.txt"
)
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

txt="$work/webster.txt"
db="$work/webster1913.sqlite"

echo "==> Downloading the Gutenberg text (checked against its pinned SHA-256)"
ok=
for url in "${sources[@]}"; do
  # gutenberg.org sometimes answers 503: retry with backoff before trying the mirror.
  if curl -fsSL --proto =https --connect-timeout 20 --max-time 600 --retry 5 --retry-all-errors \
       "$url" -o "$txt" && [[ "$(sha256sum "$txt" | cut -d' ' -f1)" == "$sha256" ]]; then
    echo "    from $url"; ok=1; break
  fi
  echo "    unusable: $url" >&2
done
[[ -n "$ok" ]] || { echo "no source matched the pinned SHA-256; aborting" >&2; exit 1; }

echo "==> Building SQLite database"
count="$(python3 -I "$here/tools/build-webster-db.py" "$txt" "$db")"
echo "    indexed $count entries"
[[ "$count" -gt 50000 ]] || { echo "entry count too low; aborting" >&2; exit 1; }

echo "==> Sanity check ('dictionary')"
sqlite3 "$db" "SELECT substr(definition,1,80) FROM entries WHERE word='dictionary' LIMIT 1;"

echo "==> Compressing to data/webster1913.sqlite.xz"
xz -9 -e -T0 -c "$db" >"$data_dir/webster1913.sqlite.xz"
ls -la "$data_dir/webster1913.sqlite.xz"

echo "==> Done. Committed artifact: data/webster1913.sqlite.xz"
