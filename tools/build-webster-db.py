#!/usr/bin/python3 -I
"""Build data/webster1913.sqlite.xz from the Project Gutenberg text of Webster's Unabridged Dictionary.

Usage: build-webster-db.py <gutenberg-text> <out.sqlite>

The parser is our own (written against the plain-text layout of the Gutenberg file: an ALL-CAPS
headword line, a pronunciation line, an optional "Etym:" paragraph, then the senses, with "Defn:"
marking a definition paragraph). It reads nothing but that text.
"""
import pathlib
import re
import sqlite3
import sys

HEAD = re.compile(r"^-?[A-Z][A-Z0-9 ';,.\-À-ÿ]*$")


def entries(text):
    start = text.index("*** START OF")
    start = text.index("\n", start) + 1
    end = text.index("*** END OF") if "*** END OF" in text else len(text)
    lines = text[start:end].split("\n")
    heads = [i for i, ln in enumerate(lines)
             if HEAD.match(ln) and (i == 0 or not lines[i - 1].strip()) and i + 1 < len(lines) and lines[i + 1].strip()]
    for n, i in enumerate(heads):
        stop = heads[n + 1] if n + 1 < len(heads) else len(lines)
        yield lines[i].strip(), lines[i + 1:stop]


def etym_span(par):
    """(start, end) of the first "Etym: [...]" (or "(...)") clause in a paragraph, or None. An
    unbalanced clause runs to the end of the paragraph."""
    m = re.search(r"Etym:\s*", par)
    if not m:
        return None
    i = m.end()
    if i < len(par) and par[i] in "[(":
        opener, close, depth = par[i], {"[": "]", "(": ")"}[par[i]], 0
        for j in range(i, len(par)):
            if par[j] == opener:
                depth += 1
            elif par[j] == close:
                depth -= 1
                if depth == 0:
                    return m.start(), j + 1
    return m.start(), len(par)


def after_etym(par):
    """The text after the first Etym clause; "" if there is none."""
    span = etym_span(par)
    return par[span[1]:].lstrip(" ,;") if span else ""


def strip_etym(par):
    """Remove every Etym clause from a paragraph."""
    while (span := etym_span(par)):
        par = par[:span[0]] + " " + par[span[1]:]
    return par.strip()


def definition(body):
    paras, cur = [], []
    for ln in body:
        if ln.strip():
            cur.append(ln.strip())
        elif cur:
            paras.append(cur); cur = []
    if cur:
        paras.append(cur)
    out = []
    for k, lines in enumerate(paras):
        par = " ".join(lines)
        if k == 0:
            # The pronunciation line, with part of speech and perhaps an Etym clause. What
            # follows the clause, or else the lines after the first, are the senses.
            par = after_etym(par) if "Etym:" in par else " ".join(lines[1:])
        elif par.startswith("Etym:"):
            continue
        par = strip_etym(par)
        par = re.sub(r"^Defn:\s*", "", par)
        if par:
            out.append(par)
    return re.sub(r"\s+", " ", " ".join(out)).strip()


def main(src, dst):
    text = open(src, encoding="utf-8-sig").read()
    pathlib.Path(dst).unlink(missing_ok=True)
    db = sqlite3.connect(dst)
    db.execute("PRAGMA journal_mode = OFF")
    db.execute("PRAGMA synchronous = OFF")
    db.execute("CREATE TABLE entries (word TEXT NOT NULL, headword TEXT NOT NULL, definition TEXT NOT NULL)")
    rows = []
    for head, body in entries(text):
        d = definition(body)
        if d:
            # "GRAPHIC; GRAPHICAL" is one entry under several headwords.
            for h in {x.strip().lower() for x in head.split(";") if x.strip()}:
                rows.append((h, h, d))
    db.executemany("INSERT INTO entries VALUES (?, ?, ?)", rows)
    db.execute("CREATE INDEX idx_entries_word ON entries(word)")
    db.commit()
    db.execute("VACUUM")
    db.close()
    print(len(rows))


if __name__ == "__main__":
    main(*sys.argv[1:3])
