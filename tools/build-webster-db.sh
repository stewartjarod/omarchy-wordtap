#!/usr/bin/env bash
# Build the offline Webster's 1913 SQLite database shipped with Word Tap.
#
# Source: the Project Gutenberg text of "Webster's Unabridged Dictionary" (ebook #29765, released
# 2009-08-22, produced by Graham Lawrence). The dictionary itself (Webster's Revised Unabridged,
# 1913) is in the public domain; the Gutenberg text is distributed under the Project Gutenberg
# License, which permits redistribution. The file is pinned by SHA-256. The parser,
# tools/build-webster-db.py, is ours: it reads that text only. No other dictionary data or code is used.
#
# gutenberg.org is tried first. The SHA-256 below was taken from the copy of the ebook's text in
# matthewreagan/WebstersEnglishDictionary (WebstersEnglishDictionary.txt: it still carries the
# Project Gutenberg header, and the repo's README puts that file under Gutenberg's licensing; its
# GPLv2 covers the repo's Swift tool and its JSON output files, none of which is used here). That
# copy is the fallback, pinned to a commit. gutenberg.org answered 503 when this was written, so the
# hash has not been compared with a fresh download from it.
#
# Output: data/webster1913.sqlite.xz  (compressed, committed to the repo)
# The runtime decompresses it to a cache dir on first use; see dict-lookup.
#
# Re-run this only to regenerate the shipped database. Requires: curl, python3, sqlite3, xz.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
data_dir="$here/data"
mkdir -p "$data_dir"

sha256="bc9275cdebef71c5c26bbc65201ae93e005276a9b86ab1770c25e8200df390dd"
sources=(
  "https://www.gutenberg.org/cache/epub/29765/pg29765.txt"
  "https://raw.githubusercontent.com/matthewreagan/WebstersEnglishDictionary/6fb9c92420c3a323e74ffb9d577409f4431cc42a/WebstersEnglishDictionary.txt"
)
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

txt="$work/webster.txt"
db="$work/webster1913.sqlite"

echo "==> Downloading the Gutenberg text (checked against its pinned SHA-256)"
ok=
for url in "${sources[@]}"; do
  if curl -fsSL "$url" -o "$txt" && [[ "$(sha256sum "$txt" | cut -d' ' -f1)" == "$sha256" ]]; then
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
